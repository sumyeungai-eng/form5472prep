import { beforeEach, describe, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({
  key: vi.fn(), find: vi.fn(), update: vi.fn(), clientLink: vi.fn(), signLink: vi.fn(), finish: vi.fn(),
}));
vi.mock("@/lib/prisma", () => ({ prisma: {
  partnerApiKey: { findUnique: m.key },
  partnerApiRequest: { create: async () => ({}) },
  filing: { findMany: m.find, updateMany: m.update },
} }));
vi.mock("@/lib/rateLimit", () => ({ rateLimit: async () => ({ ok: true }) }));
vi.mock("next/headers", () => ({ cookies: () => ({ get: () => undefined }) }));
vi.mock("@/app/api/partner/filings/[id]/client-link/route", () => ({ POST: m.clientLink }));
vi.mock("@/app/api/partner/filings/[id]/sign-link/route", () => ({ POST: m.signLink }));
vi.mock("@/lib/partner/webhook", async (original) => ({
  ...await original<typeof import("@/lib/partner/webhook")>(),
  recordClientFinished: m.finish,
}));

import { newApiKey } from "@/lib/partner/api";
import { POST } from "./route";

const partner = { id: "p1", email: "desk@firm.test", active: true };
const draft = {
  id: "f1", partnerId: partner.id, status: "DRAFT", testStatus: null, clientFinishedAt: null,
  taxYears: [2025], yearData: [], tier: "standard", user: { email: "c@client.test" }, partner,
};
const returnUrl = "https://firm.example.com/orders#/done";

function call(action: string, body?: unknown, test = false) {
  m.key.mockResolvedValue({ id: "k1", test, revokedAt: null, partner });
  return POST(new Request(`https://x.test/api/partner/v1/filings/f1/${action}`, {
    method: "POST", headers: { authorization: `Bearer ${newApiKey(test)}` },
    body: body === undefined ? undefined : JSON.stringify(body),
  }), { params: { id: "f1", action } });
}

beforeEach(() => {
  vi.resetAllMocks();
  m.find.mockResolvedValue([draft]);
  m.update.mockResolvedValue({ count: 1 });
  m.clientLink.mockImplementation(async () => Response.json({ url: "https://portal.example.com/invite" }));
});

describe("client-link returnUrl", () => {
  it.each([false, true])("saves the fragment with live or test keys (test=%s)", async (test) => {
    if (test) m.find.mockResolvedValue([{ ...draft, testStatus: "draft" }]);
    expect((await call("client-link", { returnUrl }, test)).status).toBe(200);
    expect(m.update).toHaveBeenCalledWith({
      where: { id: "f1", partnerId: "p1", status: "DRAFT", testStatus: test ? "draft" : null, chargingAt: null },
      data: { clientReturnUrl: returnUrl },
    });
    if (test) expect(m.clientLink).not.toHaveBeenCalled();
    else expect(m.clientLink.mock.invocationCallOrder[0]).toBeLessThan(m.update.mock.invocationCallOrder[0]);
  });

  it.each([false, true])("keeps an omitted address and clears null (test=%s)", async (test) => {
    if (test) m.find.mockResolvedValue([{ ...draft, testStatus: "draft" }]);
    expect((await call("client-link", {}, test)).status).toBe(200);
    expect(m.update).not.toHaveBeenCalled();
    expect((await call("client-link", { returnUrl: null }, test)).status).toBe(200);
    expect(m.update).toHaveBeenCalledWith(expect.objectContaining({ data: { clientReturnUrl: null } }));
  });

  it.each([
    "http://firm.example.com/", "https://192.0.2.1/", "https://[::1]/", "https://name:password@firm.example.com/",
    "https://firm.example.com:8443/", "javascript:alert(1)", `https://firm.example.com/${"a".repeat(500)}`, 5,
  ])("rejects %s before looking up the filing or making a link", async (bad) => {
    const res = await call("client-link", { returnUrl: bad });
    expect(res.status).toBe(400);
    expect(await res.json()).toMatchObject({ error: { field: "returnUrl" } });
    expect(m.find).not.toHaveBeenCalled();
    expect(m.clientLink).not.toHaveBeenCalled();
    expect(m.update).not.toHaveBeenCalled();
  });

  it("saves nothing when making the link fails", async () => {
    m.clientLink.mockResolvedValue(Response.json({ error: "This filing changed." }, { status: 409 }));
    expect((await call("client-link", { returnUrl })).status).toBe(409);
    expect(m.update).not.toHaveBeenCalled();
  });

  it("also validates the address for test keys", async () => {
    const res = await call("client-link", { returnUrl: "http://firm.example.com/" }, true);
    expect(res.status).toBe(400);
    expect(await res.json()).toMatchObject({ error: { field: "returnUrl" } });
    expect(m.update).not.toHaveBeenCalled();
  });

  it("rejects returnUrl for sign-link", async () => {
    const res = await call("sign-link", { returnUrl: null });
    expect(res.status).toBe(400);
    expect(await res.json()).toMatchObject({ error: { field: "returnUrl", message: expect.stringContaining("client-link only") } });
    expect(m.signLink).not.toHaveBeenCalled();
    expect(m.update).not.toHaveBeenCalled();
  });
});

describe("test-client-finished", () => {
  it("is missing for a live key", async () => {
    expect((await call("test-client-finished")).status).toBe(404);
    expect(m.find).not.toHaveBeenCalled();
    expect(m.finish).not.toHaveBeenCalled();
  });

  it("returns the test filing with its finish timestamp", async () => {
    const testDraft = { ...draft, testStatus: "draft" };
    const clientFinishedAt = new Date("2026-12-30T12:00:00Z");
    m.find.mockResolvedValueOnce([testDraft]).mockResolvedValueOnce([{ ...testDraft, clientFinishedAt }]);
    m.finish.mockResolvedValue(true);
    const res = await call("test-client-finished", undefined, true);
    expect(res.status).toBe(200);
    expect(m.finish).toHaveBeenCalledWith("f1", "p1", "draft");
    expect(await res.json()).toMatchObject({ id: "f1", test: true, status: "draft", clientFinishedAt: clientFinishedAt.toISOString() });
  });

  it("returns 409 after the test draft moves on", async () => {
    m.find.mockResolvedValue([{ ...draft, testStatus: "in_review" }]);
    expect((await call("test-client-finished", undefined, true)).status).toBe(409);
    expect(m.finish).not.toHaveBeenCalled();
  });
});
