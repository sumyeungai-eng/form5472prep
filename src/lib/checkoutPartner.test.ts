import { beforeEach, describe, expect, it, vi } from "vitest";

// A partner's filing is paid by the partner: the client's invite link gets 403,
// the partner's session pays with the partner email and never rebinds the user.
const m = vi.hoisted(() => ({
  filing: { id: "f1", status: "DRAFT", tier: "standard", taxYears: [2025], yearData: [], partnerId: "p1", userId: "u1" } as Record<string, unknown>,
  partnerOwns: vi.fn(),
  userUpsert: vi.fn(), filingUpdateMany: vi.fn(),
  stripeCreate: vi.fn(),
  couponRetrieve: vi.fn(), couponCreate: vi.fn(),
  retrieve: vi.fn(), expire: vi.fn(), promoDiscount: vi.fn(),
  completionIssues: vi.fn<typeof import("@/lib/completeness").filingCompletionIssues>(),
  findFiling: vi.fn(async () => ({ yearData: [] as Record<string, unknown>[] })),
}));
vi.mock("@/lib/session", async (orig) => {
  const actual = await orig<typeof import("@/lib/session")>();
  return { ...actual, getOwnedFiling: vi.fn(async () => m.filing), partnerOwnsFiling: m.partnerOwns };
});
vi.mock("@/lib/partner/auth", () => ({ getCurrentPartner: vi.fn(async () => ({ id: "p1", email: "partner@example.test" })) }));
vi.mock("@/lib/completeness", () => ({ filingCompletionIssues: m.completionIssues, requiresReasonableCause: () => false }));
vi.mock("@/lib/prisma", () => ({
  prisma: { filing: { findUnique: m.findFiling, update: vi.fn(), updateMany: m.filingUpdateMany }, user: { upsert: m.userUpsert } },
}));
vi.mock("@/lib/stripe", () => ({
  stripe: () => ({ checkout: { sessions: { create: m.stripeCreate, retrieve: m.retrieve, expire: m.expire } }, coupons: { retrieve: m.couponRetrieve, create: m.couponCreate } }),
}));
vi.mock("@/lib/stripeCheckoutBranding", () => ({
  createBrandedSession: vi.fn(async (params: unknown, options: unknown) => m.stripeCreate(params, options)),
}));

vi.mock("@/lib/pricing", async (orig) => ({
  ...await orig<typeof import("@/lib/pricing")>(), promoDiscountCents: m.promoDiscount,
}));
vi.mock("@/lib/env", () => ({ env: { appUrl: "https://example.test", adminEmail: "admin@example.test" } }));
vi.mock("@/lib/email", () => ({ sendOrderConfirmationEmail: vi.fn(), sendNewOrderAdminEmail: vi.fn() }));
vi.mock("@/lib/paidAt", () => ({ stampPaidAt: vi.fn() }));

import { partnerTotalPriceCents, totalPriceCents } from "@/lib/pricing";
import { POST } from "@/app/api/checkout/route";

const post = (body: object) =>
  POST(new Request("http://x/api/checkout", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }));

describe("checkout for a partner filing", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    Object.assign(m.filing, { userId: "u1", partnerId: "p1", tier: "standard", taxYears: [2025], stripeSessionId: null, funnelSource: null });
    m.promoDiscount.mockReturnValue(0);
    m.completionIssues.mockReturnValue([]);
    m.findFiling.mockResolvedValue({ yearData: [] });
    m.couponRetrieve.mockRejectedValue(new Error("No such coupon"));
    m.couponCreate.mockResolvedValue({});
    m.partnerOwns.mockResolvedValue({ id: "p1", name: "Pat", company: null });
    m.stripeCreate.mockResolvedValue({ id: "cs_1", url: "https://stripe.test/cs_1" });
    m.userUpsert.mockResolvedValue({ id: "u2", email: "partner@example.test" });
    m.filingUpdateMany.mockResolvedValue({ count: 1 });
  });

  it("403s without the partner session and creates no Stripe session", async () => {
    m.partnerOwns.mockResolvedValue(null);
    const res = await post({ filingId: "f1", email: "x@example.test" });
    expect(res.status).toBe(403);
    expect((await res.json()).error).toBe("Your provider completes payment for this filing.");
    expect(m.stripeCreate).not.toHaveBeenCalled();
  });

  it("bills the partner email, adds partnerId, and does not rebind an existing user", async () => {
    m.partnerOwns.mockResolvedValue({ id: "p1", name: "Pat", company: null });
    const res = await post({ filingId: "f1", email: "" });
    expect(res.status).toBe(200);
    expect(m.userUpsert).not.toHaveBeenCalled();
    expect(m.filingUpdateMany.mock.calls.some(([query]) => "userId" in query.data)).toBe(false);
    const params = m.stripeCreate.mock.calls[0][0] as { customer_email: string; metadata: Record<string, string> };
    expect(params.customer_email).toBe("partner@example.test");
    expect(params.metadata).toEqual({ filingId: "f1", userId: "u1", partnerId: "p1" });
  });

  it("binds the partner email when the filing has no user yet", async () => {
    m.filing.userId = null;
    m.partnerOwns.mockResolvedValue({ id: "p1", name: "Pat", company: null });
    expect((await post({ filingId: "f1" })).status).toBe(200);
    expect(m.userUpsert).toHaveBeenCalledWith(expect.objectContaining({ where: { email: "partner@example.test" } }));
    expect(m.filingUpdateMany).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({ id: "f1", userId: null, partnerId: "p1" }), data: { userId: "u2" },
    }));
  });
});

