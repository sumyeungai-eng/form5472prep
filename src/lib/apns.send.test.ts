import crypto from "node:crypto";
import { EventEmitter } from "node:events";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const db = vi.hoisted(() => ({
  findMany: vi.fn(),
  update: vi.fn(async (_args: unknown) => ({})),
  updateMany: vi.fn(async (_args: unknown) => ({ count: 1 })),
}));
vi.mock("@/lib/prisma", () => ({
  prisma: { adminDeviceToken: { findMany: db.findMany, update: db.update, updateMany: db.updateMany } },
}));

// A fake http2 session whose request never answers: only the timeout can end it.
const h2 = vi.hoisted(() => ({ destroyed: 0 }));
vi.mock("node:http2", async (importOriginal) => {
  const actual = await importOriginal<typeof import("node:http2")>();
  const { EventEmitter: EE } = await import("node:events");
  const connect = () => {
    const client = new EE() as EventEmitter & Record<string, unknown>;
    client.request = () => {
      const req = new EE() as EventEmitter & Record<string, unknown>;
      req.setEncoding = () => {};
      req.end = () => {};
      return req;
    };
    client.close = () => {};
    client.destroy = () => { h2.destroyed += 1; };
    return client;
  };
  return { ...actual, default: { ...actual, connect }, connect };
});

import { buildApsPayload, dedupePushDevices, postToApns, sendAdminPush, sendAdminPushBestEffort } from "./apns";

const KEYS = ["APNS_KEY_ID", "APNS_TEAM_ID", "APNS_P8", "APNS_BUNDLE_ID"] as const;
const saved = Object.fromEntries(KEYS.map((k) => [k, process.env[k]]));
const TOKEN_A = "a".repeat(64);
const TOKEN_B = "b".repeat(64);

beforeEach(() => {
  vi.clearAllMocks();
  const { privateKey } = crypto.generateKeyPairSync("ec", { namedCurve: "P-256" });
  process.env.APNS_KEY_ID = "KEY";
  process.env.APNS_TEAM_ID = "TEAM";
  process.env.APNS_BUNDLE_ID = "com.example.admin";
  process.env.APNS_P8 = privateKey.export({ format: "pem", type: "pkcs8" }).toString();
  db.findMany.mockResolvedValue([
    { id: "d1", apnsToken: TOKEN_A, apnsEnvironment: "production" },
    { id: "d2", apnsToken: TOKEN_A, apnsEnvironment: "production" }, // older re-login row
    { id: "d3", apnsToken: TOKEN_A, apnsEnvironment: "sandbox" },
    { id: "d4", apnsToken: TOKEN_B, apnsEnvironment: null },
  ]);
});
afterEach(() => {
  for (const k of KEYS) {
    if (saved[k] === undefined) delete process.env[k];
    else process.env[k] = saved[k];
  }
});

const push = { title: "Fax delivered", body: "Acme LLC — delivered to IRS", kind: "fax_delivered" as const, filingId: "f1", faxId: "fx1" };

describe("dedupePushDevices", () => {
  it("keeps one device per (apnsToken, environment) and treats null as production", () => {
    const out = dedupePushDevices([
      { id: "d1", apnsToken: TOKEN_A, apnsEnvironment: "production" },
      { id: "d2", apnsToken: TOKEN_A, apnsEnvironment: "production" },
      { id: "d3", apnsToken: TOKEN_A, apnsEnvironment: "sandbox" },
      { id: "d4", apnsToken: TOKEN_B, apnsEnvironment: null },
      { id: "d5", apnsToken: TOKEN_B, apnsEnvironment: "production" },
      { id: "d6", apnsToken: null, apnsEnvironment: "production" },
    ]);
    expect(out.map((d) => d.id)).toEqual(["d1", "d3", "d4"]);
  });
});

