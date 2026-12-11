import { NextResponse } from "next/server";
import { withCronAuth } from "@/lib/cronAuth";
import { isTransientDbError, withDbRetry } from "@/lib/dbRetry";
import { prisma } from "@/lib/prisma";
import { finalizeFaxDelivered } from "@/lib/fax/finalize";
import { pollExtensionFaxes, type ExtensionPollSummary } from "@/lib/fax/extension";
import { alertStuckRetryClaim, handleConfirmedFaxFailure } from "@/lib/fax/retry";
import {
  isPollable,
  pollCandidatesWhere,
  POLL_MAX_ROWS,
  staleRetryClaim,
  stuckClaimScanWhere,
} from "@/lib/fax/pollCandidates";
import {
  deliveryFactsFromTelnyx,
  fetchTelnyxFax,
  isTelnyxFailedStatus,
  TELNYX_DELIVERED_STATUS,
} from "@/lib/fax/telnyxStatus";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

// Backstop for /api/telnyx-webhook. Runs HOURLY via Vercel Cron (vercel.json
// — not more often: the DB is Neon with scale-to-zero, and every run wakes
// it). For every filing whose fax outcome is still unknown it asks Telnyx's
// API directly and, on a delivered/failed answer, calls the SAME shared code
// the webhook uses: lib/fax/finalize.ts for delivered, lib/fax/retry.ts for
// failed (automatic re-fax while retries remain, FAILED only once they are
// exhausted). Their atomic claims make a webhook/poll race produce exactly
// one customer email, one receipt, and at most one resubmission.
//
// "Outcome unknown" = has a faxJobId, status is not CONFIRMED, and faxStatus
// is not terminal (see isTerminalFaxStatus). That includes every in-progress
// label the webhook stores (queued, media.processed, sending.started, ...),
// our retry_N labels, and null — the old poll only matched queued/sending/
// retry_*, so a fax whose last webhook said "sending.started" was never
// reconciled if the fax.delivered webhook then went missing.
//
// Bounded to faxes sent/updated in the last 14 days: Telnyx settles a fax in
// minutes-to-hours, so anything older that is still non-terminal needs a
// human, not another API call every hour.

// Stop starting new Telnyx lookups with headroom before maxDuration: one 10 s lookup + finalize + the 8 s staff alert must still fit in 60 s.
const TIME_BUDGET_MS = 35 * 1000;

async function readFilingRows(now: Date) {
  const candidates = await withDbRetry(() => prisma.filing.findMany({
    where: pollCandidatesWhere(now),
    include: { user: true },
    // Oldest first so the most-overdue faxes are reconciled first under the cap.
    orderBy: { updatedAt: "asc" },
    take: POLL_MAX_ROWS,
  }));
  // A retrying_N claim that outlived its grace period means a resubmission
  // crashed mid-flight: its fax may or may not be with Telnyx, so nothing
  // automatic may touch it. Logged every run; the admin is emailed at most
  // once per filing per 24h. Found by its OWN query, not from `candidates`:
  // a manual first send's claim has no fax job yet, and such rows must never
  // become Telnyx lookup candidates.
  const claimRows = await withDbRetry(() => prisma.filing.findMany({
    where: stuckClaimScanWhere(now),
    select: { id: true, llcName: true, faxJobId: true, faxStatus: true, status: true, updatedAt: true },
    orderBy: { updatedAt: "asc" },
    take: POLL_MAX_ROWS,
  }));
  return { candidates, claimRows };
}

