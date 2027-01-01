"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";
import { initializePixel, readMetaConsent, saveMetaConsent, META_PIXEL_ID } from "@/lib/analytics/meta";

type Consent = "granted" | "denied" | null;

export function MetaPixel() {
  const pathname = usePathname();
  const isAdminPath = pathname?.startsWith("/admin") ?? false;
  const [consent, setConsent] = useState<Consent>(null);

  useEffect(() => {
    if (!META_PIXEL_ID) return;
    setConsent(readMetaConsent());
  }, []);

  useEffect(() => {
    if (consent !== "granted") return;
    if (isAdminPath) return;
    try {
      if (initializePixel()) window.fbq?.("track", "PageView");
    } catch {
      // Ignore a blocked tracking script without taking down the page.
    }
  }, [consent, pathname, isAdminPath]);

  if (!META_PIXEL_ID || isAdminPath || consent !== null) return null;

  function choose(value: Exclude<Consent, null>) {
    setConsent(saveMetaConsent(value) ? value : "denied");
  }

  return (
    // data-meta-consent: the partner portal layout hides this server-rendered banner.
    <div data-meta-consent className="fixed inset-x-4 bottom-4 z-[70] mx-auto flex max-w-3xl items-center gap-3 rounded-xl border border-slate-200 bg-white p-3 text-xs shadow-2xl sm:text-sm">
      <p className="min-w-0 flex-1 leading-tight text-slate-700">
        Optional Meta advertising cookies help us measure ad performance. We never send tax or bank information.{" "}
        <Link href="/privacy" className="font-medium text-blue-900 underline">
          Privacy Policy
        </Link>
        .
      </p>
      <div className="flex shrink-0 gap-2">
        <button
          type="button"
          onClick={() => choose("denied")}
          className="rounded-lg border border-slate-300 px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 sm:text-sm"
        >
          Decline
        </button>
        <button
          type="button"
          onClick={() => choose("granted")}
          className="rounded-lg bg-blue-900 px-3 py-2 text-xs font-semibold text-white hover:bg-blue-800 sm:text-sm"
        >
          Allow
        </button>
      </div>
    </div>
  );
}