describe("sendAdminPush", () => {
  it("sends once per unique device, in parallel, with kind + routing keys beside aps", async () => {
    const calls: Array<{ host: string; token: string; body: string }> = [];
    let inFlight = 0;
    let maxInFlight = 0;
    const post = vi.fn(async (host: string, token: string, _jwt: string, body: string) => {
      inFlight += 1;
      maxInFlight = Math.max(maxInFlight, inFlight);
      calls.push({ host, token, body });
      await new Promise((r) => setTimeout(r, 5));
      inFlight -= 1;
      return { status: 200 };
    });
    const result = await sendAdminPush(push, { post });
    expect(result).toEqual({ sent: 3, skipped: false });
    expect(calls).toHaveLength(3);
    expect(maxInFlight).toBe(3);
    expect(calls.map((c) => c.host).sort()).toEqual([
      "api.push.apple.com", "api.push.apple.com", "api.sandbox.push.apple.com",
    ]);
    const payload = JSON.parse(calls[0].body);
    expect(payload).toMatchObject({ kind: "fax_delivered", filingId: "f1", faxId: "fx1" });
    expect(payload.aps.alert).toEqual({ title: "Fax delivered", body: "Acme LLC — delivered to IRS" });
    expect(payload).not.toHaveProperty("questionId");
  });

  it("on 410 clears that APNs token on every row sharing it", async () => {
    const post = vi.fn(async (_h: string, token: string) =>
      token === TOKEN_B ? { status: 410, reason: "Unregistered" } : { status: 200 });
    const result = await sendAdminPush(push, { post });
    expect(result.sent).toBe(2);
    expect(db.updateMany).toHaveBeenCalledWith({ where: { apnsToken: TOKEN_B }, data: { apnsToken: null } });
  });

  it("never throws or rejects: transport errors, DB errors, bad key", async () => {
    const post = vi.fn(async () => { throw new Error("boom"); });
    await expect(sendAdminPush(push, { post })).resolves.toEqual({ sent: 0, skipped: false });
    db.findMany.mockRejectedValueOnce(new Error("db down"));
    await expect(sendAdminPush(push)).resolves.toEqual({ sent: 0, skipped: false });
    process.env.APNS_P8 = "not a key";
    await expect(sendAdminPush(push, { post })).resolves.toEqual({ sent: 0, skipped: false });
  });

  it("skips cleanly when APNs is not configured", async () => {
    delete process.env.APNS_P8;
    await expect(sendAdminPush(push)).resolves.toEqual({ sent: 0, skipped: true });
    expect(db.findMany).not.toHaveBeenCalled();
  });

  it("times out a hung APNs request and still resolves", async () => {
    const started = Date.now();
    const result = await sendAdminPush(push, { timeoutMs: 30 });
    expect(result).toEqual({ sent: 0, skipped: false });
    expect(Date.now() - started).toBeLessThan(2000);
    expect(h2.destroyed).toBeGreaterThanOrEqual(3);
  });
});

describe("postToApns", () => {
  it("rejects (does not hang) when APNs never answers", async () => {
    await expect(postToApns("api.push.apple.com", TOKEN_A, "jwt", "{}", 20)).rejects.toThrow("timed out");
  });
});

describe("sendAdminPushBestEffort", () => {
  it("resolves even when the push fails", async () => {
    db.findMany.mockRejectedValueOnce(new Error("db down"));
    await expect(sendAdminPushBestEffort(push)).resolves.toBeUndefined();
  });
});

describe("buildApsPayload", () => {
  it("always carries kind and masks anything shaped like an SSN", () => {
    const payload = buildApsPayload({
      title: "t 123-45-6789",
      body: "b 123456789 / EIN 12-3456789",
      kind: "ssn_submitted",
      applicationType: "ein",
      applicationId: "app1",
      questionId: "",
    });
    expect(payload).toMatchObject({ kind: "ssn_submitted", applicationType: "ein", applicationId: "app1" });
    expect(payload).not.toHaveProperty("questionId");
    const alert = (payload.aps as { alert: { title: string; body: string } }).alert;
    expect(alert.title).toBe("t •••");
    expect(alert.body).toBe("b ••• / EIN 12-3456789");
  });
});
