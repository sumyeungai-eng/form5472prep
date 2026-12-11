import { NextResponse } from "next/server";
import { sendAdminTelegram } from "@/lib/telegram";

const HOUR_MS = 60 * 60 * 1000;
// Like errorAlert.ts, keep deduplication per instance.
const lastAlerts = new Map<string, number>();

export type CronIssues = {
  errors: number;
  attention: number;
  filingIds: Set<string>;
  // Fixed, server-authored diagnostics only. Never include raw errors or customer data.
  safeAlertDetails?: string[];
};

export function withCronAuth(name: string, run: (issues: CronIssues) => Promise<Response>) {
  return async (req: Request): Promise<Response> => {
    const secret = process.env.CRON_SECRET;
    if (!secret || req.headers.get("authorization") !== `Bearer ${secret}`) {
      return NextResponse.json({ error: "unauthorized" }, { status: 401 });
    }

    const issues: CronIssues = { errors: 0, attention: 0, filingIds: new Set() };
    let threw = false;
    try {
      return await run(issues);
    } catch (err) {
      threw = true;
      issues.errors++;
      throw err;
    } finally {
      if (issues.errors || issues.attention) await alertCronIssues(name, issues, threw);
    }
  };
}

async function alertCronIssues(
  name: string,
  { errors, attention, filingIds, safeAlertDetails = [] }: CronIssues,
  threw: boolean,
) {
  const kind = { threw, errors: errors > 0, attention: attention > 0 };
  const ids = Array.from(filingIds).sort();
  const key = JSON.stringify([name, ids, kind]);
  const now = Date.now();
  lastAlerts.forEach((sentAt, oldKey) => {
    if (now - sentAt >= HOUR_MS) lastAlerts.delete(oldKey);
  });
  if (lastAlerts.has(key)) return;
  // Claim before awaiting so concurrent runs cannot send duplicate alerts.
  lastAlerts.set(key, now);

  const lines = [`Cron: ${name}`, `Errors: ${errors}`, `Attention: ${attention}`, ...safeAlertDetails];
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
  try {
    if (await sendAdminTelegram(lines)) return;
  } catch {
    // Keep delivery failures from changing the cron outcome.
  }
  if (lastAlerts.get(key) === now) lastAlerts.delete(key);
  console.warn(`[cron ${name}] Could not send staff alert`);
}
