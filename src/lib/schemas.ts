import { isPdfEncodable, PDF_TEXT_MESSAGE } from "./pdfText";
import { z } from "zod";

// zod declares "sideEffects": false, so webpack drops the import that installs
// its English messages and every built-in check reached customers as a bare
// "Invalid input" (incident 2026-10-10, reasonable-cause step). Install the
// locale explicitly from our own module so it survives tree-shaking.
z.config(z.locales.en());
import { nextBusinessDay } from "@/lib/federalHolidays";
import { PREORDER_TAX_YEAR } from "@/lib/form1120Years";
import { form1120StatutoryDue, type Form1120StatutoryDue } from "@/lib/form1120DueDate";
import { MAX_USD_CENTS, PART_V_CATEGORIES, toPartVRow } from "@/lib/partV";
import { yearJsonRow } from "@/lib/yearJsonRows";
import { normalizeCountry } from "@/lib/pdf/textFormat";

export const checkoutEmailSchema = z.string().trim().max(254).pipe(z.email());
export const FORMATION_DATE_MESSAGE = "Enter a valid formation date in YYYY-MM-DD format";
export const YEAR_BEFORE_FORMATION_MESSAGE = "You can't file a tax year before the LLC existed — it was formed in {v0}";
export const ANNUAL_AMOUNT_FIELDS = ["totalAssetsYearEnd", "contributions", "distributions"] as const;
export const ANNUAL_AMOUNT_RANGE_MESSAGE = "This amount is outside the supported range. Our team will confirm it with you.";
export const INTAKE_AMOUNT_FORMAT_MESSAGE = "Check the amount in USD.";
export const INTAKE_AMOUNT_TRUNCATED_MESSAGE = "This amount was shortened. Check the amount in USD.";
export const NON_CASH_TRANSFER_TEXT_TRUNCATED_MESSAGE = "This transfer text was shortened. Please review it.";
export const TRANSACTION_DRAFT_TRUNCATED_MESSAGE = "Some transaction draft text was shortened.";
export const MANUAL_TRANSACTION_DRAFT_MESSAGE = "Complete the unfinished manual transaction when you can.";
export const BULK_TRANSACTION_DRAFT_MESSAGE = "Add the pasted transactions to the list when you can.";
export const BULK_TRANSACTION_LIMIT_MESSAGE = "The import limit for this year was reached (up to 2,000 rows). The remaining rows are saved in the paste box.";
export const BULK_TRANSACTION_REMAINDER_MESSAGE = "Some rows could not be kept in the paste box. Paste those rows again.";
export const MAX_INTAKE_PATCH_BYTES = 2 * 1024 * 1024;
export const MAX_ANNUAL_AMOUNT = MAX_USD_CENTS / 100;
export const US_ZIP_PATTERN = /^\d{5}(-\d{4})?$/;

export function isUsMailingCountry(country: string | null | undefined) {
  return /^(us|usa|united states(?: of america)?)$/i.test((normalizeCountry(country) || "USA").replace(/\./g, ""));
}

export const mailingZipSchema = (country: string | null | undefined) => isUsMailingCountry(country)
  ? z.string().trim().regex(US_ZIP_PATTERN, "Invalid ZIP")
  : z.string().trim();

export type IntakeWarning = { field: string; message: string } & (
  | { code: "yearBeforeFormation"; params: { formationYear: number } }
  | { code?: undefined }
);

export const eligibilityAnswersSchema = z.strictObject({
  isForeignOwnedSmllc: z.union([z.boolean(), z.literal("not_sure"), z.null()]),
  isMultiMember: z.union([z.boolean(), z.literal("not_sure"), z.null()]),
  hasEin: z.union([z.boolean(), z.literal("not_sure"), z.null()]),
});

export type EligibilityAnswers = z.infer<typeof eligibilityAnswersSchema>;

export const ownerNamePartsSchema = z.strictObject({
  first: z.string().max(2000),
  middle: z.string().max(2000),
  last: z.string().max(2000),
});

export const annualAmountInputsSchema = z.partialRecord(z.enum(ANNUAL_AMOUNT_FIELDS), z.string());
export const BULK_PASTE_MAX = 200_000;
export const transactionDraftSchema = z.strictObject({
  moneyMoved: z.literal("yes").optional(),
  manualTotals: z.partialRecord(z.enum(["contributions", "distributions"]), z.boolean()).optional(),
  manualEntry: z.strictObject({
    date: z.string(),
    description: z.string(),
    amountUsd: z.string(),
    amountInputTruncated: z.literal(true).optional(),
    category: z.enum(PART_V_CATEGORIES),
  }).optional(),
  bulkPaste: z.string().optional(),
  bulkPasteTruncated: z.literal(true).optional(),
  bulkPasteLimitReached: z.literal(true).optional(),
});
export type TransactionDraft = z.infer<typeof transactionDraftSchema>;

const draftIntakeSchema = z.object({
  eligibilityAnswers: eligibilityAnswersSchema.optional(),
  ownerNameParts: ownerNamePartsSchema.optional(),
  llcDateIncorporated: z.string().optional(),
  dissolvedAt: z.string().optional(),
  extensionTransmittedAt: z.string().optional(),
  extensionAnswerYear: z.number().int().optional(),
  taxYearsCleared: z.literal(true).optional(),
  reviewEmail: z.string().optional(),
  annualAmounts: z.record(z.string(), z.partialRecord(z.enum(ANNUAL_AMOUNT_FIELDS), z.string())).optional(),
  transactionDrafts: z.record(z.string(), transactionDraftSchema).optional(),
  truncatedTextFields: z.array(z.string()).optional(),
});

