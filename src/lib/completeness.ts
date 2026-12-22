import { isPdfEncodable } from "@/lib/pdfText";
import { hasInvalidLoanAmount, toPartVRows } from "@/lib/partV";
import {
  entitySchema,
  mailingZipSchema,
  isUsMailingCountry,
  validateDissolvedAt,
  draftIntakeFrom,
  ownerBaseSchema,
  refineUsIdOrReferenceId,
  makeYearScopeSchema,
  isYearDelinquent,
  isYearDelinquentForPackage,
  extensionAnswerRequired,
  nonCashTransferSchema,
  storedDateOnly,
  type ExtensionFacts,
} from "@/lib/schemas";

// Shared intake findings for checkout warnings and the admin drafts view.

const ownerCompletionSchema = ownerBaseSchema.superRefine(refineUsIdOrReferenceId);
const nonCashTransfersCompletionSchema = nonCashTransferSchema.omit({ id: true }).array();

/**
 * The subset of a Filing the completeness checks actually read. Structurally
 * satisfied by a Prisma `Filing` row (checkout) and by an admin list row.
 * `llcDateIncorporated` accepts a Prisma `Date` or an already-ISO string —
 * the massage to YYYY-MM-DD happens inside the helper so both pass straight
 * through.
 */
export type CompletionInput = {
  validationIssuesJson?: unknown;
  partnerId?: string | null;
  llcCountry?: string | null;
  llcCountryBusiness?: string | null;
  ownerAddressStreet?: string | null;
  ownerAddressCity?: string | null;
  ownerAddressState?: string | null;
  ownerAddressPostal?: string | null;
  ownerAddressCountry?: string | null;
  ownerNoPostalCode?: boolean | null;
  llcName: string | null;
  llcEin: string | null;
  llcAddress: string | null;
  llcCity: string | null;
  llcState: string | null;
  llcZip: string | null;
  llcDateIncorporated: Date | string | null;
  llcBusinessActivity: string | null;
  llcBusinessCode: string | null;
  ownerName: string | null;
  ownerAddress: string | null;
  ownerCountryCitizenship: string | null;
  ownerCountryTaxResidence: string | null;
  ownerCountryBusiness: string | null;
  ownerHasFtin?: boolean | null;
  ownerFtin: string | null;
  ownerItin: string | null;
  ownerReferenceId: string | null;
  taxYears: number[];
  isFinalReturn: boolean;
  dissolvedAt: Date | string | null;
  isDiirsp: boolean;
  reasonableCauseNarrative: string | null;
  // Form 7004 extension facts. Only the two the delinquency test reads are
  // required here — extensionMethod/Destination/ProofKey are review metadata
  // for the accountant and don't move the completeness verdict, so demanding
  // them would only add obligations on callers for nothing.
  extensionFiled: string | null;
  extensionTransmittedAt: Date | string | null;
  yearData?: ReasonableCauseYearData[];
};

type ReasonableCauseYearData = {
  totalAssetsYearEnd?: unknown;
  contributions?: unknown;
  distributions?: unknown;
  otherTransactionsNote?: string | null;
  reportableTransactions?: unknown;
  nonCashTransfers?: unknown;
  ownerPaidCosts?: unknown;
  taxYear: number;
  rcsWhyMissed?: string | null;
  rcsWhenLearned?: string | null;
  rcsNoIrsNoticeConfirmed?: boolean | null;
  rcsAdminNarrative?: string | null;
  // P0-3: CUSTOMER_VERBATIM with non-empty text is a cause, same as a narrative.
  rcsSource?: string | null;
  rcsVerbatimText?: string | null;
};

const nonEmpty = (value: string | null | undefined): boolean =>
  typeof value === "string" && value.trim().length > 0;

