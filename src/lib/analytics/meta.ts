import { onPortalHost } from "@/lib/partner/portalHost";

// Meta Pixel browser events. All helpers are safe no-ops until the visitor
// grants marketing consent and NEXT_PUBLIC_META_PIXEL_ID is configured.

export const META_PIXEL_ID = process.env.NEXT_PUBLIC_META_PIXEL_ID?.trim() ?? "";
export const META_CONSENT_KEY = "form5472_marketing_consent";

declare global {
  interface Window {
    fbq?: (...args: unknown[]) => void;
    _fbq?: (...args: unknown[]) => void;
    __form5472MetaPixelInitialized?: boolean;
  }
}

// A failed write must never reuse a stale grant in the same page session.
let storageWriteFailed = false;

export function readMetaConsent(): "granted" | "denied" | null {
  try {
    if (storageWriteFailed || typeof window === "undefined") return null;
    const saved = window.localStorage.getItem(META_CONSENT_KEY);
    return saved === "granted" || saved === "denied" ? saved : null;
  } catch {
    // Storage can be disabled or inaccessible in a restricted browser.
    return null;
  }
}

export function saveMetaConsent(value: "granted" | "denied") {
  try {
    window.localStorage.setItem(META_CONSENT_KEY, value);
    storageWriteFailed = false;
  } catch {
    storageWriteFailed = true;
    return false;
  }
  try {
    document.cookie = `${META_CONSENT_KEY}=${value}; Max-Age=31536000; Path=/; SameSite=Lax; Secure`;
  } catch {
    // Some browsers disallow cookies independently of local storage.
  }
  return true;
}

export function hasMetaMarketingConsent(): boolean {
  return readMetaConsent() === "granted";
}

// A Stripe return can mount the purchase effect before the layout reads
// consent. Share the same queue so the first event survives hydration.
export function initializePixel(): boolean {
  if (!META_PIXEL_ID || !hasMetaMarketingConsent()) return false;
  if (window.location.pathname.startsWith("/admin") || onPortalHost()) return false;
  if (window.__form5472MetaPixelInitialized) return true;

  const fbq = function (...args: unknown[]) {
    const queue = fbq as unknown as {
      callMethod?: (...values: unknown[]) => void;
      queue?: unknown[][];
    };
    if (typeof queue.callMethod === "function") {
      queue.callMethod(...args);
    } else {
      (queue.queue ||= []).push(args);
    }
  };
  Object.assign(fbq, { push: fbq, loaded: true, version: "2.0", queue: [] });
  window.fbq = fbq;
  window._fbq = fbq;

  const script = document.createElement("script");
  script.async = true;
  script.src = "https://connect.facebook.net/en_US/fbevents.js";
  document.head.appendChild(script);

  window.fbq("consent", "grant");
  window.fbq("init", META_PIXEL_ID);
  window.__form5472MetaPixelInitialized = true;
  return true;
}

function fire(
  kind: "track" | "trackCustom",
  name: string,
  params: Record<string, unknown>,
  eventId: string,
): void {
  try {
    if (!initializePixel()) return;
    window.fbq?.(kind, name, params, { eventID: eventId });
  } catch {
    // Marketing must never block filing creation or navigation to checkout.
  }
}

export function fireMetaLead(filingId: string): void {
  fire("trackCustom", "StartFiling", {}, `start_filing_${filingId}`);
}

export function fireMetaInitiateCheckout(opts: {
  filingId: string;
  amountCents: number;
}): void {
  fire(
    "track",
    "InitiateCheckout",
    { value: opts.amountCents / 100, currency: "USD" },
    `initiate_checkout_${opts.filingId}`,
  );
}

export function fireMetaPurchase(opts: {
  filingId: string;
  amountCents: number;
}): void {
  if (!Number.isSafeInteger(opts.amountCents) || opts.amountCents <= 0) return;
  fire(
    "track",
    "Purchase",
    { value: opts.amountCents / 100, currency: "USD" },
    `purchase_${opts.filingId}`,
  );
}