export function transactionDraftWarnings(draft: TransactionDraft) {
  const bulkWarning = bulkTransactionDraftWarning(draft);
  return [
    ...(draft.manualEntry ? [MANUAL_TRANSACTION_DRAFT_MESSAGE] : []),
    ...(bulkWarning ? [bulkWarning] : []),
  ];
}

export function bulkTransactionDraftWarning(draft: TransactionDraft) {
  if (draft.bulkPasteTruncated) return BULK_TRANSACTION_REMAINDER_MESSAGE;
  if (draft.bulkPasteLimitReached) return BULK_TRANSACTION_LIMIT_MESSAGE;
  return draft.bulkPaste ? BULK_TRANSACTION_DRAFT_MESSAGE : undefined;
}

export function intakeTruncationMessage(field: string) {
  const yearField = /^yearData\.\d{4}\.(.+)$/.exec(field)?.[1];
  if (yearField === "transactionDraft") return TRANSACTION_DRAFT_TRUNCATED_MESSAGE;
  if (ANNUAL_AMOUNT_FIELDS.some((field) => field === yearField)) return INTAKE_AMOUNT_TRUNCATED_MESSAGE;
  return INTAKE_TEXT_TRUNCATED_MESSAGE;
}

export function intakeTruncationWarnings(fields: string[] = []) {
  return fields.map((field) => {
    const yearField = /^yearData\.(\d{4})\.(.+)$/.exec(field);
    const label = yearField ? `Tax year ${yearField[1]}, ${yearField[2]}` : field;
    return `${label}: ${intakeTruncationMessage(field)}`;
  });
}

// The retired AI validation column is already included in authorized draft
// payloads. A namespace keeps intake answers distinct from historical results.
export const DRAFT_INTAKE_KEY = "customerDraft";

export function draftIntakeFrom(value: unknown): z.infer<typeof draftIntakeSchema> {
  const entry = value && typeof value === "object" && DRAFT_INTAKE_KEY in value
    ? value[DRAFT_INTAKE_KEY]
    : undefined;
  const parsed = draftIntakeSchema.safeParse(entry);
  return parsed.success ? parsed.data : {};
}

export function isRealDateOnly(value: string): boolean {
  if (!DATE_ONLY_RE.test(value)) return false;
  const parsed = new Date(value);
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}

export function storedDateOnly(value: Date | string | null | undefined): string | null {
  if (value == null || !Number.isFinite(new Date(value).getTime())) return null;
  const day = (value instanceof Date ? value.toISOString() : value).slice(0, 10);
  return isRealDateOnly(day) ? day : null;
}

export const DATE_ONLY_RE = /^\d{4}-\d{2}-\d{2}$/;
export const PRIOR_FORM_5472_ANSWERS = ["yes", "no", "not_sure"] as const;
export const NON_CASH_TRANSFER_DIRECTIONS = ["in", "out"] as const;
export const ITIN_IN_FTIN_MESSAGE =
  "This looks like a U.S. ITIN. Put it in the ITIN field instead.";

// Longest per-year reasonable-cause answer (rcsWhyMissed / rcsWhenLearned).
// Shared with the wizard so the browser can warn before saving.
// Matches the filing-level narrative cap; the statement page wraps and paginates
// (drawParagraph → ensureSpace), so a long answer flows onto further pages.
export const RCS_TEXT_MAX = 20000;
export const INTAKE_TEXT_TRUNCATED_MESSAGE = "This answer was shortened to 20,000 characters.";
export function rcsTooLongMessage(length: number, max = RCS_TEXT_MAX): string {
  return `Keep this to ${max.toLocaleString("en-US")} characters or fewer (it is ${length.toLocaleString("en-US")}).`;
}

const optionalTrimmedString = (max = RCS_TEXT_MAX) =>
  z
    .string()
    .trim()
    .superRefine((s, ctx) => {
      if (s.length > max) ctx.addIssue({ code: "custom", message: rcsTooLongMessage(s.length, max) });
    })
    .refine(isPdfEncodable, PDF_TEXT_MESSAGE)
    .optional()
    .nullable();

export function looksLikeUsItin(value: string | null | undefined): boolean {
  const digits = (value ?? "").replace(/\D/g, "");
  return digits.length === 9 && digits.startsWith("9");
}

export const EIN_FORMAT_MESSAGE = "EIN must be 9 digits (XX-XXXXXXX)";
export const EIN_DEGENERATE_MESSAGE = "Enter the EIN exactly as it appears on your IRS letter.";

function isDegenerateEin(value: string): boolean {
  const digits = value.replace(/\D/g, "");
  return digits.length === 9 && /^(\d)\1{8}$/.test(digits);
}

// EIN must be 9 digits, optionally formatted XX-XXXXXXX
export const einSchema = z
  .string()
  .trim()
  .regex(/^\d{2}-?\d{7}$/, EIN_FORMAT_MESSAGE)
  .refine((s) => !isDegenerateEin(s), EIN_DEGENERATE_MESSAGE)
  .transform((s) => (s.includes("-") ? s : `${s.slice(0, 2)}-${s.slice(2)}`));

