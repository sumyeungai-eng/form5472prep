import { NextResponse } from "next/server";
import { withCronAuth, type CronIssues } from "@/lib/cronAuth";
import { prisma } from "@/lib/prisma";
import { sendAbandonedDraftReminderEmail } from "@/lib/email";
import { abandonedDraftAudience } from "@/lib/reminders";
import { makeMagicLink } from "@/lib/magicLink";
import { makeUnsubscribeLink } from "@/lib/unsubscribeToken";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 300;
const DAY_MS = 24 * 60 * 60 * 1000;
const RETRY_LOOKAHEAD_MS = DAY_MS + 2 * 60 * 60 * 1000;
const COHORT_LIMIT = 200;

// Triggered daily by Vercel Cron. Sends up to two "pick up where you left off"
// nudges to abandoned DRAFT filings — each nudge at most once per draft:
//   • first  — draft idle 1–14 days   (tracked by abandonedReminderSentAt)
//   • final  — draft idle ~1 month, 30–45 days (abandonedReminderSent2At)
// Each cohort requires a captured email and an opted-in user, and has an upper
// idle bound so we never blast very old drafts (e.g. on first deploy).
export const GET = withCronAuth("abandoned-draft-reminder", async (issues) => {
  const now = Date.now();
  const first = await processCohort(issues, {
    claimField: "abandonedReminderSentAt",
    idleAtLeast: new Date(now - DAY_MS), // untouched ≥ 1 day
    notOlderThan: new Date(now - 14 * DAY_MS), // but ≤ 14 days old
    variant: "first",
  });

  const final = await processCohort(issues, {
    claimField: "abandonedReminderSent2At",
    idleAtLeast: new Date(now - 30 * DAY_MS), // untouched ≥ ~1 month
    notOlderThan: new Date(now - 45 * DAY_MS), // but ≤ 45 days old
    variant: "final",
  });

  return NextResponse.json({ first, final });
});

type ClaimField = "abandonedReminderSentAt" | "abandonedReminderSent2At";

type CohortOpts = {
  claimField: ClaimField;
  idleAtLeast: Date;
  notOlderThan: Date;
  variant: "first" | "final";
};

// Typed helpers so the "which reminder column" choice stays type-safe (no
// dynamic object keys, which Prisma's generated input types reject).
function stamp(field: ClaimField, value: Date | null) {
  return field === "abandonedReminderSentAt"
    ? { abandonedReminderSentAt: value }
    : { abandonedReminderSent2At: value };
}

const REMINDER_ERROR_CLASSES = new Map([
  ["TypeError", "TypeError"], ["SyntaxError", "SyntaxError"],
  ["AbortError", "AbortError"], ["TimeoutError", "TimeoutError"],
]);
const NETWORK_CODES = new Set([
  "ECONNRESET", "ECONNREFUSED", "ECONNABORTED", "ETIMEDOUT", "EPIPE", "ENETUNREACH", "EHOSTUNREACH",
  "ENOTFOUND", "EAI_AGAIN", "UND_ERR_CONNECT_TIMEOUT", "UND_ERR_HEADERS_TIMEOUT", "UND_ERR_BODY_TIMEOUT",
]);

class ReminderConfigurationError extends Error {}

function reminderErrorClass(error: unknown): string {
  if (error instanceof ReminderConfigurationError) return "ReminderConfigurationError";
  return error instanceof Error ? REMINDER_ERROR_CLASSES.get(error.name) ?? "Error" : "Error";
}

function errorCode(error: unknown): string {
  return error && typeof error === "object" && "code" in error && typeof error.code === "string"
    ? error.code : "";
}

function reminderFailure(error: unknown) {
  const errorClass = reminderErrorClass(error);
  const message = error instanceof Error ? error.message : "";
  const httpStatus = error && typeof error === "object"
    ? ("status" in error ? error.status : "statusCode" in error ? error.statusCode : undefined) : undefined;
  // sendEmail throws a fixed prefix followed by the provider's response body.
  const resendStatus = /^Resend send failed: (\d{3})\b/.exec(message)?.[1];
  const status = typeof httpStatus === "number" && Number.isInteger(httpStatus) && httpStatus >= 100 && httpStatus <= 599
    ? httpStatus : resendStatus ? Number(resendStatus) : undefined;
  if (status !== undefined) {
    const retryable = status === 408 || status === 429 || (status >= 500 && status <= 599);
    return { errorClass, status, retryable, message: retryable ? "Reminder provider temporarily unavailable" : "Reminder provider rejected the request" };
  }
  if (error instanceof ReminderConfigurationError) {
    return { errorClass, retryable: false, message: "Reminder email configuration missing" };
  }
  const code = errorCode(error);
  const cause = error && typeof error === "object" && "cause" in error ? error.cause : undefined;
  const causeCode = errorCode(cause);
  if (code === "UND_ERR_SOCKET" || causeCode === "UND_ERR_SOCKET") {
    return { errorClass, retryable: false, message: "Reminder socket request failed" };
  }
  const retryable = errorClass === "AbortError" || errorClass === "TimeoutError" || NETWORK_CODES.has(code)
    || (error instanceof Error && NETWORK_CODES.has(causeCode))
    || /^(?:fetch failed|failed to fetch|network error|(?:request |socket )?timed out|(?:request |socket )?timeout)$/i.test(message);
  return { errorClass, retryable, message: retryable ? "Reminder network request failed" : "Could not send reminder" };
}

