import { beforeEach, describe, expect, it, vi } from "vitest";

const db = vi.hoisted(() => ({
  extensionApplication: { findUnique: vi.fn(), updateMany: vi.fn() },
  einApplication: { findUnique: vi.fn(), update: vi.fn() },
  itinApplication: { findUnique: vi.fn(), update: vi.fn() },
}));
const branded = vi.hoisted(() => vi.fn());
const retrieve = vi.hoisted(() => vi.fn());
const partner = vi.hoisted(() => vi.fn());
vi.mock("@/lib/partner/auth", () => ({ getCurrentPartner: partner }));
vi.mock("@/lib/prisma", () => ({ prisma: db }));
vi.mock("@/lib/env", () => ({ env: { appUrl: "https://www.form5472prep.com" } }));
vi.mock("@/lib/stripe", () => ({ stripe: () => ({ checkout: { sessions: { create: vi.fn(), retrieve } } }) }));
vi.mock("@/lib/stripeCheckoutBranding", () => ({ createBrandedSession: branded }));

import { POST } from "./route";

const checkout = (type: string, applicationId = "ext1") =>
  POST(
    new Request(`https://example.com/api/applications/${type}/checkout`, { method: "POST", body: JSON.stringify({ applicationId }) }),
    { params: { type } },
  );

beforeEach(() => {
  vi.clearAllMocks();
  db.extensionApplication.findUnique.mockResolvedValue({ id: "ext1", email: "owner@example.com", stripePaymentId: null });
  db.extensionApplication.updateMany.mockResolvedValue({ count: 1 });
  branded.mockResolvedValue({ id: "cs_ext", url: "https://checkout.stripe.com/c/cs_ext" });
});

describe("Form 7004 extension checkout", () => {
  it("charges EXTENSION_PRICE_CENTS (1900) and returns to the 7004 apply page", async () => {
    const res = await checkout("extension");
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ url: "https://checkout.stripe.com/c/cs_ext" });

    const [params, options] = branded.mock.calls[0];
    expect(params.line_items[0].price_data.unit_amount).toBe(1900);
    expect(params.line_items[0].price_data.product_data.name).toBe("Form 7004 extension filing");
    expect(params.metadata).toEqual({ applicationType: "extension", applicationId: "ext1" });
    expect(params.customer_email).toBe("owner@example.com");
    expect(params.success_url).toBe("https://www.form5472prep.com/form-7004-extension/apply?paid=1");
    expect(params.cancel_url).toBe("https://www.form5472prep.com/form-7004-extension/apply?canceled=1");
    expect(options).toEqual({ idempotencyKey: "appcheckout_v3_extension_ext1" });
    expect(db.extensionApplication.updateMany).toHaveBeenCalledWith({ where: { id: "ext1", stripePaymentId: null, chargingAt: null }, data: { stripeSessionId: "cs_ext" } });
    expect(db.einApplication.findUnique).not.toHaveBeenCalled();
  });

  it("refuses a second payment for an already-paid order", async () => {
    db.extensionApplication.findUnique.mockResolvedValue({ id: "ext1", email: "owner@example.com", stripePaymentId: "pi_1" });
    expect((await checkout("extension")).status).toBe(409);
    expect(branded).not.toHaveBeenCalled();
  });

  it("refuses a tax year whose Form 7004 deadline has passed, but allows an unknown year", async () => {
    db.extensionApplication.findUnique.mockResolvedValue({ id: "ext1", email: "owner@example.com", stripePaymentId: null, taxYear: 2018 });
    const res = await checkout("extension");
    expect(res.status).toBe(409);
    expect((await res.json()).error).toContain("deadline for tax year 2018 has passed");
    expect(branded).not.toHaveBeenCalled();

    db.extensionApplication.findUnique.mockResolvedValue({ id: "ext1", email: "owner@example.com", stripePaymentId: null, taxYear: null });
    expect((await checkout("extension")).status).not.toBe(409);
  });

  it("never lets a partner's order be paid in two ways at once", async () => {
    const order = { id: "ext1", status: "PAYMENT_PENDING", email: "desk@acme.test", stripePaymentId: null, taxYear: null, partnerId: "p1", stripeSessionId: null as string | null, chargingAt: null as Date | null };
    db.extensionApplication.findUnique.mockResolvedValue(order);
    for (const other of [null, { id: "p2" }]) {
      partner.mockResolvedValue(other);
      expect((await checkout("extension")).status).toBe(404);
    }
    partner.mockResolvedValue({ id: "p1" });
    db.extensionApplication.findUnique.mockResolvedValue({ ...order, status: "CANCELLED" });
    expect((await checkout("extension")).status).toBe(409);
    db.extensionApplication.findUnique.mockResolvedValue({ ...order, chargingAt: new Date() });
    expect((await checkout("extension")).status).toBe(409);
    expect(branded).not.toHaveBeenCalled();

    // The page that is still open is used again, and a paid one blocks a new page.
    db.extensionApplication.findUnique.mockResolvedValue({ ...order, stripeSessionId: "cs_1" });
    retrieve.mockResolvedValue({ id: "cs_1", status: "open", url: "https://stripe.test/cs_1", amount_total: 1900, expires_at: Math.floor(Date.now() / 1000) + 3600 });
    expect(await (await checkout("extension")).json()).toEqual({ url: "https://stripe.test/cs_1" });
    retrieve.mockResolvedValue({ id: "cs_1", status: "complete", payment_status: "paid" });
    expect((await checkout("extension")).status).toBe(409);
    retrieve.mockRejectedValueOnce(new Error("Stripe is down"));
    expect((await checkout("extension")).status).toBe(409);
    expect(branded).not.toHaveBeenCalled();

    // An expired page gets a new one under its own Stripe key.
    retrieve.mockResolvedValue({ id: "cs_1", status: "expired" });
    expect((await checkout("extension")).status).toBe(200);
    expect(branded.mock.calls[0][1]).toEqual({ idempotencyKey: "appcheckout_v3_extension_ext1_cs_1" });
    expect(branded.mock.calls[0][0].success_url).toBe("https://www.form5472prep.com/partner/extensions?paid=1");

    expect(db.extensionApplication.updateMany.mock.calls[0][0].where).toEqual({
      id: "ext1", stripePaymentId: null, chargingAt: null, status: "PAYMENT_PENDING", OR: [{ stripeSessionId: "cs_1" }, { stripeSessionId: "cs_ext" }] });

    // The saved card started while the page was being made.
    db.extensionApplication.updateMany.mockResolvedValue({ count: 0 });
    expect((await checkout("extension")).status).toBe(409);
  });

  it("keeps EIN pricing and return URLs unchanged", async () => {
    db.einApplication.findUnique.mockResolvedValue({ id: "ein1", email: "owner@example.com", stripePaymentId: null });
    await checkout("ein", "ein1");
    const [params] = branded.mock.calls[0];
    expect(params.line_items[0].price_data.unit_amount).toBe(14900);
    expect(params.success_url).toBe("https://www.form5472prep.com/ein/apply?paid=1");
  });

  it("404s an unknown application type", async () => {
    expect((await checkout("boi")).status).toBe(404);
  });
});
