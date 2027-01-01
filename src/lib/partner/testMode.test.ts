import { beforeEach, describe, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({ key: vi.fn(), create: vi.fn(), row: {} as Record<string, unknown>, updateMany: vi.fn(), findMany: vi.fn(), save: vi.fn(), pay: vi.fn(), link: vi.fn() }));
vi.mock("@/lib/prisma", () => ({ prisma: {
  partnerApiKey: { findUnique: m.key }, partnerApiRequest: { create: async () => ({}) },
  filing: { create: m.create, findMany: m.findMany, updateMany: m.updateMany },
} }));
vi.mock("@/lib/rateLimit", () => ({ rateLimit: vi.fn(async () => ({ ok: true, retryAfterSec: 0 })) }));
vi.mock("next/headers", () => ({ cookies: () => ({ get: () => undefined }) }));
vi.mock("@/app/api/filings/[id]/route", () => ({ PATCH: m.save }));
vi.mock("@/app/api/partner/filings/[id]/sign-link/route", () => ({ POST: m.link }));
vi.mock("@/app/api/partner/filings/[id]/client-link/route", () => ({ POST: m.link }));
vi.mock("@/lib/partner/card", async (original) => ({ ...(await original<object>()), payWithSavedCard: m.pay }));

import { POST as create } from "@/app/api/partner/v1/filings/route";
import { PATCH } from "@/app/api/partner/v1/filings/[id]/route";
import { POST as act } from "@/app/api/partner/v1/filings/[id]/[action]/route";
import { GET as download } from "@/app/api/partner/v1/filings/[id]/documents/[document]/route";
import { ATTESTATION_VERSION } from "./attestationText";
import { newApiKey } from "./api";

const authorization = `Bearer ${newApiKey(true)}`;
const req = (body?: unknown, method = "POST") => new Request("https://x.test/api/partner/v1/filings", {
  method, headers: { authorization, "idempotency-key": "order-1" }, body: body === undefined ? undefined : JSON.stringify(body) });
const action = (name: string, body?: unknown) => act(req(body), { params: { id: "f1", action: name } });

describe("a test key", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    m.key.mockResolvedValue({ id: "k1", test: true, revokedAt: null, partner: { id: "p1", email: "desk@acme.test", active: true } });
    m.row = {
      id: "f1", partnerId: "p1", status: "DRAFT", testStatus: "draft", tier: "standard", taxYears: [2025], yearData: [], amountPaid: 0,
      user: { email: "c@client.test.test.invalid" }, partner: { email: "desk@acme.test" }, createdAt: new Date(0), updatedAt: new Date(0),
    };
    m.create.mockResolvedValue({ id: "f1" });
    m.save.mockResolvedValue(Response.json({}));
    m.findMany.mockImplementation(async () => [{ ...m.row }]);
    m.updateMany.mockImplementation(async ({ data }) => { Object.assign(m.row, data); return { count: 1 }; });
  });

  it("makes a hidden draft whose client can't be reached by email", async () => {
    const res = await create(req({ clientEmail: "c@client.test" }), { params: {} });
    expect(res.status).toBe(201);
    expect(m.create.mock.calls[0][0].data).toMatchObject({
      status: "DRAFT", testStatus: "draft", partnerHidden: true, adminHidden: true, partnerIdempotencyKey: " test:order-1" });
    expect((await m.save.mock.calls[0][0].json()).email).toBe("c@client.test.test.invalid");
    expect(await res.json()).toMatchObject({ test: true, status: "draft", clientEmail: "c@client.test" });
  });

  it("walks a filing to confirmed without paying, signing or leaving DRAFT", async () => {
    expect((await action("test-advance")).status).toBe(409);
    expect((await action("submit", { priceCents: 1 })).status).toBe(409);
    expect(await (await action("submit", { priceCents: 9900 })).json()).toMatchObject({ status: "in_review", priceCents: 9900 });
    expect((await PATCH(req({ llcName: "B" }, "PATCH"), { params: { id: "f1" } })).status).toBe(409);
    expect((await action("client-link", {})).status).toBe(409);
    expect((await action("sign-link", { attestation: ATTESTATION_VERSION })).status).toBe(409);
    expect(await (await action("owner-ssn", { ssn: "123-45-6789" })).json()).toEqual({ ownerSsnLast4: "6789" });
    expect((await action("owner-ssn", { ssn: "000-45-6789" })).status).toBe(400);
    expect((await (await action("test-advance")).json()).status).toBe("ready_to_sign");
    expect((await (await action("sign-link", { attestation: ATTESTATION_VERSION })).json()).url).toContain("/partner/api#test-mode");
    const pdf = () => download(new Request("https://x.test", { headers: { authorization } }), { params: { id: "f1", document: "faxed-pdf" } });
    expect((await pdf()).status).toBe(404);
    for (const status of ["signed", "faxed", "confirmed"]) expect((await (await action("test-advance")).json()).status).toBe(status);
    expect((await action("test-advance")).status).toBe(409);
    expect((await pdf()).headers.get("content-type")).toBe("application/pdf");
    expect(m.row.status).toBe("DRAFT");
    for (const [args] of m.updateMany.mock.calls) expect(Object.keys(args.data)).toEqual(["testStatus"]);
    expect(m.pay).not.toHaveBeenCalled();
    expect(m.link).not.toHaveBeenCalled();
  });

  it("refuses a year that can't be prepared yet, as a live key does", async () => {
    m.row.taxYears = [2100];
    const res = await action("submit", { priceCents: 9900 });
    expect(res.status).toBe(409);
    expect(JSON.stringify(await res.json())).toContain("taxYears");
    expect(m.row.testStatus).toBe("draft");
  });

  it("sees only test filings, and a live key only live ones", async () => {
    await action("submit", { priceCents: 1 });
    expect(m.findMany.mock.calls[0][0].where).toEqual({ id: "f1", partnerId: "p1", testStatus: { not: null } });
    m.key.mockResolvedValue({ id: "k1", test: false, revokedAt: null, partner: { id: "p1", email: "desk@acme.test", active: true } });
    expect((await action("test-advance")).status).toBe(404);
  });
});
