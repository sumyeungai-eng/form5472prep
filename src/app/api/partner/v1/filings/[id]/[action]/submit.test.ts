import { beforeEach, describe, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({ key: vi.fn(), find: vi.fn(), pay: vi.fn(), limit: vi.fn() }));
vi.mock("@/lib/prisma", () => ({ prisma: {
  partnerApiKey: { findUnique: m.key }, partnerApiRequest: { create: async () => ({}) },
  filing: { findMany: m.find },
} }));
vi.mock("@/lib/rateLimit", () => ({ rateLimit: m.limit }));
vi.mock("next/headers", () => ({ cookies: () => ({ get: () => undefined }) }));
vi.mock("@/lib/partner/card", () => ({ payWithSavedCard: m.pay }));

import { ApiProblem, newApiKey } from "@/lib/partner/api";
import { POST } from "./route";

const draft = {
  id: "f1", partnerId: "p1", status: "DRAFT", updatedAt: new Date(1000), createdAt: new Date(1000), taxYears: [2025], yearData: [],
  user: { email: "c@client.test" }, partner: { email: "desk@acme.test" }, tier: "standard", amountPaid: 0,
};
const submit = (body: unknown = { priceCents: 9900 }) => POST(new Request("https://x.test/api/partner/v1/filings/f1/submit", {
  method: "POST", headers: { authorization: `Bearer ${newApiKey()}` }, body: JSON.stringify(body),
}), { params: { id: "f1", action: "submit" } });

describe("POST /filings/:id/submit", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    m.key.mockResolvedValue({ id: "k1", test: false, revokedAt: null, partner: { id: "p1", email: "desk@acme.test", active: true } });
    m.limit.mockResolvedValue({ ok: true, retryAfterSec: 0 });
    m.find.mockResolvedValue([draft]);
  });

  it("pays with the confirmed price and returns the paid filing", async () => {
    m.pay.mockImplementation(async () => { m.find.mockResolvedValue([{ ...draft, status: "PAID", amountPaid: 9900 }]); });
    const res = await submit();
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ id: "f1", status: "in_review", priceCents: 9900 });
    expect(m.pay.mock.calls[0][2]).toBe(9900);
  });

  it("never pays again for a paid filing", async () => {
    m.find.mockResolvedValue([{ ...draft, status: "PAID", amountPaid: 9900 }]);
    expect((await submit()).status).toBe(200);
    expect(m.pay).not.toHaveBeenCalled();
  });

  it("answers 404 for another partner's filing, 402 for a refused card and 429 after too many tries", async () => {
    m.pay.mockRejectedValue(new ApiProblem(402, "Your card was declined."));
    const refused = await submit();
    expect(refused.status).toBe(402);
    expect((await refused.json()).error.code).toBe("payment_failed");
    m.limit.mockImplementation(async (name: string) => ({ ok: name !== "partner-submit", retryAfterSec: 1 }));
    expect((await submit()).status).toBe(429);
    m.find.mockResolvedValue([]);
    expect((await submit()).status).toBe(404);
    expect(m.pay).toHaveBeenCalledTimes(1);
  });
});
