import { notifyOnce } from "@/lib/opsWindow";
import { createHmac } from "node:crypto";
import { alertClientErrorBurst, clientRouteFamily, logOpsIssue, newOpsReference } from "@/lib/errorAlert";

export const dynamic = "force-dynamic";

const MAX_BODY_BYTES = 2 * 1024;
// A crawler can execute the error boundary. Retain the report for diagnostics,
// but never let a known crawler consume a customer's notification window.
const CRAWLER = /bot\b|crawler|spider|meta-webindexer|facebookexternalhit|meta-externalagent|lighthouse|headlesschrome/i;
const pending = new Map<string, Promise<void>>();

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

    const reference = newOpsReference();
    const routeFamily = clientRouteFamily(path);
    const secret = process.env.SESSION_SECRET;
    const digestFp = secret && typeof digest === "string" && digest.length > 0
      ? createHmac("sha256", secret).update("client-error-digest\0" + digest).digest("hex").slice(0, 12)
      : undefined;
    const crawler = CRAWLER.test(request.headers.get("user-agent") ?? "");
    logOpsIssue("client-error", { reference, routeFamily, digestFp, ...(crawler ? { crawler } : {}) });
    if (crawler) return new Response(null, { status: 204 });

    const threshold = routeFamily === "admin" ? 5 : routeFamily === "other" ? 3 : 1;
    // Serialize local sends so a waiting report can recover a failed delivery.
    // The database enforces the cooldown across different instances.
    const work = (pending.get(routeFamily) ?? Promise.resolve()).then(async () => {
      const result = await notifyOnce("browser:" + routeFamily, threshold,
        count => alertClientErrorBurst(reference, count, [routeFamily]));
      if (result === "delivery-failed") console.error("[ops] client-alert-failed", { reference, routeFamily });
    }).catch(() => {});
    pending.set(routeFamily, work);
    await work;
    if (pending.get(routeFamily) === work) pending.delete(routeFamily);
  } catch {
    // Invalid reports and monitoring failures must never cause another error.
  }
  return new Response(null, { status: 204 });
}