export function structuredOwnerCompletenessWarnings(
  filing: Pick<CompletionInput, "ownerName" | "ownerAddress" | "ownerAddressStreet" | "ownerAddressCity" |
    "ownerAddressState" | "ownerAddressPostal" | "ownerAddressCountry" | "ownerNoPostalCode">,
  nameParts?: { first: string; middle: string; last: string },
): string[] {
  const warnings: string[] = [];
  const name = filing.ownerName?.trim() ?? "";
  const structuredName = nameParts && [nameParts.first, nameParts.middle, nameParts.last].filter(Boolean).join(" ").trim();
  // Staff may have replaced the combined name since the wizard saved its parts.
  const savedParts = structuredName === name ? nameParts : undefined;
  if (savedParts ? !nonEmpty(savedParts.first) : !name) warnings.push("Confirm the owner's first name.");
  if (savedParts ? !nonEmpty(savedParts.last) : name.split(/\s+/).length < 2) warnings.push("Confirm the owner's last name.");

  const { ownerAddressStreet: street, ownerAddressCity: city, ownerAddressState: state,
    ownerAddressCountry: country, ownerAddressPostal: postal, ownerNoPostalCode: noPostalCode } = filing;
  const wizardLine = [street, city, state, noPostalCode ? null : postal, country].filter(Boolean).join(", ").trim();
  const legacyLine = filing.ownerAddress?.trim();
  // A matching wizard line repeats the structured fields. Other nonempty
  // lines may already contain the missing details in a free-text format.
  if (legacyLine && !(savedParts && legacyLine === wizardLine)) return warnings;
  if (!nonEmpty(street)) warnings.push("Confirm the owner's street address.");
  if (!nonEmpty(city)) warnings.push("Confirm the owner's city.");
  if (!nonEmpty(country)) warnings.push("Confirm the owner's address country.");
  if (nonEmpty(country) && isUsMailingCountry(country) && !nonEmpty(state)) warnings.push("Confirm the owner's U.S. state.");
  if (!noPostalCode && !nonEmpty(postal)) warnings.push("Confirm the owner's postal code.");
  return warnings;
}

/**
 * Whether this filing needs a reasonable-cause (DIIRSP) narrative, decided
 * from TODAY's clock and the filing's own extension answers.
 *
 * Deliberately NOT `filing.isDiirsp`: that column is written whenever the
 * wizard last touched the years or the extension step, and a draft can sit
 * across a deadline afterwards (or be resumed months later) — the stored value
 * then says "timely" for a return that is now late, and checkout would take
 * the money without the statement that carries the $25,000 penalty protection.
 *
 * A Form 7004 covers ONE tax year, so the extension facts are applied ONLY to
 * the latest year; every earlier year in a catch-up is judged unextended.
 * "Not sure" counts as NOT delinquent — an unknown must not become a
 * delinquency admission on the customer's forms; the accountant confirms it by
 * email before the package is faxed.
 */
export function requiresReasonableCause(
  filing: Pick<
    CompletionInput,
    "taxYears" | "isFinalReturn" | "dissolvedAt" | "extensionFiled" | "extensionTransmittedAt"
  >,
  now: Date = new Date(),
): boolean {
  if (filing.taxYears.length === 0) return false;
  // Only a final return carries a dissolution date, and only that date
  // shortens the year — everything else keeps the ordinary deadline.
  const finalDissolved = filing.isFinalReturn ? filing.dissolvedAt : null;
  const extFacts: ExtensionFacts = {
    filed: filing.extensionFiled,
    transmittedAt: filing.extensionTransmittedAt,
  };
  // NOTE: the "not sure" deferral lives INSIDE isYearDelinquent (per-year),
  // so an unclear latest-year extension never strips the reasonable-cause
  // protection from unambiguously-late earlier years in the same bundle.
  const maxYear = Math.max(...filing.taxYears);
  return filing.taxYears.some((y) =>
    isYearDelinquent(y, finalDissolved, y === maxYear ? extFacts : null, now),
  );
}

export function lateYearsForReasonableCause(
  filing: Pick<
    CompletionInput,
    "taxYears" | "isFinalReturn" | "dissolvedAt" | "extensionFiled" | "extensionTransmittedAt"
  >,
  now: Date = new Date(),
): number[] {
  if (filing.taxYears.length === 0) return [];
  const finalDissolved = filing.isFinalReturn ? filing.dissolvedAt : null;
  const maxYear = Math.max(...filing.taxYears);
  const extFacts: ExtensionFacts = {
    filed: filing.extensionFiled,
    transmittedAt: filing.extensionTransmittedAt,
  };
  return filing.taxYears.filter((y) =>
    isYearDelinquent(y, finalDissolved, y === maxYear ? extFacts : null, now),
  );
}

