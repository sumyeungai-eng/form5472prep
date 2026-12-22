import { toPdfSafe, toWinAnsiVerbatim } from "../pdfText";
import { fxSentence, isLoanCategory, OUTFLOW, PART_V_CATEGORIES, type LoanSafeHaven, type LoanSide, type PaidVia } from "../partV";
import { loanBalances, type LoanBalance } from "./loanBalances";
import fs from "node:fs/promises";
import path from "node:path";
import { PDFDocument, PDFTextField, StandardFonts, rgb, type PDFFont } from "pdf-lib";
import {
  form5472PartVIIQuestions,
  selectForm5472Template,
  form1120_2018FieldMap,
  form1120_2019FieldMap,
  form1120_2020FieldMap,
  form1120_2021FieldMap,
  form1120_2022FieldMap,
  form1120_2023FieldMap,
  form1120_2024FieldMap,
  form1120_2025FieldMap,
  form1120PaidPreparerFieldMaps,
} from "./fieldMaps";
import {
  setText,
  check,
  stampForeignOwnedDeHeader,
  stampShortPeriod,
  flatten,
  type PdfFieldWrite,
} from "./fillForm";
import { fitFontSize, measureFieldBox, type FieldBox, type FitLine } from "./fitText";
import { displayCaseAddressPart, normalizeCountry, normalizeUsStateCode, ownerNationalityClause, US_STATE_NAMES } from "./textFormat";
import { formatDateForIrs } from "@/lib/utils";
import { structuredOwnerCompletenessWarnings } from "@/lib/completeness";
import { formatSsnForForms, normalizeSsn } from "@/lib/crypto/ssn";
import {
  effectiveDueDateUtc,
  extensionUnclear,
  extensionAnswerRequired,
  formatDueDate,
  isYearDelinquentForPackage,
  packageExtensionFacts,
  isUsMailingCountry,
  US_ZIP_PATTERN,
  type ExtensionFacts,
} from "@/lib/schemas";
import {
  housePreparerConfigStatus,
  housePreparerFromEnv,
  housePreparerIrsDiscussDefault,
  type HousePreparer,
} from "@/config/housePreparer";
import {
  AUTHORED_DOC_DATE_LINE,
  AUTHORED_DOC_SIGNATURE_HEADING,
  COVER_LETTER_CLOSING,
  COVER_LETTER_ENCLOSURE_PHRASE,
  FOREIGN_OWNED_DE_HEADER,
  GENERATOR_VERSION,
  IRS_MAIL_ADDRESS,
  IRS_MAIL_ADDRESS_DISPLAY_LINES,
  IRS_MAIL_ADDRESS_DISPLAY_SINGLE_LINE,
  PART_V_STATEMENT_CITATION,
  SIGNER_TITLE,
  SMALL_CORPORATION_PARAGRAPH,
  assertIrsJuratUntouched,
} from "@/config/filingPackage";

type Filing = {
  llcName: string;
  llcEin: string;
  llcAddress: string;
  llcCity: string;
  llcState: string;
  llcZip: string;
  llcCountry: string;
  llcCountryBusiness?: string | null;
  llcMemberCount?: number | null;
  llcAddressIsRegisteredAgentOnly?: boolean | null;
  priorForm5472Filed?: string | null;
  hasUsSourceIncome?: boolean | null;
  usTaxWithheld?: boolean | null;
  llcDateIncorporated: Date | null;
  // State the LLC was FORMED in (2-letter code or full name, from the Articles
  // of Organization). The only source of the state in "I formed X on DATE in
  // STATE" — never llcState, which is the mailing address (spec P0-2). Missing
  // or unreadable: the clause is left out. Optional so older call sites compile.
  llcFormationState?: string | null;
  llcBusinessActivity: string;
  llcBusinessCode: string;
  ownerName: string;
  ownerNameParts?: { first: string; middle: string; last: string };
  ownerAddress: string;
  ownerAddressStreet?: string | null;
  ownerAddressCity?: string | null;
  ownerAddressState?: string | null;
  ownerAddressPostal?: string | null;
  ownerAddressCountry?: string | null;
  ownerHasFtin?: boolean | null;
  ownerNoPostalCode?: boolean | null;
  ownerCountryCitizenship: string;
  ownerCountryTaxResidence: string;
  ownerCountryBusiness: string;
  ownerFtin: string;
  ownerItin: string | null;
  ownerReferenceId: string | null;
  // Owner's U.S. SSN, 9 digits, decrypted server-side by the package-input
  // adapter (src/lib/pdf/packageInput.ts) — never by any other caller. When
  // present it prints on lines 4b(1)/8b(1) instead of ownerItin (SSN capture
  // spec S7). Optional so call sites that predate it keep compiling.
  ownerSsn?: string | null;
  // An SSN is on file but could not be decrypted (wrong/missing key or an
  // altered value). 4b(1)/8b(1) then behave exactly as without an SSN and
  // pre-flight fails A36, so staff fix the key instead of faxing a package
  // with the wrong U.S. ID.
  ownerSsnUndecryptable?: boolean;
  taxYears: number[];
  intakeWarnings?: string[];
  isDiirsp: boolean;
  // Set when the LLC was dissolved/closed and this package is its FINAL
  // (short-year) return. Optional so existing call sites that never handle a
  // final return keep compiling; absent behaves exactly as `false`.
  isFinalReturn?: boolean;
  // Date the LLC was dissolved. Only meaningful alongside isFinalReturn, and
  // it is what makes the year SHORT — see periodEndFor(). Optional/nullable so
  // the many call sites that never deal with a final return keep compiling.
  dissolvedAt?: Date | string | null;
  // Form 7004 extension facts, as answered by the customer. A 7004 covers ONE
  // tax year, so these describe max(taxYears) and nothing else — see the
  // per-year wiring in generatePackage(). Optional so call sites that predate
  // the extension gate keep compiling; absent behaves exactly as "no extension
  // was filed", i.e. the pre-gate calendar-only behaviour.
  //   extensionFiled          "yes" | "no" | "not_sure" | null (not yet asked)
  //   extensionTransmittedAt  when the 7004 was transmitted
  extensionFiled?: string | null;
  extensionTransmittedAt?: Date | string | null;
  // Legacy customer free text. Admin context only: never rendered (rules doc H4).
  reasonableCauseNarrative: string | null;
  // Paid preparer block (generator 2.3.0). null/"none" = blank block (default);
  // "house" = fill it from the HOUSE_PREPARER_* config. Optional so call sites
  // that predate it keep compiling.
  paidPreparerMode?: string | null;
  // "May the IRS discuss this return with the preparer?": null = blank, "yes" | "no".
  irsMayDiscussWithPreparer?: string | null;
  yearData: {
    taxYear: number;
    totalAssetsYearEnd: number;
    contributions: number;
    distributions: number;
    otherTransactionsNote: string | null;
    reportableTransactions?: ReportableTxInput[];
    nonCashTransfers?: NonCashTransfer[];
    ownerPaidCosts?: OwnerPaidCost[];
    zeroConfirmations?: ZeroConfirmations;
    // The customer's own explanation for a late year. Admin context only:
    // never rendered into any document (rules doc H4).
    rcsWhyMissed?: string | null;
    rcsWhenLearned?: string | null;
    rcsNoIrsNoticeConfirmed?: boolean | null;
    // Generator 2.3.0 admin fields. rcsAdminNarrative is the ONLY cause text
    // the reasonable cause statement renders; rcsLearnedOn drives the "still
    // unaware" sentence; rcsSmallCorpParagraph null = automatic.
    rcsAdminNarrative?: string | null;
    rcsLearnedOn?: Date | string | null;
    rcsSmallCorpParagraph?: boolean | null;
    // P0-3: "CUSTOMER_VERBATIM" prints rcsVerbatimText as the statement body;
    // anything else (default "ADMIN_NARRATIVE") is the templated statement.
    rcsSource?: string | null;
    rcsVerbatimText?: string | null;
    rcsVerbatimChosenBy?: string | null;
    rcsVerbatimChosenAt?: Date | string | null;
  }[];
};

export type PackageInput = Filing;

export type ReportableTxInput = Omit<ReportableTx, "amountCents"> & { amountCents: number | null };

export type ReportableTx = {
  date: string; // YYYY-MM-DD, or "" when the customer gave no readable date (never forced to 12/31)
  description: string;
  counterparty?: string;
  amountCents: number; // signed: positive = inflow (contribution), negative = outflow (distribution)
  category: string; // one of PART_V_CATEGORIES
  // P0-4 line items. amountMissing: no valid USD amount was given; amountCents
  // is then 0, the row prints "MISSING", is left out of every total and fails
  // A38 (staff-blocking). totalOnly: a row synthesised from a bare year total
  // (W44), or the wizard's single loan answer (A57).
  amountMissing?: boolean;
  totalOnly?: boolean;
  // A legacy ownerPaidCosts entry rendered as today (never written for new orders).
  legacyOwnerPaid?: boolean;
  paidVia?: PaidVia;
  currency?: string;
  originalAmount?: number | null;
  originalAmountInput?: string;
};

export type NonCashTransfer = {
  date: string;
  direction: "in" | "out";
  description: string;
  fairMarketValueCents: number;
  valuationMethod: string;
  alsoInPartV: boolean;
};

export type OwnerPaidCost = {
  category:
    | "state_filing_fee"
    | "registered_agent"
    | "formation_or_ein_service"
    | "software_subscriptions"
    | "initial_bank_funding"
    | "other";
  date: string;
  amountCents: number;
  note?: string;
};

export type ZeroConfirmations = Partial<{
  contributions: true;
  distributions: true;
  loansFromOwner: true;
  loansToOwner: true;
  ownerPaidCosts: true;
}> & { loanSafeHaven?: LoanSafeHaven };

export type AuthoredDocumentRecord = {
  kind: "coverLetter" | "partVStatement" | "partVIStatement" | "reasonableCauseStatement";
  taxYear?: number;
  lines: string[];
  pages?: string[][];
  // Always false since generator 2.3.0: customer text is never a fallback (H4).
  rcsFallbackUsed?: boolean;
  // Since generator 2.3.0: true when the year has no admin narrative, so the
  // cause section has no narrative text (pre-flight must fail).
  rcsMissingAnswers?: boolean;
  // Where the rendered cause came from: "admin", "verbatim" (P0-3) or null (none).
  rcsNarrativeSource?: "admin" | "verbatim" | null;
};

// Reasonable-cause decisions for one tax year (generator 2.3.0). Computed for
// every year; the flags say what the statement actually printed, so pre-flight
// can reason about it without re-parsing the text. See
// docs/reviews/2026-10-13-preflight-generator-contract.md.
export type RcsYearRecord = {
  // "admin" when FilingYearData.rcsAdminNarrative has text, "verbatim" when the
  // source is CUSTOMER_VERBATIM with non-empty text (P0-3), else null.
  narrativeSource: "admin" | "verbatim" | null;
  // P0-3: the source selected for this year (true = CUSTOMER_VERBATIM), and the
  // verbatim body exactly as printed (trimmed, after "?" replacements) with the
  // characters Helvetica could not encode (A37) and who chose verbatim.
  verbatimSelected?: boolean;
  verbatim?: { text: string; unencodable: string[]; chosenBy: string | null; chosenAt: string | null } | null;
  // The admin narrative exactly as rendered (paragraphs joined by "\n\n"), or
  // null (always null in verbatim mode).
  narrative: string | null;
  // The customer's own explanation. Context for the admin and pre-flight only:
  // it is NEVER rendered into the package.
  customerExplanation: { whyMissed: string | null; whenLearned: string | null };
  // FilingYearData.rcsLearnedOn as YYYY-MM-DD, or null.
  learnedOn: string | null;
  // The due date the lateness decision used (YYYY-MM-DD; a "not sure" Form
  // 7004 counts as no extension), and its prose form ("April 15, 2025").
  dueDate: string;
  dueDateProse: string;
  // True for the earliest late year in the package.
  isFirstLateYear: boolean;
  // "I remained unaware of the requirement when the [year] return was due on [date]."
  // needed: a late year after the first late year. rendered: needed and
  // learnedOn is after dueDate.
  stillUnaware: { needed: boolean; rendered: boolean };
  // FilingYearData.rcsNoIrsNoticeConfirmed as stored, and whether the
  // "I have not received any IRS notice about this return." sentence printed.
  noticeConfirmed: boolean | null;
  noticeSentence: boolean;
  // "This is the LLC's first tax year." printed (formation year only).
  firstTaxYearSentence: boolean;
  smallCorpParagraph: {
    // FilingYearData.rcsSmallCorpParagraph: null = automatic, true/false = admin override.
    setting: boolean | null;
    conditionsMet: boolean;
    conditions: {
      lateYear: boolean;
      registeredAgentOnly: boolean;
      noGrossReceiptsSignal: boolean;
      notKnownBeforeDueDate: boolean;
    };
    rendered: boolean;
  };
};

export type PaidPreparerYearRecord = {
  // True when the house preparer's details were written into the block.
  shown: boolean;
  // The discuss answer ticked on this form (only when shown), else null.
  discuss: "yes" | "no" | null;
  // Labels of preparer fields whose text did not fit at 6pt (printed smaller).
  fitFailures: string[];
};

export type PackageRecordYear = {
  taxYear: number;
  form1120Revision: string;
  revisionUsed: string;
  shortYearException: boolean;
  periodStart: string;
  periodEnd: string;
  status: "timely" | "late" | "unresolved";
  isInitialYear: boolean;
  isFinalYear: boolean;
  line1oSource: "llc_field" | "default_us";
  line1f: number;
  line1g: number;
  line1h: number;
  partVTotalRounded: number;
  partVTotalCents: number;
    partVRows: ReportableTx[];
    // Generator 2.6.0: loans reported in Part IV, never part of the Part V rows
    // or total. Only loans that exist this year. Unset on older records.
    loans?: LoanBalance[];
    nonCashTransfers: NonCashTransfer[];
    ownerPaidCosts: OwnerPaidCost[];
    zeroConfirmations: ZeroConfirmations;
    partVICentsAddedToLine1f: number;
  line1jChecked: boolean;
  priorForm5472Filed: string | null;
  ownerHasFtin: boolean | null;
  ownerAddressState: string | null;
  ownerAddressPostal: string | null;
  ownerNoPostalCode: boolean | null;
  signerTitleRect: { left: number; right: number; top: number; bottom: number };
  signerTitleColumnBounds: { left: number; right: number; top: number; bottom: number; measuredField: string };
  signerDeclarationBounds: { left: number; right: number; top: number; bottom: number; measuredFrom: string };
  trades: boolean;
  hasUsSourceIncome: boolean | null;
  form1120: { fields: PdfFieldWrite[]; stampedTexts: string[] };
  form5472: { fields: PdfFieldWrite[] };
  reasonableCauseIncluded: boolean;
  // ── Generator 2.3.0. Optional so records built by hand (tests) or before
  // 2.3.0 still type-check; generatePackage always sets them. ──
  // The tax year contains the LLC's formation date.
  isFormationYear?: boolean;
  // Effective due date used for the late/timely decision (YYYY-MM-DD).
  dueDate?: string;
  // The Form 7004 answer applied to THIS year (latest year only, else null).
  extensionFiled?: string | null;
  // True when this year's extension answer needs the reviewer: "not_sure"
  // (treated as no extension, so the year can be late) or the June 30 edge.
  extensionUnclear?: boolean;
  // Whole dollars printed at the end of the Part V statement
  // ("Form 5472 lines 1f and 1h: $X."). Equals line1f by construction.
  partVStatementLine1fPrinted?: number;
  paidPreparer?: PaidPreparerYearRecord;
  rcs?: RcsYearRecord;
};

export type PrintAddressRecord = {
  value: string;
  fontSize: number;
  abbreviated: boolean;
  checkedFieldWidths: { field: string; width: number }[];
  failures: string[];
};

export type PackagePageRecord = {
  label: string;
  taxYear?: number;
  startPage: number;
  endPage: number;
};