export const entitySchema = z.object({
  llcName: z.string().trim().min(2, "Required").refine(isPdfEncodable, PDF_TEXT_MESSAGE),
  llcEin: einSchema,
  llcAddress: z.string().trim().min(3, "Required").refine(isPdfEncodable, PDF_TEXT_MESSAGE),
  llcCity: z.string().trim().min(1, "Required").refine(isPdfEncodable, PDF_TEXT_MESSAGE),
  llcState: z.string().trim().length(2, "2-letter state code").refine(isPdfEncodable, PDF_TEXT_MESSAGE),
  llcZip: mailingZipSchema("USA"),
  llcCountryBusiness: z.string().trim().min(1, "Required").max(2000).refine(isPdfEncodable, PDF_TEXT_MESSAGE),
  llcAddressIsRegisteredAgentOnly: z.boolean().optional().nullable(),
  priorForm5472Filed: z.enum(PRIOR_FORM_5472_ANSWERS).optional().nullable(),
  llcDateIncorporated: z
    .string()
    .refine(isRealDateOnly, FORMATION_DATE_MESSAGE),
  // State of formation (generator 2.4.0). Never an error: the API stores the
  // 2-letter code or null and staff pre-flight asks for a missing one.
  llcFormationState: z.string().optional().nullable(),
  llcBusinessActivity: z.string().trim().min(2, "Required").refine(isPdfEncodable, PDF_TEXT_MESSAGE),
  llcBusinessCode: z
    .string()
    .trim()
    .regex(/^\d{6}$/, "6-digit NAICS code"),
});

// Raw object schema — used as the base for derived form schemas (e.g. the
// wizard's OwnerStep splits ownerName into first/middle/last). Kept separate
// from the refined `ownerSchema` because `.omit()` / `.extend()` can't be
// called on a ZodEffects (the result of `.superRefine()`).
export const ownerBaseSchema = z.object({
  ownerName: z.string().trim().min(2, "Required").refine(isPdfEncodable, PDF_TEXT_MESSAGE),
  ownerAddress: z.string().trim().min(3, "Required").refine(isPdfEncodable, PDF_TEXT_MESSAGE),
  ownerCountryCitizenship: z.string().trim().min(2, "Required").refine(isPdfEncodable, PDF_TEXT_MESSAGE),
  ownerCountryTaxResidence: z.string().trim().min(2, "Required").refine(isPdfEncodable, PDF_TEXT_MESSAGE),
  ownerCountryBusiness: z.string().trim().min(2, "Required").refine(isPdfEncodable, PDF_TEXT_MESSAGE),
  ownerHasFtin: z.boolean().optional().nullable(),
  ownerNoPostalCode: z.boolean().optional().nullable(),
  ownerFtin: z.string().trim().max(2000).refine(isPdfEncodable, PDF_TEXT_MESSAGE).optional().nullable().or(z.literal("")),
  ownerItin: z.string().trim().refine(isPdfEncodable, PDF_TEXT_MESSAGE).optional().or(z.literal("")),
  // IRS Instructions for Form 5472: the reference ID must be alphanumeric with
  // no special characters or spaces, 50 chars or less. Reject hyphens etc. so
  // a manually-entered ID like "SMITH-J-A7B2" can't reach the PDF.
  ownerReferenceId: z
    .string()
    .trim()
    .regex(/^[A-Za-z0-9]{1,50}$/, "Letters and numbers only, no spaces or symbols (max 50)")
    .optional()
    .or(z.literal("")),
});

export function refineOwnerFtin(
  val: { ownerHasFtin?: boolean | null; ownerFtin?: string | null },
  ctx: z.RefinementCtx,
) {
  const ftin = (val.ownerFtin ?? "").trim();
  if (ftin && looksLikeUsItin(ftin)) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      message: ITIN_IN_FTIN_MESSAGE,
      path: ["ownerFtin"],
    });
  }
  if (val.ownerHasFtin !== false && !ftin) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      message: "Required",
      path: ["ownerFtin"],
    });
  }
}

// Per IRS Form 5472 line 4b: must have either US ITIN OR a reference ID.
// Exported as a plain refiner callback so derived schemas in the wizard can
// reuse the same rule (they can't import a refined schema and then call
// `.omit()` on it — `.omit()` is only defined on ZodObject, not ZodEffects).
export function refineUsIdOrReferenceId(
  val: { ownerItin?: string; ownerReferenceId?: string },
  ctx: z.RefinementCtx,
) {
  const hasItin = !!val.ownerItin && val.ownerItin.length > 0;
  const hasRef = !!val.ownerReferenceId && val.ownerReferenceId.length > 0;
  if (!hasItin && !hasRef) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      message: "Required if you don't have a US ITIN",
      path: ["ownerReferenceId"],
    });
  }
}

export const ownerSchema = ownerBaseSchema
  .superRefine(refineOwnerFtin)
  .superRefine(refineUsIdOrReferenceId);

