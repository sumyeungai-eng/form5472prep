import crypto from "node:crypto";
import { EventEmitter } from "node:events";
import { beforeEach, describe, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({
  request: vi.fn(), lookup: vi.fn(), find: vi.fn(), due: vi.fn(), noticeUpdate: vi.fn(), noticeDelete: vi.fn(), create: vi.fn(),
  filings: vi.fn(), filingUpdate: vi.fn(), raw: vi.fn(), current: vi.fn(), partnerUpdate: vi.fn(),
}));
vi.mock("node:https", () => ({ default: { request: m.request } }));
vi.mock("node:dns", () => ({ default: { lookup: m.lookup } }));
vi.mock("@/lib/prisma", () => {
  const prisma = {
    partnerNotice: { findUnique: m.find, findMany: m.due, updateMany: m.noticeUpdate, deleteMany: m.noticeDelete, create: m.create },
    filing: { findMany: m.filings, updateMany: m.filingUpdate },
    partner: { update: m.partnerUpdate },
    $executeRaw: m.raw,
    $queryRaw: m.current,
    $transaction: (run: (tx: unknown) => unknown) => run(prisma),
  };
  return { prisma };
});
vi.stubEnv("PII_ENCRYPTION_KEY", Buffer.alloc(32, 7).toString("base64"));

import { decryptPii, encryptPii } from "@/lib/crypto/pii";
import { cleanWebhookUrl, isPublicIpv4, LAST_TRY, queueNotices, recordClientFinished, saveWebhook, sendDueNotices, sendNotice, sign } from "./webhook";

const paid = {
  id: "f1", partnerId: "p1", noticedStatus: null as string | null, status: "PAID", signaturePngKey: null, signedPdfKey: null,
  generatedPdfKey: null, reviewApprovedAt: null, reviewApprovedPdfKey: null,
};
const notice = (over = {}) => ({
  id: "n1", filingId: "f1", status: "in_review", attempts: 0, createdAt: new Date("2027-01-15T10:05:00Z"),
  partner: { active: true, webhookUrl: "https://firm.example.com/hook", webhookSecret: encryptPii("shh") },
  filing: { llcName: "Example LLC", taxYears: [2025] },
  ...over,
});

/** The partner's server: answers this status, or never (null). */
function server(status: number | null) {
  m.request.mockImplementation((_url, _options, onAnswer) => {
    const req = Object.assign(new EventEmitter(), {
      end: () => (status === null ? req.emit("error", new Error("down")) : onAnswer({ statusCode: status, destroy: vi.fn() })),
    });
    return req;
  });
}

beforeEach(() => {
  Object.values(m).forEach((mock) => mock.mockReset());
  m.noticeUpdate.mockResolvedValue({ count: 1 });
  m.raw.mockResolvedValue(1);
  m.current.mockResolvedValue([{ webhookUrl: null }]);
  m.find.mockResolvedValue(notice());
});

describe("the partner's address", () => {
  it("must be a named https host on the normal port", () => {
    expect(cleanWebhookUrl(" https://firm.example.com/hook?k=1#x ")).toBe("https://firm.example.com/hook?k=1");
    for (const bad of [
      null, "", "firm.example.com", "http://firm.example.com", "https://firm.example.com:8443/", "https://u:p@firm.example.com/",
      "https://localhost/", "https://127.0.0.1/", "https://2130706433/", "https://0x7f.1/", "https://[::1]/", "https://[::ffff:7f00:1]/",
      "https://169.254.169.254/latest", `https://firm.example.com/${"a".repeat(500)}`,
    ]) expect(cleanWebhookUrl(bad), String(bad)).toBeNull();
  });

  it("never connects to an address that is not public", async () => {
    server(200);
    await sendNotice("n1");
    const { lookup, family } = m.request.mock.calls[0][1];
    expect(family).toBe(4);
    const connect = (address: string, all = false) => {
      m.lookup.mockImplementation((_h, _o, done) => done(null, address, 4));
      const done = vi.fn();
      lookup("firm.example.com", { all }, done);
      return done.mock.calls[0];
    };
    for (const inside of ["127.0.0.1", "10.1.2.3", "172.31.0.1", "192.168.1.1", "169.254.169.254", "100.64.0.1", "0.0.0.0", "224.0.0.1", "255.255.255.255"]) {
      expect(isPublicIpv4(inside), inside).toBe(false);
      expect(connect(inside)[0]).toBeInstanceOf(Error);
    }
    expect(connect("93.184.215.14")).toEqual([null, "93.184.215.14", 4]);
    expect(connect("93.184.215.14", true)).toEqual([null, [{ address: "93.184.215.14", family: 4 }]]);
  });
});

