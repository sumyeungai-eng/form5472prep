import { Prisma } from "@prisma/client";
import { beforeEach, describe, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({ key: vi.fn(), create: vi.fn(), find: vi.fn(), list: vi.fn(), pay: vi.fn(), pdf: vi.fn(), user: vi.fn() }));
vi.mock("@/lib/prisma", () => ({ prisma: {
  partnerApiKey: { findUnique: m.key }, partnerApiRequest: { create: async () => ({}) }, user: { upsert: m.user },
  extensionApplication: { create: m.create, findFirst: m.find, findMany: m.list },
} }));
vi.mock("@/lib/rateLimit", () => ({ rateLimit: vi.fn(async () => ({ ok: true, retryAfterSec: 0 })) }));
vi.mock("next/headers", () => ({ cookies: () => ({ get: () => undefined }) }));
vi.mock("@/lib/partner/card", () => ({ payExtension: m.pay }));
vi.mock("@/lib/storage", async (original) => ({ ...(await original<object>()), getPdf: m.pdf }));

import { GET as list, POST as create } from "@/app/api/partner/v1/extensions/route";
import { POST as submit } from "@/app/api/partner/v1/extensions/[id]/submit/route";
import { GET as download } from "@/app/api/partner/v1/extensions/[id]/documents/[document]/route";
import { extensionDetails } from "@/lib/extensionDetails";
import { newApiKey } from "./api";
import { extensionFields, extensionStatus } from "./extensions";

const partner = { id: "p1", name: "Dana Desk", email: "Desk@acme.test", phone: null, active: true };
const headers = { authorization: `Bearer ${newApiKey()}`, "idempotency-key": "o1" };
const post = (body: unknown) => new Request("https://x.test/api/partner/v1/extensions", { method: "POST", headers, body: JSON.stringify(body) });
const get = () => new Request("https://x.test/api/partner/v1/extensions", { headers });
const row = { id: "x1", partnerId: "p1", status: "PAYMENT_PENDING", llcName: "A LLC", taxYear: null, email: "desk@acme.test", stripeSessionId: "SECRET", createdAt: new Date(0), updatedAt: new Date(0) };

beforeEach(() => {
  vi.resetAllMocks();
  m.key.mockResolvedValue({ id: "k1", test: false, revokedAt: null, partner });
  m.user.mockResolvedValue({ id: "u1" });
  m.create.mockResolvedValue(row);
  m.find.mockResolvedValue(row);
  m.list.mockResolvedValue([row]);
});

describe("partner Form 7004 orders", () => {
  it("are in the partner's name, so no email can reach the client", async () => {
    const res = await create(post({ llcName: " A LLC ", llcEin: "12-3456789", taxYear: 2026 }), { params: {} });
    expect(res.status).toBe(201);
    expect(m.create.mock.calls[0][0].data).toMatchObject({
      partnerId: "p1", email: "desk@acme.test", userId: "u1", llcName: "A LLC", ein: "12-3456789", taxYear: 2026, status: "PAYMENT_PENDING", partnerIdempotencyKey: "o1" });
    const text = await res.text();
    expect(text).not.toMatch(/SECRET|desk@/);
    expect(JSON.parse(text)).toMatchObject({ id: "x1", status: "draft", priceCents: 1900 });
  });

  it("refuse an unknown or altered value, but not a missing one", async () => {
    for (const [body, field] of [[{ email: "c@client.test" }, "email"], [{ taxYear: "soon" }, "taxYear"], [{ llcName: 5 }, "llcName"], [{ llcEin: "1".repeat(21) }, "llcEin"], [{ constructor: "x" }, "constructor"]] as const) {
      const res = await create(post(body), { params: {} });
      expect(res.status).toBe(400);
      expect((await res.json()).error.field).toBe(field);
    }
    expect(m.create).not.toHaveBeenCalled();
    expect((await create(post({}), { params: {} })).status).toBe(201);
  });

  it("return the first order for a repeated Idempotency-Key", async () => {
    m.create.mockRejectedValue(new Prisma.PrismaClientKnownRequestError("dup", { code: "P2002", clientVersion: "6" }));
    expect((await create(post({}), { params: {} })).status).toBe(200);
    expect(m.find.mock.calls[0][0].where).toEqual({ partnerId: "p1", partnerIdempotencyKey: "o1" });
  });

  it("are paid once, and only by their partner", async () => {
    m.pay.mockImplementation(async () => { m.find.mockResolvedValue({ ...row, status: "IN_REVIEW", stripePaymentId: "pi_1", paidAt: new Date(0), amountPaid: 1900 }); });
    const pay = () => submit(post({ priceCents: 1900 }), { params: { id: "x1" } });
    expect(await (await pay()).json()).toMatchObject({ status: "in_review", priceCents: 1900 });
    expect((await pay()).status).toBe(200);
    expect(m.pay).toHaveBeenCalledTimes(1);
    expect(m.find.mock.calls[0][0].where).toEqual({ id: "x1", partnerId: "p1" });
    m.find.mockResolvedValue({ ...row, status: "CANCELLED", stripePaymentId: null });
    expect((await pay()).status).toBe(409);
    m.find.mockResolvedValue(null);
    expect((await pay()).status).toBe(404);
  });

  it("give out documents only after delivery", async () => {
    const pdf = (document: string) => download(get(), { params: { id: "x1", document } });
    expect((await pdf("form-7004")).status).toBe(404);
    m.find.mockResolvedValue({ ...row, status: "COMPLETED", faxDeliveredAt: new Date(0), faxConfirmationKey: "r" });
    m.pdf.mockResolvedValue(new Uint8Array([1]));
    expect((await pdf("form-7004")).status).toBe(200);
    expect((await pdf("fax-receipt")).status).toBe(200);
    expect(m.pdf).toHaveBeenLastCalledWith("r");
    expect((await pdf("other")).status).toBe(404);
  });

  it("need a live key", async () => {
    m.key.mockResolvedValue({ id: "k1", test: true, revokedAt: null, partner });
    expect((await list(get(), { params: {} })).status).toBe(403);
    expect((await create(post({}), { params: {} })).status).toBe(403);
    expect(m.create).not.toHaveBeenCalled();
  });

  it("don't show a failed fax", () => {
    expect(extensionStatus({ status: "IN_REVIEW", faxSentAt: null })).toBe("in_review");
    expect(extensionStatus({ status: "IN_REVIEW", faxSentAt: new Date() })).toBe("faxed");
    expect(extensionStatus({ status: "COMPLETED", faxSentAt: new Date() })).toBe("confirmed");
  });
});

it("drops a character the database can't store, but the API says so instead", () => {
  expect(extensionDetails({ notes: "a\0b" }).notes).toBe("ab");
  expect(() => extensionFields({ notes: "a\0b" })).toThrow("too long or not text");
});
