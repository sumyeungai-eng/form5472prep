import { beforeEach, describe, expect, it, vi } from "vitest";
import { FILING_TASKS } from "@/lib/outbox/tasks";
import { maxDuration, POST } from "./route";

const m = vi.hoisted(() => ({
  owned: vi.fn(), partnerOwns: vi.fn(), findUnique: vi.fn(), findUniqueOrThrow: vi.fn(),
  update: vi.fn(), updateMany: vi.fn(), enqueue: vi.fn(), upsert: vi.fn(), transaction: vi.fn(),
  stripe: vi.fn(), stripeCreate: vi.fn(), drain: vi.fn(), warnings: vi.fn(),
}));
vi.mock("@/lib/session", () => ({ getOwnedFiling: m.owned, partnerOwnsFiling: m.partnerOwns }));
vi.mock("@/lib/partner/auth", () => ({ getCurrentPartner: vi.fn(async () => ({ id: "p1", email: "partner@example.com" })) }));
vi.mock("@/lib/prisma", () => ({
  prisma: {
    filing: { findUnique: m.findUnique, findUniqueOrThrow: m.findUniqueOrThrow, update: m.update, updateMany: m.updateMany },
    user: { upsert: m.upsert }, outboxTask: { createManyAndReturn: m.enqueue }, $transaction: m.transaction,
  },
}));
vi.mock("@/lib/outbox/drain", () => ({ drainPaymentOutbox: m.drain }));
vi.mock("@/lib/stripe", () => ({ stripe: m.stripe }));
vi.mock("@/lib/stripeCheckoutBranding", () => ({
  createBrandedSession: vi.fn(async (params, options, create) => create(params, options)),
}));
vi.mock("@/lib/env", () => ({ env: { appUrl: "https://example.test" } }));
vi.mock("@/lib/completeness", () => ({ filingCompletionIssues: m.warnings, requiresReasonableCause: () => true }));

const draft = {
  id: "f1", status: "DRAFT", partnerId: null, userId: "u1", user: { email: "buyer@example.com" },
  stripeSessionId: "cs_stale", stripePaymentId: null, tier: "standard", taxYears: [2025],
  prepaidPaymentRef: "pi_extra", prepaidAmountCents: 9900, prepaidTaxYear: 2025, prepaidLivemode: true, prepaidSourceFilingId: "source1",
  funnelSource: "extra_payment", isDiirsp: false, chargingAt: null,
};
let stored: Record<string, unknown>;
const post = (body: Record<string, unknown> = {}) => POST(new Request("https://example.test/api/checkout", {
  method: "POST", headers: { "Content-Type": "application/json" },
  body: JSON.stringify({ filingId: "f1", email: "wrong email", ...body }),
}));

beforeEach(() => {
  vi.resetAllMocks();
  stored = { ...draft };
  m.owned.mockImplementation(async () => ({ ...stored }));
  const db = {
    filing: { findUnique: m.findUnique, findUniqueOrThrow: m.findUniqueOrThrow, updateMany: m.updateMany },
    outboxTask: { createManyAndReturn: m.enqueue },
  };
  m.transaction.mockImplementation((work) => work(db));
  m.findUnique.mockImplementation(async ({ select }) => select?.yearData ? { yearData: [] } : { ...stored });
  m.findUniqueOrThrow.mockImplementation(async () => ({ ...stored }));
  m.update.mockImplementation(async ({ data }) => Object.assign(stored, data));
  m.updateMany.mockImplementation(async ({ where, data }) => {
    if (["status", "stripePaymentId", "userId", "chargingAt"].some((key) => key in where && stored[key] !== where[key])) return { count: 0 };
    Object.assign(stored, data);
    return { count: 1 };
  });
  m.enqueue.mockImplementation(async ({ data }) => data);
  m.drain.mockResolvedValue(undefined);
  m.warnings.mockReturnValue([]);
  m.stripe.mockReturnValue({ checkout: { sessions: { create: m.stripeCreate } } });
  m.stripeCreate.mockResolvedValue({ id: "cs_new", url: "https://stripe.test/checkout" });
});