describe("noticing changes", () => {
  it("queues one notice for a changed status and drops the filing's undelivered older ones", async () => {
    m.filings.mockResolvedValue([
      paid,
      { ...paid, id: "same", noticedStatus: "in_review" },
      { ...paid, id: "new-draft", status: "DRAFT" },
    ]);
    expect(await queueNotices()).toBe(1);
    expect(m.noticeDelete).toHaveBeenCalledWith({ where: { filingId: "f1", deliveredAt: null } });
    expect(m.create.mock.calls).toEqual([[{ data: { partnerId: "p1", filingId: "f1", status: "in_review", nextAttemptAt: expect.any(Date) } }]]);
  });

  it("queues nothing when another run got there first", async () => {
    m.filings.mockResolvedValue([paid]);
    m.raw.mockResolvedValue(0);
    expect(await queueNotices()).toBe(0);
    expect(m.create).not.toHaveBeenCalled();
  });
});

describe("client finishes intake", () => {
  it.each([null, "draft"] as const)("records Finish and replaces only this filing's undelivered notices (%s)", async (testStatus) => {
    m.current.mockResolvedValue([{ active: true, webhookUrl: "https://firm.example.com/hook" }]);
    m.filingUpdate.mockResolvedValue({ count: 1 });
    expect(await recordClientFinished("f1", "p1", testStatus)).toBe(true);
    expect(m.filingUpdate).toHaveBeenCalledWith({
      where: { id: "f1", partnerId: "p1", status: "DRAFT", testStatus },
      data: { clientFinishedAt: expect.any(Date) },
    });
    expect(m.noticeDelete).toHaveBeenCalledWith({ where: { filingId: "f1", deliveredAt: null } });
    expect(m.noticeDelete.mock.invocationCallOrder[0]).toBeLessThan(m.create.mock.invocationCallOrder[0]);
    expect(m.create).toHaveBeenCalledWith({
      data: { filingId: "f1", partnerId: "p1", status: "client_finished", nextAttemptAt: m.filingUpdate.mock.calls[0][0].data.clientFinishedAt },
    });
  });

  it.each([
    ["no webhook", true, null, 1],
    ["inactive partner", false, "https://firm.example.com/hook", 1],
    ["paid filing", true, "https://firm.example.com/hook", 0],
  ])("queues nothing with %s", async (_label, active, webhookUrl, count) => {
    m.current.mockResolvedValue([{ active, webhookUrl }]);
    m.filingUpdate.mockResolvedValue({ count });
    expect(await recordClientFinished("f1", "p1", null)).toBe(count === 1);
    expect(m.noticeDelete).not.toHaveBeenCalled();
    expect(m.create).not.toHaveBeenCalled();
  });
});

