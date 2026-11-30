import { beforeEach, describe, expect, it, vi } from "vitest";
const mock = vi.hoisted(() => ({
  event: vi.fn(), telegram: vi.fn(), adminTelegram: vi.fn(), applications: vi.fn(),
  email: vi.fn(), confirmation: vi.fn(), magicLink: vi.fn(), newOrder: vi.fn(), supersede: vi.fn(),
  promoDiscount: vi.fn(),
  filing: { updateMany: vi.fn(), findUnique: vi.fn(), update: vi.fn() },
  einApplication: { updateMany: vi.fn() }, itinApplication: { updateMany: vi.fn() },
  extensionApplication: { updateMany: vi.fn() },
}));
vi.mock("@/lib/stripe", () => ({ stripe: () => ({ webhooks: { constructEvent: mock.event } }) }));
vi.mock("@/lib/env", () => ({ env: { stripe: { webhookSecret: "test" }, appUrl: "https://example.test", adminEmail: "admin@example.test" } }));
vi.mock("@/lib/prisma", () => ({ prisma: mock }));
vi.mock("@/lib/telegram", () => ({ notifyPaidOrderTelegram: mock.telegram, sendAdminTelegram: mock.adminTelegram }));
vi.mock("@/lib/applicationNotifications", () => ({ notifyApplicationPaid: mock.applications }));
vi.mock("@/lib/pdf/generatePackage", () => ({ generatePackage: vi.fn() }));
vi.mock("@/lib/storage", () => ({ putPdf: vi.fn() }));
vi.mock("@/lib/email", () => ({ sendEmail: mock.email, sendMagicLinkEmail: mock.magicLink, sendOrderConfirmationEmail: mock.confirmation, sendNewOrderAdminEmail: mock.newOrder }));
vi.mock("@/lib/magicLink", () => ({ makeMagicLink: () => "https://example.test/auth/token" }));
vi.mock("@/lib/partnerBrand", () => ({ brandForFiling: vi.fn(async () => null) }));
vi.mock("@/lib/supersedeDrafts", () => ({ supersedeDraftsFor: mock.supersede }));
vi.mock("@/lib/pricing", async (orig) => ({
  ...await orig<typeof import("@/lib/pricing")>(), promoDiscountCents: mock.promoDiscount,
}));
vi.mock("@/lib/apns", () => ({ apnsConfigured: () => false, sendAdminPush: vi.fn() }));
import { POST } from "./route";
const req = () => new Request("https://example.com/api/stripe-webhook", { method: "POST", headers: { "stripe-signature": "sig" }, body: "{}" });
function event(metadata: Record<string, string>, extra = {}, type = "checkout.session.completed") {
  mock.event.mockReturnValue({ type, data: { object: { id: "cs_1", payment_intent: "pi_1", payment_status: "paid", amount_total: 14900, metadata, ...extra } } });
}
beforeEach(() => {
  vi.resetAllMocks();
  mock.telegram.mockResolvedValue(true);
  mock.adminTelegram.mockResolvedValue(true);
  mock.promoDiscount.mockReturnValue(0);
  mock.einApplication.updateMany.mockResolvedValue({ count: 1 });
  mock.itinApplication.updateMany.mockResolvedValue({ count: 1 });
  mock.extensionApplication.updateMany.mockResolvedValue({ count: 1 });
  mock.filing.updateMany.mockResolvedValue({ count: 0 });
});

