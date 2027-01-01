import { afterEach, beforeEach, expect, it, vi } from "vitest";

beforeEach(() => {
  vi.resetModules();
  vi.stubEnv("NEXT_PUBLIC_META_PIXEL_ID", "test");
});
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

it("keeps the start and checkout flow usable when storage access is denied", async () => {
  const fbq = vi.fn();
  vi.stubGlobal("window", {
    get localStorage() { throw new DOMException("Storage blocked", "SecurityError"); },
    fbq,
  });
  const meta = await import("./meta");
  expect(meta.hasMetaMarketingConsent()).toBe(false);
  meta.fireMetaLead("fixture");
  meta.fireMetaInitiateCheckout({ filingId: "fixture", amountCents: 14900 });
  expect(fbq).not.toHaveBeenCalled();
});

it("does not interrupt navigation when the advertising script throws", async () => {
  const fbq = vi.fn(() => { throw new Error("blocked"); });
  vi.stubGlobal("window", {
    localStorage: { getItem: () => "granted" }, fbq,
    location: { pathname: "/start", hostname: "www.example.test" },
    __form5472MetaPixelInitialized: true,
  });
  const meta = await import("./meta");
  expect(meta.hasMetaMarketingConsent()).toBe(true);
  meta.fireMetaInitiateCheckout({ filingId: "fixture", amountCents: 14900 });
  expect(fbq).toHaveBeenCalledOnce();
});

function browser(consent: string | null, pathname = "/filings/filing1", hostname = "www.example.test") {
  const appendChild = vi.fn();
  vi.stubGlobal("document", { createElement: () => ({}), head: { appendChild } });
  vi.stubGlobal("window", {
    localStorage: { getItem: () => consent },
    location: { pathname, hostname },
  });
  return appendChild;
}

it("queues the first consented Stripe return before the layout runs without resetting it", async () => {
  const append = browser("granted");
  const meta = await import("./meta");
  meta.fireMetaPurchase({ filingId: "filing1", amountCents: 14900 });
  expect(meta.initializePixel()).toBe(true);
  expect(append).toHaveBeenCalledOnce();
  expect(window.fbq).toHaveProperty("queue", [
    ["consent", "grant"],
    ["init", "test"],
    ["track", "Purchase", { currency: "USD", value: 149 }, { eventID: "purchase_filing1" }],
  ]);
});

it.each([
  [null, "/", "www.example.test"],
  ["denied", "/", "www.example.test"],
  ["granted", "/admin/orders", "www.example.test"],
  ["granted", "/", "portal.example.test"],
])("never loads Meta with consent %s at %s on %s", async (consent, pathname, hostname) => {
  const append = browser(consent, pathname, hostname);
  const meta = await import("./meta");
  meta.fireMetaPurchase({ filingId: "filing1", amountCents: 14900 });
  expect(meta.initializePixel()).toBe(false);
  expect(append).not.toHaveBeenCalled();
  expect(window.fbq).toBeUndefined();
});

it("does not report zero, negative or invalid payments", async () => {
  const append = browser("granted");
  const meta = await import("./meta");
  for (const amountCents of [0, -1, NaN, 1.5]) meta.fireMetaPurchase({ filingId: "filing1", amountCents });
  expect(append).not.toHaveBeenCalled();
});

it("does not grant consent on a failed write and tolerates disabled cookies", async () => {
  const { saveMetaConsent, readMetaConsent } = await import("./meta");
  const values = new Map<string, string>();
  vi.stubGlobal("document", { set cookie(_: string) { throw new Error("blocked"); } });
  vi.stubGlobal("window", { localStorage: {
    getItem: (key: string) => values.get(key),
    setItem: (key: string, value: string) => values.set(key, value),
  } });
  expect(saveMetaConsent("denied")).toBe(true);
  expect(readMetaConsent()).toBe("denied");
  vi.stubGlobal("window", { localStorage: { getItem: () => "granted", setItem() { throw new Error("blocked"); } } });
  expect(saveMetaConsent("denied")).toBe(false);
  expect(readMetaConsent()).toBeNull();
});