export type PackageRecord = {
  generatorVersion: string;
  commit: string;
  generatedAt: string;
  finalisedAt: string;
  llcName: string;
  ownerName: string;
  ownerReferenceId: string | null;
  llcEin: string;
  llcPrintAddress: PrintAddressRecord;
  llcUsZipMissing?: boolean;
  ownerPrintAddress: PrintAddressRecord;
  // Owner's street line as entered (structured street, or the whole legacy
  // single-line address). Read by pre-flight W32 (no flat/floor/street number).
  // Optional so records built before generator 2.1.0 still type-check.
  ownerStreet?: string | null;
  formationDate: string | null;
  // Filing.llcFormationState normalised to a 2-letter code, or null (generator
  // 2.4.0). The post-generation validator compares the RCS against it.
  formationState?: string | null;
  dissolutionDate: string | null;
  taxYears: PackageRecordYear[];
  intakeWarnings?: string[];
  authoredDocuments: AuthoredDocumentRecord[];
  pageOrder: PackagePageRecord[];
  // ── Generator 2.3.0 (optional for hand-built records) ──
  // Late tax years, ascending (one RCS each).
  lateYears?: number[];
  // Filing.paidPreparerMode normalised: "house" or "none".
  paidPreparerMode?: "none" | "house";
  // House preparer config status (env), whatever the mode.
  housePreparer?: { configComplete: boolean; missing: string[]; invalid: string[] };
  // Filing.irsMayDiscussWithPreparer normalised.
  irsMayDiscussWithPreparer?: "yes" | "no" | null;
  // Legacy Filing.reasonableCauseNarrative (customer text). Never rendered.
  customerReasonableCauseNarrative?: string | null;
  // SSN capture (2026-10-15): which value 4b(1)/8b(1) print. Never the number.
  ownerUsIdSource?: "ssn" | "itin" | null;
  // An SSN is on file but could not be decrypted (pre-flight A36).
  ownerSsnUndecryptable?: boolean;
};

export type GeneratePackageOptions = {
  // Environment the house preparer config is read from (default process.env).
  // Tests pass synthetic values here.
  env?: Record<string, string | undefined>;
};

type SignerTitleColumnBounds = {
  left: number;
  right: number;
  baselineY: number;
  measuredField: string;
};

const SIGNER_TITLE_COLUMN_INSET = 2;
const SIGNER_TITLE_MAX_SIZE = 10;
const SIGNER_TITLE_MIN_SIZE = 7;
const ADDRESS_NORMAL_FONT_SIZE = 10;
// Smallest size we accept for a name/address line on a 300 DPI fax. Below it
// the text is still drawn inside its field (see fitFontSize) but pre-flight R02
// fails so a person shortens the input.
const ADDRESS_MIN_FONT_SIZE = 6;
const FORM5472_LEGACY_FONT_SIZE = 8;
const FORM5472_REV_2026_FONT_SIZE = 9;

export class NeedsReviewError extends Error {
  readonly name = "NeedsReviewError";
  constructor(message: string) {
    super(message);
  }
}

