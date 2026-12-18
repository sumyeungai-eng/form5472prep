"use client";

import { useEffect, useRef } from "react";
import { usePathname } from "next/navigation";
import { onPortalHost } from "@/lib/partner/portalHost";

export function VisitPing() {
  const pathname = usePathname();
  const lastPingedPath = useRef<string | null>(null);

  useEffect(() => {
    if (!pathname || pathname.startsWith("/admin") || onPortalHost() || lastPingedPath.current === pathname) return;
    lastPingedPath.current = pathname;

    const body = JSON.stringify({
      p: pathname,
      r: document.referrer || null,
      w: window.innerWidth,
    });

    try {
      const blob = new Blob([body], { type: "application/json" });
      if (navigator.sendBeacon?.("/api/session/ping", blob)) return;
    } catch {
      // A restricted browser can throw instead of returning false.
    }

    void Promise.resolve().then(() => fetch("/api/session/ping", {
      method: "POST",
      body,
      keepalive: true,
      credentials: "same-origin",
      headers: { "Content-Type": "application/json" },
    })).catch(() => {});
  }, [pathname]);

  return null;
}
