import { NextResponse } from "next/server";
import { sendAdminTelegram } from "@/lib/telegram";
import { isOpsIdentifier, logOpsIssue, newOpsReference, opsErrorClass, redactOpsMessage } from "@/lib/errorAlert";

const HOUR_MS = 60 * 60 * 1000;
const RETRYABLE_ALERT_THRESHOLD = 3;
// Like errorAlert.ts, keep deduplication per instance.
const lastAlerts = new Map<string, number>();

export type CronIssues = {
  errors: number;
  attention: number;
  retryable: number;
  filingIds: Set<string>;
  // Log-only diagnostics. Callers must reduce provider errors to safe text.
  errorDetails: { filingId?: string; errorClass: string; status?: number; message: string }[];
  // Fixed, server-authored diagnostics only. Never include raw errors or customer data.
  safeAlertDetails?: string[];
};

export function withCronAuth(name: string, run: (issues: CronIssues) => Promise<Response>) {
  return async (req: Request): Promise<Response> => {
    const secret = process.env.CRON_SECRET;
    if (!secret || req.headers.get("authorization") !== `Bearer ${secret}`) {
      return NextResponse.json({ error: "unauthorized" }, { status: 401 });
    }

    const issues: CronIssues = { errors: 0, attention: 0, retryable: 0, filingIds: new Set(), errorDetails: [] };
    let threw = false;
    try {
      return await run(issues);
    } catch (err) {
      threw = true;
      issues.errors++;
      issues.errorDetails.push({ errorClass: opsErrorClass(err), message: "Cron handler threw" });
      throw err;
    } finally {
      if (issues.errors || issues.attention || issues.retryable || issues.errorDetails.length) {
        await reportCronIssues(name, issues, threw);
      }
    }
  };
}

async function reportCronIssues(
  name: string,
  { errors, attention, retryable, filingIds, errorDetails, safeAlertDetails = [] }: CronIssues,
  threw: boolean,
) {
  const kind = { threw, errors: errors > 0, attention: attention > 0, burst: retryable >= RETRYABLE_ALERT_THRESHOLD };
  const ids = Array.from(filingIds).filter(isOpsIdentifier).sort();
  const reference = newOpsReference();
  const report = {
    reference, errors, attention, retryable, threw, filingIds: ids, safeAlertDetails,
    errorDetails: errorDetails.map(({ filingId, errorClass, status, message }) => ({
      filingId: filingId && isOpsIdentifier(filingId) ? filingId : undefined,
      errorClass,
      status: typeof status === "number" && Number.isFinite(status) ? status : undefined,
      message: redactOpsMessage(message),
    })),
  };
  if (!kind.errors && !kind.attention && !kind.burst && !kind.threw) {
    logOpsIssue(name, { ...report, alert: "logged-only" });
    return;
  }
  const key = JSON.stringify([name, ids, kind]);
  const now = Date.now();
  lastAlerts.forEach((sentAt, oldKey) => {
    if (now - sentAt >= HOUR_MS) lastAlerts.delete(oldKey);
  });
  if (lastAlerts.has(key)) {
    logOpsIssue(name, { ...report, alert: "deduped" });
    return;
  }
  // Claim before awaiting so concurrent runs cannot send duplicate alerts.
  lastAlerts.set(key, now);

  const lines = [`Cron: ${name}`, `Errors: ${errors}`, `Attention: ${attention}`];
  // Support mail keeps its origin/main Telegram format until Wave 2.
  if (name !== "support-mail-sync") lines.push(`Retryable: ${retryable}`, `Ref: ${reference}`);
  lines.push(...safeAlertDetails);
  if (ids.length) {
    lines.push("Filing IDs:");
    // Keep one Telegram message even when a whole batch fails.
    let remaining = 3_900 - lines.join("\n").length;
    for (const id of ids) {
      remaining -= id.length + 1;
      if (remaining < 0) break;
      lines.push(id);
    }
  }
  let sent = false;
  try {
    sent = await sendAdminTelegram(lines);
  } catch {
    // Keep delivery failures from changing the cron outcome.
  }
  if (!sent && lastAlerts.get(key) === now) lastAlerts.delete(key);
  logOpsIssue(name, { ...report, alert: sent ? "sent" : "delivery-failed" });
}