describe("prepaid checkout", () => {
  it("allows 60 seconds for the inline payment pipeline", () => {
    expect(maxDuration).toBe(60);
  });
  it("submits a bad-data prepaid draft without Stripe, then returns success on retry", async () => {
    m.warnings.mockReturnValue(["Check the tax details"]);
    const response = await post();
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ url: "https://example.test/filings/f1?paid=1", warnings: ["Check the tax details"] });
    expect(stored).toMatchObject({ status: "PAID", stripePaymentId: "pi_extra", amountPaid: 9900, paidAt: expect.any(Date), faxService: true, isDiirsp: true });
    expect(m.enqueue.mock.calls[0][0].data.map(({ kind }: { kind: string }) => kind)).toEqual(FILING_TASKS);
    expect(m.drain).toHaveBeenCalledWith("pi_extra", expect.any(Number));
    expect((await post()).status).toBe(200);
    expect(m.enqueue).toHaveBeenCalledOnce();
    expect(m.stripe).not.toHaveBeenCalled();
  });

  it("claims once when two checkout submits race and restores visibility", async () => {
    Object.assign(stored, { adminHidden: true, partnerHidden: true, supersededAt: new Date(), supersededById: "another" });
    const results = await Promise.all([post(), post()]);
    expect(results.map((res) => res.status)).toEqual([200, 200]);
    const claims = await Promise.all(m.updateMany.mock.results.map(({ value }) => value));
    expect(claims.filter(({ count }) => count === 1)).toHaveLength(1);
    expect(m.enqueue).toHaveBeenCalledOnce();
    expect(m.enqueue.mock.calls[0][0].data.map(({ kind }: { kind: string }) => kind)).toEqual(FILING_TASKS);
    expect(stored).toMatchObject({ status: "PAID", adminHidden: false, partnerHidden: false, supersededAt: null, supersededById: null });
    expect(m.stripe).not.toHaveBeenCalled();
  });

  it.each([null, "pi_changed"])("asks customers to reload if prepaid changes during the claim to %s", async (ref) => {
    m.transaction.mockImplementationOnce((work) => {
      stored.prepaidPaymentRef = ref;
      return work({ filing: { findUnique: m.findUnique, updateMany: m.updateMany } });
    });
    const res = await post();
    expect(res.status).toBe(409);
    expect(await res.json()).toEqual({ error: "This return changed — please reload." });
    expect(m.stripe).not.toHaveBeenCalled();
    expect(m.enqueue).not.toHaveBeenCalled();
  });

  it("does not charge Stripe if prepaid was revoked before the request started", async () => {
    stored.prepaidPaymentRef = null;
    const res = await post({ renderedPrepaidRef: "pi_extra" });
    expect(res.status).toBe(409);
    expect(await res.json()).toEqual({ error: "This return changed — please reload." });
    expect(m.update).not.toHaveBeenCalled();
    expect(m.stripe).not.toHaveBeenCalled();
    expect(m.enqueue).not.toHaveBeenCalled();
  });

  it("requires a reload if the wizard rendered an ordinary checkout for a now-prepaid draft", async () => {
    const res = await post({ renderedPrepaidRef: null });
    expect(res.status).toBe(409);
    expect(m.enqueue).not.toHaveBeenCalled();
    expect(m.stripe).not.toHaveBeenCalled();
  });

  it("does not charge Stripe if prepaid is revoked before the checkout refetch", async () => {
    m.owned.mockResolvedValueOnce({ ...draft }).mockResolvedValueOnce({ ...draft, prepaidPaymentRef: null });
    const res = await post();
    expect(res.status).toBe(409);
    expect(await res.json()).toEqual({ error: "This return changed — please reload." });
    expect(m.stripe).not.toHaveBeenCalled();
  });

  it("warns staff about changed tax years without blocking submission", async () => {
    stored.taxYears = [2024, 2025];
    expect((await post()).status).toBe(200);
    expect(m.enqueue.mock.calls[0][0].data).toContainEqual(expect.objectContaining({
      kind: "admin.alert", payload: { code: "prepaid_year_mismatch" },
    }));
    expect(m.stripe).not.toHaveBeenCalled();
  });

  it("succeeds even if inline draining fails", async () => {
    m.drain.mockRejectedValue(new Error("network"));
    expect((await post()).status).toBe(200);
    expect(stored.status).toBe("PAID");
    expect(m.stripe).not.toHaveBeenCalled();
  });

  it("rejects prepaid partner filings, even when the partner owns it", async () => {
    stored.partnerId = "p1";
    m.partnerOwns.mockResolvedValue(true);
    expect((await post()).status).toBe(403);
    expect(m.enqueue).not.toHaveBeenCalled();
    expect(m.stripe).not.toHaveBeenCalled();
  });

  it("holds a paid pre-order without writing anything or calling Stripe", async () => {
    Object.assign(stored, { taxYears: [2026], prepaidTaxYear: 2026, prepaidSourceFilingId: null });
    const res = await post();
    expect(res.status).toBe(409);
    expect((await res.json()).error).toMatch(/^Your 2026 pre-order is paid\. We'll email you in January/);
    for (const write of [m.update, m.updateMany, m.enqueue, m.stripe]) expect(write).not.toHaveBeenCalled();
  });

  it("gives the same answer if the year changes to a held one just before the claim", async () => {
    m.owned.mockImplementation(async () => {
      const seen = { ...stored };
      stored.taxYears = [2026];
      return seen;
    });
    const res = await post();
    expect(res.status).toBe(409);
    expect((await res.json()).error).toContain("Your 2026 pre-order is paid");
    expect(m.enqueue).not.toHaveBeenCalled();
  });

  it.each([
    ["a pre-order", { taxYears: [2026] }, true],
    ["mixed years", { taxYears: [2025, 2026] }, false],
    ["a final short year", { taxYears: [2026], isFinalReturn: true, dissolvedAt: new Date("2026-06-01") }, false],
  ])("words the Stripe page for %s and never blocks payment", async (_label, change, preorder) => {
    Object.assign(stored, { stripeSessionId: null, prepaidPaymentRef: null, prepaidSourceFilingId: null, funnelSource: null }, change);
    m.warnings.mockReturnValue(["Check the tax details"]);
    expect((await post()).status).toBe(200);
    const [params, options] = m.stripeCreate.mock.calls[0];
    const { unit_amount, product_data } = params.line_items[0].price_data;
    if (preorder) expect(unit_amount).toBe(14900);
    expect(product_data.name.includes("pre-order")).toBe(preorder);
    expect(product_data.description.includes("We'll email you in January")).toBe(preorder);
    expect(params.metadata.preorder).toBe(preorder ? "1" : undefined);
    expect(options.idempotencyKey.endsWith("_preorder")).toBe(preorder);
  });

  it("uses a new idempotency key after a revoked pre-order", async () => {
    Object.assign(stored, { stripeSessionId: null, prepaidPaymentRef: null, prepaidSourceFilingId: null, funnelSource: null, taxYears: [2026] });
    await post();
    Object.assign(stored, { stripeSessionId: null, prepaidAt: new Date("2026-12-22") });
    await post();
    const [first, second] = m.stripeCreate.mock.calls.map(([, options]) => options.idempotencyKey);
    expect(second).not.toBe(first);
  });

  it("keeps the normal retail Stripe checkout and pricing", async () => {
    Object.assign(stored, { stripeSessionId: null, prepaidPaymentRef: null, prepaidSourceFilingId: null, funnelSource: null });
    m.warnings.mockReturnValue(["Check the tax details"]);
    const response = await post();
    expect(await response.json()).toEqual({ url: "https://stripe.test/checkout", warnings: ["Check the tax details"] });
    expect(m.stripeCreate).toHaveBeenCalledWith(expect.objectContaining({
      line_items: [expect.objectContaining({ price_data: expect.objectContaining({ unit_amount: 14900 }) })],
      metadata: { filingId: "f1", userId: "u1" },
    }), expect.anything());
    expect(m.enqueue).not.toHaveBeenCalled();
    expect(stored.status).toBe("DRAFT");
  });

  it("opens no payment page for a partner's year that can't be prepared yet", async () => {
    Object.assign(stored, {
      partnerId: "p1", stripeSessionId: null, prepaidPaymentRef: null, prepaidSourceFilingId: null, funnelSource: null, taxYears: [2100],
    });
    m.partnerOwns.mockResolvedValue(true);
    const response = await post();
    expect(response.status).toBe(409);
    expect((await response.json()).error).toContain("Tax year 2100 can't be paid for yet.");
    expect(m.stripeCreate).not.toHaveBeenCalled();
    expect(stored.status).toBe("DRAFT");
  });

  it("never opens a payment page while the partner's saved card is being charged", async () => {
    const retail = { stripeSessionId: null, prepaidPaymentRef: null, prepaidSourceFilingId: null, funnelSource: null };
    Object.assign(stored, retail, { chargingAt: new Date() });
    expect((await post()).status).toBe(409);
    expect(m.stripeCreate).not.toHaveBeenCalled();

    // The charge starts while Stripe is opening the page: its claim stays and the page is not handed out.
    Object.assign(stored, retail, { chargingAt: null });
    m.stripeCreate.mockImplementation(async () => {
      Object.assign(stored, { chargingAt: new Date(), stripeSessionId: "api_1" });
      return { id: "cs_new", url: "https://stripe.test/checkout" };
    });
    const response = await post();
    expect(response.status).toBe(409);
    expect(await response.json()).not.toHaveProperty("url");
    expect(stored.stripeSessionId).toBe("api_1");
  });
});