export class PackageDataError extends NeedsReviewError {
  constructor(readonly code: "PDF_UNSUPPORTED_TAX_YEAR" | "PDF_SIGNER_TITLE", message: string) {
    super(message);
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// Tax-year period end (MM/DD) for a given year in the package.
//
// A final return covers a SHORT tax year: it starts Jan 1 but ends the day the
// LLC was dissolved, NOT 12/31. Printing the full calendar year on a return
// whose item E says "Final return" is an internal contradiction, and it
// overstates the period the reported figures cover.
//
// Only the year the dissolution actually falls in is short. A multi-year
// (late catch-up) package that ends with a final year still has ordinary,
// complete years before it, and those must keep 12/31 — hence the year match.
// Read in UTC because the stored value is a date-only instant (UTC midnight);
// local getters would slide it a day backwards on a west-of-UTC host.
// ─────────────────────────────────────────────────────────────────────────────
export function periodEndFor(f: Pick<Filing, "isFinalReturn" | "dissolvedAt">, year: number): string {
  if (!f.isFinalReturn || !f.dissolvedAt) return "12/31";
  const dissolved = f.dissolvedAt instanceof Date ? f.dissolvedAt : new Date(f.dissolvedAt);
  if (Number.isNaN(dissolved.getTime())) return "12/31";
  if (dissolved.getUTCFullYear() !== year) return "12/31";
  const mm = String(dissolved.getUTCMonth() + 1).padStart(2, "0");
  const dd = String(dissolved.getUTCDate()).padStart(2, "0");
  return `${mm}/${dd}`;
}

// ─────────────────────────────────────────────────────────────────────────────
// Tax-year period START (MM/DD) for a given year in the package.
//
// The mirror image of periodEndFor(). An entity's FIRST tax year does not begin
// on January 1 — it begins the day the entity came into existence. An LLC formed
// 2026-04-13 and dissolved 2026-09-30 is a first-and-final filer whose only tax
// year runs 04/13/2026 – 09/30/2026; printing 01/01 would claim three and a half
// months of existence that never happened, and would contradict Form 5472 line
// 1m (date incorporated) on the same page.
//
// Only the FORMATION year gets the late start. In a multi-year late catch-up
// the years after formation are ordinary years that really do begin Jan 1 —
// hence the year match, same shape as periodEndFor().
// Read in UTC: the stored value is a date-only instant (UTC midnight), and local
// getters would slide it a day backwards on a west-of-UTC host.
// ─────────────────────────────────────────────────────────────────────────────
export function periodStartFor(
  f: { llcDateIncorporated?: Date | string | null },
  year: number,
): string {
  if (!f.llcDateIncorporated) return "01/01";
  const formed =
    f.llcDateIncorporated instanceof Date
      ? f.llcDateIncorporated
      : new Date(f.llcDateIncorporated);
  if (Number.isNaN(formed.getTime())) return "01/01";
  if (formed.getUTCFullYear() !== year) return "01/01";
  const mm = String(formed.getUTCMonth() + 1).padStart(2, "0");
  const dd = String(formed.getUTCDate()).padStart(2, "0");
  return `${mm}/${dd}`;
}

// The LLC's formation year in UTC, or null when no formation date is on file.
export function formationYearOf(f: { llcDateIncorporated?: Date | string | null }): number | null {
  if (!f.llcDateIncorporated) return null;
  const formed =
    f.llcDateIncorporated instanceof Date
      ? f.llcDateIncorporated
      : new Date(f.llcDateIncorporated);
  if (Number.isNaN(formed.getTime())) return null;
  return formed.getUTCFullYear();
}

function reportableRowsForYear(f: Filing, year: number): ReportableTx[] {
  return (f.yearData.find((y) => y.taxYear === year)?.reportableTransactions ?? [])
    .filter((t) => (PART_V_CATEGORIES as readonly string[]).includes(t.category))
    .map((row): ReportableTx => row.amountCents === null
      ? { ...row, amountCents: 0, amountMissing: true }
      : { ...row, amountCents: row.amountCents });
}

function loansForPackage(f: Filing): Map<number, LoanBalance[]> {
  return loanBalances(
    f.taxYears.map((taxYear) => {
      const rows = reportableRowsForYear(f, taxYear);
      const none = f.yearData.find((y) => y.taxYear === taxYear)?.zeroConfirmations;
      return {
        taxYear,
        rows,
        // "No money moved between you and the LLC" also means nothing was repaid.
        noMoneyMoved: rows.length === 0 && none?.contributions === true && none.distributions === true &&
          none.loansFromOwner === true && none.loansToOwner === true && none.ownerPaidCosts === true,
      };
    }),
    formationYearOf(f),
  );
}

// Lines 17b/22 (loan_from_owner) and 31b/36 (loan_to_owner). We fill no other
// Part IV line, so each total equals its loan's ending balance.
export function partIVDollars(loans: LoanBalance[] | undefined, side: LoanSide): number {
  return roundedCentsToDollars(loans?.find((loan) => loan.side === side)?.closingCents ?? 0);
}

// The answer to print in Part VII: "no", except lines 42a/42b in a year with a
// loan, which follow staff's recorded choice (blank until there is one, A58).
export function partVIIAnswer(
  line: string,
  year: { loans?: LoanBalance[]; zeroConfirmations?: ZeroConfirmations },
): "yes" | "no" | null {
  if (!line.startsWith("42") || !year.loans?.length) return "no";
  const choice = year.zeroConfirmations?.loanSafeHaven;
  if (!choice) return null;
  return choice === (line === "42a" ? "in_range" : "outside_range") ? "yes" : "no";
}

function partVRowsForYear(f: Filing, year: number): ReportableTx[] {
  const yd = f.yearData.find((y) => y.taxYear === year);
  if (!yd) return [];
  const rows = reportableRowsForYear(f, year).filter((t) => !isLoanCategory(t.category));
  const hasContributionRows = rows.some((t) => t.category === "contribution");
  const hasDistributionRows = rows.some((t) => t.category === "distribution");
  const [periodEndMonth, periodEndDay] = periodEndFor(f, year).split("/");
  const periodEndIso = `${year}-${periodEndMonth}-${periodEndDay}`;
  if (!hasContributionRows && yd.contributions > 0) {
    rows.push({
      date: periodEndIso,
      // Never "entered by customer": the statement is in the owner's voice (H1).
      description: "Capital contributions during the tax year (total)",
      counterparty: f.ownerName,
      amountCents: Math.round(yd.contributions * 100),
      category: "contribution",
      totalOnly: true,
    });
  }
  if (!hasDistributionRows && yd.distributions > 0) {
    rows.push({
      date: periodEndIso,
      description: "Distributions during the tax year (total)",
      counterparty: f.ownerName,
      amountCents: -Math.round(yd.distributions * 100),
      category: "distribution",
      totalOnly: true,
    });
  }
  for (const cost of yd.ownerPaidCosts ?? []) {
    rows.push({
      date: cost.date,
      description: ownerPaidCostDescription(cost),
      counterparty: f.ownerName,
      amountCents: Math.abs(cost.amountCents),
      category: "contribution",
      legacyOwnerPaid: true,
    });
  }
  return rows;
}

function nonCashTransfersForYear(f: Filing, year: number): NonCashTransfer[] {
  const yd = f.yearData.find((y) => y.taxYear === year);
  return yd?.nonCashTransfers ?? [];
}

function partVTotalCents(rows: ReportableTx[]): number {
  return rows.reduce((sum, tx) => sum + Math.abs(tx.amountCents), 0);
}

// Schedule description of an owner-paid cost, in the owner's voice (H1).
function ownerPaidCostDescription(cost: OwnerPaidCost): string {
  if (cost.category === "other") {
    const note = (cost.note ?? "").trim();
    return note ? `${note}, paid from my personal funds` : "Cost paid from my personal funds";
  }
  const label: Record<OwnerPaidCost["category"], string> = {
    state_filing_fee: "State filing fee, paid from my personal funds",
    registered_agent: "Registered agent fee, paid from my personal funds",
    formation_or_ein_service: "Formation or EIN service fee, paid from my personal funds",
    software_subscriptions: "Software or subscription costs, paid from my personal funds",
    initial_bank_funding: "Initial bank funding from my personal funds",
    other: "Cost paid from my personal funds",
  };
  return label[cost.category];
}

// The Part V statement sentence for one owner-paid cost (spec item 7, H9):
// "During tax year [year], I paid $[amount] of [description] for [LLC] from my
// personal funds." Initial bank funding is money moved, not a cost paid, so it
// gets its own wording.
function ownerPaidCostSentence(cost: OwnerPaidCost, year: number, llcName: string): string {
  const amount = formatMoney(Math.abs(cost.amountCents) / 100);
  if (cost.category === "initial_bank_funding") {
    return `During tax year ${year}, I transferred ${amount} from my personal funds to ${llcName} as initial bank funding.`;
  }
  const what: Record<Exclude<OwnerPaidCost["category"], "initial_bank_funding">, string> = {
    state_filing_fee: "state filing fees",
    registered_agent: "registered agent fees",
    formation_or_ein_service: "formation or EIN service fees",
    software_subscriptions: "software or subscription costs",
    other: (cost.note ?? "").trim() || "costs",
  };
  return `During tax year ${year}, I paid ${amount} of ${what[cost.category]} for ${llcName} from my personal funds.`;
}

export function roundedPartVTotalDollars(rows: ReportableTx[]): number {
  return roundedCentsToDollars(partVTotalCents(rows));
}

function roundedCentsToDollars(cents: number): number {
  return Math.floor((cents + 50) / 100);
}

function nonCashCentsForLine1f(transfers: NonCashTransfer[]): number {
  return transfers
    .filter((transfer) => transfer.alsoInPartV === false)
    .reduce((sum, transfer) => sum + Math.abs(transfer.fairMarketValueCents), 0);
}

function line1oCountry(f: Filing): { value: string; source: "llc_field" | "default_us" } {
  const llcCountryBusiness = normalizeCountry(f.llcCountryBusiness);
  return llcCountryBusiness
    ? { value: llcCountryBusiness, source: "llc_field" }
    : { value: "United States", source: "default_us" };
}

// City and state/province are printed with display casing (see
// displayCaseAddressPart): an all-lower-case "kowloon" prints "Kowloon", an
// all-caps "NEW YORK" prints "New York", mixed case is left exactly as typed.
// Every printed copy of the owner/LLC address goes through these accessors, so
// the forms, the cover letter and the statements can never disagree.
function ownerCityForPrint(f: Filing): string {
  return displayCaseAddressPart(f.ownerAddressCity, "city");
}

function ownerStateForPrint(f: Filing): string {
  return displayCaseAddressPart(f.ownerAddressState, "region");
}

// For single-line renderings only: a region that merely repeats the COUNTRY
// ("Hong Kong" region in Hong Kong) would print "…, Hong Kong, Hong Kong", so
// it is left out. A region equal to the CITY is kept — "New York, New York"
// (city, state) are distinct components. Forms with their own state/province
// box keep that field unchanged.
function regionForLine(region: string, country: string | null | undefined): string {
  const r = region.trim();
  if (!r) return "";
  return country && country.trim().toLocaleLowerCase("en-US") === r.toLocaleLowerCase("en-US") ? "" : r;
}

function structuredOwnerAddress(f: Filing): string | null {
  const parts = [
    f.ownerAddressStreet?.trim(),
    ownerCityForPrint(f),
    regionForLine(ownerStateForPrint(f), f.ownerAddressCountry),
    f.ownerAddressPostal?.trim(),
    f.ownerAddressCountry?.trim(),
  ].filter((part): part is string => !!part);
  return parts.length > 0 ? parts.join(", ") : null;
}

function ownerAddressForForms(f: Filing): string {
  return structuredOwnerAddress(f) ?? f.ownerAddress;
}

function hasStructuredOwnerAddress(f: Filing): boolean {
  return [
    f.ownerAddressStreet,
    f.ownerAddressCity,
    f.ownerAddressState,
    f.ownerAddressPostal,
    f.ownerAddressCountry,
  ].some((part) => !!part?.trim());
}

function ownerStreetForForms(f: Filing): string {
  if (!hasStructuredOwnerAddress(f)) return f.ownerAddress;
  return f.ownerAddressStreet?.trim() || "";
}

function llcStreetAddressSource(f: Filing): string {
  return f.llcAddressIsRegisteredAgentOnly === true ? ownerStreetForForms(f) : f.llcAddress;
}

function llcCityForForms(f: Filing): string {
  return f.llcAddressIsRegisteredAgentOnly === true
    ? ownerCityForPrint(f)
    : displayCaseAddressPart(f.llcCity, "city");
}

function llcStateForForms(f: Filing): string {
  return f.llcAddressIsRegisteredAgentOnly === true
    ? ownerStateForPrint(f)
    : displayCaseAddressPart(f.llcState, "region");
}

function llcZipForForms(f: Filing): string {
  return f.llcAddressIsRegisteredAgentOnly === true
    ? (f.ownerAddressPostal?.trim() || "")
    : f.llcZip;
}

function llcCountryForForms(f: Filing): string {
  return f.llcAddressIsRegisteredAgentOnly === true
    ? (f.ownerAddressCountry?.trim() || normalizeCountry(f.ownerCountryTaxResidence) || f.llcCountry || "USA")
    : (f.llcCountry || "USA");
}

// Rev 2026 line 1a wants the country in full; expand bare 2-letter codes.
const REGION_NAMES = new Intl.DisplayNames(["en"], { type: "region" });
const REGION_OVERRIDES: Record<string, string> = { UK: "United Kingdom", HK: "Hong Kong", MO: "Macao" };
function llcCountryForForm5472Rev2026(f: Filing): string {
  const country = normalizeCountry(llcCountryForForms(f));
  if (isUsMailingCountry(country)) return "United States";
  if (!/^[A-Za-z]{2}$/.test(country)) return country;
  const code = country.toUpperCase();
  if (REGION_OVERRIDES[code]) return REGION_OVERRIDES[code];
  try {
    const name = REGION_NAMES.of(code);
    return name && name !== code ? name : country;
  } catch {
    return country;
  }
}

function llcCityStateZipForForms(f: Filing): string {
  const city = llcCityForForms(f);
  const state = llcStateForForms(f);
  const zip = llcZipForForms(f);
  const country = llcCountryForForms(f);
  const stateShown = regionForLine(state, country);
  return [city, [stateShown, zip].filter(Boolean).join(" "), country].filter(Boolean).join(", ");
}

function ownerStateForA17(f: Filing): string | null {
  return f.ownerAddressState?.trim() || null;
}

function ownerPostalForA17(f: Filing): string | null {
  return f.ownerAddressPostal?.trim() || null;
}

// Printed unspaced ("12 34 567" -> "1234567"): the IRS wants the FTIN as one
// token (spec P1-8). Only whitespace is removed; letters and hyphens stay.
function ownerFtinForForms(f: Filing): string {
  return f.ownerHasFtin === false ? "None" : f.ownerFtin.replace(/\s+/g, "");
}

// Lines 4b(1)/8b(1) "U.S. identifying number": the owner's SSN when one is on
// file (printed 123-45-6789), else the ITIN field as entered (unchanged
// behaviour). The reference ID on 4b(2)/8b(2) is independent of this.
function ownerUsIdForForms(f: Filing): string | null {
  const source = ownerUsIdSourceFor(f);
  if (source === "ssn") return formatSsnForForms(f.ownerSsn ?? "");
  return source === "itin" ? f.ownerItin : null;
}

function ownerUsIdSourceFor(f: Filing): "ssn" | "itin" | null {
  if (f.ownerSsn && /^\d{9}$/.test(normalizeSsn(f.ownerSsn))) return "ssn";
  return f.ownerItin ? "itin" : null;
}

// The one tax year in the package whose Form 5472 ticks line 1j, or null. IRS
// instructions, line 1j: the first year the corporation files a Form 5472,
// which is not always its formation year.
// Unanswered (older orders): only the formation year, where no earlier year exists.
export function line1jYear(
  taxYears: number[],
  formationYear: number | null,
  priorForm5472Filed: string | null | undefined,
): number | null {
  if (taxYears.length === 0) return null;
  if (priorForm5472Filed === "no") return Math.min(...taxYears);
  if (priorForm5472Filed == null && formationYear !== null && taxYears.includes(formationYear)) return formationYear;
  return null;
}

// The same rule on a package's record, for pre-flight A15 and the PDF validator.
export function recordLine1jYear(record: PackageRecord): number | null {
  return line1jYear(
    record.taxYears.map((year) => year.taxYear),
    formationYearOf({ llcDateIncorporated: record.formationDate }),
    record.taxYears[0]?.priorForm5472Filed,
  );
}

function shouldCheckLine1j(f: Filing, year: number): boolean {
  return line1jYear(f.taxYears, formationYearOf(f), f.priorForm5472Filed) === year;
}

function cleanSentence(value: string | null | undefined): string {
  const cleaned = (value ?? "").trim().replace(/\s+/g, " ");
  if (!cleaned) return "";
  const capitalized = cleaned[0].toUpperCase() + cleaned.slice(1);
  return /[.!?]$/.test(capitalized) ? capitalized : `${capitalized}.`;
}

function yearTrades(f: Filing, year: number): boolean {
  const yd = f.yearData.find((y) => y.taxYear === year);
  const haystack = [
    yd?.otherTransactionsNote,
    ...(yd?.reportableTransactions ?? []).map((tx) => `${tx.category} ${tx.description} ${tx.counterparty ?? ""}`),
  ].join(" ").toLowerCase();
  return /\b(customer|client|vendor|invoice|sale|sales|merchant|processor|stripe|paypal)\b/.test(haystack);
}

function operationsParagraph(f: Filing): string {
  const activity = cleanSentence(`The Company's business activity is ${f.llcBusinessActivity}`);
  if (f.hasUsSourceIncome === true || f.llcBusinessCode === "523900") {
    return `${activity} The Company was used for holding or investment activity during the tax year.`;
  }
  return activity;
}

const FORMS_DIR = path.join(process.cwd(), "public", "forms");
type Form1120Revision = 2018 | 2019 | 2020 | 2021 | 2022 | 2023 | 2024 | 2025;
type LegacyForm1120FieldMap = {
  readonly taxYearBeginning: string;
  readonly taxYearEnding: string;
  readonly taxYearEndingYear2: string;
  readonly "1a_name": string;
  readonly "1_streetSuite": string;
  readonly "1_cityStateCountryZip": string;
  readonly B_ein: string;
  readonly C_dateIncorporated: string;
  readonly D_totalAssets: string;
  readonly D_totalAssetsCents?: string;
  readonly E_initialReturn: string;
  readonly E_finalReturn: string;
  readonly E_nameChange: string;
  readonly E_addressChange: string;
};
type SplitForm1120FieldMap = {
  readonly taxYearBeginning: string;
  readonly taxYearEnding: string;
  readonly taxYearEndingYear2: string;
  readonly "1a_name": string;
  readonly "1_street": string;
  readonly "1_roomSuite": string;
  readonly "1_city": string;
  readonly "1_state": string;
  readonly "1_country": string;
  readonly "1_zip": string;
  readonly B_ein: string;
  readonly C_dateIncorporated: string;
  readonly D_totalAssets: string;
  readonly E_initialReturn: string;
  readonly E_finalReturn: string;
  readonly E_nameChange: string;
  readonly E_addressChange: string;
};
type Form1120FieldMap = LegacyForm1120FieldMap | SplitForm1120FieldMap;

const FORM1120_MAPS: Record<Form1120Revision, Form1120FieldMap> = {
  2018: form1120_2018FieldMap,
  2019: form1120_2019FieldMap,
  2020: form1120_2020FieldMap,
  2021: form1120_2021FieldMap,
  2022: form1120_2022FieldMap,
  2023: form1120_2023FieldMap,
  2024: form1120_2024FieldMap,
  2025: form1120_2025FieldMap,
};

async function loadBlank(name: string): Promise<PDFDocument> {
  const bytes = await fs.readFile(path.join(FORMS_DIR, name));
  return PDFDocument.load(bytes);
}

async function formExists(year: number): Promise<boolean> {
  try {
    await fs.access(path.join(FORMS_DIR, `f1120--${year}.pdf`));
    return true;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    return false;
  }
}

function isKnown1120Revision(year: number): year is Form1120Revision {
  return Object.prototype.hasOwnProperty.call(FORM1120_MAPS, year);
}

export function form1120MapForRevision(revision: number): Form1120FieldMap {
  if (!isKnown1120Revision(revision)) {
    throw new Error(`No Form 1120 field map for revision ${revision}.`);
  }
  return FORM1120_MAPS[revision];
}

function form1120StreetField(map: Form1120FieldMap): string {
  return "1_street" in map ? map["1_street"] : map["1_streetSuite"];
}

function setTextWithRecordedFontSize(
  form: ReturnType<PDFDocument["getForm"]>,
  name: string,
  value: string,
  recorder: { form: string; writes: PdfFieldWrite[] },
  fontSize: number,
) {
  const before = recorder.writes.length;
  setText(form, name, value, recorder, { fontSize });
  for (const write of recorder.writes.slice(before)) {
    (write as PdfFieldWrite & { fontSize?: number }).fontSize = fontSize;
  }
}

async function selectForm1120Revision(
  f: Filing,
  year: number,
  finalisedAt: Date,
): Promise<{ revision: Form1120Revision; fileName: string; shortYearException: boolean }> {
  if (isKnown1120Revision(year) && await formExists(year)) {
    return { revision: year, fileName: `f1120--${year}.pdf`, shortYearException: false };
  }

  const isShortYear = periodStartFor(f, year) !== "01/01" || periodEndFor(f, year) !== "12/31";
  const unfinishedYear = year === finalisedAt.getUTCFullYear() && periodEndFor(f, year) === "12/31";
  const missingDissolution = f.isFinalReturn && !f.dissolvedAt && f.taxYears.every((selected) => selected <= year);
  const priorYear = year - 1;
  const canUsePriorRevision = (isShortYear || unfinishedYear || missingDissolution) && isKnown1120Revision(priorYear);
  if (canUsePriorRevision && await formExists(priorYear)) {
    // A08 flags an unfinished year's use of the prior revision.
    return { revision: priorYear, fileName: `f1120--${priorYear}.pdf`, shortYearException: isShortYear && !unfinishedYear };
  }

  if (isKnown1120Revision(year) || canUsePriorRevision) {
    throw new Error(`Missing Form 1120 template for tax year ${year}.`);
  }
  throw new PackageDataError("PDF_UNSUPPORTED_TAX_YEAR", `No blank Form 1120 PDF is available for tax year ${year}.`);
}

function relatedPartyCount(f: Filing): number {
  return f.llcMemberCount ?? 1;
}

export function assertRelatedPartyCount(count: number) {
  if (count > 1) {
    throw new NeedsReviewError("More than one related party: route to a reviewer.");
  }
}

type BlankCache = Map<string, Promise<PDFDocument>>;

async function fieldBox(cache: BlankCache, pdfName: string, fieldName: string, label: string): Promise<FieldBox> {
  let pending = cache.get(pdfName);
  if (!pending) {
    pending = loadBlank(pdfName);
    cache.set(pdfName, pending);
  }
  return measureFieldBox(await pending, fieldName, label);
}

// The exact single line printed in a name-and-address field: "Name, address".
function nameAndAddressLine(name: string, address: string): string {
  const cleanName = toPdfSafe(name.trim().replace(/\s+/g, " "));
  if (!cleanName) return address;
  return address ? `${cleanName}, ${address}` : cleanName;
}

function tooLongMessage(label: string, printedAt: number): string {
  return (
    `${label} cannot fit its text at ${ADDRESS_MIN_FONT_SIZE}pt (printed at ${printedAt}pt to stay inside ` +
    "the field); shorten the name or address"
  );
}

// Choose one font size (and, if needed, the abbreviated spelling) for an
// address that prints in several fields. `prefix` is printed in front of the
// address on the same line (Form 5472 lines 4a and 8a print "Name, address");
// `companions` are other lines that must share the font size (the Form 1120
// name and city lines print at the street line's size). When nothing fits at
// ADDRESS_MIN_FONT_SIZE the size drops further so the text still stays inside
// every field, and `failures` names each overflowing field for pre-flight R02.
function computePrintAddress(
  rawAddress: string,
  targets: FieldBox[],
  font: PDFFont,
  opts: { prefix?: string; companions?: FitLine[] } = {},
): PrintAddressRecord {
  const original = toPdfSafe(rawAddress.trim().replace(/\s+/g, " "));
  const companions = opts.companions ?? [];
  const checkedFieldWidths = [...targets, ...companions].map((box) => ({ field: box.field, width: box.width }));
  const linesFor = (address: string): FitLine[] => [
    ...targets.map((box) => ({
      ...box,
      text: opts.prefix !== undefined ? nameAndAddressLine(opts.prefix, address) : address,
    })),
    ...companions,
  ];
  const range = { max: ADDRESS_NORMAL_FONT_SIZE, min: ADDRESS_MIN_FONT_SIZE };

  const firstPass = fitFontSize(linesFor(original), font, range);
  if (firstPass.fits) {
    return { value: original, fontSize: firstPass.fontSize, abbreviated: false, checkedFieldWidths, failures: [] };
  }

  const abbreviated = abbreviateAddress(original);
  const secondPass = fitFontSize(linesFor(abbreviated), font, range);
  return {
    value: abbreviated,
    fontSize: secondPass.fontSize,
    abbreviated: abbreviated !== original,
    checkedFieldWidths,
    failures: secondPass.fits
      ? []
      : secondPass.overflowing.map((label) => tooLongMessage(label, secondPass.fontSize)),
  };
}

function abbreviateAddress(value: string): string {
  const replacements: Array<[RegExp, string]> = [
    [/\bStreet\b/g, "St"],
    [/\bAvenue\b/g, "Ave"],
    [/\bBoulevard\b/g, "Blvd"],
    [/\bRoad\b/g, "Rd"],
    [/\bSuite\b/g, "Ste"],
    [/\bApartment\b/g, "Apt"],
    [/\bBuilding\b/g, "Bldg"],
    [/\bFloor\b/g, "Fl"],
    [/\bNorth\b/g, "N"],
    [/\bSouth\b/g, "S"],
    [/\bEast\b/g, "E"],
    [/\bWest\b/g, "W"],
  ];
  return replacements.reduce((text, [pattern, replacement]) => text.replace(pattern, replacement), value);
}

type Form5472Template = ReturnType<typeof selectForm5472Template>;
type Form5472PrintLayout = {
  nameFontSize?: number;
  streetFontSize?: number;
  localityFields: Array<{ field: string; value: string; fontSize?: number }>;
};

function fillForm5472(
  pdf: PDFDocument,
  { fieldMap: m }: Form5472Template,
  f: Filing,
  year: number,
  line1f: number,
  loans: LoanBalance[],
  layout: Form5472PrintLayout,
  llcAddress: PrintAddressRecord,
  ownerAddress: PrintAddressRecord,
  recorder: { form: string; writes: PdfFieldWrite[] },
): { line1oSource: "llc_field" | "default_us" } {
  const form = pdf.getForm();
  const isRev2026 = "1_country" in m;
  const writeFitted = (field: string, value: string, fontSize?: number, singleLine?: boolean) => {
    setText(form, field, value, recorder, { fontSize, singleLine, overrideWidgetFontSize: isRev2026 });
  };

  // Normalize country / nationality strings up-front. Wizard collects free
  // text; "Canadian" → "Canada", etc.
  const ownerCitizenship = normalizeCountry(f.ownerCountryCitizenship);
  const ownerTaxResidence = normalizeCountry(f.ownerCountryTaxResidence);
  const ownerBusinessCountry =
    normalizeCountry(f.ownerCountryBusiness) || ownerTaxResidence || ownerCitizenship;
  const llcBusinessCountry = line1oCountry(f);

  // Period bounds. The START is 01/01 except in the LLC's FORMATION year, where
  // it is the formation date (see periodStartFor()); the END is 12/31 unless
  // this is the final year, in which case it's the dissolution date (see
  // periodEndFor()). A first-and-final filer gets both at once.
  const yearFontSize = isRev2026 ? 8 : undefined;
  setText(form, m.taxYearBeginMonthDay, periodStartFor(f, year), recorder);
  writeFitted(m.taxYearBeginYear, String(year), yearFontSize);
  setText(form, m.taxYearEndMonthDay, periodEndFor(f, year), recorder);
  writeFitted(m.taxYearEndYear, String(year), yearFontSize);

  // Part I — reporting corp
  writeFitted(m["1a_name"], f.llcName, layout.nameFontSize);
  writeFitted(m["1_street"], llcAddress.value, layout.streetFontSize);
  for (const { field, value, fontSize } of layout.localityFields) {
    writeFitted(field, value, fontSize);
  }
  setText(form, m["1b_ein"], f.llcEin, recorder);
  const yearData = f.yearData.find((y) => y.taxYear === year);
  setText(form, m["1c_totalAssets"], yearData ? yearData.totalAssetsYearEnd.toFixed(0) : "0", recorder);
  setText(form, m["1d_businessActivity"], f.llcBusinessActivity, recorder);
  setText(form, m["1e_businessCode"], f.llcBusinessCode, recorder);
  setText(form, m["1f_totalPaymentsThisForm"], line1f.toFixed(0), recorder);
  setText(form, m["1g_numberOfForms"], "1", recorder);
  setText(form, m["1h_totalPaymentsAllForms"], line1f.toFixed(0), recorder);
  // 1k expects a number; we never attach Part VIII (no cost-sharing
  // arrangement applies to a sole-member DE), so explicit "0" is cleaner
  // than blank.
  setText(form, m["1k_partsVIII"], "0", recorder);
  setText(form, m["1l_countryIncorp"], "United States", recorder);
  setText(form, m["1m_dateIncorp"], f.llcDateIncorporated ? formatDateForIrs(f.llcDateIncorporated) : "", recorder);
  // 1n (tax-resident jurisdiction of the REPORTING CORP) — the LLC is a US
  // entity for US legal/tax purposes. Stays "United States".
  setText(form, m["1n_countriesTaxResident"], "United States", recorder);
  setText(form, m["1o_countriesBusinessConducted"], llcBusinessCountry.value, recorder);

  check(form, m.box2_foreign50pct, recorder);
  check(form, m.box3_foreignOwnedUsDE, recorder);
  // Line 1j is the first year of FILING Form 5472, not of existence, so it can
  // be later than line 1m (date incorporated). The earliest year in the package
  // counts only when the client answered that no earlier year was filed.
  if (shouldCheckLine1j(f, year)) {
    check(form, m["1j_initialYear"], recorder);
  }

  // Part II — direct 25% foreign shareholder (same as Part III for SMLLC).
  // Lines 4a and 8a are ONE text line tall, so name and address print on one
  // line as "Name, address" at the package-level fitted size (see
  // computePrintAddress). A newline here used to push the address out of the
  // 8a box entirely and ran name and street together with no comma in 4a.
  const ownerNameAndAddress = nameAndAddressLine(f.ownerName, ownerAddress.value);
  writeFitted(m["4a_nameAddress"], ownerNameAndAddress, ownerAddress.fontSize, true);
  const ownerUsId = ownerUsIdForForms(f);
  if (ownerUsId) setText(form, m["4b1_usId"], ownerUsId, recorder);
  if (f.ownerReferenceId) setText(form, m["4b2_referenceId"], f.ownerReferenceId, recorder);
  setText(form, m["4b3_ftin"], ownerFtinForForms(f), recorder);
  setText(form, m["4c_principalCountry"], ownerBusinessCountry, recorder);
  setText(form, m["4d_citizenship"], ownerCitizenship, recorder);
  setText(form, m["4e_taxResidence"], ownerTaxResidence, recorder);

  // Part III — related party (same person for SMLLC)
  check(form, m.partIII_foreignPersonBox, recorder);
  check(form, m["8e_25pctShareholder"], recorder);
  writeFitted(m["8a_nameAddress"], ownerNameAndAddress, ownerAddress.fontSize, true);
  if (ownerUsId) setText(form, m["8b1_usId"], ownerUsId, recorder);
  if (f.ownerReferenceId) setText(form, m["8b2_referenceId"], f.ownerReferenceId, recorder);
  setText(form, m["8b3_ftin"], ownerFtinForForms(f), recorder);
  setText(form, m["8c_businessActivity"], f.llcBusinessActivity, recorder);
  // 8d (related party's PBA CODE) mirrors Part I 1e for a sole-member DE
  // where the related party IS the controller of the reporting corp.
  setText(form, m["8d_businessCode"], f.llcBusinessCode, recorder);
  setText(form, m["8f_principalCountry"], ownerBusinessCountry, recorder);
  setText(form, m["8g_taxResidence"], ownerTaxResidence, recorder);

  // Part IV — loans only (no inventory/services with the owner), so the totals
  // are the ending balances, or zero.
  for (const { side, openingCents } of loans) {
    const [beginning, ending] = side === "loan_from_owner"
      ? [m.line17a_borrowedBeginning, m.line17b_borrowedEnding]
      : [m.line31a_loanedBeginning, m.line31b_loanedEnding];
    setText(form, beginning, roundedCentsToDollars(openingCents).toFixed(0), recorder);
    setText(form, ending, partIVDollars(loans, side).toFixed(0), recorder);
  }
  setText(form, m.line22_totalReceived, partIVDollars(loans, "loan_from_owner").toFixed(0), recorder);
  setText(form, m.line36_totalPaid, partIVDollars(loans, "loan_to_owner").toFixed(0), recorder);

  // Part V — supporting statement attached
  check(form, m.partV_attachedStatementBox, recorder);
  if (nonCashTransfersForYear(f, year).length > 0) {
    check(form, m.partVI_attachedStatementBox, recorder);
  }

  // Line 37 is No for these DEs, so lines 38a–38c stay blank. Lines 43a
  // and 43b also stay blank for a DE.
  const zeroConfirmations = f.yearData.find((y) => y.taxYear === year)?.zeroConfirmations;
  for (const [line, yes, no] of form5472PartVIIQuestions(m).required) {
    const answer = partVIIAnswer(line, { loans, zeroConfirmations });
    if (answer) check(form, answer === "yes" ? yes : no, recorder);
  }

  flatten(form);
  return { line1oSource: llcBusinessCountry.source };
}

// Form 1120 is filed PRO FORMA — purely as a transmittal for Form 5472.
// Per the Form 5472 instructions for foreign-owned U.S. DEs, the income,
// deduction, and Schedule pages must NOT be completed (no tax is computed
// on a pro forma 1120). We DO populate the entity-identification fields
// (name, EIN, date incorporated, total assets) because leaving Items C
// and D blank creates a "this filing looks incomplete" question for the
// IRS reviewer and a cross-form inconsistency vs. Form 5472 line 1c
// (total assets) and 1m (date incorporated). Filling them mirrors the
// 5472 data and removes the ambiguity at zero risk.
// "Foreign-owned U.S. DE" is stamped across the top by stampForeignOwnedDeHeader().
// "Tax year beginning" value for the Form 1120 header (generator 2.3.0, spec
// item 9). Every revision prints the beginning YEAR itself ("tax year
// beginning ______, 2024"), so the field takes MM/DD only — a full date
// printed "11/02/2024, 2024". The one exception is the short-year
// prior-revision exception, where the printed year is the previous year: there
// the field keeps MM/DD/YYYY so the year-N date still shows (rules doc,
// "Pro forma Form 1120").
export function form1120TaxYearBeginningValue(
  f: { llcDateIncorporated?: Date | string | null },
  year: number,
  shortYearException: boolean,
): string {
  const start = periodStartFor(f, year);
  return shortYearException ? `${start}/${year}` : start;
}

type Form1120FillOptions = {
  shortYearException: boolean;
  // The house preparer to print, or null to leave the block blank.
  preparer: HousePreparer | null;
  discuss: "yes" | "no" | null;
  measureFont: PDFFont;
};

// Fill the "Paid Preparer Use Only" block and the "May the IRS discuss"
// boxes. Handwritten name, signature, date and self-employed stay blank.
function fillPaidPreparerBlock(
  pdf: PDFDocument,
  revision: Form1120Revision,
  opts: Form1120FillOptions,
  recorder: { form: string; writes: PdfFieldWrite[] },
): PaidPreparerYearRecord {
  if (!opts.preparer) return { shown: false, discuss: null, fitFailures: [] };
  const form = pdf.getForm();
  const m = form1120PaidPreparerFieldMaps[revision];
  const fitFailures: string[] = [];
  const write = (field: string, value: string, label: string) => {
    const box = measureFieldBox(pdf, field, label);
    const fit = fitFontSize([{ ...box, text: toPdfSafe(value) }], opts.measureFont, { max: 8, min: 6 });
    if (!fit.fits) fitFailures.push(label);
    setTextWithRecordedFontSize(form, field, value, recorder, fit.fontSize);
  };
  const p = opts.preparer;
  // Staff handwrite the name in place-signature; typing it would overlap the image.
  // Keep HOUSE_PREPARER_NAME available in config for other consumers.
  write(m.ptin, p.ptin, "Paid preparer PTIN");
  write(m.firmName, p.firmName, "Paid preparer firm name");
  write(m.firmEin, p.firmEin, "Paid preparer firm EIN");
  write(m.firmAddress, p.firmAddress, "Paid preparer firm address");
  if (p.phone) write(m.phone, p.phone, "Paid preparer phone");
  if (opts.discuss === "yes") check(form, m.discussYes, recorder);
  if (opts.discuss === "no") check(form, m.discussNo, recorder);
  return { shown: true, discuss: opts.discuss, fitFailures };
}

async function fillForm1120(
  pdf: PDFDocument,
  f: Filing,
  year: number,
  revision: Form1120Revision,
  llcPrintAddress: PrintAddressRecord,
  recorder: { form: string; writes: PdfFieldWrite[] },
  opts: Form1120FillOptions,
): Promise<{
  signerTitleRect: PackageRecordYear["signerTitleRect"];
  signerTitleColumnBounds: PackageRecordYear["signerTitleColumnBounds"];
  signerDeclarationBounds: PackageRecordYear["signerDeclarationBounds"];
  paidPreparer: PaidPreparerYearRecord;
}> {
  const form = pdf.getForm();
  // Total assets at year-end — mirror Form 5472 line 1c. Pull the year that
  // matches the 1120 we're rendering; fall back to 0 if no yearData row.
  const yd = f.yearData.find((y) => y.taxYear === year);
  const totalAssets = yd ? Math.round(yd.totalAssetsYearEnd).toString() : "0";
  const dateIncorporated = f.llcDateIncorporated ? formatDateForIrs(f.llcDateIncorporated) : "";
  const m = form1120MapForRevision(revision);

  const taxYearBeginning = form1120TaxYearBeginningValue(f, year, opts.shortYearException);
  if ("1_street" in m) {
    setText(form, m.taxYearBeginning, taxYearBeginning, recorder);
    setText(form, m.taxYearEnding, periodEndFor(f, year), recorder);
    setText(form, m.taxYearEndingYear2, String(year).slice(-2), recorder);
    setTextWithRecordedFontSize(form, m["1a_name"], f.llcName, recorder, llcPrintAddress.fontSize);
    // Split address into the structured 2025 fields when possible; otherwise
    // dump the full street into the street box.
    setTextWithRecordedFontSize(form, m["1_street"], llcPrintAddress.value, recorder, llcPrintAddress.fontSize);
    setTextWithRecordedFontSize(form, m["1_city"], llcCityForForms(f), recorder, llcPrintAddress.fontSize);
    setTextWithRecordedFontSize(form, m["1_state"], llcStateForForms(f), recorder, llcPrintAddress.fontSize);
    setTextWithRecordedFontSize(form, m["1_country"], llcCountryForForms(f), recorder, llcPrintAddress.fontSize);
    setTextWithRecordedFontSize(form, m["1_zip"], llcZipForForms(f), recorder, llcPrintAddress.fontSize);
    setText(form, m.B_ein, f.llcEin, recorder);
    setText(form, m.C_dateIncorporated, dateIncorporated, recorder);
    setText(form, m.D_totalAssets, totalAssets, recorder);
  } else {
    setText(form, m.taxYearBeginning, taxYearBeginning, recorder);
    setText(form, m.taxYearEnding, periodEndFor(f, year), recorder);
    setText(form, m.taxYearEndingYear2, String(year).slice(-2), recorder);
    setTextWithRecordedFontSize(form, m["1a_name"], f.llcName, recorder, llcPrintAddress.fontSize);
    setTextWithRecordedFontSize(form, m["1_streetSuite"], llcPrintAddress.value, recorder, llcPrintAddress.fontSize);
    setTextWithRecordedFontSize(form, m["1_cityStateCountryZip"], llcCityStateZipForForms(f), recorder, llcPrintAddress.fontSize);
    setText(form, m.B_ein, f.llcEin, recorder);
    setText(form, m.C_dateIncorporated, dateIncorporated, recorder);
    setText(form, m.D_totalAssets, totalAssets, recorder);
    if (m.D_totalAssetsCents) setText(form, m.D_totalAssetsCents, "00", recorder);
  }

  // Item E "Final return" belongs ONLY to the 1120 for the SHORT (dissolution)
  // year. In a multi-year late catch-up the earlier years are ordinary,
  // complete returns — ticking "Final return" on them would misdeclare a still-
  // live entity as closed for a year it was operating. periodEndFor() returns a
  // non-12/31 end exactly for the dissolution year, so it is the correct gate
  // (and matches the short-period stamp). Both the 2024 and 2025 field maps now
  // expose E_finalReturn (c1_7[0], verified by pdf-lib enumeration of both blank
  // PDFs); keep the key guard so any future unmapped revision skips it silently.
  const isShortYear = periodEndFor(f, year) !== "12/31";
  const itemE = m;
  if (f.isFinalReturn && isShortYear) {
    if ("E_finalReturn" in itemE) check(form, itemE.E_finalReturn, recorder);
  }

  // Item E "Initial return" is the mirror flag: this is the entity's FIRST tax
  // year, so the IRS shouldn't expect a prior-year return for the same EIN. It
  // belongs to the formation year only — independent of the final-return gate
  // above, so an LLC formed and dissolved in the same year (a first-and-final
  // filer) correctly gets BOTH boxes ticked on its single 1120. Both revisions'
  // maps expose E_initialReturn (c1_6[0], probe-verified alongside c1_7[0]);
  // keep the key guard so a future unmapped revision skips it silently.
  if (formationYearOf(f) === year) {
    if ("E_initialReturn" in itemE) check(form, itemE.E_initialReturn, recorder);
  }

  const paidPreparer = fillPaidPreparerBlock(pdf, revision, opts, recorder);

  const signerTitleBounds = deriveSignerTitleColumnBounds(pdf, revision);

  flatten(form);

  // After flatten, stamp the configured signer title into the signature-block
  // "Title" slot. We draw outside the field because the title field's AcroForm
  // name shifts between IRS revisions; its widget rectangle is stable page
  // geometry and gives us the true left/right edges.
  const signerTitleRect = await stampTitleSoleMember(pdf, signerTitleBounds);
  const signerDeclarationBounds = deriveSignerDeclarationBounds(signerTitleBounds);
  return {
    signerTitleRect,
    signerTitleColumnBounds: {
      left: signerTitleBounds.left,
      right: signerTitleBounds.right,
      bottom: signerTitleBounds.baselineY,
      top: signerTitleBounds.baselineY + 14,
      measuredField: signerTitleBounds.measuredField,
    },
    signerDeclarationBounds,
    paidPreparer,
  };
}

export function deriveSignerTitleColumnBounds(pdf: PDFDocument, year: number): SignerTitleColumnBounds {
  const page = pdf.getPage(0);
  const baselineY = year >= 2025 ? 90 : 108;
  const candidates = pdf
    .getForm()
    .getFields()
    .flatMap((field) => {
      if (!(field instanceof PDFTextField)) return [];
      return field.acroField.getWidgets().flatMap((widget) => {
        const widgetPage = widget.P();
        if (widgetPage && widgetPage !== page.ref) return [];
        const rect = widget.getRectangle();
        if (
          Math.abs(rect.y - baselineY) > 0.5 ||
          rect.x < 250 ||
          rect.x > 500 ||
          rect.width < 50 ||
          rect.height > 20
        ) {
          return [];
        }
        return [{ fieldName: field.getName(), rect }];
      });
    })
    .sort((a, b) => a.rect.x - b.rect.x);

  if (candidates.length !== 1) {
    throw new PackageDataError("PDF_SIGNER_TITLE", `Could not derive Form 1120 signer title column for ${year}; found ${candidates.length} candidates.`);
  }

  const { fieldName, rect } = candidates[0];
  return {
    left: rect.x,
    right: rect.x + rect.width,
    baselineY,
    measuredField: fieldName,
  };
}

export function signerTitleStampPlacement(
  bounds: SignerTitleColumnBounds,
  font: PDFFont,
  title: string,
) {
  const x = bounds.left + SIGNER_TITLE_COLUMN_INSET;
  const maxWidth = bounds.right - bounds.left - 2 * SIGNER_TITLE_COLUMN_INSET;
  const naturalWidth = font.widthOfTextAtSize(toPdfSafe(title), SIGNER_TITLE_MAX_SIZE);
  const size =
    naturalWidth <= maxWidth
      ? SIGNER_TITLE_MAX_SIZE
      : Math.max(SIGNER_TITLE_MIN_SIZE, (SIGNER_TITLE_MAX_SIZE * maxWidth) / naturalWidth);
  const width = font.widthOfTextAtSize(toPdfSafe(title), size);
  if (width > maxWidth) {
    throw new PackageDataError("PDF_SIGNER_TITLE", `Configured signer title does not fit the Form 1120 title column at ${SIGNER_TITLE_MIN_SIZE}pt.`);
  }
  return { x, y: bounds.baselineY, size, width, height: size, right: bounds.right };
}

async function stampTitleSoleMember(pdf: PDFDocument, bounds: SignerTitleColumnBounds) {
  const page = pdf.getPage(0);
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  const placement = signerTitleStampPlacement(bounds, font, SIGNER_TITLE);
  page.drawText(toPdfSafe(SIGNER_TITLE), {
    x: placement.x,
    y: placement.y,
    size: placement.size,
    font,
    color: rgb(0, 0, 0),
  });
  return {
    left: placement.x,
    right: placement.x + placement.width,
    bottom: placement.y,
    top: placement.y + placement.height,
  };
}

function deriveSignerDeclarationBounds(bounds: SignerTitleColumnBounds): PackageRecordYear["signerDeclarationBounds"] {
  return {
    left: bounds.left,
    right: bounds.right,
    bottom: bounds.baselineY + 16,
    top: bounds.baselineY + 58,
    measuredFrom: bounds.measuredField,
  };
}

// Vertical advance from one statement table row to the next (10pt type).
const TABLE_ROW_ADVANCE = 15;

// Build a brand-new PDF with the Part V supporting statement (generator 2.3.0,
// rules doc H9): first person, Date / Description / Amount (USD) schedule with
// a total row, ending "Form 5472 lines 1f and 1h: $[total]." Returns the whole
// dollars printed on that last line (always line 1f).
async function buildSupportingStatement(
  f: Filing,
  year: number,
  line1fDollars: number,
  loans: LoanBalance[],
  partVICentsAddedToLine1f: number,
  authoredDocuments: AuthoredDocumentRecord[],
): Promise<{ pdf: PDFDocument; line1fPrinted: number }> {
  const yd = f.yearData.find((y) => y.taxYear === year);
  const otherNote = (yd?.otherTransactionsNote ?? "").trim();
  const ownerPaidCosts = yd?.ownerPaidCosts ?? [];
  const allTx = partVRowsForYear(f, year);
  const contributionsTx = allTx.filter((t) => t.category === "contribution");
  const distributionsTx = allTx.filter((t) => t.category === "distribution");
  const otherTx = allTx.filter((t) => t.category === "other");
  const drawnLines: string[] = [];
  const pageLines: string[][] = [[]];
  let currentPageLines = pageLines[0];

  const pdf = await PDFDocument.create();
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  const bold = await pdf.embedFont(StandardFonts.HelveticaBold);
  const italic = await pdf.embedFont(StandardFonts.HelveticaOblique);

  // Layout constants
  const PAGE_W = 612;
  const PAGE_H = 792;
  const MARGIN_L = 50;
  const MARGIN_R = 50;
  const MARGIN_TOP = 750;
  const MARGIN_BOTTOM = 60;
  const CONTENT_W = PAGE_W - MARGIN_L - MARGIN_R; // 512
  // Date | Description | Amount column layout
  const COL_DATE_X = MARGIN_L;
  const COL_DATE_W = 70;
  const COL_DESC_X = COL_DATE_X + COL_DATE_W + 8;
  const COL_AMOUNT_RIGHT = PAGE_W - MARGIN_R;
  const COL_AMOUNT_W = 80;
  const COL_DESC_W = COL_AMOUNT_RIGHT - COL_AMOUNT_W - COL_DESC_X - 8;

  let page = pdf.addPage([PAGE_W, PAGE_H]);
  let y = MARGIN_TOP;

  const drawStatementHeader = () => {
    y = MARGIN_TOP;
    draw("SUPPORTING STATEMENT TO FORM 5472", { font: bold, size: 13 });
    y -= 16;
    draw(`Tax Year ${year}`, { font: bold, size: 11 });
    y -= 14;
    draw(`Reporting Corporation: ${f.llcName}, EIN ${f.llcEin}`);
    y -= 22;
  };

  const ensureSpace = (needed: number) => {
    if (y - needed < MARGIN_BOTTOM) {
      page = pdf.addPage([PAGE_W, PAGE_H]);
      currentPageLines = [];
      pageLines.push(currentPageLines);
      drawStatementHeader();
    }
  };

  const draw = (
    text: string,
    opts: { x?: number; size?: number; font?: typeof font; align?: "left" | "right" } = {},
  ) => {
    const size = opts.size ?? 10;
    const f = opts.font ?? font;
    let x = opts.x ?? MARGIN_L;
    if (opts.align === "right") {
      const w = f.widthOfTextAtSize(toPdfSafe(text), size);
      x = x - w;
    }
    page.drawText(toPdfSafe(text), { x, y, size, font: f, color: rgb(0, 0, 0) });
    drawnLines.push(toPdfSafe(text));
    currentPageLines.push(toPdfSafe(text));
  };

  // ---- Header ----
  drawStatementHeader();
  draw(`Pursuant to ${PART_V_STATEMENT_CITATION} and Part V instructions`, { font: italic, size: 9 });
  y -= 22;

  const drawParagraph = (text: string, opts: { font?: typeof font } = {}) => {
    for (const line of wrapAtPx(text, opts.font ?? font, 10, CONTENT_W)) {
      ensureSpace(14);
      draw(line, opts);
      y -= 13;
    }
  };

  // A year with no Part V rows and no "other transactions" note gets ONE clear
  // sentence instead of an empty table, a $0 sub-total and a total heading that
  // labels nothing. Line 1f can still be non-zero in that case when Part VI
  // non-cash transfers are counted on it, so the sentence says so.
  const noPartVRows = allTx.length === 0;
  const zeroStatement = noPartVRows && !otherNote && loans.length === 0;
  if (zeroStatement) {
    const sentence =
      line1fDollars === 0
        ? `There were no reportable transactions between me and ${f.llcName} during tax year ${year}.`
        : `There were no Part V reportable transactions between me and ${f.llcName} during tax year ${year}. ` +
          "The non-cash transfers listed in the attached Part VI statement are the amounts included on " +
          "Form 5472 lines 1f and 1h.";
    drawParagraph(sentence);
    y -= 8;
  } else {
    // ---- Opening paragraph ----
    const loanSentence = loans.length > 0
      ? " Loans are reported in Part IV of Form 5472 and are listed separately below."
      : "";
    const opening = noPartVRows
      ? `I report no capital contributions, distributions${loans.length > 0 ? "" : ", loans"} or costs paid from my personal funds between ` +
        `me and ${f.llcName} for tax year ${year}.${loanSentence}${otherNote ? " Other transactions are described below." : ""}`
      : `I am the foreign owner of ${f.llcName}, a foreign-owned U.S. disregarded entity. The schedule below ` +
        `lists the transactions between me and ${f.llcName} during tax year ${year} that are reported in ` +
        `Part V of Form 5472.${loanSentence}`;
    drawParagraph(opening);
    if (ownerPaidCosts.length > 0) {
      y -= 6;
      const sentences = ownerPaidCosts.map((cost) => ownerPaidCostSentence(cost, year, f.llcName));
      sentences.push(
        ownerPaidCosts.length === 1
          ? "This amount is a capital contribution to the LLC."
          : "These amounts are capital contributions to the LLC.",
      );
      drawParagraph(sentences.join(" "));
    }
    y -= 8;
  }

  // ---- Table renderer ----
  const drawTableHeader = () => {
    ensureSpace(18);
    draw("Date", { x: COL_DATE_X, font: bold, size: 9 });
    draw("Description", { x: COL_DESC_X, font: bold, size: 9 });
    draw("Amount (USD)", { x: COL_AMOUNT_RIGHT, font: bold, size: 9, align: "right" });
    y -= 4;
    page.drawLine({
      start: { x: MARGIN_L, y },
      end: { x: PAGE_W - MARGIN_R, y },
      thickness: 0.5,
      color: rgb(0.6, 0.6, 0.6),
    });
    y -= 11;
  };

  // A38 blocks release; the PDF says so instead of printing a $0.00 payment.
  const amountText = (tx: ReportableTx) => tx.amountMissing ? "MISSING" : formatMoney(Math.abs(tx.amountCents) / 100);

  const drawTableRow = (tx: ReportableTx) => drawRow(formatTxDate(tx.date), describeTx(tx), amountText(tx));

  const drawRow = (dateStr: string, description: string, amount: string) => {
    const desc = fitScheduleDescription(description, font, COL_DESC_W);
    const rowH = Math.max(14, desc.lines.length * 13 + 2);
    ensureSpace(rowH);
    const rowTop = y;
    draw(dateStr, { x: COL_DATE_X, size: 10 });
    for (let i = 0; i < desc.lines.length; i++) {
      if (i > 0) y -= 13;
      draw(desc.lines[i], { x: COL_DESC_X, size: desc.size });
    }
    // Amount aligned to first line of description
    const savedY = y;
    y = rowTop;
    draw(amount, { x: COL_AMOUNT_RIGHT, size: 10, align: "right" });
    // Advance a full line (plus a little air) below the row's last description
    // line. This used to be 8pt, less than the 10pt type, so two rows in the
    // same table were drawn on top of each other.
    y = savedY - TABLE_ROW_ADVANCE;
  };

  const drawTableTotal = (label: string, amountCents: number) => {
    ensureSpace(20);
    y -= 4;
    page.drawLine({
      start: { x: MARGIN_L, y },
      end: { x: PAGE_W - MARGIN_R, y },
      thickness: 0.5,
      color: rgb(0.6, 0.6, 0.6),
    });
    y -= 12;
    draw(label, { x: COL_DATE_X, font: bold, size: 10 });
    draw(formatMoney(amountCents / 100), {
      x: COL_AMOUNT_RIGHT,
      font: bold,
      size: 10,
      align: "right",
    });
    y -= 16;
  };

  const drawTransactionSection = (heading: string, totalLabel: string, rows: ReportableTx[]) => {
    // Keep the section heading on the same page as its table header and first
    // row, so a heading never sits alone at the foot of a page.
    ensureSpace(22 + 18 + 16);
    draw(heading, { font: bold, size: 11 });
    y -= 16;
    drawTableHeader();
    for (const tx of rows) drawTableRow(tx);
    const sumCents = rows.reduce((s, t) => s + Math.abs(t.amountCents), 0);
    drawTableTotal(totalLabel, sumCents);
    y -= 6;
  };

  if (contributionsTx.length > 0) {
    drawTransactionSection(
      "Capital Contributions from Foreign Owner",
      `Total Capital Contributions, Tax Year ${year}`,
      contributionsTx,
    );
  }
  if (distributionsTx.length > 0) {
    drawTransactionSection(
      "Distributions to Foreign Owner",
      `Total Distributions, Tax Year ${year}`,
      distributionsTx,
    );
  }
  if (otherTx.length > 0) {
    drawTransactionSection(
      "Other Transactions with Foreign Owner",
      `Total Other Transactions, Tax Year ${year}`,
      otherTx,
    );
  }
  // ---- Grand total row ---- (heading first, then the total row it labels;
  // skipped for the one-sentence no-transactions statement above)
  if (!noPartVRows) {
    ensureSpace(40);
    draw("Total Reportable Transactions (Part V)", { font: bold, size: 11 });
    y -= 6;
    drawTableTotal(`Total Part V reportable transactions, tax year ${year}`, partVTotalCents(allTx));
    y -= 2;
  }

  // ---- Part IV loan detail ---- Lines 17 and 31 show only the balances, so a
  // loan made and repaid within the year would be invisible on the form (0 and
  // 0). The movements are listed here, outside the Part V total.
  if (loans.length > 0) {
    ensureSpace(90);
    draw("Part IV Loan Detail (not included in the Part V total)", { font: bold, size: 11 });
    y -= 16;
    drawParagraph(
      "Loans are reported in Part IV of Form 5472 by the outstanding balance method, not in Part V.",
    );
    y -= 6;
    for (const loan of loans) {
      const fromOwner = loan.side === "loan_from_owner";
      const line = fromOwner ? "17" : "31";
      ensureSpace(22 + 18 + 32);
      draw(
        fromOwner ? `Loans from me to the LLC (Form 5472 line 17, amounts borrowed)` : `Loans from the LLC to me (Form 5472 line 31, amounts loaned)`,
        { font: bold, size: 10 },
      );
      y -= 16;
      drawTableHeader();
      // A55 blocks release while a figure is unconfirmed; the PDF says so.
      drawRow("", `Balance at the beginning of the tax year (line ${line}a)`, loan.openingConfirmed ? formatMoney(loan.openingCents / 100) : "MISSING");
      for (const tx of loan.lent) drawTableRow(tx);
      for (const tx of loan.repaid) {
        drawRow(formatTxDate(tx.date), `Repayment: ${describeTx(tx)}`, tx.amountMissing ? "MISSING" : `-${amountText(tx)}`);
      }
      if (!loan.repaidConfirmed) drawRow("", "Repayments during the tax year", "MISSING");
      drawTableTotal(`Balance at the end of the tax year (line ${line}b)`, loan.closingCents);
      y -= 6;
    }
  }

  // ---- P0-4: currency conversions and the no-distributions sentence ----
  const fx = [...allTx, ...loans.flatMap((loan) => [...loan.opening, ...loan.lent, ...loan.repaid])].map((tx) => fxSentence(tx)).filter((t): t is string => t !== null);
  if (fx.length > 0) {
    ensureSpace(20);
    drawParagraph(`Amounts paid in another currency were converted to US dollars as follows. ${fx.join(" ")}`);
    y -= 6;
  }
  // Only when the customer answered the money question for this year (a "No",
  // or "Yes" with nothing taken out): an unanswered year never gets this claim.
  if (!noPartVRows && distributionsTx.length === 0 && yd?.zeroConfirmations?.distributions === true) {
    drawParagraph(`I received no distributions from ${f.llcName} during tax year ${year}.`);
    y -= 6;
  }

  // ---- Other transactions disclosure ----
  if (otherNote) {
    ensureSpace(20);
    draw("Other Reportable Transactions", { font: bold, size: 11 });
    y -= 16;
    for (const line of wrapAtPx(otherNote, font, 10, CONTENT_W)) {
      ensureSpace(14);
      draw(line);
      y -= 13;
    }
    y -= 6;
  }

  // ---- Closing ----
  // Skipped when the year has neither rows nor a note: "other than the
  // transactions listed above" would refer to nothing, and the one-sentence
  // statement already says there were none.
  const closing = otherNote
    ? `The transactions above, including the items disclosed, are all of the reportable transactions ` +
      `between me and ${f.llcName} for tax year ${year}.`
    : zeroStatement
      ? ""
      : "Other than the transactions listed above, there were no other reportable transactions of the type " +
        `described in Treas. Reg. sec. 1.482-1(i)(7) between me and ${f.llcName} during tax year ${year}.`;
  if (closing) {
    ensureSpace(16);
    drawParagraph(closing);
    y -= 6;
  }
  if (loans.length > 0) {
    const partIV = partIVDollars(loans, "loan_from_owner") + partIVDollars(loans, "loan_to_owner");
    drawParagraph(
      `Form 5472 lines 1f and 1h include ${formatWholeDollarsFromDollars(partIV)} from Part IV ` +
        "(lines 22 and 36), the loan balances at the end of the tax year.",
    );
    y -= 6;
  }
  // Part VI value counted on line 1f in addition to the Part V total.
  if (partVICentsAddedToLine1f > 0 && !zeroStatement) {
    drawParagraph(
      `Form 5472 lines 1f and 1h also include ${formatWholeDollars(partVICentsAddedToLine1f)} of non-cash ` +
        "transfers reported in the attached Part VI statement.",
    );
    y -= 6;
  }

  // ---- Ending line (spec item 7): always line 1f in whole dollars ----
  ensureSpace(16);
  draw(`Form 5472 lines 1f and 1h: ${formatWholeDollarsFromDollars(line1fDollars)}.`, { font: bold });
  y -= 13;

  y -= 18;
  ensureSpace(70);
  draw(AUTHORED_DOC_SIGNATURE_HEADING, { font: bold });
  y -= 28;
  draw("________________________________________");
  y -= 14;
  draw(f.ownerName);
  y -= 14;
  draw(SIGNER_TITLE);

  authoredDocuments.push({ kind: "partVStatement", taxYear: year, lines: drawnLines, pages: pageLines });
  return { pdf, line1fPrinted: line1fDollars };
}

// Schedule descriptions stay on ONE line (spec item 7): shrink down to 8pt
// when needed; only a description too long even at 8pt wraps (at 10pt), and
// then never leaves a single word alone on its last line.
const SCHEDULE_DESC_SIZES = [10, 9.5, 9, 8.5, 8] as const;

export function fitScheduleDescription(
  text: string,
  font: PDFFont,
  maxWidth: number,
): { lines: string[]; size: number } {
  const clean = text.trim().replace(/\s+/g, " ");
  for (const size of SCHEDULE_DESC_SIZES) {
    if (font.widthOfTextAtSize(toPdfSafe(clean), size) <= maxWidth) return { lines: [clean], size };
  }
  return { lines: wrapWithoutOrphan(clean, font, 10, maxWidth), size: 10 };
}

function wrapWithoutOrphan(text: string, font: PDFFont, size: number, maxWidth: number): string[] {
  const lines = wrapAtPx(text, font, size, maxWidth);
  const last = lines.length - 1;
  if (last >= 1 && !lines[last].includes(" ")) {
    const prevWords = lines[last - 1].split(" ");
    if (prevWords.length >= 2) {
      const moved = `${prevWords[prevWords.length - 1]} ${lines[last]}`;
      if (font.widthOfTextAtSize(toPdfSafe(moved), size) <= maxWidth) {
        lines[last - 1] = prevWords.slice(0, -1).join(" ");
        lines[last] = moved;
      }
    }
  }
  return lines;
}

async function buildPartVIStatement(
  f: Filing,
  year: number,
  transfers: NonCashTransfer[],
  authoredDocuments: AuthoredDocumentRecord[],
): Promise<PDFDocument> {
  const pdf = await PDFDocument.create();
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  const bold = await pdf.embedFont(StandardFonts.HelveticaBold);
  const italic = await pdf.embedFont(StandardFonts.HelveticaOblique);
  const drawnLines: string[] = [];
  const pageLines: string[][] = [[]];
  let currentPageLines = pageLines[0];

  const PAGE_W = 612;
  const PAGE_H = 792;
  const MARGIN_L = 50;
  const MARGIN_R = 50;
  const MARGIN_TOP = 750;
  const MARGIN_BOTTOM = 60;
  const CONTENT_W = PAGE_W - MARGIN_L - MARGIN_R;
  const COL_DATE_X = MARGIN_L;
  const COL_DATE_W = 70;
  const COL_DIRECTION_X = COL_DATE_X + COL_DATE_W + 8;
  const COL_DIRECTION_W = 48;
  const COL_DESC_X = COL_DIRECTION_X + COL_DIRECTION_W + 8;
  const COL_AMOUNT_RIGHT = PAGE_W - MARGIN_R;
  const COL_AMOUNT_W = 82;
  const COL_DESC_W = COL_AMOUNT_RIGHT - COL_AMOUNT_W - COL_DESC_X - 8;

  let page = pdf.addPage([PAGE_W, PAGE_H]);
  let y = MARGIN_TOP;

  const draw = (
    text: string,
    opts: { x?: number; size?: number; font?: typeof font; align?: "left" | "right" } = {},
  ) => {
    const size = opts.size ?? 10;
    const fnt = opts.font ?? font;
    let x = opts.x ?? MARGIN_L;
    if (opts.align === "right") x -= fnt.widthOfTextAtSize(toPdfSafe(text), size);
    page.drawText(toPdfSafe(text), { x, y, size, font: fnt, color: rgb(0, 0, 0) });
    drawnLines.push(toPdfSafe(text));
    currentPageLines.push(toPdfSafe(text));
  };
  const drawHeader = () => {
    y = MARGIN_TOP;
    draw("PART VI STATEMENT TO FORM 5472", { font: bold, size: 13 });
    y -= 16;
    draw(`Tax Year ${year}`, { font: bold, size: 11 });
    y -= 14;
    draw(`Reporting Corporation: ${f.llcName}, EIN ${f.llcEin}`);
    y -= 22;
  };
  const ensureSpace = (needed: number) => {
    if (y - needed < MARGIN_BOTTOM) {
      page = pdf.addPage([PAGE_W, PAGE_H]);
      currentPageLines = [];
      pageLines.push(currentPageLines);
      drawHeader();
    }
  };
  const drawParagraph = (text: string, opts: { font?: typeof font; size?: number } = {}) => {
    const fnt = opts.font ?? font;
    const size = opts.size ?? 10;
    for (const line of wrapAtPx(text, fnt, size, CONTENT_W)) {
      ensureSpace(14);
      draw(line, opts);
      y -= 13;
    }
  };

  drawHeader();
  // First person (rules doc H10).
  drawParagraph(
    `The following non-cash transfers between me and ${f.llcName} during tax year ${year} are reported for ` +
      "Part VI of Form 5472.",
    { font: italic, size: 9 },
  );
  y -= 14;

  ensureSpace(18);
  draw("Date", { x: COL_DATE_X, font: bold, size: 9 });
  draw("In/Out", { x: COL_DIRECTION_X, font: bold, size: 9 });
  draw("Description and valuation method", { x: COL_DESC_X, font: bold, size: 9 });
  draw("FMV (USD)", { x: COL_AMOUNT_RIGHT, font: bold, size: 9, align: "right" });
  y -= 4;
  page.drawLine({ start: { x: MARGIN_L, y }, end: { x: PAGE_W - MARGIN_R, y }, thickness: 0.5, color: rgb(0.6, 0.6, 0.6) });
  y -= 11;

  for (const transfer of transfers) {
    const note = transfer.alsoInPartV ? " Also appears in the Part V statement; value is not counted again on line 1f." : "";
    const desc = `${transfer.description}. Valuation method: ${transfer.valuationMethod}.${note}`;
    const descLines = wrapAtPx(desc, font, 10, COL_DESC_W);
    const rowH = Math.max(14, descLines.length * 13 + 2);
    ensureSpace(rowH);
    const rowTop = y;
    draw(formatTxDate(transfer.date), { x: COL_DATE_X });
    draw(transfer.direction === "in" ? "In" : "Out", { x: COL_DIRECTION_X });
    for (let i = 0; i < descLines.length; i++) {
      if (i > 0) y -= 13;
      draw(descLines[i], { x: COL_DESC_X });
    }
    const savedY = y;
    y = rowTop;
    draw(formatWholeDollars(transfer.fairMarketValueCents), { x: COL_AMOUNT_RIGHT, align: "right" });
    y = savedY - TABLE_ROW_ADVANCE;
  }

  y -= 18;
  ensureSpace(70);
  draw(AUTHORED_DOC_SIGNATURE_HEADING, { font: bold });
  y -= 28;
  draw("________________________________________");
  y -= 14;
  draw(f.ownerName);
  y -= 14;
  draw(SIGNER_TITLE);

  authoredDocuments.push({ kind: "partVIStatement", taxYear: year, lines: drawnLines, pages: pageLines });
  return pdf;
}

// Friendly per-transaction description: use the cleaner of description vs.
// counterparty, prefer combining when both add signal.
// First-person "how it was paid" from paidVia (P0-4); none for OTHER/unset.
function paidViaPhrase(tx: ReportableTx): string | null {
  if (tx.paidVia === "OWNER_PAID_PERSONALLY") return "paid from my personal funds";
  if (tx.paidVia !== "TRANSFER") return null;
  if (OUTFLOW.has(tx.category)) return "transferred to my personal account";
  if (tx.category === "other") return "paid by bank transfer";
  return "transferred from my personal account";
}

function describeTx(tx: ReportableTx): string {
  const d = (tx.description ?? "").trim();
  const c = (tx.counterparty ?? "").trim();
  const base = d && c && !d.toLowerCase().includes(c.toLowerCase()) ? `${d} (${c})` : d || c;
  const via = paidViaPhrase(tx);
  if (!via) return base || "(no description)";
  if (!base) return via[0].toUpperCase() + via.slice(1);
  return base.toLowerCase().includes(via) ? base : `${base}, ${via}`;
}

function formatMoney(dollars: number): string {
  return `$${dollars.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

function formatWholeDollars(cents: number): string {
  const dollars = roundedCentsToDollars(Math.abs(cents));
  return `$${dollars.toLocaleString("en-US", { maximumFractionDigits: 0 })}`;
}

function formatWholeDollarsFromDollars(dollars: number): string {
  return `$${Math.abs(dollars).toLocaleString("en-US", { maximumFractionDigits: 0 })}`;
}

function formatTxDate(iso: string): string {
  // Accept YYYY-MM-DD; fall back to whatever we received.
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso);
  if (!m) return iso;
  return `${m[2]}/${m[3]}/${m[1]}`;
}

function formatFinalisedDate(date: Date): string {
  const mm = String(date.getUTCMonth() + 1);
  const dd = String(date.getUTCDate());
  const yyyy = String(date.getUTCFullYear());
  return `${mm}/${dd}/${yyyy}`;
}

// Width-based word wrap for variable-width fonts (the existing `wrap` helper
// counts characters, which leaves columns ragged on monospace and clips wide
// chars on Helvetica).
function wrapAtPx(text: string, f: import("pdf-lib").PDFFont, size: number, maxWidth: number): string[] {
  const words = text.split(/\s+/);
  const lines: string[] = [];
  let current = "";
  for (const w of words) {
    const candidate = current ? `${current} ${w}` : w;
    if (f.widthOfTextAtSize(toPdfSafe(candidate), size) > maxWidth && current) {
      lines.push(current);
      current = w;
    } else {
      current = candidate;
    }
  }
  if (current) lines.push(current);
  return lines;
}

function formatTaxYearList(taxYears: number[]): string {
  const years = taxYears.map(String);
  if (years.length <= 2) return years.join(" and ");
  return `${years.slice(0, -1).join(", ")} and ${years[years.length - 1]}`;
}

function taxYearLabel(taxYears: number[]): "Tax year" | "Tax years" {
  return taxYears.length === 1 ? "Tax year" : "Tax years";
}

function taxYearNoun(taxYears: number[]): "tax year" | "tax years" {
  return taxYears.length === 1 ? "tax year" : "tax years";
}

async function buildCoverLetter(
  f: Filing,
  finalisedAt: Date,
  authoredDocuments: AuthoredDocumentRecord[],
): Promise<PDFDocument> {
  const pdf = await PDFDocument.create();
  const page = pdf.addPage([612, 792]);
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  const bold = await pdf.embedFont(StandardFonts.HelveticaBold);
  const drawnLines: string[] = [];

  let y = 750;
  const draw = (text: string, opts: { font?: typeof font; size?: number } = {}) => {
    page.drawText(toPdfSafe(text), { x: 50, y, size: opts.size ?? 10, font: opts.font ?? font });
    drawnLines.push(toPdfSafe(text));
  };

  if (IRS_MAIL_ADDRESS_DISPLAY_SINGLE_LINE !== IRS_MAIL_ADDRESS) {
    throw new Error("Cover letter IRS address block no longer matches IRS_MAIL_ADDRESS.");
  }
  for (const line of IRS_MAIL_ADDRESS_DISPLAY_LINES) {
    draw(line, { font: bold });
    y -= 14;
  }
  y -= 14;

  draw(`Date: ${formatFinalisedDate(finalisedAt)}`);
  y -= 28;

  draw(`Re: ${COVER_LETTER_ENCLOSURE_PHRASE} for ${f.llcName}`, { font: bold });
  y -= 14;
  draw(`EIN: ${f.llcEin}`);
  y -= 14;
  const taxYearList = formatTaxYearList(f.taxYears);
  draw(`${taxYearLabel(f.taxYears)}: ${taxYearList}`);
  y -= 28;

  const body = [
    `Enclosed please find ${COVER_LETTER_ENCLOSURE_PHRASE} for ${f.llcName}.`,
    `The entity's EIN is ${f.llcEin}.`,
    `The package covers ${taxYearNoun(f.taxYears)} ${taxYearList}.`,
  ]
    .map((s) => s.trim())
    .filter((s) => s.length > 0)
    .join(" ");

  for (const line of wrap(body, 85)) {
    draw(line);
    y -= 14;
  }
  y -= 28;

  // A transmittal letter: plain closing, no penalties-of-perjury heading.
  draw(COVER_LETTER_CLOSING);
  y -= 28;
  draw("________________________________________");
  y -= 14;
  draw(f.ownerName);
  y -= 14;
  draw(SIGNER_TITLE);

  authoredDocuments.push({ kind: "coverLetter", lines: drawnLines });
  return pdf;
}

// The no-U.S.-income facts for the cause section, ONLY as far as the intake
// supports them (the statement is signed under penalties of perjury):
//  - hasUsSourceIncome === false is the customer's own answer to "Did the LLC
//    earn any U.S.-source income?" — asked once per filing, so it covers every
//    year in the package. null (never asked) or true adds nothing.
//  - "no U.S. income tax was withheld" follows from having no U.S.-source
//    income, unless a stale usTaxWithheld === true says otherwise.
//  - "no U.S. income tax was due" also needs the LLC not to have been trading
//    (a U.S. trade or business can create effectively connected income even
//    without U.S.-source investment income), so it is left out whenever the
//    year's transactions mention customers, sales or payment processors.
// Avoid the pre-flight A26 phrases ("no U.S. income", "no tax owed"); they are
// only checked when hasUsSourceIncome is true, but keep the wording distinct.
function noUsIncomeSentence(f: Filing, year: number): string | null {
  if (f.hasUsSourceIncome !== false) return null;
  const withheld = f.usTaxWithheld !== true;
  const due = !yearTrades(f, year);
  const opening = `The Company had no U.S.-source income in tax year ${year}`;
  if (due && withheld) return `${opening}, and no U.S. income tax was due or withheld for that year.`;
  if (due) return `${opening}, and no U.S. income tax was due for that year.`;
  if (withheld) return `${opening}, and no U.S. income tax was withheld for that year.`;
  return `${opening}.`;
}

// Everything the reasonable cause statement for one year decides, computed
// once so the rendered text and the record can never disagree (generator
// 2.3.0, rules doc H3-H8).
type RcsContext = {
  isLate: boolean;
  isFirstLateYear: boolean;
  dueDateUtc: number;
};

function isoDate(utcMs: number): string {
  return new Date(utcMs).toISOString().slice(0, 10);
}

// FilingYearData.rcsLearnedOn as YYYY-MM-DD (date-only, read in UTC), or null.
function learnedOnIso(value: Date | string | null | undefined): string | null {
  if (value == null || value === "") return null;
  if (typeof value === "string" && /^\d{4}-\d{2}-\d{2}/.test(value)) return value.slice(0, 10);
  const d = value instanceof Date ? value : new Date(value);
  return Number.isNaN(d.getTime()) ? null : d.toISOString().slice(0, 10);
}

// Admin narrative split into paragraphs (blank-line separated), whitespace
// collapsed inside each. The text itself is rendered exactly as written.
function narrativeParagraphs(value: string | null | undefined): string[] {
  return (value ?? "")
    .split(/\n\s*\n/)
    .map((p) => p.trim().replace(/\s+/g, " "))
    .filter((p) => p.length > 0);
}

function isoTimestampOrNull(value: Date | string | null | undefined): string | null {
  if (value == null || value === "") return null;
  const d = value instanceof Date ? value : new Date(value);
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
}

function trimmedOrNull(value: string | null | undefined): string | null {
  const t = (value ?? "").trim();
  return t ? t : null;
}

function rcsYearRecord(f: Filing, year: number, ctx: RcsContext): RcsYearRecord {
  const yd = f.yearData.find((row) => row.taxYear === year);
  // P0-3: the selected source decides. Verbatim chosen with no text is a
  // missing cause (DRAFT marker, A32), never a silent fall back to the admin text.
  const verbatimSelected = yd?.rcsSource === "CUSTOMER_VERBATIM";
  const verbatimEncoded = toWinAnsiVerbatim((yd?.rcsVerbatimText ?? "").trim());
  const verbatim =
    verbatimSelected && verbatimEncoded.text.trim()
      ? {
          text: verbatimEncoded.text,
          unencodable: verbatimEncoded.replaced,
          chosenBy: yd?.rcsVerbatimChosenBy ?? null,
          chosenAt: isoTimestampOrNull(yd?.rcsVerbatimChosenAt),
        }
      : null;
  const paragraphs = verbatimSelected ? [] : narrativeParagraphs(yd?.rcsAdminNarrative);
  const templated = verbatim === null;
  const learnedOn = learnedOnIso(yd?.rcsLearnedOn);
  const dueDate = isoDate(ctx.dueDateUtc);
  const stillUnawareNeeded = templated && ctx.isLate && !ctx.isFirstLateYear;
  const conditions = {
    lateYear: ctx.isLate,
    registeredAgentOnly: f.llcAddressIsRegisteredAgentOnly === true,
    // Form 1120 line 1a is never filled on our pro forma return; the gross
    // receipts claim also needs no U.S.-source income and no sign of trading.
    noGrossReceiptsSignal: f.hasUsSourceIncome !== true && !yearTrades(f, year),
    // The paragraph says "I had no knowledge"; a recorded learned-on date on or
    // before this year's due date contradicts that.
    notKnownBeforeDueDate: !(learnedOn !== null && learnedOn <= dueDate),
  };
  const conditionsMet = Object.values(conditions).every(Boolean);
  const setting = yd?.rcsSmallCorpParagraph ?? null;
  // Without a cause narrative the section prints only the DRAFT marker, so the
  // canned "still unaware" and small-corporation paragraphs never render alone.
  const hasCause = paragraphs.length > 0;
  return {
    narrativeSource: verbatim ? "verbatim" : paragraphs.length > 0 ? "admin" : null,
    narrative: paragraphs.length > 0 ? paragraphs.join("\n\n") : null,
    verbatimSelected,
    verbatim,
    customerExplanation: {
      whyMissed: trimmedOrNull(yd?.rcsWhyMissed),
      whenLearned: trimmedOrNull(yd?.rcsWhenLearned),
    },
    learnedOn,
    dueDate,
    dueDateProse: formatDueDate(ctx.dueDateUtc),
    isFirstLateYear: ctx.isLate && ctx.isFirstLateYear,
    stillUnaware: {
      needed: stillUnawareNeeded,
      rendered: hasCause && stillUnawareNeeded && learnedOn !== null && learnedOn > dueDate,
    },
    noticeConfirmed: yd?.rcsNoIrsNoticeConfirmed ?? null,
    noticeSentence: templated && ctx.isLate && yd?.rcsNoIrsNoticeConfirmed === true,
    firstTaxYearSentence: templated && ctx.isLate && formationYearOf(f) === year,
    smallCorpParagraph: {
      setting,
      conditionsMet,
      conditions,
      rendered: hasCause && ctx.isLate && (setting === null ? conditionsMet : setting),
    },
  };
}

// "is a Hong Kong permanent resident" → "am a Hong Kong permanent resident".
function firstPersonNationality(clause: string | null): string | null {
  if (!clause) return null;
  return clause.startsWith("is ") ? `am ${clause.slice(3)}` : clause;
}

export const RCS_DRAFT_MARKER = "DRAFT \u2014 cause narrative missing";

// The reasonable cause statement for ONE late year, in the owner's voice
// (generator 2.3.0, rules doc H1-H8). The cause narrative comes only from the
// admin field; the customer's explanation is never rendered (H4).
async function buildReasonableCause(
  f: Filing,
  year: number,
  rcs: RcsYearRecord,
  authoredDocuments: AuthoredDocumentRecord[],
  lateYears: number[],
): Promise<PDFDocument> {
  const pdf = await PDFDocument.create();
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  const bold = await pdf.embedFont(StandardFonts.HelveticaBold);

  const MARGIN_L = 50;
  const MARGIN_R = 50;
  const MARGIN_TOP = 750;
  const MARGIN_BOTTOM = 60;
  const PAGE_W = 612;
  const PAGE_H = 792;
  const CONTENT_W = PAGE_W - MARGIN_L - MARGIN_R;

  let page = pdf.addPage([PAGE_W, PAGE_H]);
  let y = MARGIN_TOP;
  const drawnLines: string[] = [];

  const ensureSpace = (needed: number) => {
    if (y - needed < MARGIN_BOTTOM) {
      page = pdf.addPage([PAGE_W, PAGE_H]);
      y = MARGIN_TOP;
    }
  };
  const drawLine = (
    text: string,
    opts: { font?: typeof font; size?: number; x?: number } = {},
  ) => {
    page.drawText(toPdfSafe(text), {
      x: opts.x ?? MARGIN_L,
      y,
      size: opts.size ?? 10,
      font: opts.font ?? font,
    });
    drawnLines.push(toPdfSafe(text));
  };
  const drawParagraph = (text: string, opts: { font?: typeof font; size?: number } = {}) => {
    const f = opts.font ?? font;
    const size = opts.size ?? 10;
    for (const line of wrapAtPx(text, f, size, CONTENT_W)) {
      ensureSpace(14);
      drawLine(line, opts);
      y -= 14;
    }
  };
  const space = (n: number) => { y -= n; };
  // ---- Signature block (spec item 5) — same in both modes ----
  const drawSignatureBlock = () => {
    ensureSpace(60);
    drawLine(AUTHORED_DOC_SIGNATURE_HEADING, { font: bold });
    space(28);
    drawLine("________________________________________");
    space(14);
    drawLine(`${f.ownerName}`);
    space(12);
    drawLine(`${SIGNER_TITLE}, ${f.llcName}`);
    space(12);
    drawLine(AUTHORED_DOC_DATE_LINE);
  };

  // ---- Header ----
  drawLine("REASONABLE CAUSE STATEMENT", { font: bold, size: 13 });
  space(16);
  drawLine(`(Attached to Form 5472 / Pro Forma Form 1120 submission for tax year ${year})`, { size: 10 });
  space(18);
  drawLine(`Reporting Corporation: ${f.llcName}`);
  space(12);
  drawLine(`EIN: ${f.llcEin}`);
  space(12);
  drawLine(`Foreign Owner: ${f.ownerName} (${normalizeCountry(f.ownerCountryTaxResidence)})`);
  space(20);

  if (rcs.verbatim) {
    // P0-3 verbatim mode: the body is the customer's text as written (chosen by
    // staff), between the unchanged heading and signature block. Never toPdfSafe:
    // toWinAnsiVerbatim already made every character encodable, so "café" and
    // curly quotes survive. Blank lines are paragraph breaks, single line breaks
    // stay line breaks, long lines word-wrap and flow across pages.
    for (const sourceLine of rcs.verbatim.text.split("\n")) {
      const trimmed = sourceLine.trim();
      if (!trimmed) {
        space(6);
        continue;
      }
      for (const line of wrapAtPx(trimmed, font, 10, CONTENT_W)) {
        ensureSpace(14);
        page.drawText(line, { x: MARGIN_L, y, size: 10, font });
        drawnLines.push(line);
        y -= 14;
      }
    }
    space(16);
    drawSignatureBlock();
    authoredDocuments.push({
      kind: "reasonableCauseStatement",
      taxYear: year,
      lines: drawnLines,
      rcsFallbackUsed: false,
      rcsMissingAnswers: false,
      rcsNarrativeSource: "verbatim",
    });
    return pdf;
  }

  drawParagraph(
    `I am the sole member of ${f.llcName}. This statement explains why I did not file Form 5472 and the ` +
      `accompanying pro forma Form 1120 for tax year ${year} by the due date of ${rcs.dueDateProse}.`,
  );
  space(10);

  // ---- 1. Background ----
  drawParagraph("1. Background", { font: bold, size: 11 });
  space(6);
  // Prose date, e.g. "January 1, 2020" (UTC so a midnight-UTC date never shifts a day).
  const incDateStr = f.llcDateIncorporated
    ? f.llcDateIncorporated.toLocaleDateString("en-US", {
        timeZone: "UTC",
        month: "long",
        day: "numeric",
        year: "numeric",
      })
    : "(formation date on file)";
  // Normalize country/nationality the same way the 5472 form fields do, so
  // the RCS prose and the form cells agree on the spelling.
  const rcsOwnerCitizenship = normalizeCountry(f.ownerCountryCitizenship);
  const rcsOwnerTaxResidence = normalizeCountry(f.ownerCountryTaxResidence);
  // Formation state ONLY from llcFormationState — never an address field.
  const formationState = normalizeUsStateCode(f.llcFormationState);
  // "I am a Hong Kong permanent resident." / "I am a citizen and resident of
  // X." — see ownerNationalityClause() for why Hong Kong and Macau are never
  // called a country of citizenship.
  const nationality = firstPersonNationality(ownerNationalityClause(rcsOwnerCitizenship, rcsOwnerTaxResidence));
  drawParagraph(
    (nationality ? `I ${nationality}. ` : "") +
      `I formed ${f.llcName} ("the Company") on ${incDateStr}` +
      (formationState ? ` in ${US_STATE_NAMES[formationState]}` : "") +
      " as a single-member LLC. " +
      "The Company is a foreign-owned U.S. disregarded entity for U.S. federal income tax purposes. " +
      operationsParagraph(f),
  );
  // A structured fact, not a cause: it belongs in the background (PR 2).
  const noUsIncome = noUsIncomeSentence(f, year);
  if (noUsIncome) drawParagraph(noUsIncome);
  if (f.hasUsSourceIncome === true && f.usTaxWithheld === true) {
    drawParagraph(
      "The Company received U.S.-source income for which no U.S. income tax return was required, and U.S. tax on that U.S.-source income was satisfied by withholding at source.",
    );
  }
  space(10);

  // ---- 2. Cause of the delinquency ----
  // Only the admin-authored narrative; never the customer's text, never a
  // fallback. With no narrative this section prints only a red DRAFT marker
  // (no filler cause, PR 2) and the record marks it missing so pre-flight
  // fails A32, which is never overridable for release or fax.
  drawParagraph("2. Cause of the Delinquency", { font: bold, size: 11 });
  space(6);
  if (rcs.narrativeSource === null) {
    ensureSpace(14);
    page.drawText(RCS_DRAFT_MARKER, { x: MARGIN_L, y, size: 11, font: bold, color: rgb(0.8, 0, 0) });
    drawnLines.push(RCS_DRAFT_MARKER);
    y -= 20;
  }
  for (const paragraph of narrativeParagraphs(rcs.narrative)) {
    drawParagraph(paragraph);
    space(6);
  }
  if (rcs.stillUnaware.rendered) {
    drawParagraph(`I remained unaware of the requirement when the ${year} return was due on ${rcs.dueDateProse}.`);
    space(6);
  }
  if (rcs.smallCorpParagraph.rendered) {
    drawParagraph(SMALL_CORPORATION_PARAGRAPH);
    space(6);
  }
  space(4);

  // ---- 3. Filing history and notice status ----
  drawParagraph("3. Filing History and Notice Status", { font: bold, size: 11 });
  space(6);
  const history: string[] = [];
  if (rcs.firstTaxYearSentence) history.push("This is the LLC's first tax year.");
  history.push(`I am now filing the pro forma Form 1120 and Form 5472 for tax year ${year}.`);
  // Only when "No IRS notice confirmed" is Yes for this year (H3).
  if (rcs.noticeSentence) history.push("I have not received any IRS notice about this return.");
  drawParagraph(history.join(" "));
  space(10);

  // ---- 4. Corrective action ----
  drawParagraph("4. Corrective Action", { font: bold, size: 11 });
  space(6);
  // Only the LATE years are "outstanding" — a timely year in the same package
  // must never be described as outstanding in a signed statement.
  const outstandingYears = Array.from(new Set([...lateYears, year])).sort((a, b) => a - b);
  const corrective = [
    outstandingYears.length > 1
      ? `As soon as I learned of the requirement, I took steps to file the outstanding returns for ${formatTaxYearList(outstandingYears)}, which I am now filing together.`
      : `As soon as I learned of the requirement, I took steps to file the outstanding return for ${year}, which I am now filing.`,
  ];
  if (!f.isFinalReturn) {
    corrective.push(
      "I will file Form 5472 and the pro forma Form 1120 by the due date for each later tax year while the LLC remains in existence.",
    );
  }
  drawParagraph(corrective.join(" "));
  space(10);

  drawSignatureBlock();

  authoredDocuments.push({
    kind: "reasonableCauseStatement",
    taxYear: year,
    lines: drawnLines,
    rcsFallbackUsed: false,
    rcsMissingAnswers: rcs.narrativeSource === null,
    rcsNarrativeSource: rcs.narrativeSource,
  });
  return pdf;
}

function wrap(text: string, width: number): string[] {
  // Preserve blank-line paragraph breaks by wrapping each paragraph separately
  // and joining with empty strings (the caller advances y for each entry).
  const paragraphs = text.split(/\n\s*\n/);
  const out: string[] = [];
  paragraphs.forEach((p, i) => {
    if (i > 0) out.push("");
    out.push(...wrapParagraph(p, width));
  });
  return out;
}

function wrapParagraph(text: string, width: number): string[] {
  const words = text.replace(/\s+/g, " ").trim().split(" ");
  const lines: string[] = [];
  let cur = "";
  for (const w of words) {
    if ((cur + " " + w).trim().length > width) {
      if (cur) lines.push(cur);
      cur = w;
    } else {
      cur = (cur + " " + w).trim();
    }
  }
  if (cur) lines.push(cur);
  return lines;
}

// Build the full filing package as a single PDF Uint8Array.
// Order: cover letter, then per year: 1120, 5472, Part V statement, Part VI
// statement (if any), reasonable cause statement (late years only).
export type SignatureLocation = {
  label: string;       // e.g. "Cover letter"
  page: number;        // 1-based page number in the merged PDF
  instruction: string; // human-readable hint about where on the page to sign
  // Exact placement in PDF points (1pt = 1/72 inch), bottom-left origin
  // (matches pdf-lib's coordinate system). The signature image is stretched
  // into this rectangle. Coords are per-form so embedSignature doesn't have
  // to guess from the label — IRS revisions move the signature line.
  x: number;
  y: number;
  width: number;
  height: number;
};

// Empirically-measured signature placements for each form in our package.
// Page 1 of US Letter (612x792 pt) → bottom-left origin.
//
// To re-measure after an IRS revision, render the unsigned form, overlay a
// colored rectangle at the candidate (x,y,w,h), open in a PDF viewer, and
// confirm it sits inside the "Sign Here" blank line and doesn't bleed into
// adjacent date/title cells.
const SIG_PLACEMENT = {
  coverLetter:  { x: 72, y: 135, width: 220, height: 50 },
  rcs:          { x: 72, y: 135, width: 220, height: 50 },
  // Form 1120 Sign Here box. The signature line sits left of the date/title
  // cells. y differs between revisions because IRS shifted the box up by
  // ~14pt in the 2025 redesign.
  f1120_2024:   { x: 90, y: 98,  width: 220, height: 24 },
  f1120_2025:   { x: 90, y: 113, width: 220, height: 24 },
} as const;

export type GeneratedPackage = {
  bytes: Uint8Array;
  signatures: SignatureLocation[];
  totalPages: number;
  record: PackageRecord;
};

export async function generatePackage(
  f: Filing,
  finalisedAt: Date = new Date(),
  options: GeneratePackageOptions = {},
): Promise<GeneratedPackage> {
  assertIrsJuratUntouched();
  assertRelatedPartyCount(relatedPartyCount(f));
  const out = await PDFDocument.create();
  const signatures: SignatureLocation[] = [];
  const authoredDocuments: AuthoredDocumentRecord[] = [];
  const pageOrder: PackagePageRecord[] = [];
  const recordYears: PackageRecordYear[] = [];
  const generatedAt = new Date();
  const commit = process.env.VERCEL_GIT_COMMIT_SHA ?? "local";
  const selected1120 = new Map<number, Awaited<ReturnType<typeof selectForm1120Revision>>>();
  for (const year of f.taxYears) {
    selected1120.set(year, await selectForm1120Revision(f, year, finalisedAt));
  }
  const measurePdf = await PDFDocument.create();
  const measureFont = await measurePdf.embedFont(StandardFonts.Helvetica);
  const blanks: BlankCache = new Map();
  const legacy5472 = selectForm5472Template(2025);
  const templates5472 = Array.from(new Set(f.taxYears.map(selectForm5472Template)));
  if (templates5472.length === 0) templates5472.push(legacy5472);

  // In a mixed package, keep the original shared street fit for the legacy
  // Form 5472 and the 1120s. Fit the narrower Rev. 2026 street separately.
  const sharedStreetTemplate = templates5472.includes(legacy5472) ? legacy5472 : templates5472[0];
  const streetBox5472 = (template: Form5472Template) =>
    fieldBox(blanks, template.fileName, template.fieldMap["1_street"], "Form 5472 Part I street line");
  const llcStreetTargets: FieldBox[] = [
    await streetBox5472(sharedStreetTemplate),
  ];
  const llc1120Companions: FitLine[] = [];
  for (const selected of Array.from(selected1120.values())) {
    const map = form1120MapForRevision(selected.revision);
    const form = `Form 1120 (${selected.revision} revision)`;
    llcStreetTargets.push(await fieldBox(blanks, selected.fileName, form1120StreetField(map), `${form} street line`));
    const companionTexts: Array<[string, string, string]> =
      "1_street" in map
        ? [
            [map["1a_name"], f.llcName, "name line"],
            [map["1_city"], llcCityForForms(f), "city"],
            [map["1_state"], llcStateForForms(f), "state or province"],
            [map["1_country"], llcCountryForForms(f), "country"],
            [map["1_zip"], llcZipForForms(f), "ZIP or postal code"],
          ]
        : [
            [map["1a_name"], f.llcName, "name line"],
            [map["1_cityStateCountryZip"], llcCityStateZipForForms(f), "city/state/country/ZIP line"],
          ];
    for (const [field, text, what] of companionTexts) {
      llc1120Companions.push({
        ...(await fieldBox(blanks, selected.fileName, field, `${form} ${what}`)),
        text: toPdfSafe(text),
      });
    }
  }
  const llcPrintAddress = computePrintAddress(llcStreetAddressSource(f), llcStreetTargets, measureFont, {
    companions: llc1120Companions,
  });

  const layouts5472 = new Map<Form5472Template, Form5472PrintLayout>();
  const ownerTargets: FieldBox[] = [];
  for (const template of templates5472) {
    const { fieldMap: m, fileName } = template;
    const isRev2026 = "1_country" in m;
    const max = isRev2026 ? FORM5472_REV_2026_FONT_SIZE : FORM5472_LEGACY_FONT_SIZE;
    const fitLine = async (field: string, value: string, label: string) => {
      const box = await fieldBox(blanks, fileName, field, label);
      const fit = fitFontSize([{ ...box, text: toPdfSafe(value) }], measureFont, { max, min: ADDRESS_MIN_FONT_SIZE });
      if (!fit.fits) llcPrintAddress.failures.push(tooLongMessage(label, fit.fontSize));
      return isRev2026 || fit.fontSize < max ? fit.fontSize : undefined;
    };
    const nameFontSize = await fitLine(m["1a_name"], f.llcName, "Form 5472 line 1a");
    // Intake stores the street and any suite together. The suite box stays
    // blank while city, state/province, country and postal code fill separately.
    const localityLines = "1_cityStateZip" in m
      ? [[m["1_cityStateZip"], llcCityStateZipForForms(f), "city/state/ZIP line"]]
      : [
          [m["1_city"], llcCityForForms(f), "city"],
          [m["1_state"], llcStateForForms(f), "state or province"],
          [m["1_country"], llcCountryForForm5472Rev2026(f), "country"],
          [m["1_zip"], llcZipForForms(f), "ZIP or postal code"],
        ];
    const localityFields: Form5472PrintLayout["localityFields"] = [];
    for (const [field, value, label] of localityLines) {
      const fontSize = await fitLine(field, value, `Form 5472 Part I ${label}`);
      localityFields.push({ field, value, fontSize });
    }
    const streetFontSize = template === sharedStreetTemplate
      ? (isRev2026 ? Math.min(llcPrintAddress.fontSize, max) : llcPrintAddress.fontSize)
      : await fitLine(m["1_street"], llcPrintAddress.value, "Form 5472 Part I street line");
    layouts5472.set(template, {
      nameFontSize,
      streetFontSize,
      localityFields,
    });

    // Lines 4a and 8a share the fitted "Name, address" line across revisions.
    ownerTargets.push(
      await fieldBox(blanks, fileName, m["4a_nameAddress"], "Form 5472 line 4a"),
      await fieldBox(blanks, fileName, m["8a_nameAddress"], "Form 5472 line 8a"),
    );
  }
  const ownerPrintAddress = computePrintAddress(ownerAddressForForms(f), ownerTargets, measureFont, {
    prefix: f.ownerName,
  });

  // Per-year delinquency, decided year by year. A bundled package can mix late
  // years with timely ones (a catch-up whose latest year is still inside its
  // Form 7004 window, or a final short year whose deadline hasn't passed). The
  // reasonable cause statement is signed under penalties of perjury, so it is
  // attached to the delinquent years ONLY — declaring a timely year
  // "delinquent" would be a false statement. A timely year gets no RCS page and
  // no late-filing wording anywhere (the cover letter carries none for any year).
  //
  // A year is late only when the package date (`finalisedAt`, the date printed
  // on the cover letter; production callers pass nothing, so it is the moment
  // of generation) falls after that year's due date. The due date comes from
  // the shared rule — isYearDelinquent → effectiveDueDateUtc → filingDueRule →
  // form1120StatutoryDue in src/lib/form1120DueDate.ts — so the June-30 rule,
  // the short final year (dissolution) rule, the §7503 weekend/holiday roll and
  // the day-inclusive deadline are the same ones the wizard and the server use.
  //
  // Which year the Form 7004 answer belongs to (checked against the intake,
  // 2026-10-05): the wizard asks "Did you file Form 7004 ... for this tax
  // year?" ONCE per filing and stores a single extensionFiled /
  // extensionTransmittedAt pair. FilingWizard.tsx (`latestSelectedYear`,
  // `extensionAnswerYearRef`) ties that answer to max(taxYears) and clears it
  // whenever the latest selected year changes, and the PATCH route clears the
  // same fields server-side. One 7004 covers ONE tax year, and on a multi-year
  // catch-up only the latest year can still be inside its extended window — so
  // the facts are applied to max(taxYears) and to no earlier year. A valid
  // extension adds 6 months (7 for a pre-2026 June year) to that year only.
  const dissolvedForDeadline = f.isFinalReturn ? f.dissolvedAt : null;
  const maxTaxYear = f.taxYears.length > 0 ? Math.max(...f.taxYears) : null;
  const extension: ExtensionFacts = {
    filed: f.extensionFiled ?? null,
    transmittedAt: f.extensionTransmittedAt ?? null,
  };
  //
  // Generator 2.3.0 (D2): a "not sure" Form 7004 answer counts as NO extension
  // for lateness, so a "not sure" year past its original due date is late and
  // gets its own reasonable cause statement (isYearDelinquentForPackage). The
  // year is still flagged extensionUnclear for the reviewer.
  const delinquentYears = f.taxYears.filter((y) =>
    isYearDelinquentForPackage(y, dissolvedForDeadline, y === maxTaxYear ? extension : null, finalisedAt),
  );
  const lateYears = [...delinquentYears].sort((a, b) => a - b);
  const firstLateYear = lateYears.length > 0 ? lateYears[0] : null;
  const dueDateUtcFor = (y: number) =>
    effectiveDueDateUtc(y, dissolvedForDeadline, y === maxTaxYear ? packageExtensionFacts(extension) : null);

  // Only the reviewer-only June 30 short-year 7004 edge case (an answer of
  // "yes") still asserts neither timeliness nor delinquency. Only the latest
  // year can carry extension facts, so only it can ever be unresolved.
  const extensionUnclearForMax =
    maxTaxYear != null && extensionUnclear(extension, maxTaxYear, dissolvedForDeadline);
  const intakeWarnings = [...(f.intakeWarnings ?? []), ...structuredOwnerCompletenessWarnings(f, f.ownerNameParts)];
  if (extensionAnswerRequired({
    taxYears: f.taxYears,
    isFinalReturn: f.isFinalReturn ?? false,
    dissolvedAt: dissolvedForDeadline ?? null,
    extensionFiled: extension.filed,
  }, finalisedAt)) {
    intakeWarnings.push("Confirm whether the customer filed Form 7004.");
  }
  const unresolvedYear =
    extensionUnclearForMax && extension.filed !== "not_sure" ? maxTaxYear : null;

  // Paid preparer block (generator 2.3.0, rules doc "Paid preparer block").
  const env = options.env ?? process.env;
  const paidPreparerMode: "none" | "house" = f.paidPreparerMode === "house" ? "house" : "none";
  const housePreparerStatus = housePreparerConfigStatus(env);
  const housePreparer = paidPreparerMode === "house" ? housePreparerFromEnv(env) : null;
  // The order's own answer wins; the env default (house mode only, so a "none" order never
  // trips W41) fills in only when the order's value is unset (null).
  const discussWithPreparer: "yes" | "no" | null =
    f.irsMayDiscussWithPreparer === "yes"
      ? "yes"
      : f.irsMayDiscussWithPreparer === "no"
        ? "no"
        : paidPreparerMode === "house"
          ? housePreparerIrsDiscussDefault(env)
          : null;

  const cover = await buildCoverLetter(f, finalisedAt, authoredDocuments);
  const coverStartPage = out.getPageCount() + 1;
  await copyAll(out, cover);
  pageOrder.push({ label: "Cover letter", startPage: coverStartPage, endPage: out.getPageCount() });
  // Cover letter signature line is at the bottom of the (single) cover page.
  signatures.push({
    label: "Cover letter",
    page: out.getPageCount(),
    instruction: "Sign on the signature line above your typed name, near the bottom of the page.",
    ...SIG_PLACEMENT.coverLetter,
  });

  const packageLoans = loansForPackage(f);
  for (const year of f.taxYears) {
    const yd = f.yearData.find((row) => row.taxYear === year);
    const loans = packageLoans.get(year) ?? [];
    const partVRows = partVRowsForYear(f, year);
    const nonCashTransfers = nonCashTransfersForYear(f, year);
    const partVCents = partVTotalCents(partVRows);
    const partVICentsAddedToLine1f = nonCashCentsForLine1f(nonCashTransfers);
    // Line 1f adds "the amounts entered on lines 22 and 36", i.e. the whole
    // dollars on the form, to the Part V and Part VI amounts.
    const line1f = partIVDollars(loans, "loan_from_owner") + partIVDollars(loans, "loan_to_owner") +
      roundedCentsToDollars(partVCents + partVICentsAddedToLine1f);
    // Per-year, not per-package: only a year that is actually late gets the
    // reasonable cause statement. Every year's forms carry the same plain
    // "Foreign-owned U.S. DE" header — no procedure label (house position: no
    // DIIRSP reference on generated documents).
    const yearDelinquent = delinquentYears.includes(year);

    const form1120Selection = selected1120.get(year);
    if (!form1120Selection) throw new Error(`Missing Form 1120 selection for tax year ${year}.`);
    const f1120 = await loadBlank(form1120Selection.fileName);
    const f1120Writes: PdfFieldWrite[] = [];
    const f1120Meta = await fillForm1120(
      f1120,
      f,
      year,
      form1120Selection.revision,
      llcPrintAddress,
      { form: `1120-${year}`, writes: f1120Writes },
      {
        shortYearException: form1120Selection.shortYearException,
        preparer: housePreparer,
        discuss: discussWithPreparer,
        measureFont,
      },
    );
    await stampForeignOwnedDeHeader(f1120, FOREIGN_OWNED_DE_HEADER);
    // Short-period annotation. A year is short when it starts after Jan 1 (the
    // LLC was formed mid-year) OR ends before Dec 31 (it was dissolved
    // mid-year), so this stamp tracks BOTH bounds and lands exactly where at
    // least one item E box is ticked. The suffix names which case applies so the
    // stamp can never contradict the checkboxes above it.
    const periodStart = periodStartFor(f, year);
    const periodEnd = periodEndFor(f, year);
    const isInitialYear = periodStart !== "01/01";
    const isFinalYear = periodEnd !== "12/31";
    if (isInitialYear || isFinalYear) {
      const suffix =
        isInitialYear && isFinalYear
          ? "(initial and final return)"
          : isFinalYear
            ? "(final return)"
            : `(initial return - formed ${periodStart}/${year})`;
      await stampShortPeriod(f1120, `${periodStart}/${year}`, `${periodEnd}/${year}`, suffix);
    }
    const f1120FirstPage = out.getPageCount() + 1; // 1-based, captured before merge
    await copyAll(out, f1120);
    pageOrder.push({
      label: "Form 1120",
      taxYear: year,
      startPage: f1120FirstPage,
      endPage: out.getPageCount(),
    });
    // Form 1120's "Sign Here" box sits at the bottom of the first page.
    // 2025 revision shifted the box up ~14pt vs 2024 — use the per-revision
    // placement so the signature lands on the blank line in both cases.
    signatures.push({
      label: `Form 1120 — tax year ${year}`,
      page: f1120FirstPage,
      instruction: `Sign and date in the "Sign Here" box at the bottom of the first page. Enter "${SIGNER_TITLE}" as your title.`,
      ...(form1120Selection.revision >= 2025 ? SIG_PLACEMENT.f1120_2025 : SIG_PLACEMENT.f1120_2024),
    });

    const template5472 = selectForm5472Template(year);
    const f5472 = await loadBlank(template5472.fileName);
    const f5472Writes: PdfFieldWrite[] = [];
    const f5472Result = fillForm5472(f5472, template5472, f, year, line1f, loans, layouts5472.get(template5472)!, llcPrintAddress, ownerPrintAddress, {
      form: `5472-${year}`,
      writes: f5472Writes,
    });
    await stampForeignOwnedDeHeader(f5472, FOREIGN_OWNED_DE_HEADER);
    const f5472StartPage = out.getPageCount() + 1;
    await copyAll(out, f5472);
    pageOrder.push({
      label: "Form 5472",
      taxYear: year,
      startPage: f5472StartPage,
      endPage: out.getPageCount(),
    });
    // Form 5472 itself does not require a separate signature — the Form 1120
    // signature covers it (5472 is an attachment to 1120).

    const supporting = await buildSupportingStatement(f, year, line1f, loans, partVICentsAddedToLine1f, authoredDocuments);
    const supportingStartPage = out.getPageCount() + 1;
    await copyAll(out, supporting.pdf);
    pageOrder.push({
      label: "Part V Statement",
      taxYear: year,
      startPage: supportingStartPage,
      endPage: out.getPageCount(),
    });

    if (nonCashTransfers.length > 0) {
      const partVI = await buildPartVIStatement(f, year, nonCashTransfers, authoredDocuments);
      const partVIStartPage = out.getPageCount() + 1;
      await copyAll(out, partVI);
      pageOrder.push({
        label: "Part VI Statement",
        taxYear: year,
        startPage: partVIStartPage,
        endPage: out.getPageCount(),
      });
    }

    // One statement per late year, placed after that year's Part V (and Part
    // VI) statement, built from that year's data and narrative (rules doc H5).
    const rcsRecord = rcsYearRecord(f, year, {
      isLate: yearDelinquent,
      isFirstLateYear: year === firstLateYear,
      dueDateUtc: dueDateUtcFor(year),
    });
    const reasonableCauseIncluded = yearDelinquent;
    if (reasonableCauseIncluded) {
      const rcs = await buildReasonableCause(f, year, rcsRecord, authoredDocuments, lateYears);
      const rcsStartPage = out.getPageCount() + 1;
      await copyAll(out, rcs);
      pageOrder.push({
        label: "Reasonable Cause Statement",
        taxYear: year,
        startPage: rcsStartPage,
        endPage: out.getPageCount(),
      });
      signatures.push({
        label: `Reasonable Cause Statement — tax year ${year}`,
        page: out.getPageCount(),
        instruction: "Sign and date the statement in the signature block at the end.",
        ...SIG_PLACEMENT.rcs,
      });
    }

    recordYears.push({
      taxYear: year,
      form1120Revision: String(form1120Selection.revision),
      revisionUsed: String(form1120Selection.revision),
      shortYearException: form1120Selection.shortYearException,
      periodStart,
      periodEnd,
      status: unresolvedYear === year ? "unresolved" : yearDelinquent ? "late" : "timely",
      isInitialYear,
      isFinalYear,
      line1oSource: f5472Result.line1oSource,
      line1f,
      line1g: 1,
      line1h: line1f,
      partVTotalRounded: roundedCentsToDollars(partVCents),
      partVTotalCents: partVCents,
      partVRows,
      loans,
      nonCashTransfers,
      ownerPaidCosts: yd?.ownerPaidCosts ?? [],
      zeroConfirmations: yd?.zeroConfirmations ?? {},
      partVICentsAddedToLine1f,
      line1jChecked: shouldCheckLine1j(f, year),
      priorForm5472Filed: f.priorForm5472Filed ?? null,
      ownerHasFtin: f.ownerHasFtin ?? null,
      ownerAddressState: ownerStateForA17(f),
      ownerAddressPostal: ownerPostalForA17(f),
      ownerNoPostalCode: f.ownerNoPostalCode ?? null,
      signerTitleRect: f1120Meta.signerTitleRect,
      signerTitleColumnBounds: f1120Meta.signerTitleColumnBounds,
      signerDeclarationBounds: f1120Meta.signerDeclarationBounds,
      trades: yearTrades(f, year),
      hasUsSourceIncome: f.hasUsSourceIncome ?? null,
      form1120: {
        fields: f1120Writes,
        stampedTexts: [
          FOREIGN_OWNED_DE_HEADER,
          ...(isInitialYear || isFinalYear
            ? [
                `Short tax year: ${periodStart}/${year} - ${periodEnd}/${year} ${
                  isInitialYear && isFinalYear
                    ? "(initial and final return)"
                    : isFinalYear
                      ? "(final return)"
                      : `(initial return - formed ${periodStart}/${year})`
                }`,
              ]
            : []),
        ],
      },
      form5472: { fields: f5472Writes },
      reasonableCauseIncluded,
      isFormationYear: formationYearOf(f) === year,
      dueDate: rcsRecord.dueDate,
      extensionFiled: year === maxTaxYear ? (f.extensionFiled ?? null) : null,
      extensionUnclear: year === maxTaxYear && extensionUnclearForMax,
      partVStatementLine1fPrinted: supporting.line1fPrinted,
      paidPreparer: f1120Meta.paidPreparer,
      rcs: rcsRecord,
    });
  }

  // Neutral metadata: partners file for their own clients, so no brand string
  // (and no pdf-lib default Creator) may appear. Author/Subject stay unset.
  out.setTitle(`Form 5472 \u2013 ${toPdfSafe(f.llcName)} \u2013 ${formatTaxYearList(f.taxYears)}`);
  out.setProducer(`generator ${GENERATOR_VERSION}`);
  out.setCreator(`generator ${GENERATOR_VERSION}`);
  out.setKeywords([
    `version=${GENERATOR_VERSION}`,
    `commit=${commit}`,
    `generatedAt=${generatedAt.toISOString()}`,
  ]);
  const bytes = await out.save();
  return {
    bytes,
    signatures,
    totalPages: out.getPageCount(),
    record: {
      generatorVersion: GENERATOR_VERSION,
      commit,
      generatedAt: generatedAt.toISOString(),
      finalisedAt: finalisedAt.toISOString(),
      llcName: toPdfSafe(f.llcName),
      ownerName: toPdfSafe(f.ownerName),
      ownerReferenceId: f.ownerReferenceId,
      llcEin: toPdfSafe(f.llcEin),
      llcPrintAddress,
      llcUsZipMissing: isUsMailingCountry(llcCountryForForms(f)) &&
        !US_ZIP_PATTERN.test(toPdfSafe(llcZipForForms(f)).trim()),
      ownerPrintAddress,
      ownerStreet: toPdfSafe(ownerStreetForForms(f).trim()) || null,
      formationDate: f.llcDateIncorporated ? new Date(f.llcDateIncorporated).toISOString() : null,
      formationState: normalizeUsStateCode(f.llcFormationState),
      dissolutionDate: f.isFinalReturn && f.dissolvedAt ? new Date(f.dissolvedAt).toISOString() : null,
      taxYears: recordYears,
      ...(intakeWarnings.length ? { intakeWarnings } : {}),
      authoredDocuments,
      pageOrder,
      lateYears,
      paidPreparerMode,
      housePreparer: {
        configComplete: housePreparerStatus.complete,
        missing: housePreparerStatus.missing,
        invalid: housePreparerStatus.invalid,
      },
      irsMayDiscussWithPreparer: discussWithPreparer,
      customerReasonableCauseNarrative: trimmedOrNull(f.reasonableCauseNarrative),
      ownerUsIdSource: ownerUsIdSourceFor(f),
      ownerSsnUndecryptable: f.ownerSsnUndecryptable === true,
    },
  };
}

async function copyAll(dest: PDFDocument, src: PDFDocument) {
  const pages = await dest.copyPages(src, src.getPageIndices());
  for (const p of pages) dest.addPage(p);
}
