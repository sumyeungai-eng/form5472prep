import { beforeEach, describe, expect, it, vi } from "vitest";
import { POST } from "./route";
import { renderToStaticMarkup } from "react-dom/server";
import AdditionalYearThanksPage from "@/app/(marketing)/pay/additional-year/thanks/page";


const mocks = vi.hoisted(() => ({ create: vi.fn(), rateLimit: vi.fn() }));
vi.mock("@/lib/stripe", () => ({ stripe: () => ({ checkout: { sessions: { create: mocks.create } } }) }));
vi.mock("@/lib/env", () => ({ env: { appUrl: "https://example.test" } }));
vi.mock("@/lib/rateLimit", async (original) => ({
  ...await original<typeof import("@/lib/rateLimit")>(),
  rateLimit: mocks.rateLimit,
}));

const input = { email: " buyer@example.com ", llcName: " Example LLC ", orderRef: "Order #12 / 2025", purpose: "extra_year", taxYear: 2025 };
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
        kind: "extra_payment", product: "additional_year_or_amendment", llcName: "Example LLC", orderRef: input.orderRef, purpose: "extra_year", taxYear: "2025",
      },
      success_url: "https://example.test/pay/additional-year/thanks?for=year",
      cancel_url: "https://example.test/pay/additional-year",
    }, undefined);
  });

  it("recalculates the tax year bound after UTC New Year without reloading the module", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      vi.setSystemTime(new Date("2026-12-31T23:59:59Z"));
      expect((await POST(request({ ...input, taxYear: 2027 }))).status).toBe(400);
      vi.setSystemTime(new Date("2027-01-01T00:00:00Z"));
      expect((await POST(request({ ...input, taxYear: 2027, closing: true }))).status).toBe(200);
    } finally {
      vi.useRealTimers();
    }
  });

  it("sells 2026 onwards for $99 only when the customer says the LLC is closing", async () => {
    vi.useFakeTimers({ toFake: ["Date"], now: new Date("2027-02-01T00:00:00Z") });
    try {
      for (const taxYear of [2026, 2027]) {
        for (const closing of [undefined, false]) {
          const refused = await POST(request({ ...input, taxYear, closing }));
          expect(refused.status).toBe(400);
          expect((await refused.json()).error).toContain("order at https://example.test/start");
        }
      }
      expect((await POST(request({ ...input, taxYear: 2026, closing: "yes" }))).status).toBe(400);
      expect(mocks.create).not.toHaveBeenCalled();
      expect((await POST(request({ ...input, taxYear: 2026, closing: true }))).status).toBe(200);
      expect(mocks.create.mock.calls[0][0].metadata).toMatchObject({ taxYear: "2026", closing: "yes" });
    } finally {
      vi.useRealTimers();
    }
  });

  it("accepts an omitted order reference", async () => {
    expect((await POST(request({ email: input.email, llcName: input.llcName, purpose: "amendment" }))).status).toBe(200);
    expect(mocks.create).toHaveBeenCalledWith(expect.objectContaining({
      metadata: expect.objectContaining({ orderRef: "", purpose: "amendment" }),
      success_url: "https://example.test/pay/additional-year/thanks?for=amendment",
    }), undefined);
    expect(mocks.create.mock.calls[0][0].metadata).not.toHaveProperty("taxYear");
  });

  it("only mentions a potentially pre-filled return on the extra-year thanks page", () => {
    const year = renderToStaticMarkup(AdditionalYearThanksPage({ searchParams: { for: "year" } }));
    const amendment = renderToStaticMarkup(AdditionalYearThanksPage({ searchParams: { for: "amendment" } }));
    const unknown = renderToStaticMarkup(AdditionalYearThanksPage({ searchParams: {} }));
    expect(year).toContain("pre-filled return");
    expect(amendment).toContain("Our team will be in touch about your amended return.");
    expect(amendment).not.toContain("pre-filled return");
    expect(unknown).not.toContain("pre-filled return");
  });

  it.each([
    ["missing purpose", { purpose: undefined }],
    ["invalid purpose", { purpose: "other" }],
    ["missing tax year", { taxYear: undefined }],
    ["year before 2018", { taxYear: 2017 }],
    ["future tax year", { taxYear: new Date().getUTCFullYear() + 1 }],
    ["fractional tax year", { taxYear: 2025.5 }],
    ["string tax year", { taxYear: "2025" }],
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
