import { beforeEach, describe, expect, it, vi } from "vitest";
import { POST } from "./route";

const mocks = vi.hoisted(() => ({ create: vi.fn(), rateLimit: vi.fn() }));
vi.mock("@/lib/stripe", () => ({ stripe: () => ({ checkout: { sessions: { create: mocks.create } } }) }));
vi.mock("@/lib/env", () => ({ env: { appUrl: "https://example.test" } }));
vi.mock("@/lib/rateLimit", async (original) => ({
  ...await original<typeof import("@/lib/rateLimit")>(),
  rateLimit: mocks.rateLimit,
}));

const input = { email: " buyer@example.com ", llcName: " Example LLC ", orderRef: "Order #12 / 2025" };
const checkoutUrl = "https://checkout.stripe.com/c/pay/cs_test";
const request = (body: unknown = input) => new Request("https://example.test/api/pay/additional-year", {
  method: "POST",
  headers: { "Content-Type": "application/json", "X-Forwarded-For": "192.0.2.1, 192.0.2.2" },
  body: JSON.stringify(body),
});

beforeEach(() => {
  vi.resetAllMocks();
  mocks.rateLimit.mockResolvedValue({ ok: true, retryAfterSec: 0 });
  mocks.create.mockResolvedValue({ url: checkoutUrl });
});

describe("additional year Checkout", () => {
  it("creates a fixed $99 USD card Checkout with the standalone metadata", async () => {
    const response = await POST(request());
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ url: checkoutUrl });
    expect(mocks.rateLimit).toHaveBeenCalledExactlyOnceWith("pay-additional-year", "192.0.2.1", 5, 600);
    expect(mocks.create).toHaveBeenCalledExactlyOnceWith({
      mode: "payment",
      locale: "en",
      branding_settings: expect.objectContaining({ display_name: "Form5472 Prep" }),
      custom_text: { submit: { message: "We’ll email you with the next steps after payment." } },
      payment_method_types: ["card"],
      adaptive_pricing: { enabled: false },
      line_items: [{
        quantity: 1,
        price_data: {
          currency: "usd",
          unit_amount: 9900,
          product_data: { name: "Additional tax year or amended filing" },
        },
      }],
      customer_email: "buyer@example.com",
      metadata: {
        kind: "extra_payment", product: "additional_year_or_amendment", llcName: "Example LLC", orderRef: input.orderRef,
      },
      success_url: "https://example.test/pay/additional-year/thanks",
      cancel_url: "https://example.test/pay/additional-year",
    }, undefined);
  });

  it("accepts an omitted order reference", async () => {
    expect((await POST(request({ email: input.email, llcName: input.llcName }))).status).toBe(200);
    expect(mocks.create).toHaveBeenCalledWith(expect.objectContaining({
      metadata: expect.objectContaining({ orderRef: "" }),
    }), undefined);
  });

  it.each([
    ["invalid email", { email: "buyer@localhost" }],
    ["blank LLC name", { llcName: "   " }],
    ["overlong LLC name", { llcName: "a".repeat(121) }],
    ["overlong order reference", { orderRef: "a".repeat(65) }],
  ])("returns 400 for %s", async (_label, fields) => {
    expect((await POST(request({ ...input, ...fields }))).status).toBe(400);
    expect(mocks.create).not.toHaveBeenCalled();
  });

  it("returns 429 with Retry-After when rate limited", async () => {
    mocks.rateLimit.mockResolvedValue({ ok: false, retryAfterSec: 23 });
    const response = await POST(request());
    expect(response.status).toBe(429);
    expect(response.headers.get("Retry-After")).toBe("23");
    expect(mocks.create).not.toHaveBeenCalled();
  });

  it("returns 502 and logs no input when Stripe rejects the request", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      mocks.create.mockRejectedValue(new Error(`${input.email} ${input.llcName} ${input.orderRef}`));
      const response = await POST(request());
      expect(response.status).toBe(502);
      expect(await response.json()).toEqual({ error: "Could not open checkout. Please try again." });
      expect(error).toHaveBeenCalledExactlyOnceWith("[pay/additional-year] Stripe Checkout session creation failed");
    } finally {
      error.mockRestore();
    }
  });
});
