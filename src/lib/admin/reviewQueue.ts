import { Prisma, type FilingStatus } from "@prisma/client";
import { isLegalHoliday } from "@/lib/federalHolidays";
import { filingCompletionIssues, structuredOwnerCompletenessWarnings, type CompletionInput } from "@/lib/completeness";
import { draftIntakeFrom, intakeTruncationWarnings, transactionDraftWarnings } from "@/lib/schemas";
import { isValidPbaCode } from "@/lib/irsCodes";

// PR 8 — admin review queue. Targets (owner decision D2): express = 72 hours
// from payment, standard = 7 business days (Mon–Fri, skipping the DC/federal
// legal holidays in federalHolidays.ts; dates evaluated in UTC).
export const EXPRESS_DUE_HOURS = 72;
export const STANDARD_DUE_BUSINESS_DAYS = 7;
export const REVIEW_QUEUE_LIMIT = 100;

const HOUR_MS = 3_600_000;
const DAY_MS = 24 * HOUR_MS;

function isBusinessDay(d: Date): boolean {
  const dow = d.getUTCDay();
  return dow !== 0 && dow !== 6 && !isLegalHoliday(d);
}

export function addBusinessDays(from: Date, days: number): Date {
  let cursor = from;
  let left = days;
  while (left > 0) {
    cursor = new Date(cursor.getTime() + DAY_MS);
    if (isBusinessDay(cursor)) left -= 1;
  }
  return cursor;
}

export function dueAt(f: { tier: string; paidAt: Date | null }): Date | null {
  if (!f.paidAt) return null;
  return f.tier === "express"
    ? new Date(f.paidAt.getTime() + EXPRESS_DUE_HOURS * HOUR_MS)
    : addBusinessDays(f.paidAt, STANDARD_DUE_BUSINESS_DAYS);
}

// "due in 5h" / "due in 3d" / "overdue 2d"; hours under 48h so the last two
// days before an express deadline stay precise. "—" when paidAt is unknown.
export function dueLabel(due: Date | null, now: Date = new Date()): { text: string; overdue: boolean } {
  if (!due) return { text: "—", overdue: false };
  const ms = due.getTime() - now.getTime();
  const hours = Math.floor(Math.abs(ms) / HOUR_MS);
  const span = hours < 48 ? `${hours}h` : `${Math.floor(hours / 24)}d`;
  return ms >= 0 ? { text: `due in ${span}`, overdue: false } : { text: `overdue ${span}`, overdue: true };
}

// Release gate (P0-1): at or past PDF_GENERATED but staff haven't released it,
// so the client can't see the package yet.
const AT_OR_PAST_PDF: ReadonlySet<FilingStatus> = new Set<FilingStatus>([
  "PDF_GENERATED",
  "SIGNATURE_PENDING",
  "SIGNED_UPLOADED",
  "FAXED",
  "CONFIRMED",
  "FAILED",
]);
export function isNotReleased(f: { status: FilingStatus; reviewApprovedAt: Date | null }): boolean {
  return AT_OR_PAST_PDF.has(f.status) && !f.reviewApprovedAt;
}

// The due clock only matters until staff release the package.
export function showsDueChip(f: { status: FilingStatus; reviewApprovedAt: Date | null }): boolean {
  return f.status !== "DRAFT" && !f.reviewApprovedAt;
}

// The list filters that also apply in the queue. They go into the SQL WHERE
// (as bound parameters, never interpolated) so they narrow the candidates
// BEFORE the LIMIT — otherwise a search for order #101 would find nothing.
export type ReviewQueueFilters = {
  q?: string;
  status?: FilingStatus;
  partner?: boolean; // true = partner filings only, false = direct only
  inReview?: boolean; // true = "In review only"
};