describe("partner checkout prices and coupons", () => {
  // This describe shares the defaults above through its own reset.
  beforeEach(() => {
    vi.clearAllMocks();
    Object.assign(m.filing, { userId: "u1", partnerId: "p1", tier: "standard", taxYears: [2025], stripeSessionId: null, funnelSource: null });
    m.partnerOwns.mockResolvedValue({ id: "p1", name: "Pat", company: null });
    m.promoDiscount.mockReturnValue(0);
    m.completionIssues.mockReturnValue([]);
    m.findFiling.mockResolvedValue({ yearData: [] });
    m.couponRetrieve.mockRejectedValue(new Error("No such coupon"));
    m.couponCreate.mockResolvedValue({});
    m.stripeCreate.mockResolvedValue({ id: "cs_1", url: "https://stripe.test/cs_1" });
    m.retrieve.mockResolvedValue({ status: "expired" });
    m.expire.mockResolvedValue({ status: "expired" });
  });

  it.each(["standard", "express"])("%s applies $50 off each year", async (tier) => {
    for (const years of [1, 2, 3]) {
      m.stripeCreate.mockClear();
      Object.assign(m.filing, { tier, taxYears: Array.from({ length: years }, (_, i) => 2025 - i) });
      expect((await post({ filingId: "f1" })).status).toBe(200);
      const [params, options] = m.stripeCreate.mock.calls[0];
      const discount = 5000 * years;
      expect(m.couponCreate).toHaveBeenLastCalledWith({ id: `f5472_partner_${discount}`, amount_off: discount, currency: "usd", duration: "once", name: "Partner pricing" });
      expect(params.discounts).toEqual([{ coupon: `f5472_partner_${discount}` }]);
      const retail = params.line_items.reduce((sum: number, item: { quantity: number; price_data: { unit_amount: number } }) => sum + item.quantity * item.price_data.unit_amount, 0);
      expect(retail - discount).toBe(partnerTotalPriceCents(tier, years));
      expect(options.idempotencyKey).toContain(`_${years}_${discount}_f5472_partner_${discount}_`);
    }
  });

  it("leaves retail checkout at retail prices even if the request claims to be a partner", async () => {
    m.filing.partnerId = null;
    expect((await post({ filingId: "f1", email: "retail@example.test", partnerId: "p1" })).status).toBe(200);
    const params = m.stripeCreate.mock.calls[0][0];
    expect(params.line_items[0].price_data.unit_amount).toBe(totalPriceCents("standard", 1));
    expect(params.discounts).toBeUndefined();
    expect(m.couponCreate).not.toHaveBeenCalled();
  });

  it("uses only a bigger promotion and its coupon identity", async () => {
    m.promoDiscount.mockReturnValue(8000);
    expect((await post({ filingId: "f1" })).status).toBe(200);
    expect(m.couponCreate).toHaveBeenCalledWith(expect.objectContaining({ id: "f5472_promo50_8000", amount_off: 8000 }));
    expect(m.stripeCreate.mock.calls[0][0].discounts).toEqual([{ coupon: "f5472_promo50_8000" }]);
    expect(m.stripeCreate.mock.calls[0][1].idempotencyKey).toContain("_8000_f5472_promo50_8000_");
  });

  it.each([3000, 5000])("uses partner pricing when a promo is %i cents", async (promo) => {
    m.promoDiscount.mockReturnValue(promo);
    await post({ filingId: "f1" });
    expect(m.stripeCreate.mock.calls[0][0].discounts).toEqual([{ coupon: "f5472_partner_5000" }]);
    expect(m.couponCreate).toHaveBeenCalledWith(expect.objectContaining({ amount_off: 5000 }));
  });

  it("retrieves an existing coupon without creating another", async () => {
    m.couponRetrieve.mockResolvedValue({ id: "f5472_partner_5000" });
    await post({ filingId: "f1" });
    expect(m.couponRetrieve).toHaveBeenCalledWith("f5472_partner_5000");
    expect(m.couponCreate).not.toHaveBeenCalled();
  });

  it.each([
    { partnerId: "p1", promo: 0, couponId: "f5472_partner_5000" },
    { partnerId: null, promo: 5000, couponId: "f5472_promo50_5000" },
  ])("opens checkout when another request creates $couponId first", async ({ partnerId, promo, couponId }) => {
    m.filing.partnerId = partnerId;
    m.promoDiscount.mockReturnValue(promo);
    m.couponCreate.mockRejectedValueOnce(Object.assign(new Error("Coupon already exists"), { code: "resource_already_exists" }));
    expect((await post({ filingId: "f1", email: "retail@example.test" })).status).toBe(200);
    expect(m.couponRetrieve).toHaveBeenCalledWith(couponId);
    expect(m.couponCreate).toHaveBeenCalledWith(expect.objectContaining({ id: couponId }));
    expect(m.stripeCreate).toHaveBeenCalledOnce();
    expect(m.stripeCreate.mock.calls[0][0].discounts).toEqual([{ coupon: couponId }]);
  });

  it("does not charge full price when coupon creation fails for another reason", async () => {
    m.couponCreate.mockRejectedValueOnce(Object.assign(new Error("Stripe unavailable"), { code: "api_error" }));
    expect((await post({ filingId: "f1" })).status).toBe(500);
    expect(m.stripeCreate).not.toHaveBeenCalled();
  });

  it.each([0, 18000])("reuses a session at the winning charge with a %i-cent promo", async (promo) => {
    m.promoDiscount.mockReturnValue(promo);
    Object.assign(m.filing, { taxYears: [2024, 2025], stripeSessionId: "cs_old" });
    m.retrieve.mockResolvedValue({ status: "open", amount_total: totalPriceCents("standard", 2) - Math.max(10000, promo), url: "https://stripe.test/old" });
    const res = await post({ filingId: "f1" });
    expect(await res.json()).toEqual({ url: "https://stripe.test/old" });
    expect(m.stripeCreate).not.toHaveBeenCalled();
    expect(m.expire).not.toHaveBeenCalled();
  });

  it("expires a session at the former retail charge", async () => {
    m.filing.stripeSessionId = "cs_old";
    m.retrieve.mockResolvedValue({ status: "open", amount_total: totalPriceCents("standard", 1), url: "https://stripe.test/old" });
    expect((await post({ filingId: "f1" })).status).toBe(200);
    expect(m.expire).toHaveBeenCalledWith("cs_old");
    expect(m.stripeCreate).toHaveBeenCalledOnce();
  });

  it("still sends a deliberately bad-data partner order to Stripe", async () => {
    const { filingCompletionIssues } = await vi.importActual<typeof import("@/lib/completeness")>("@/lib/completeness");
    m.completionIssues.mockImplementationOnce(filingCompletionIssues);
    Object.assign(m.filing, {
      llcCountryBusiness: "USA", llcName: "Example LLC", llcEin: "12-3456789", llcAddress: "123 Main Street",
      llcCity: "Cheyenne", llcState: "WY", llcZip: "82001", llcCountry: "USA",
      llcDateIncorporated: new Date("2023-01-01"), llcBusinessActivity: "Software", llcBusinessCode: "541512",
      ownerName: "Jose Muller", ownerAddress: "123 Main Street", ownerCountryCitizenship: "Germany",
      ownerCountryTaxResidence: "Germany", ownerCountryBusiness: "Germany", ownerFtin: "12 34 567 890 123",
      ownerItin: "", ownerReferenceId: "JOSE123", isFinalReturn: false, dissolvedAt: null,
      reasonableCauseNarrative: "I did not know about the filing requirement.",
      extensionFiled: "no", extensionTransmittedAt: null, llcFormationState: null,
    });
    m.findFiling.mockResolvedValue({ yearData: [{
      taxYear: 2025, rcsWhyMissed: "I did not know about the filing requirement.", rcsNoIrsNoticeConfirmed: true,
      reportableTransactions: [{ description: "王小明 transfer", amountInput: "abc", amountCents: null, date: "" }],
    }] });
    expect((await post({ filingId: "f1" })).status).toBe(200);
    expect(m.stripeCreate).toHaveBeenCalledOnce();
    expect(m.stripeCreate.mock.calls[0][0].discounts).toEqual([{ coupon: "f5472_partner_5000" }]);
  });

  it("keeps the admin test tier on its Stripe bypass", async () => {
    Object.assign(m.filing, { tier: "test", taxYears: [2023, 2024, 2025] });
    expect((await post({ filingId: "f1" })).status).toBe(200);
    expect(m.stripeCreate).not.toHaveBeenCalled();
    expect(m.couponRetrieve).not.toHaveBeenCalled();
    expect(m.couponCreate).not.toHaveBeenCalled();
  });
});
