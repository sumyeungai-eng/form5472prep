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
  vi.stubGlobal("window", { localStorage: { getItem: () => "granted" }, fbq });
  const meta = await import("./meta");
  expect(meta.hasMetaMarketingConsent()).toBe(true);
  meta.fireMetaInitiateCheckout({ filingId: "fixture", amountCents: 14900 });
  expect(fbq).toHaveBeenCalledOnce();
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
