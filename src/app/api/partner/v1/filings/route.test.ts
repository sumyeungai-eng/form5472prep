import { beforeEach, describe, expect, it, vi } from "vitest";
import { Prisma } from "@prisma/client";

const db = vi.hoisted(() => ({ key: vi.fn(), log: vi.fn(), create: vi.fn(), findMany: vi.fn(), deleteMany: vi.fn() }));
vi.mock("@/lib/prisma", () => ({ prisma: {
  partnerApiKey: { findUnique: db.key }, partnerApiRequest: { create: db.log },
  filing: { create: db.create, findMany: db.findMany, deleteMany: db.deleteMany },
} }));
vi.mock("@/lib/rateLimit", () => ({ rateLimit: vi.fn(async () => ({ ok: true, retryAfterSec: 0 })) }));
vi.mock("next/headers", () => ({ cookies: () => ({ get: () => undefined }) }));
const save = vi.hoisted(() => ({ PATCH: vi.fn() }));
vi.mock("@/app/api/filings/[id]/route", () => save);

import { newApiKey } from "@/lib/partner/api";
import { partnerTotalPriceCents } from "@/lib/pricing";
import { GET, POST } from "./route";

const row = {
  id: "f1", partnerId: "p1", status: "DRAFT", updatedAt: new Date(1000), createdAt: new Date(1000), taxYears: [], yearData: [],
  user: { email: "c@client.test" }, tier: "standard", amountPaid: 9900,
  sessionId: "SECRET-SESSION", ownerSsnEncrypted: "SECRET-SSN", adminNotes: "SECRET-NOTE", partnerIdempotencyKey: "SECRET-IDEM",
};
const headers = { authorization: `Bearer ${newApiKey()}`, "idempotency-key": "order-1" };
const post = (body: unknown) => POST(new Request("https://x.test/api/partner/v1/filings", { method: "POST", headers, body: JSON.stringify(body) }), { params: {} });
const list = (query: string) => GET(new Request(`https://x.test/api/partner/v1/filings${query}`, { headers }), { params: {} });