describe("sending", () => {
  it("signs the exact body and carries only the id, status, LLC name and years", async () => {
    let body = "";
    m.request.mockImplementation((_url, _options, onAnswer) => Object.assign(new EventEmitter(), {
      end: (text: string) => { body = text; onAnswer({ statusCode: 204, destroy: vi.fn() }); },
    }));
    expect(await sendNotice("n1")).toBe("delivered");
    expect(JSON.parse(body)).toEqual({
      id: "n1", type: "filing.status_changed", createdAt: "2027-01-15T10:05:00.000Z",
      data: { filing: { id: "f1", test: false, status: "in_review", llcName: "Example LLC", taxYears: [2025] } },
    });
    const header = m.request.mock.calls[0][1].headers["X-F5P-Signature"] as string;
    const t = Number(/^t=(\d+),/.exec(header)![1]);
    expect(header).toBe(sign("shh", body, t));
    expect(header).toContain(crypto.createHmac("sha256", "shh").update(`${t}.${body}`).digest("hex"));
    expect(m.noticeUpdate).toHaveBeenLastCalledWith({
      where: { id: "n1", deliveredAt: null }, data: { lastResult: "Answered 204", deliveredAt: expect.any(Date), nextAttemptAt: null },
    });
  });

  it.each([null, "draft"])("sends a Finish notice with draft status and the existing fields (%s)", async (testStatus) => {
    m.find.mockResolvedValue(notice({ status: "client_finished", filing: { testStatus, llcName: "Example LLC", taxYears: [2025] } }));
    let body = "";
    m.request.mockImplementation((_url, _options, onAnswer) => Object.assign(new EventEmitter(), {
      end: (text: string) => { body = text; onAnswer({ statusCode: 204, destroy: vi.fn() }); },
    }));
    expect(await sendNotice("n1")).toBe("delivered");
    expect(JSON.parse(body)).toEqual({
      id: "n1", type: "filing.client_finished", createdAt: "2027-01-15T10:05:00.000Z",
      data: { filing: { id: "f1", test: testStatus !== null, status: "draft", llcName: "Example LLC", taxYears: [2025] } },
    });
  });

  it.each([[500, "Answered 500"], [301, "Answered 301"], [null, "No answer"]])("books the next try before sending, and keeps it after %s", async (status, lastResult) => {
    server(status);
    const before = Date.now();
    expect(await sendNotice("n1")).toBe("will_retry");
    const booked = m.noticeUpdate.mock.calls[0][0];
    expect(booked.where).toEqual({ id: "n1", attempts: 0, deliveredAt: null, nextAttemptAt: { lte: expect.any(Date) } });
    expect(booked.data.nextAttemptAt.getTime() - before).toBeGreaterThanOrEqual(5 * 60_000);
    expect(m.noticeUpdate.mock.invocationCallOrder[0]).toBeLessThan(m.request.mock.invocationCallOrder[0]);
    // Only while this try is still the newest one.
    expect(m.noticeUpdate).toHaveBeenLastCalledWith({ where: { id: "n1", deliveredAt: null, ...booked.data }, data: { lastResult } });
  });

  it("gives up after the last try", async () => {
    server(500);
    m.find.mockResolvedValue(notice({ attempts: LAST_TRY }));
    expect(await sendNotice("n1")).toBe("gave_up");
    // Booked again until the result is written, so a crash can't lose it.
    expect(m.noticeUpdate.mock.calls[0][0].data.nextAttemptAt).toBeInstanceOf(Date);
    expect(m.noticeUpdate.mock.calls[1][0].data).toEqual({ lastResult: "Answered 500", nextAttemptAt: null });
  });

  it("sends nothing when notices are off, the partner is closed, or another run has it", async () => {
    server(200);
    for (const partner of [{ ...notice().partner, webhookUrl: null }, { ...notice().partner, active: false }]) {
      m.find.mockResolvedValue(notice({ partner }));
      expect(await sendNotice("n1")).toBe("skipped");
    }
    m.noticeUpdate.mockResolvedValueOnce({ count: 0 });
    expect(await sendNotice("n1")).toBe("skipped");
    expect(m.request).not.toHaveBeenCalled();
  });

  it("carries on when one notice breaks", async () => {
    server(200);
    vi.spyOn(console, "error").mockImplementation(() => {});
    m.due.mockResolvedValue([{ id: "bad", partnerId: "p1" }, { id: "n1", partnerId: "p1" }]);
    m.find.mockRejectedValueOnce(new Error("db"));
    expect(await sendDueNotices()).toEqual({ delivered: 1, willRetry: 0, gaveUp: 0, errors: 1 });
  });
});

it("leaves room for other partners when one has a backlog", async () => {
  server(200);
  m.due.mockResolvedValue([...Array.from({ length: 200 }, (_, i) => ({ id: `a${i}`, partnerId: "a" })), { id: "b", partnerId: "b" }]);
  expect((await sendDueNotices()).delivered).toBe(26);
});

it("settles when the line closes with neither an answer nor an error", async () => {
  m.request.mockImplementation(() => {
    const req = Object.assign(new EventEmitter(), { end: () => req.emit("close") });
    return req;
  });
  expect(await sendNotice("n1")).toBe("will_retry");
});

it("gives up like any failure when the secret can't be read, and sends nothing", async () => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  m.find.mockResolvedValue(notice({ attempts: LAST_TRY, partner: { ...notice().partner, webhookSecret: "v1:broken" } }));
  expect(await sendNotice("n1")).toBe("gave_up");
  expect(m.request).not.toHaveBeenCalled();
});

it("leaves a notice alone when it was booked again during a failed last try", async () => {
  server(500);
  m.find.mockResolvedValue(notice({ attempts: LAST_TRY }));
  m.noticeUpdate.mockResolvedValueOnce({ count: 1 }).mockResolvedValueOnce({ count: 0 });
  expect(await sendNotice("n1")).toBe("skipped");
});

describe("saving the address", () => {
  it("starts from today's statuses and stores the secret encrypted", async () => {
    m.filings.mockResolvedValue([paid]);
    const secret = await saveWebhook("p1", "https://firm.example.com/hook");
    expect(secret).toMatch(/^f5p_whsec_[\w-]{43}$/);
    expect(m.raw).toHaveBeenCalledTimes(1);
    const { data } = m.partnerUpdate.mock.calls[0][0];
    expect(data.webhookSecret).not.toContain(secret);
    expect(decryptPii(data.webhookSecret)).toBe(secret);
  });

  it("keeps waiting notices when only the address changes", async () => {
    m.current.mockResolvedValue([{ webhookUrl: "https://old.example.com/" }]);
    await saveWebhook("p1", "https://new.example.com/");
    expect(m.noticeDelete).not.toHaveBeenCalled();
    expect(m.raw).not.toHaveBeenCalled();
  });
});