const controlCharacter = new RegExp("\\p{Cc}", "u");
export const yearRowIdSchema = z.string().min(1).max(100).refine((id) => !controlCharacter.test(id)).optional();
const customerYearRowIdSchema = z.preprocess((id) => yearRowIdSchema.safeParse(id).data, yearRowIdSchema);
const partVRowDraft = (row: unknown) => yearJsonRow(row) ?? toPartVRow(row);
export const partVRowDraftsSchema = z.array(z.preprocess(partVRowDraft, z.looseObject({ id: yearRowIdSchema })));
export const customerPartVRowDraftsSchema = z.array(z.preprocess(partVRowDraft, z.looseObject({ id: customerYearRowIdSchema })));

export const nonCashTransferSchema = z.object({
  id: yearRowIdSchema,
  date: z.string().trim().refine(isRealDateOnly, "Use YYYY-MM-DD"),
  direction: z.enum(NON_CASH_TRANSFER_DIRECTIONS),
  description: z.string().trim().min(1, "Required").max(2000).refine(isPdfEncodable, PDF_TEXT_MESSAGE),
  fairMarketValueCents: z.number().int().min(0).max(MAX_USD_CENTS),
  valuationMethod: z.string().trim().min(1, "Required").max(2000).refine(isPdfEncodable, PDF_TEXT_MESSAGE),
  alsoInPartV: z.boolean().nullish(),
});

export const nonCashTransfersSchema = z.array(nonCashTransferSchema);

// Draft rows retain incomplete values. Package mapping uses the filing-quality schema.
const nonCashDraftText = z.string().refine((value) => !value.includes("\0"));
export const NON_CASH_TRANSFER_TEXT_FIELDS = ["description", "valuationMethod"] as const;
const nonCashTransferTextField = z.enum(NON_CASH_TRANSFER_TEXT_FIELDS);
export type NonCashTransferTextField = z.infer<typeof nonCashTransferTextField>;

const MAX_NON_CASH_TRANSFER_TEXT_BYTES = 1_000;

export function clipNonCashTransferText(text: string): { text: string; truncated?: true } {
  const encoder = new TextEncoder();
  if (encoder.encode(text).length <= MAX_NON_CASH_TRANSFER_TEXT_BYTES) return { text };
  // encodeInto only writes complete code points and reports the prefix in UTF-16 units.
  const { read } = encoder.encodeInto(text, new Uint8Array(MAX_NON_CASH_TRANSFER_TEXT_BYTES));
  return { text: text.slice(0, read), truncated: true };
}

export const nonCashTransferDraftRowSchema = z.strictObject({
  id: yearRowIdSchema,
  date: nonCashDraftText.max(RCS_TEXT_MAX).nullish(),
  direction: z.enum([...NON_CASH_TRANSFER_DIRECTIONS, ""]).nullish(),
  description: nonCashDraftText.nullish(),
  fairMarketValueCents: z.number().nullish(),
  fairMarketValueInput: nonCashDraftText.nullish(),
  fairMarketValueTruncated: z.literal(true).optional(),
  valuationMethod: nonCashDraftText.nullish(),
  alsoInPartV: z.boolean().nullish(),
  textTruncated: z.boolean().optional(),
  textTruncatedFields: z.array(nonCashTransferTextField).max(2).optional(),
});

export const nonCashTransferDraftsSchema = z.array(nonCashTransferDraftRowSchema.extend({ id: customerYearRowIdSchema }));

// The last COMPLETED tax year — a filing can't be for a year that hasn't
// ended yet. Bounds both the wizard picker and the server-side validation.
export const lastCompletedTaxYear = new Date().getUTCFullYear() - 1;

// The calendar year still in progress. Only a FINAL short-year return can be
// filed for it: when the LLC is dissolved or closed mid-year its tax year ends
// on that date, so the return becomes due before the calendar year is over.
// Every other filer can only PRE-ORDER it (src/lib/preorder.ts): they pay now
// and submit once the year has ended and its Form 1120 exists.
export const currentTaxYear = new Date().getUTCFullYear();

// Single source of truth for the upper bound: the year on pre-order, or the
// in-progress year for a final return. Partner filings are never pre-orders,
// so their callers pass allowPreorder = false.
//
// STALENESS: reads the clock on every call rather than the module-level
// constants above. A long-lived server process started in December would
// otherwise keep enforcing last year's bound after New Year, rejecting the
// year that just became filable. The constants stay for display callers that
// render once per request anyway.
export function maxSelectableTaxYear(isFinalReturn: boolean, now = new Date(), allowPreorder = true): number {
  const nowYear = now.getUTCFullYear();
  if (isFinalReturn) return nowYear;
  return allowPreorder ? Math.max(nowYear - 1, PREORDER_TAX_YEAR) : nowYear - 1;
}

export function formationYearFrom(value: Date | string | number | null | undefined): number | null {
  if (typeof value === "number" && Number.isInteger(value)) return value;
  if (value == null || value === "") return null;
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return null;
  return date.getUTCFullYear();
}

export function minSelectableTaxYear(
  formationDateOrYear?: Date | string | number | null,
): number {
  const formationYear = formationYearFrom(formationDateOrYear);
  return Math.max(2018, formationYear ?? 2018);
}

export function selectableTaxYears(
  isFinalReturn: boolean,
  formationDateOrYear?: Date | string | number | null,
  now = new Date(),
  allowPreorder = true,
): number[] {
  const minYear = minSelectableTaxYear(formationDateOrYear);
  const maxYear = maxSelectableTaxYear(isFinalReturn, now, allowPreorder);
  if (maxYear < minYear) return [];
  return Array.from({ length: maxYear - minYear + 1 }, (_, i) => minYear + i);
}