describe("partner API filings", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    db.key.mockResolvedValue({ id: "k1", test: false, revokedAt: null, partner: { id: "p1", email: "desk@acme.test", active: true } });
    db.log.mockResolvedValue({});
    db.create.mockResolvedValue({ id: "f1" });
    db.findMany.mockResolvedValue([row]);
    db.deleteMany.mockResolvedValue({ count: 1 });
    save.PATCH.mockResolvedValue(Response.json({ warnings: [{ field: "llcEin", message: "Check" }] }));
  });

  it("creates a draft for the key's partner and never shows private columns", async () => {
    const res = await post({ clientEmail: "c@client.test", llcName: "A LLC" });
    expect(res.status).toBe(201);
    expect(db.create.mock.calls[0][0].data).toMatchObject({ partnerId: "p1", status: "DRAFT", partnerIdempotencyKey: "order-1" });
    expect(await save.PATCH.mock.calls[0][0].json()).toEqual({ llcName: "A LLC", email: "c@client.test" });
    const text = await res.text();
    expect(text).not.toContain("SECRET");
    expect(JSON.parse(text)).toMatchObject({ id: "f1", status: "draft", clientEmail: "c@client.test", warnings: [{ field: "llcEin" }] });
  });

  it("takes a transaction list as the whole list and refuses a misspelled field", async () => {
    const year = (rows: unknown[], more = {}) => ({ clientEmail: "c@client.test", yearData: [{ taxYear: 2025, reportableTransactions: rows, ...more }] });
    await post(year([]));
    await post(year([{ category: "contribution", amountCents: 100 }], { distributions: 7 }));
    const sent = await Promise.all(save.PATCH.mock.calls.map(async ([req]) => (await req.json()).yearData[0]));
    expect(sent[0]).toMatchObject({ contributions: 0, distributions: 0, replaceReportableTransactions: true });
    expect(sent[1]).toMatchObject({ distributions: 7, noReportableTransactions: false, replaceReportableTransactions: true });
    expect(sent[1]).not.toHaveProperty("contributions");
    const bad = await post(year([{ category: "contribution", amountCent: 100 }]));
    expect((await bad.json()).error.field).toBe("yearData.reportableTransactions.amountCent");
  });

  it("does not show the partner as the client, and prices a draft from its own years", async () => {
    db.findMany.mockResolvedValue([{ ...row, user: { email: "desk@acme.test" }, partner: { email: "Desk@acme.test" }, taxYears: [2024, 2025], amountPaid: 1 }]);
    expect((await (await list("")).json()).data[0]).toMatchObject({ clientEmail: null, priceCents: partnerTotalPriceCents("standard", 2) });
  });

  it("creates nothing for a bad email or tier", async () => {
    for (const body of [{}, { clientEmail: "desk@acme.test" }, { clientEmail: "c@client.test", email: "x@y.test" }, { clientEmail: "c@client.test", tier: "gold" }]) {
      expect((await post(body)).status).toBe(400);
    }
    expect(db.create).not.toHaveBeenCalled();
  });

  it("leaves no draft behind when the details are refused", async () => {
    save.PATCH.mockResolvedValue(Response.json({ error: "Validation failed", issues: [{ field: "status", message: "No" }] }, { status: 400 }));
    expect((await post({ clientEmail: "c@client.test", status: "PAID" })).status).toBe(400);
    expect(db.deleteMany).toHaveBeenCalledWith({ where: { id: "f1", partnerId: "p1", status: "DRAFT", userId: null } });
  });

  it("returns the first filing for a repeated Idempotency-Key", async () => {
    db.create.mockRejectedValue(new Prisma.PrismaClientKnownRequestError("dup", { code: "P2002", clientVersion: "6" }));
    const res = await post({ clientEmail: "c@client.test" });
    expect(res.status).toBe(200);
    expect(db.findMany.mock.calls[0][0].where).toEqual({ partnerId: "p1", testStatus: null, partnerIdempotencyKey: "order-1" });
    expect(save.PATCH).not.toHaveBeenCalled();
  });

  it("saves again when another call added the same new client first", async () => {
    save.PATCH.mockRejectedValueOnce(new Prisma.PrismaClientKnownRequestError("dup", { code: "P2002", clientVersion: "6" }));
    expect((await post({ clientEmail: "c@client.test" })).status).toBe(201);
    expect(save.PATCH).toHaveBeenCalledTimes(2);
    expect(db.deleteMany).not.toHaveBeenCalled();
  });

  it("asks for a retry while the first request is still saving, and finishes one that was cut off", async () => {
    db.create.mockRejectedValue(new Prisma.PrismaClientKnownRequestError("dup", { code: "P2002", clientVersion: "6" }));
    db.findMany.mockResolvedValue([{ ...row, user: null, createdAt: new Date() }]);
    expect((await post({ clientEmail: "c@client.test" })).status).toBe(409);
    expect(save.PATCH).not.toHaveBeenCalled();

    db.findMany.mockResolvedValueOnce([{ ...row, user: null }]).mockResolvedValue([row]);
    expect((await post({ clientEmail: "c@client.test" })).status).toBe(201);
    expect(save.PATCH.mock.calls[0][1]).toEqual({ params: { id: "f1" } });
    expect(db.deleteMany).not.toHaveBeenCalled();
  });

  it("pages through this partner's filings only", async () => {
    db.findMany.mockResolvedValue([row, { ...row, id: "f2" }]);
    const first = await (await list("?limit=1")).json();
    expect(first.data).toHaveLength(1);
    await list(`?cursor=${first.nextCursor}`);
    expect(db.findMany.mock.calls[1][0].where).toEqual({
      partnerId: "p1", testStatus: null, OR: [{ updatedAt: { gt: new Date(1000) } }, { updatedAt: new Date(1000), id: { gt: "f1" } }],
    });
    for (const bad of ["?limit=0", "?limit=101", "?cursor=zzz", "?updatedSince=foo"]) expect((await list(bad)).status).toBe(400);
  });
});