export const GET = withCronAuth("fax-status-poll", async (issues) => {
  const apiKey = process.env.TELNYX_API_KEY;
  if (!apiKey) {
    return NextResponse.json({ skipped: "TELNYX_API_KEY not set" });
  }

  const startedAt = Date.now();
  const now = new Date(startedAt);
  const rows = await readFilingRows(now).catch((err: unknown) => {
    if (!isTransientDbError(err)) throw err;
    console.warn("[fax-status-poll] Database unavailable after retry");
    return null;
  });
  if (!rows) return NextResponse.json({ skipped: "db_unavailable" });

  const { candidates, claimRows } = rows;
  const pollable = candidates.filter((f) => isPollable(f));
  const stuck = claimRows.filter((f) => staleRetryClaim(f, now));
  const result = {
    candidates: candidates.length,
    inFlight: pollable.length,
    reconciled: 0,
    delivered: 0,
    failed: 0,
    retried: 0,
    alreadyFinalized: 0,
    stillSending: 0,
    heldPreflight: 0,
    deferred: 0,
    stuckRetryClaims: stuck.map((f) => f.id),
    stuckAlertsSent: 0,
    attention: [] as string[],
    errors: [] as string[],
    extensions: null as ExtensionPollSummary | { skipped: "db_unavailable" } | null,
  };

  function recordIssue(kind: "errors" | "attention", filingId: string, detail: string) {
    result[kind].push(`${filingId}: ${detail}`);
    issues[kind]++;
    issues.filingIds.add(filingId);
  }

  for (const f of stuck) {
    console.error(
      `[fax-status-poll] STUCK_RETRY_CLAIM filing=${f.id} faxStatus=${f.faxStatus} faxJobId=${f.faxJobId} since ${f.updatedAt.toISOString()} — check Telnyx for a resubmitted fax before re-faxing`,
    );
    const outcome = await alertStuckRetryClaim(f, now);
    if (outcome === "alerted") result.stuckAlertsSent++;
    if (outcome === "failed") recordIssue("errors", f.id, "stuck-claim alert failed");
  }

  let processed = 0;
  for (const filing of pollable) {
    if (Date.now() - startedAt > TIME_BUDGET_MS) {
      // Out of time — the rest are picked up by the next hourly run.
      result.deferred = pollable.length - processed;
      break;
    }
    processed++;
    try {
      const lookup = await fetchTelnyxFax(filing.faxJobId!, { apiKey });
      if (!lookup.ok) {
        recordIssue("errors", filing.id, lookup.error);
        continue;
      }
      const tx = lookup.fax;

      if (tx.status === TELNYX_DELIVERED_STATUS) {
        const outcome = await finalizeFaxDelivered(filing, deliveryFactsFromTelnyx(tx), { source: "poll" });
        if (outcome.claimed) {
          result.delivered++;
          result.reconciled++;
        } else {
          result.alreadyFinalized++;
        }
      } else if (isTelnyxFailedStatus(tx.status)) {
        // Same retry-or-give-up code the webhook runs: re-fax while retries
        // remain, FAILED + customer email only once they are exhausted.
        const outcome = await handleConfirmedFaxFailure(
          filing,
          {
            faxId: filing.faxJobId!,
            failureReason: tx.failure_reason ?? null,
            reportedAttempts: typeof tx.delivery_attempts === "number" ? tx.delivery_attempts : null,
          },
          { source: "poll" },
        );
        switch (outcome.outcome) {
          case "retried":
            result.retried++;
            result.reconciled++;
            break;
          case "retried_untracked":
            result.retried++;
            recordIssue("attention", filing.id, `untracked retry fax ${outcome.newFaxId}`);
            break;
          case "submit_ambiguous":
            recordIssue("attention", filing.id, `ambiguous resubmission — ${outcome.error}`);
            break;
          case "submit_rejected":
            recordIssue("errors", filing.id, `resubmission rejected — ${outcome.error}`);
            break;
          case "held_preflight":
            result.heldPreflight++;
            break;
          case "gave_up":
            if (outcome.claimed) {
              result.failed++;
              result.reconciled++;
            } else {
              result.alreadyFinalized++;
            }
            break;
          case "not_claimed":
            result.alreadyFinalized++;
            break;
        }
      } else {
        // Still queued/sending — leave the row as-is; the next pass re-checks.
        result.stillSending++;
      }
    } catch (err) {
      recordIssue("errors", filing.id, err instanceof Error ? err.message : "unknown");
    }
  }

  // Form 7004 extension orders' faxes, after the filings and inside the same
  // time budget: same Telnyx lookup, their own finalize (lib/fax/extension.ts).
  try {
    result.extensions = await pollExtensionFaxes({ apiKey, now, deadlineMs: startedAt + TIME_BUDGET_MS });
    result.errors.push(...result.extensions.errors);
    issues.errors += result.extensions.errors.length;
  } catch (err) {
    if (isTransientDbError(err)) {
      console.warn("[fax-status-poll] Extension database unavailable after retry");
      result.extensions = { skipped: "db_unavailable" };
    } else {
      result.errors.push(`extensions: ${err instanceof Error ? err.message : "unknown"}`);
      issues.errors++;
    }
  }

  return NextResponse.json(result);
});