// ─── Dissolution date (final short-year returns) ─────────────────────────────
// A final return does NOT cover 01/01–12/31: the tax year ends the day the LLC
// was dissolved, so the forms must show Jan 1 → that date. The date is
// therefore mandatory whenever isFinalReturn is set, and must sit inside the
// year being filed (a date in another year would describe a period the return
// doesn't cover) and in the past (an LLC can't already be dissolved on a day
// that hasn't happened).
// Shared by the wizard and the PATCH route so the browser and the server
// can show the same warnings.
export const DISSOLVED_AT_REQUIRED = "Enter the date the LLC was dissolved";
export const DISSOLVED_AT_FORMAT = "Use YYYY-MM-DD";
export const DISSOLVED_AT_OUT_OF_RANGE =
  "The dissolution date must fall within the tax year being filed";
export const DISSOLVED_AT_FUTURE = "The dissolution date cannot be in the future";
// An LLC cannot be dissolved before it existed. Catches the transposed-date
// typo (formation and dissolution swapped) and a mis-keyed year, either of
// which would otherwise print a negative-length tax period on the forms.
export const DISSOLVED_AT_BEFORE_FORMATION =
  "The dissolution date cannot be before the LLC was formed";

/**
 * Validates a `YYYY-MM-DD` dissolution date against the years being filed.
 * Returns the error message, or null when the value is acceptable.
 *
 * `taxYears` is the full selection; the short year always belongs to the
 * LATEST year in the package — earlier years in a DIIRSP catch-up are ordinary
 * full years. An empty selection skips the range check (the year-scope schema
 * reports the missing years separately).
 *
 * `formedAt` is the LLC's formation date (`llcDateIncorporated`). When both
 * dates are known the dissolution must be on or after it — a first-and-final
 * filer's short year runs formation → dissolution, so a dissolution that
 * precedes formation describes an impossible period. Skipped when the
 * formation date isn't on file yet (the entity step may not have run).
 */
export function validateDissolvedAt(
  value: string | null | undefined,
  taxYears: number[],
  formedAt?: Date | string | null,
): string | null {
  const raw = typeof value === "string" ? value.trim() : "";
  if (!raw) return DISSOLVED_AT_REQUIRED;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(raw)) return DISSOLVED_AT_FORMAT;

  const [year, month, day] = raw.split("-").map(Number);
  const asUtc = Date.UTC(year, month - 1, day);
  const parsed = new Date(asUtc);
  // Reject impossible calendar dates ("2026-02-31" would otherwise roll over
  // into March and silently shorten the period to the wrong day).
  if (
    parsed.getUTCFullYear() !== year ||
    parsed.getUTCMonth() !== month - 1 ||
    parsed.getUTCDate() !== day
  ) {
    return DISSOLVED_AT_FORMAT;
  }

  if (taxYears.length > 0 && year !== Math.max(...taxYears)) {
    return DISSOLVED_AT_OUT_OF_RANGE;
  }

  // Compare date-to-date in UTC so "dissolved today" stays valid regardless of
  // the time of day the request arrives.
  const now = new Date();
  const todayUtc = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  if (asUtc > todayUtc) return DISSOLVED_AT_FUTURE;

  // Compare on the calendar day in UTC — both values are date-only instants
  // (UTC midnight), so same-day formation-and-dissolution stays valid.
  if (formedAt != null) {
    const formed = formedAt instanceof Date ? formedAt : new Date(formedAt);
    if (!Number.isNaN(formed.getTime())) {
      const formedUtc = Date.UTC(
        formed.getUTCFullYear(),
        formed.getUTCMonth(),
        formed.getUTCDate(),
      );
      if (asUtc < formedUtc) return DISSOLVED_AT_BEFORE_FORMATION;
    }
  }

  return null;
}

// ─── Filing deadline / delinquency (single source of truth) ──────────────────
// IRS due date for the Form 5472 / pro forma 1120 package covering `taxYear`.
// The rule itself lives in src/lib/form1120DueDate.ts (shared with the
// compliance calendar); this block maps the product's calendar-year model onto
// it. Normal calendar year: 15th day of the 4th month after year end = April
// 15, taxYear+1. Final SHORT year (dissolvedAt inside taxYear): the tax year
// ends on the dissolution date, so the deadline is the 15th day of the 4th
// month after the month the short year ends — NOT the following April 15. A
// return dissolved early in the year is therefore already due (and can be
// delinquent) months before a full-year return would be.
//
// June rule (owner decision 2026-09-30, applied to the pro forma 1120): a short
// year ending anytime in June is treated as ending June 30, and a June 30 year
// that began before 1 January 2026 is due on the 15th day of the 3rd month
// (September 15) with a 7-month Form 7004 extension (to April 15). From tax
// year 2026 a June dissolution uses the general rule (October 15, 6 months).
//
// Section 7503 roll: a deadline falling on a Saturday, Sunday, or legal
// holiday moves to the next business day. The holiday table and observed-date
// shifts live in federalHolidays.ts so this deadline math stays date-only UTC.
export function filingDueDateUtc(
  taxYear: number,
  dissolvedAt?: Date | string | null,
): number {
  const raw = filingDueRule(taxYear, dissolvedAt).originalStatutoryUtc;
  return nextBusinessDay(new Date(raw)).getTime();
}