export function hasCompleteReasonableCause(
  filing: Pick<
    CompletionInput,
    | "taxYears"
    | "isFinalReturn"
    | "dissolvedAt"
    | "extensionFiled"
    | "extensionTransmittedAt"
    | "reasonableCauseNarrative"
  >,
  yearData: ReasonableCauseYearData[],
  now: Date = new Date(),
): boolean {
  const lateYears = lateYearsForReasonableCause(filing, now);
  if (lateYears.length === 0) return true;
  if (nonEmpty(filing.reasonableCauseNarrative)) return true;
  return lateYears.every((taxYear) => {
    const row = yearData.find((y) => y.taxYear === taxYear);
    return (
      nonEmpty(row?.rcsWhyMissed) &&
      row?.rcsNoIrsNoticeConfirmed === true
    );
  });
}

/**
 * Fax gate (staff side). Since generator 2.3.0 the IRS-facing reasonable-cause
 * statement is built ONLY from the admin-authored narrative
 * (FilingYearData.rcsAdminNarrative); the customer's own explanation
 * (rcsWhyMissed / legacy reasonableCauseNarrative) is never printed, so it can
 * never satisfy this gate. Lateness uses the PACKAGE semantics (an unclear
 * "not sure" extension counts as no extension), matching what the generator
 * puts in the package. The customer-wizard gate (hasCompleteReasonableCause)
 * is unchanged.
 */
export function hasAdminReasonableCauseForFax(
  filing: Pick<
    CompletionInput,
    "taxYears" | "isFinalReturn" | "dissolvedAt" | "extensionFiled" | "extensionTransmittedAt"
  >,
  yearData: ReasonableCauseYearData[],
  now: Date = new Date(),
): boolean {
  if (filing.taxYears.length === 0) return true;
  const finalDissolved = filing.isFinalReturn ? filing.dissolvedAt : null;
  const maxYear = Math.max(...filing.taxYears);
  const extFacts: ExtensionFacts = {
    filed: filing.extensionFiled,
    transmittedAt: filing.extensionTransmittedAt,
  };
  const lateYears = filing.taxYears.filter((y) =>
    isYearDelinquentForPackage(y, finalDissolved, y === maxYear ? extFacts : null, now),
  );
  return lateYears.every((taxYear) => yearHasReasonableCause(yearData.find((y) => y.taxYear === taxYear)));
}

// The cause the generator prints for a year (P0-3): the verbatim text when the
// source is CUSTOMER_VERBATIM (never a fall back to the admin narrative), else
// the admin narrative. Same rule as generatePackage's rcsYearRecord.
export function yearHasReasonableCause(
  year: Pick<ReasonableCauseYearData, "rcsAdminNarrative" | "rcsSource" | "rcsVerbatimText"> | undefined,
): boolean {
  if (year?.rcsSource === "CUSTOMER_VERBATIM") return nonEmpty(year.rcsVerbatimText);
  return nonEmpty(year?.rcsAdminNarrative);
}

/**
 * Outstanding filing details, as dotted field paths
 * ("llcEin", "yearData.2025", "dissolvedAt"). Empty array = complete.
 *
 * @param yearDataYears the taxYear of every FilingYearData row that exists.
 */