describe("partner overpayment", () => {
  function paidFiling(partnerId: string | null = "p1") {
    const filing = {
      id: "filing1", stripeSessionId: "cs_1", tier: "standard", taxYears: [2024, 2025],
      partnerId, amountPaid: 14800, funnelSource: null, isFinalReturn: false,
      llcName: "Customer supplied company", user: { id: "u1", email: "customer@example.test", locale: "en" },
      marketingConsent: false,
    };
    mock.filing.updateMany.mockResolvedValue({ count: 1 });
    mock.filing.findUnique.mockResolvedValue(filing);
    event({ filingId: "filing1" }, { amount_total: 24800, currency: "usd" });
    return filing;
  }

  it("fulfils an overpaid partner order and alerts only staff with the $100 difference", async () => {
    paidFiling();
    expect((await POST(req())).status).toBe(200);
    expect(mock.filing.update).toHaveBeenCalledWith({ where: { id: "filing1" }, data: { amountPaid: 24800 } });
    expect(mock.supersede).toHaveBeenCalledWith("filing1");
    expect(mock.confirmation).toHaveBeenCalledWith(expect.objectContaining({ filingId: "filing1", amountPaidCents: 24800 }));
    expect(mock.magicLink).toHaveBeenCalledOnce();
    expect(mock.newOrder).toHaveBeenCalledOnce();
    expect(mock.email).toHaveBeenCalledOnce();
    const alert = mock.email.mock.calls[0][0];
    expect(alert).toMatchObject({
      to: "admin@example.test", subject: "Partner overpaid $100.00 — refund the difference in Stripe",
      log: { kind: "admin_partner_overpayment", filingId: "filing1" },
    });
    expect(alert.log.kind).toMatch(/^admin_/);
    expect(alert.text).toBe("Partner overpaid $100.00 — refund the difference in Stripe\nRef: filing1\nhttps://example.test/admin/filings/filing1");
    expect(alert.html).toContain("https://example.test/admin/filings/filing1");
    expect(mock.adminTelegram).toHaveBeenCalledWith(alert.text.split("\n"));
    expect(JSON.stringify([alert, mock.adminTelegram.mock.calls])).not.toMatch(/Customer supplied company|customer@example.test/);
  });

  it.each([14800, 14799])("does not flag a partner payment of %i cents", async (amount_total) => {
    paidFiling();
    event({ filingId: "filing1" }, { amount_total });
    expect((await POST(req())).status).toBe(200);
    expect(mock.email).not.toHaveBeenCalled();
    expect(mock.adminTelegram).not.toHaveBeenCalled();
    expect(mock.confirmation).toHaveBeenCalledOnce();
  });

  it("does not flag a retail payment", async () => {
    paidFiling(null);
    expect((await POST(req())).status).toBe(200);
    expect(mock.email).not.toHaveBeenCalled();
    expect(mock.adminTelegram).not.toHaveBeenCalled();
  });

  it.each([
    { promo: 5000, paid: 14800, difference: null },
    { promo: 10000, paid: 14800, difference: null },
    { promo: 18000, paid: 14800, difference: "$80.00" },
    { promo: 18000, paid: 6800, difference: null },
  ])("uses the winning discount for a $promo-cent promo and $paid-cent payment", async ({ promo, paid, difference }) => {
    const filing = paidFiling();
    mock.filing.findUnique.mockResolvedValue({ ...filing, funnelSource: "active-promo" });
    mock.promoDiscount.mockReturnValue(promo);
    event({ filingId: "filing1" }, { amount_total: paid });
    expect((await POST(req())).status).toBe(200);
    expect(mock.promoDiscount).toHaveBeenCalledWith("active-promo", 24800);
    if (difference) {
      expect(mock.email).toHaveBeenCalledWith(expect.objectContaining({
        subject: `Partner overpaid ${difference} — refund the difference in Stripe`,
      }));
      expect(mock.adminTelegram).toHaveBeenCalledOnce();
    } else {
      expect(mock.email).not.toHaveBeenCalled();
      expect(mock.adminTelegram).not.toHaveBeenCalled();
    }
    expect(mock.confirmation).toHaveBeenCalledOnce();
  });

  it("continues fulfilment when both overpayment alert channels throw", async () => {
    paidFiling();
    mock.email.mockRejectedValue(new Error("Mail unavailable"));
    mock.adminTelegram.mockRejectedValue(new Error("Telegram unavailable"));
    expect((await POST(req())).status).toBe(200);
    expect(mock.email).toHaveBeenCalledOnce();
    expect(mock.adminTelegram).toHaveBeenCalledOnce();
    expect(mock.confirmation).toHaveBeenCalledOnce();
    expect(mock.newOrder).toHaveBeenCalledOnce();
  });
});
describe("Stripe order alerts", () => {
  it.each(["ein", "itin", "extension"])("completes %s emails even when Telegram fails, then requests retry", async (type) => {
    event({ applicationType: type, applicationId: "app1" }); mock.telegram.mockResolvedValue(false);
    expect((await POST(req())).status).toBe(500);
    expect(mock.applications).toHaveBeenCalledWith(type, "app1");
  });
  it("retries Telegram on a duplicate filing event without repeating fulfillment", async () => {
    event({ filingId: "filing1" }); mock.telegram.mockResolvedValue(false);
    expect((await POST(req())).status).toBe(500);
    expect(mock.telegram).toHaveBeenCalledOnce();
    expect(mock.filing.findUnique).toHaveBeenCalledWith({ where: { id: "filing1" }, select: { stripePaymentId: true } });
    mock.telegram.mockResolvedValue(true);
    expect((await POST(req())).status).toBe(200);
  });
  it("retries application alerts without resending emails", async () => {
    event({ applicationType: "ein", applicationId: "app1" });
    mock.einApplication.updateMany.mockResolvedValue({ count: 0 });
    mock.telegram.mockResolvedValue(false);
    expect((await POST(req())).status).toBe(500);
    expect(mock.applications).not.toHaveBeenCalled();
  });
  it("marks a Form 7004 extension order paid, then alerts and emails once", async () => {
    event({ applicationType: "extension", applicationId: "ext1" }, { amount_total: 7900 });
    expect((await POST(req())).status).toBe(200);
    expect(mock.extensionApplication.updateMany).toHaveBeenCalledWith({
      where: { id: "ext1", stripePaymentId: null },
      data: { stripePaymentId: "pi_1", amountPaid: 7900, paidAt: expect.any(Date), status: "IN_REVIEW" },
    });
    expect(mock.einApplication.updateMany).not.toHaveBeenCalled();
    expect(mock.telegram).toHaveBeenCalledOnce();
    expect(mock.applications).toHaveBeenCalledWith("extension", "ext1");
  });
  it("is idempotent for a redelivered Form 7004 payment (no second email, Telegram still retried)", async () => {
    event({ applicationType: "extension", applicationId: "ext1" }, { amount_total: 7900 });
    mock.extensionApplication.updateMany.mockResolvedValue({ count: 0 });
    const res = await POST(req());
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ deduplicated: true });
    expect(mock.applications).not.toHaveBeenCalled();
    expect(mock.telegram).toHaveBeenCalledOnce();
  });
  it("ignores unpaid checkout completions", async () => {
    event({ filingId: "filing1" }, { payment_status: "unpaid" });
    expect((await POST(req())).status).toBe(200);
    expect(mock.filing.updateMany).not.toHaveBeenCalled(); expect(mock.telegram).not.toHaveBeenCalled();
  });
  it("handles delayed payment success", async () => {
    event({ applicationType: "itin", applicationId: "app1" }, {}, "checkout.session.async_payment_succeeded");
    expect((await POST(req())).status).toBe(200);
    expect(mock.telegram).toHaveBeenCalledOnce(); expect(mock.applications).toHaveBeenCalledOnce();
  });
  it("does not alert on a stale filing session", async () => {
    event({ filingId: "filing1" }); mock.filing.updateMany.mockResolvedValue({ count: 1 });
    mock.filing.findUnique.mockResolvedValue({ id: "filing1", stripeSessionId: "new_session" });
    expect((await POST(req())).status).toBe(200); expect(mock.telegram).not.toHaveBeenCalled();
  });
  it("rejects unsigned requests before sending anything", async () => {
    expect((await POST(new Request("https://example.com", { method: "POST" }))).status).toBe(400);
    expect(mock.telegram).not.toHaveBeenCalled();
  });
});