/**
 * The Form 1120 due-date rule and unrolled dates for `taxYear`, cut short by
 * `dissolvedAt` when that date falls inside the year. Exposed so callers (the
 * deadline calculator) can say which rule produced a date without re-deriving it.
 */
export function filingDueRule(
  taxYear: number,
  dissolvedAt?: Date | string | null,
): Form1120StatutoryDue {
  // A calendar-year LLC's tax year — full, first (from formation) or final —
  // always begins inside `taxYear`, so 1 January of `taxYear` answers the June
  // rule's "begins before January 1, 2026" test exactly.
  const start = `${String(taxYear).padStart(4, "0")}-01-01`;
  if (dissolvedAt != null) {
    const d = dissolvedAt instanceof Date ? dissolvedAt : new Date(dissolvedAt);
    // Only a dissolution that actually falls in `taxYear` shortens it. An
    // invalid date, or one in another year, falls through to the normal rule.
    if (!Number.isNaN(d.getTime()) && d.getUTCFullYear() === taxYear) {
      return form1120StatutoryDue(start, taxYear, d.getUTCMonth() + 1);
    }
  }
  return form1120StatutoryDue(start, taxYear, 12);
}

const ONE_DAY_MS = 24 * 60 * 60 * 1000;

// Human-readable deadline for display ("November 16, 2026"). Rendered in UTC so
// the printed day matches the instant filingDueDateUtc() returns regardless of
// the server's or the reader's timezone.
export function formatDueDate(utcMs: number): string {
  return new Date(utcMs).toLocaleDateString("en-US", {
    timeZone: "UTC",
    month: "long",
    day: "numeric",
    year: "numeric",
  });
}

// A year is delinquent once its filing deadline has passed. Callers pass the
// dissolution date ONLY for a final return (null otherwise) so the short-year
// deadline is applied to the exact year that was cut short and nothing else.
export function isYearDelinquent(
  taxYear: number,
  dissolvedAt?: Date | string | null,
  extension?: ExtensionFacts | null,
  now: Date = new Date(),
): boolean {
  // "I'm not sure" defers THIS year's determination to human review — the one
  // year the extension could affect is not asserted late (no false delinquency
  // admission) and not asserted timely (no dropped protection); the accountant
  // confirms by email before anything is faxed. Because callers pass extension
  // facts only for max(taxYears), earlier bundle years — which no 7004 could
  // rescue — still compute from the calendar and keep their reasonable-cause
  // protection.
  if (extensionUnclear(extension, taxYear, dissolvedAt)) return false;
  // The due-date helpers return UTC MIDNIGHT AT THE START of the due day, so a
  // naive `now > dueMs` marks a return late the moment its own due date begins
  // (00:00 UTC = the evening of the 14th in the US). A return is timely THROUGH
  // the whole due day: it only becomes delinquent at the start of the NEXT day.
  // Hence the +1-day offset and the >= (an instant exactly at the start of the
  // day after the deadline is already late).
  return now.getTime() >= effectiveDueDateUtc(taxYear, dissolvedAt, extension) + ONE_DAY_MS;
}

// The extension facts the PACKAGE GENERATOR applies to a year (generator
// 2.3.0, orchestrator decision D2, docs/filing-package-rules.md "Filing status").
// A "not sure" Form 7004 answer is treated as NO extension: a year past its
// original due date is late and gets its own reasonable cause statement, and
// the order keeps its "extension unclear" flag for the reviewer. Every other
// answer passes through unchanged, so the reviewer-only June 30 short-year
// deferral (extensionUnclear on a "yes") still applies.
//
// Customer-facing callers (wizard, completeness, isDiirsp) keep using
// isYearDelinquent(), whose "not sure" deferral is unchanged.
export function packageExtensionFacts(extension: ExtensionFacts | null | undefined): ExtensionFacts | null {
  if (!extension) return null;
  if (extension.filed === "not_sure") return { filed: "no", transmittedAt: null };
  return extension;
}

export function isYearDelinquentForPackage(
  taxYear: number,
  dissolvedAt?: Date | string | null,
  extension?: ExtensionFacts | null,
  now: Date = new Date(),
): boolean {
  return isYearDelinquent(taxYear, dissolvedAt, packageExtensionFacts(extension), now);
}

// ─── Form 7004 extension gate ────────────────────────────────────────────────
// Whether a return is late is a LEGAL CHARACTERISATION, and the wizard used to
// infer it purely from the calendar — which misclassified every validly
// extended filer as delinquent (live incident, 2026-08-25: a customer with a
// timely Form 7004 was forced through the reasonable-cause path). The rule now:
// a characterisation must trace to a customer-supplied fact. The extension
// answer is that fact.
//
// A Form 7004 covers ONE tax year. On a multi-year catch-up the only year an
// extension can still rescue is the latest one (earlier years' extended windows
// have passed too, and the math would say so anyway) — callers pass the
// extension facts ONLY for year === max(taxYears) and null for the rest.

export type ExtensionAnswer = "yes" | "no" | "not_sure";