function likeContains(q: string): string {
  return `%${q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
}

// Ordered in SQL BEFORE the LIMIT so the 100 rows shown are the 100 most
// urgent, not the newest 100 re-sorted: express first, then pre-flight
// failed, then oldest payment (unknown paidAt last), then oldest order.
// Scope = awaiting review (same rule as the "Awaiting review" filter).
export function reviewQueueSql(filters: ReviewQueueFilters = {}): Prisma.Sql {
  const extra: Prisma.Sql[] = [];
  if (filters.status) extra.push(Prisma.sql`AND f."status" = CAST(${filters.status} AS "FilingStatus")`);
  if (filters.partner === true) extra.push(Prisma.sql`AND f."partnerId" IS NOT NULL`);
  if (filters.partner === false) extra.push(Prisma.sql`AND f."partnerId" IS NULL`);
  if (filters.inReview) extra.push(Prisma.sql`AND f."inReview" = true`);
  if (filters.q) {
    const like = likeContains(filters.q);
    extra.push(Prisma.sql`AND (f."llcName" ILIKE ${like} OR u."email" ILIKE ${like} OR f."id" = ${filters.q})`);
  }
  return Prisma.sql`
    SELECT f."id" FROM "Filing" f
    LEFT JOIN "User" u ON u."id" = f."userId"
    WHERE f."status" IN ('PAID', 'PDF_GENERATED')
      AND f."reviewApprovedAt" IS NULL
      AND f."adminHidden" = false
      AND f."supersededAt" IS NULL
      ${extra.length ? Prisma.join(extra, " ") : Prisma.empty}
    ORDER BY
      CASE WHEN f."tier" = 'express' THEN 0 ELSE 1 END,
      CASE WHEN f."preflightStatus" = 'failed' THEN 0 ELSE 1 END,
      f."paidAt" ASC NULLS LAST,
      f."createdAt" ASC
    LIMIT ${REVIEW_QUEUE_LIMIT}`;
}

export async function reviewQueueIds(
  db: { $queryRaw: <T>(query: Prisma.Sql) => Prisma.PrismaPromise<T> },
  filters: ReviewQueueFilters = {},
): Promise<string[]> {
  const rows = await db.$queryRaw<{ id: string }[]>(reviewQueueSql(filters));
  return rows.map((r) => r.id);
}

export function reviewQueueIntake(
  filing: CompletionInput & { status: FilingStatus; generatedPdfKey: string | null; llcMemberCount?: number | null },
  now = new Date(),
) {
  if (filing.status !== "PAID" && filing.status !== "PDF_GENERATED") return null;
  const { taxYearsCleared: _taxYearsCleared, reviewEmail: _reviewEmail, ...customerDraft } = draftIntakeFrom(filing.validationIssuesJson);
  const intakeWarnings = intakeTruncationWarnings(customerDraft.truncatedTextFields);
  for (const year of filing.taxYears) {
    for (const message of transactionDraftWarnings(customerDraft.transactionDrafts?.[year] ?? {})) {
      intakeWarnings.push(`Tax year ${year}: ${message}`);
    }
  }
  const warnings = new Set([
    ...filingCompletionIssues(filing, filing.yearData ?? [], now),
    ...structuredOwnerCompletenessWarnings(filing, customerDraft.ownerNameParts),
    ...intakeWarnings,
  ]);
  const latestTaxYear = filing.taxYears.reduce((latest, year) => Math.max(latest, year), 0) || now.getUTCFullYear() - 1;
  if (filing.llcBusinessCode && !isValidPbaCode(filing.llcBusinessCode, latestTaxYear)) warnings.add("llcBusinessCode");
  const eligibility = customerDraft.eligibilityAnswers;
  if (!eligibility && filing.llcMemberCount != null && filing.llcMemberCount > 1) {
    warnings.add(`LLC member count: ${filing.llcMemberCount}. This package requires a single-member LLC.`);
  }
  if (eligibility) {
    if (eligibility.isForeignOwnedSmllc !== true) warnings.add("eligibilityAnswers.isForeignOwnedSmllc");
    if (eligibility.isMultiMember !== false) warnings.add("eligibilityAnswers.isMultiMember");
    if (eligibility.hasEin !== true) warnings.add("eligibilityAnswers.hasEin");
  }
  const packageMissing = filing.status === "PAID" && !filing.generatedPdfKey;
  if (!packageMissing && !warnings.size) return null;
  return {
    warnings: Array.from(warnings),
    customerDraft: packageMissing ? customerDraft : {},
    packageMissing,
  };
}

// findMany can't keep the SQL order of an `id IN (...)` list; restore it.
export function orderByIds<T extends { id: string }>(rows: T[], ids: string[]): T[] {
  const rank = new Map(ids.map((id, i) => [id, i]));
  return [...rows].sort((a, b) => (rank.get(a.id) ?? Infinity) - (rank.get(b.id) ?? Infinity));
}

// Whose move is it on an order (admin Filings list grouping)? "staff": review
// and release, fax a signed package, or fix a failed fax. "client": released,
// waiting for the client to check and sign. "other": drafts, faxing, done.
export type Turn = "staff" | "client" | "other";
export const TURN_ORDER: readonly Turn[] = ["staff", "client", "other"];
// Statuses that can still need someone's move; fetched past the 100-row cap.
export const OPEN_WORK_STATUSES: FilingStatus[] = ["PAID", "PDF_GENERATED", "SIGNATURE_PENDING", "SIGNED_UPLOADED", "FAILED"];

// canFax: refaxDecision(f).kind === "allowed" (no fax in flight, claimed or delivered).
export function turnOf(
  f: { status: FilingStatus; reviewApprovedAt: Date | null; signedAt: Date | null; signedPdfKey: string | null },
  canFax: boolean,
): Turn {
  if (f.status === "FAILED") return "staff";
  if ((f.status === "PAID" || f.status === "PDF_GENERATED") && !f.reviewApprovedAt) return "staff";
  const signed = f.signedAt != null || f.signedPdfKey != null;
  const unsent = ["PDF_GENERATED", "SIGNATURE_PENDING", "SIGNED_UPLOADED"].includes(f.status) && canFax;
  if (unsent && (signed || f.status === "SIGNED_UPLOADED")) return "staff";
  if (["PAID", "PDF_GENERATED", "SIGNATURE_PENDING"].includes(f.status)) return "client";
  return "other";
}

// Group headings for each turn (admin Filings list, and v1 queueGroup).
export const TURN_LABELS: Record<Turn, { title: string; hint: string }> = {
  staff: { title: "Your turn", hint: "review and release, fax a signed package, or fix a failed fax" },
  client: { title: "Waiting on the client", hint: "released, they need to check and sign" },
  other: { title: "Everything else", hint: "drafts, faxing, delivered" },
};