async function releaseClaim(id: string, claimField: ClaimField, claimedAt: Date, claimUpdatedAt: Date, priorUpdatedAt: Date) {
  const where = { id, ...stamp(claimField, claimedAt) };
  let updatedAt = claimUpdatedAt;
  let restoredAt = priorUpdatedAt;
  // Keep a customer edit made while the email was in flight.
  for (let attempt = 0; attempt < 3; attempt++) {
    const { count } = await prisma.filing.updateMany({
      where: { ...where, updatedAt }, data: { ...stamp(claimField, null), updatedAt: restoredAt },
    });
    if (count) return restoredAt;
    const current = await prisma.filing.findFirst({ where, select: { updatedAt: true } });
    if (!current) return null;
    updatedAt = current.updatedAt;
    restoredAt = current.updatedAt;
  }
  throw new Error("Could not release reminder claim");
}

async function processCohort(issues: CronIssues, opts: CohortOpts) {
  const { claimField, idleAtLeast, notOlderThan, variant } = opts;

  const drafts = await prisma.filing.findMany({
    where: {
      ...abandonedDraftAudience(),
      prepaidPaymentRef: null,
      updatedAt: { lte: idleAtLeast, gte: notOlderThan },
      ...stamp(claimField, null),
    },
    include: { user: true },
    // Oldest first, so drafts nearest the cohort cutoff are never squeezed out by the cap.
    orderBy: [{ updatedAt: "asc" }, { id: "asc" }],
    take: COHORT_LIMIT,
  });
  const hitCap = drafts.length === COHORT_LIMIT;

  const results = {
    eligible: drafts.length,
    sent: 0,
    skipped: 0,
    errors: 0 as number,
    errorDetails: [] as string[],
  };

  for (const f of drafts) {
    if (!f.user?.email || !f.userId) {
      results.skipped++;
      continue;
    }
    // Claim the send slot BEFORE emailing so two overlapping cron runs can't
    // both pass the eligibility query and both email the same draft — the
    // conditional update only flips the field when it's still null, so exactly
    // one claim wins.
    const claimedAt = new Date();
    const [claim] = await prisma.filing.updateManyAndReturn({
      where: { id: f.id, prepaidPaymentRef: null, ...stamp(claimField, null), updatedAt: f.updatedAt },
      data: stamp(claimField, claimedAt),
      select: { updatedAt: true },
    });
    if (!claim) {
      results.skipped++;
      continue;
    }
    try {
      // The shared mailer stubs delivery without a key. Keep that path from
      // consuming the claim or printing reminder content in a cron run.
      if (!process.env.RESEND_API_KEY && !process.env.EMAIL_PREVIEW_DIR) throw new ReminderConfigurationError();
      const resumeLink = makeMagicLink(f.userId);
      const unsubscribeUrl = makeUnsubscribeLink(f.userId);
      await sendAbandonedDraftReminderEmail({
        locale: f.user.locale,
        email: f.user.email,
        recipientName: f.ownerName,
        llcName: f.llcName,
        resumeLink,
        unsubscribeUrl,
        variant,
      });
      results.sent++;
    } catch (err) {
      // Roll the claim back so a later run retries instead of never reminding.
      const restoredAt = await releaseClaim(f.id, claimField, claimedAt, claim.updatedAt, f.updatedAt)
        .catch((rollbackError: unknown) => {
          issues.errorDetails.push({
            filingId: f.id, errorClass: reminderErrorClass(rollbackError), message: "Could not release reminder claim",
          });
          return null;
        });
      results.errors++;
      const { retryable, ...detail } = reminderFailure(err);
      results.errorDetails.push(`${f.id}: ${detail.message}`);
      // It must be idle enough at the scheduled run and still in range two hours later.
      const eligibleForRetry = restoredAt
        && restoredAt.getTime() >= notOlderThan.getTime() + RETRY_LOOKAHEAD_MS
        && restoredAt.getTime() <= idleAtLeast.getTime() + DAY_MS;
      if (retryable && eligibleForRetry && !hitCap) issues.retryable++;
      else issues.errors++;
      issues.filingIds.add(f.id);
      issues.errorDetails.push({ filingId: f.id, ...detail });
    }
  }

  return results;
}