export type ExtensionFacts = {
  filed: string | null; // "yes" | "no" | "not_sure" | null = not yet asked
  transmittedAt: Date | string | null;
};

function toUtcMs(value: Date | string | null | undefined): number | null {
  if (value == null) return null;
  const d = value instanceof Date ? value : new Date(value);
  return Number.isNaN(d.getTime()) ? null : d.getTime();
}

// A 7004 only buys time when it was itself transmitted by the ORIGINAL due
// date. Compared against the rolled original due date (§7503 applies to the
// extension application the same as to the return).
export function isExtensionValid(
  taxYear: number,
  dissolvedAt: Date | string | null | undefined,
  extension: ExtensionFacts | null | undefined,
): boolean {
  if (!extension || extension.filed !== "yes") return false;
  if (extension.transmittedAt == null) return true;
  const sent = toUtcMs(extension.transmittedAt);
  if (sent === null) return false;
  // INVARIANT: `transmittedAt` is a DATE-ONLY value (UTC midnight at the start
  // of the transmission day), and filingDueDateUtc() is likewise midnight at the
  // start of the due day. So a 7004 sent ON the due date compares equal and
  // validates — which is why this stays `<=` with NO +1-day offset, unlike
  // isYearDelinquent() above (which compares a wall-clock instant, not a date).
  return sent <= filingDueDateUtc(taxYear, dissolvedAt);
}

// Effective due date = original due date, plus the Form 7004 extension when a
// valid one exists: six calendar months, or seven for the pre-2026 June rule
// (see filingDueRule). The months extend the RAW statutory date (so April 15 →
// October 15, a short-year November 15 → May 15 of the next year, and a
// pre-2026 June short year's September 15 → April 15); the weekend roll is
// applied after, to the date that actually governs.
export function effectiveDueDateUtc(
  taxYear: number,
  dissolvedAt?: Date | string | null,
  extension?: ExtensionFacts | null,
): number {
  const due = filingDueRule(taxYear, dissolvedAt);
  const raw = isExtensionValid(taxYear, dissolvedAt, extension)
    ? due.extendedStatutoryUtc
    : due.originalStatutoryUtc;
  return nextBusinessDay(new Date(raw)).getTime();
}

// "I'm not sure / my agent may have filed one" must NOT be collapsed into
// either answer: defaulting it to late forces a false delinquency admission,
// defaulting it to timely strips the $25,000 protection. The wizard suppresses
// the reasonable-cause step (no false admission ON THE FORMS) and the order is
// flagged for the accountant — who already reviews every package before fax —
// to confirm by email. This helper is the single definition of that state.
export function extensionUnclear(
  extension: ExtensionFacts | null | undefined,
  taxYear?: number,
  dissolvedAt?: Date | string | null,
): boolean {
  if (extension?.filed === "not_sure") return true;
  if (extension?.filed !== "yes" || taxYear === undefined || dissolvedAt == null) return false;

  const d = dissolvedAt instanceof Date ? dissolvedAt : new Date(dissolvedAt);
  if (Number.isNaN(d.getTime())) return false;

  // docs/reviews/5472-irs-rule-citations.md, R8 addendum: a final short year
  // ending June 30 before 2026 may fall under the C-corp 7-month extension
  // exception. Defer to reviewer rather than classify it late or timely here.
  // Since 2026-09-30 the due-date math applies that rule (filingDueRule: 3rd
  // month, 7 months); this reviewer deferral is kept unchanged until the owner
  // decides to drop it (note it checks June 30 only, the rule any June day).
  return (
    taxYear < 2026 &&
    d.getUTCFullYear() === taxYear &&
    d.getUTCMonth() === 5 &&
    d.getUTCDate() === 30
  );
}

// An unanswered extension can change the latest year's classification only
// after its original deadline and through the last possible extended deadline.
export function extensionAnswerRequired(
  filing: {
    taxYears: number[];
    isFinalReturn: boolean;
    dissolvedAt: Date | string | null;
    extensionFiled: string | null;
  },
  now = new Date(),
): boolean {
  if (filing.taxYears.length === 0 || ["yes", "no", "not_sure"].includes(filing.extensionFiled ?? "")) return false;
  const year = Math.max(...filing.taxYears);
  const dissolved = filing.isFinalReturn ? filing.dissolvedAt : null;
  if (!isYearDelinquent(year, dissolved, null, now)) return false;
  const hypotheticallyValid = { filed: "yes", transmittedAt: new Date(filingDueDateUtc(year, dissolved)) };
  return !isYearDelinquent(year, dissolved, hypotheticallyValid, now);
}

// Both factories build a NEW schema on every call and read the upper bound from
// maxSelectableTaxYear() at that moment (which reads the clock — see its note).
// Nothing here closes over the module-level lastCompletedTaxYear/currentTaxYear
// constants: a server process alive across New Year's Eve would otherwise keep
// rejecting the year that just became filable until it restarted.
export function makeYearScopeSchema(
  isFinalReturn: boolean,
  formationDateOrYear?: Date | string | number | null,
  now = new Date(),
  allowPreorder = true,
) {
  const minYear = minSelectableTaxYear(formationDateOrYear);
  return z.object({
    taxYears: z
      .array(z.number().int().min(minYear).max(maxSelectableTaxYear(isFinalReturn, now, allowPreorder)))
      .min(1, "Select at least one year"),
  });
}

