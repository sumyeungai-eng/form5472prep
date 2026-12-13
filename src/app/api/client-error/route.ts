import { createHmac } from "node:crypto";
import { alertClientErrorBurst, clientRouteFamily, logOpsIssue, newOpsReference } from "@/lib/errorAlert";

export const dynamic = "force-dynamic";

const MAX_BODY_BYTES = 2 * 1024;
const WINDOW_MS = 60 * 60 * 1000;
const ADMIN_THRESHOLD = 5;
type Family = ReturnType<typeof clientRouteFamily>;
type PageWindow = {
  reportsByTime: Map<number, number>;
  reportCount: number;
  lastAlertAt: number;
  sending?: Promise<void>;
};

// Shortcut: the counter is process-local. Upgrade to durable incidents in Wave 2.
const pageWindows = new Map<Family, PageWindow>();
let nonAdminWindowStartedAt = -Infinity;
const nonAdminSends = new Set<Promise<void>>();

function expireReports(window: PageWindow, now: number) {
  const reports = window.reportsByTime.entries();
  for (let report = reports.next(); !report.done; report = reports.next()) {
    const [reportedAt, count] = report.value;
    if (now - reportedAt < WINDOW_MS) break;
    window.reportsByTime.delete(reportedAt);
    window.reportCount -= count;
  }
}

async function readReportBody(request: Request): Promise<string | null> {
  const reader = request.body?.getReader();
  if (!reader) return null;
  const decoder = new TextDecoder();
  let size = 0;
  let text = "";
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) return text + decoder.decode();
      size += value.byteLength;
      if (size > MAX_BODY_BYTES) {
        await reader.cancel();
        return null;
      }
      text += decoder.decode(value, { stream: true });
    }
  } finally {
    reader.releaseLock();
  }
}

export async function POST(request: Request) {
  try {
    const contentLength = request.headers.get("content-length");
    if (contentLength !== null && Number(contentLength) > MAX_BODY_BYTES) {
      return new Response(null, { status: 204 });
    }
    const text = await readReportBody(request);
    if (text === null) return new Response(null, { status: 204 });
    const body: unknown = JSON.parse(text);
    if (!body || typeof body !== "object" || Array.isArray(body)) {
      return new Response(null, { status: 204 });
    }
    const { path, digest } = body as { path?: unknown; digest?: unknown };
    if (typeof path !== "string" || !path.startsWith("/") || path.startsWith("//") || path.length > 200) {
      return new Response(null, { status: 204 });
    }

    const now = Date.now();
    const reference = newOpsReference();
    const routeFamily = clientRouteFamily(path);
    const secret = process.env.SESSION_SECRET;
    const digestFp = secret && typeof digest === "string" && digest.length > 0
      ? createHmac("sha256", secret).update("client-error-digest\0" + digest).digest("hex").slice(0, 12)
      : undefined;
    logOpsIssue("client-error", { reference, routeFamily, digestFp });

    const pageWindow: PageWindow = pageWindows.get(routeFamily) ?? {
      reportsByTime: new Map(), reportCount: 0, lastAlertAt: -Infinity,
    };
    pageWindows.set(routeFamily, pageWindow);
    expireReports(pageWindow, now);
    pageWindow.reportsByTime.set(now, (pageWindow.reportsByTime.get(now) ?? 0) + 1);
    pageWindow.reportCount++;

    // Share an in-flight send. A waiting report can try if delivery fails.
    while (pageWindow.sending) await pageWindow.sending;
    const isNonAdmin = routeFamily !== "admin";
    const familyReady = now - pageWindow.lastAlertAt >= WINDOW_MS;
    if (!familyReady && isNonAdmin) {
      while (Date.now() - nonAdminWindowStartedAt >= WINDOW_MS && nonAdminSends.size) {
        await Promise.race(nonAdminSends);
      }
    }
    const sendTime = Date.now();
    const globalReady = isNonAdmin && sendTime - nonAdminWindowStartedAt >= WINDOW_MS;
    if ((familyReady || globalReady) && sendTime - now < WINDOW_MS) {
      expireReports(pageWindow, sendTime);
      const threshold = isNonAdmin ? 1 : ADMIN_THRESHOLD;
      if (pageWindow.reportCount < threshold) return new Response(null, { status: 204 });
      const sending = alertClientErrorBurst(reference, pageWindow.reportCount, [routeFamily])
        .then((sent) => {
          if (!sent) return;
          const deliveredAt = Date.now();
          if (familyReady) pageWindow.lastAlertAt = deliveredAt;
          // A successful page starts a fixed global window without extending an open one.
          if (isNonAdmin && deliveredAt - nonAdminWindowStartedAt >= WINDOW_MS) {
            nonAdminWindowStartedAt = deliveredAt;
          }
        }, () => {})
        .finally(() => {
          pageWindow.sending = undefined;
          nonAdminSends.delete(sending);
        });
      pageWindow.sending = sending;
      if (isNonAdmin) nonAdminSends.add(sending);
      await sending;
    }
  } catch {
    // Invalid reports and monitoring failures must never cause another error.
  }
  return new Response(null, { status: 204 });
}