export function filingCompletionIssues(
  filing: CompletionInput,
  yearDataYears: number[] | ReasonableCauseYearData[],
  now: Date = new Date(),
): string[] {
  // Check the same filing-quality rules the wizard shows as warnings.
  const validationFiling = {
    ...filing,
    llcDateIncorporated: storedDateOnly(filing.llcDateIncorporated),
    llcZip: filing.llcZip ?? "",
  };
  const completionChecks = [
    entitySchema.extend({ llcZip: mailingZipSchema(filing.llcCountry) }).safeParse(validationFiling),
    ownerCompletionSchema.safeParse(filing),
    makeYearScopeSchema(filing.isFinalReturn, validationFiling.llcDateIncorporated, now, !filing.partnerId).safeParse(filing),
  ];
  const completionIssues: string[] = [];
  for (const result of completionChecks) {
    if (!result.success) {
      for (const issue of result.error.issues) {
        const field = issue.path[0] === "taxYears" ? "taxYears" : issue.path.join(".") || issue.message;
        if (completionIssues.indexOf(field) === -1) completionIssues.push(field);
      }
    }
  }
  const yearsPresent = yearDataYears.map((year) =>
    typeof year === "number" ? year : year.taxYear,
  );
  for (const taxYear of filing.taxYears) {
    if (!yearsPresent.find((year) => year === taxYear)) {
      const field = `yearData.${taxYear}`;
      if (completionIssues.indexOf(field) === -1) completionIssues.push(field);
    }
  }
  const draft = draftIntakeFrom(filing.validationIssuesJson);
  if (filing.ownerHasFtin === false && filing.ownerFtin?.trim() && !/^none$/i.test(filing.ownerFtin.trim())) {
    completionIssues.push("ownerFtin");
  }
  if (filing.isFinalReturn && validateDissolvedAt(
    storedDateOnly(filing.dissolvedAt), filing.taxYears, validationFiling.llcDateIncorporated,
  )) completionIssues.push("dissolvedAt");
  if (extensionAnswerRequired(filing, now)) completionIssues.push("extensionFiled");
  if (filing.extensionFiled !== "no" && !storedDateOnly(filing.extensionTransmittedAt) && draft.extensionTransmittedAt) {
    completionIssues.push("extensionTransmittedAt");
  }

  const requiresRcs = requiresReasonableCause(filing, now);
  const detailedYearData =
    yearDataYears.length > 0 && typeof yearDataYears[0] !== "number"
      ? (yearDataYears as ReasonableCauseYearData[])
      : filing.yearData ?? [];
  if (requiresRcs && !hasCompleteReasonableCause(filing, detailedYearData, now)) {
    if (completionIssues.indexOf("reasonableCauseNarrative") === -1)
      completionIssues.push("reasonableCauseNarrative");
  }
  // Check legacy values even when their step is currently optional. Return
  // field names (not row indices) consistently with the checkout issue contract.
  const checkText = (field: string, value: unknown) => {
    if (typeof value === "string" && !isPdfEncodable(value) && !completionIssues.includes(field)) {
      completionIssues.push(field);
    }
  };
  for (const field of [
    "llcName", "llcEin", "llcAddress", "llcCity", "llcState", "llcZip", "llcCountry",
    "llcCountryBusiness", "llcBusinessActivity", "llcBusinessCode", "ownerName", "ownerAddress",
    "ownerAddressStreet", "ownerAddressCity", "ownerAddressState", "ownerAddressPostal", "ownerAddressCountry",
    "ownerCountryCitizenship", "ownerCountryTaxResidence", "ownerCountryBusiness", "ownerFtin",
    "ownerItin", "ownerReferenceId", "reasonableCauseNarrative",
  ] as const) checkText(field, filing[field]);
  for (const row of detailedYearData) {
    if (!filing.taxYears.includes(row.taxYear)) continue;
    for (const field of ["totalAssetsYearEnd", "contributions", "distributions"] as const) {
      const amount = Number(row[field]);
      if (amount < 0 || (amount === 0 && draft.annualAmounts?.[row.taxYear]?.[field])) {
        completionIssues.push(`yearData.${row.taxYear}.${field}`);
      }
    }
    if (!nonCashTransfersCompletionSchema.safeParse(row.nonCashTransfers ?? []).success) {
      completionIssues.push(`yearData.${row.taxYear}.nonCashTransfers`);
    }
    if (toPartVRows(row.reportableTransactions).some(hasInvalidLoanAmount)) {
      completionIssues.push(`yearData.${row.taxYear}.reportableTransactions`);
    }
    for (const field of ["rcsWhyMissed", "rcsWhenLearned", "otherTransactionsNote"] as const) checkText(field, row[field]);
    // Part V rows (reportableTransactions) are permissive customer drafts since
    // P0-4: never a reason to refuse payment; the generator prints them through
    // toPdfSafe and staff see A38/W43-W45.
    for (const field of ["nonCashTransfers", "ownerPaidCosts"] as const) {
      const entries = row[field];
      if (!Array.isArray(entries)) continue;
      for (const entry of entries) {
        if (!entry || typeof entry !== "object") continue;
        for (const key of ["date", "description", "counterparty", "category", "direction", "valuationMethod", "note"]) {
          checkText(key, entry[key]);
        }
      }
    }
  }
  return completionIssues;
}