export function makeYearDataSchema(
  isFinalReturn: boolean,
  formationDateOrYear?: Date | string | number | null,
  now = new Date(),
) {
  const minYear = minSelectableTaxYear(formationDateOrYear);
  return z.object({
    taxYear: z.number().int().min(minYear).max(maxSelectableTaxYear(isFinalReturn, now)),
    totalAssetsYearEnd: z.coerce.number().min(0),
    contributions: z.coerce.number().min(0),
    distributions: z.coerce.number().min(0),
    noReportableTransactions: z.boolean().optional(),
    nonCashTransfers: nonCashTransfersSchema.optional().nullable(),
    rcsWhyMissed: optionalTrimmedString(),
    rcsWhenLearned: optionalTrimmedString(),
    rcsNoIrsNoticeConfirmed: z.boolean().optional().nullable(),
  });
}

// Ordinary (non-final-return) bounds. Kept as standalone exports because most
// call sites have no final-return context.
// NOTE: these are built ONCE at module load, so their upper bound freezes at
// the year the process started. Validation paths must call the factories (which
// re-read the clock); these constants exist for the derived types below and for
// one-shot/per-request use.
export const yearScopeSchema = makeYearScopeSchema(false);

export const yearDataSchema = makeYearDataSchema(false);

export const yearDataListSchema = z.object({
  years: z.array(yearDataSchema).min(1),
});

export const reasonableCauseNarrativeSchema = z.string().max(20000).refine(isPdfEncodable, PDF_TEXT_MESSAGE);
export const statementTextSchema = z.string().refine(isPdfEncodable, PDF_TEXT_MESSAGE);

// A single Part IV/V reportable transaction. These amounts become the actual
// dollar figures on the IRS forms, so validate strictly: amountCents must be a
// finite integer (no NaN/"abc"), and the descriptive fields must be non-empty.
export const reportableTransactionSchema = z.object({
  id: yearRowIdSchema,
  date: z.string().trim().min(1).refine(isPdfEncodable, PDF_TEXT_MESSAGE),
  description: z.string().trim().min(1).refine(isPdfEncodable, PDF_TEXT_MESSAGE),
  counterparty: z.string().trim().refine(isPdfEncodable, PDF_TEXT_MESSAGE).optional(),
  amountCents: z.number().int().finite(),
  category: z.string().trim().min(1).refine(isPdfEncodable, PDF_TEXT_MESSAGE),
});
export const reportableTransactionsSchema = z.array(reportableTransactionSchema);

export const OWNER_PAID_COST_CATEGORIES = [
  "state_filing_fee",
  "registered_agent",
  "formation_or_ein_service",
  "software_subscriptions",
  "initial_bank_funding",
  "other",
] as const;

export const ZERO_CONFIRMATION_KEYS = [
  "contributions",
  "distributions",
  "loansFromOwner",
  "loansToOwner",
  "ownerPaidCosts",
] as const;

export const zeroConfirmationsSchema = z
  .object({
    contributions: z.boolean().optional(),
    distributions: z.boolean().optional(),
    loansFromOwner: z.boolean().optional(),
    loansToOwner: z.boolean().optional(),
    ownerPaidCosts: z.boolean().optional(),
  })
  .strict();

function isDateInsideTaxYear(value: string, taxYear: number): boolean {
  if (!DATE_ONLY_RE.test(value)) return false;
  const [year, month, day] = value.split("-").map(Number);
  const parsed = new Date(Date.UTC(year, month - 1, day));
  return (
    parsed.getUTCFullYear() === year &&
    parsed.getUTCMonth() === month - 1 &&
    parsed.getUTCDate() === day &&
    year === taxYear
  );
}

export function makeOwnerPaidCostsSchema(taxYear: number) {
  return z
    .array(
      z
        .object({
          category: z.enum(OWNER_PAID_COST_CATEGORIES),
          date: z.string().trim().regex(DATE_ONLY_RE, "Use YYYY-MM-DD").refine(isPdfEncodable, PDF_TEXT_MESSAGE),
          amountCents: z.number().int().min(0),
          note: z.string().trim().max(2000).refine(isPdfEncodable, PDF_TEXT_MESSAGE).optional(),
        })
        .superRefine((row, ctx) => {
          if (!isDateInsideTaxYear(row.date, taxYear)) {
            ctx.addIssue({
              code: z.ZodIssueCode.custom,
              message: `Date must fall within ${taxYear}`,
              path: ["date"],
            });
          }
          if (row.category === "other" && !(row.note ?? "").trim()) {
            ctx.addIssue({
              code: z.ZodIssueCode.custom,
              message: "Describe the cost",
              path: ["note"],
            });
          }
        }),
    );
}

export type EntityForm = z.infer<typeof entitySchema>;
export type OwnerForm = z.infer<typeof ownerSchema>;
export type YearScopeForm = z.infer<typeof yearScopeSchema>;
export type YearDataForm = z.infer<typeof yearDataSchema>;
export type NonCashTransfer = z.infer<typeof nonCashTransferSchema>;
export type OwnerPaidCost = z.infer<ReturnType<typeof makeOwnerPaidCostsSchema>>[number];
export type ZeroConfirmations = z.infer<typeof zeroConfirmationsSchema>;
