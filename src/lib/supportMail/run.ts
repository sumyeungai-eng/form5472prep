import { prisma } from "@/lib/prisma";
import { hasMailSince, supportImapConfig, withImapReader } from "./imap";
import { prismaQuestionStore } from "./store";
import { syncSupportMailbox, type SyncResult } from "./sync";

// Entry point for the hourly cron and the admin "Check mailbox" buttons.
// Records every run in SupportMailSyncRun so the admin page can show when the
// mailbox was last read and why a run failed.

export const RECENT_SYNC_DAYS = 7;
// "Import past emails": the website-question box launched 2026-06-06.
export const FULL_SYNC_SINCE = new Date("2026-06-01T00:00:00Z");

export async function runSupportMailSync(trigger: "cron" | "admin" | "admin-full", since: Date) {
  const config = supportImapConfig();
  if (!config) return { configured: false as const };

  let runId: string | undefined;
  let outcome: ({ ok: true } & SyncResult) | { ok: false; error: string };
  try {
    const run = await prisma.supportMailSyncRun.create({ data: { trigger, since }, select: { id: true } });
    runId = run.id;
    const result = await withImapReader(config, (reader) =>
      syncSupportMailbox({ reader, store: prismaQuestionStore, since, ownAddresses: [config.user] }),
    );
    outcome = { ok: true, ...result };
  } catch (err) {
    // Prisma errors echo the whole record (customer text) — keep the last
    // line, which names the actual problem.
    const full = err instanceof Error ? err.message : String(err);
    const lines = full.split("\n").map((l) => l.trim()).filter(Boolean);
    const message = (lines.length > 1 ? lines[lines.length - 1] : full).slice(0, 300);
    console.error("[support-mail-sync] failed", err);
    outcome = { ok: false, error: message };
  }

  if (runId) {
    const data = outcome.ok ? {
      ok: true,
      questionsImported: outcome.questionsImported,
      questionsMatched: outcome.questionsMatched,
      answersImported: outcome.answersImported,
      followUpsImported: outcome.followUpsImported,
    } : { ok: false, error: outcome.error };
    try {
      await prisma.supportMailSyncRun.update({
        where: { id: runId },
        data: { ...data, finishedAt: new Date() },
      });
    } catch {
      console.error("[support-mail-sync] could not record run completion");
    }
  }
  return { configured: true as const, ...outcome };
}

export function recentSince(now = new Date()): Date {
  return new Date(now.getTime() - RECENT_SYNC_DAYS * 86_400_000);
}

// The cron runs every 10 minutes; look back further than that so a slow or
// skipped run never leaves a gap.
export const PROBE_WINDOW_MS = 25 * 60_000;

// Cron entry: sync when the probe finds new mail. A quiet mailbox needs no
// database access. A failed probe records a failure for the admin inbox.
export async function runSupportMailSyncIfNewMail(now = new Date()) {
  const config = supportImapConfig();
  if (!config) return { configured: false as const };
  const since = new Date(now.getTime() - PROBE_WINDOW_MS);
  try {
    if (!(await hasMailSince(config, since))) {
      return { configured: true as const, ok: true as const, skipped: true as const };
    }
  } catch (err) {
    console.error("[support-mail-sync] probe failed", err);
    const error = "Mailbox probe failed";
    try {
      await prisma.supportMailSyncRun.create({
        data: { trigger: "cron", since, startedAt: now, finishedAt: new Date(), ok: false, error },
      });
    } catch {
      console.error("[support-mail-sync] could not record probe failure");
    }
    return { configured: true as const, ok: false as const, error };
  }
  return runSupportMailSync("cron", recentSince(now));
}
