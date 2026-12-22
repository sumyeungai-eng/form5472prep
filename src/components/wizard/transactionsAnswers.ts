// Pure logic behind the "Transactions per year" wizard step.
//
// This file is imported by a client component, so it must stay free of React,
// Prisma and Node imports. Everything that decides WHAT gets saved for a tax
// year lives here so it can be unit-tested; TransactionsReview.tsx only renders
// the questions and calls into these helpers.
//
// The save payload must keep landing in the same FilingYearData fields the old
// step used (contributions, distributions, reportableTransactions,
// otherTransactionsNote, ownerPaidCosts, zeroConfirmations,
// noReportableTransactions, nonCashTransfers), because Form 5472 Part V / Part VI
// / line 1c and pro forma 1120 item D are generated from them.

import { clipRowAmountInput, LOAN_CATEGORIES, LOAN_QUESTION_RULE, OUTFLOW, PART_V_CATEGORIES, parseUsdCents, ROW_AMOUNT_INPUT_LIMIT, rowAmountInputForSave, type LoanCategory, type LoanSide, type PaidVia } from "@/lib/partV";
import { ANNUAL_AMOUNT_FIELDS, type NonCashTransferTextField } from "@/lib/schemas";
import { newRowId } from "@/lib/yearJsonRows";

export const WIZARD_AMOUNT_MAX = ROW_AMOUNT_INPUT_LIMIT;

export function clipAmountInput(raw: string, wasTruncated?: true): { text: string; truncated?: true } {
  const { text, truncated } = clipRowAmountInput(raw);
  return { text, truncated: wasTruncated || truncated };
}

export type AnnualAmountField = (typeof ANNUAL_AMOUNT_FIELDS)[number];
export type AnnualAmountInputs = Partial<Record<AnnualAmountField, string>>;
type AnnualAmountState = {
  annualAmountInputs: AnnualAmountInputs;
  truncatedAnnualAmounts: Partial<Record<AnnualAmountField, true>>;
};

export function editedAnnualAmounts(current: AnnualAmountState, previous: AnnualAmountState) {
  return ANNUAL_AMOUNT_FIELDS.flatMap((field) => {
    const text = current.annualAmountInputs[field];
    const truncated = current.truncatedAnnualAmounts[field];
    return text !== undefined && (text !== previous.annualAmountInputs[field] ||
        truncated !== previous.truncatedAnnualAmounts[field]) ? [{ field, text, truncated }] : [];
  });
}

export type YesNo = "yes" | "no" | null;

export type ZeroConfirmationKey =
  | "contributions"
  | "distributions"
  | "loansFromOwner"
  | "loansToOwner"
  | "ownerPaidCosts";

export type ZeroConfirmations = Partial<Record<ZeroConfirmationKey, boolean>>;

// The server does NOT fill these in for a "no reportable transactions" year —
// it stores whatever the client sends — so the "No" answer sends all five.
export const ALL_ZERO_CONFIRMATIONS: Required<ZeroConfirmations> = {
  contributions: true,
  distributions: true,
  loansFromOwner: true,
  loansToOwner: true,
  ownerPaidCosts: true,
};

export type OwnerPaidCostCategory =
  | "state_filing_fee"
  | "registered_agent"
  | "formation_or_ein_service"
  | "software_subscriptions"
  | "initial_bank_funding"
  | "other";

// Legacy rows only: new saves never add these (the generator turns each one
// into an extra Part V contribution row).
export type OwnerPaidCostRow = {
  category: OwnerPaidCostCategory;
  date: string;
  amountCents: number;
  note?: string;
};

export type NonCashTransferRow = {
  id?: string;
  date: string;
  direction: "in" | "out";
  description: string;
  fairMarketValueCents?: number | null;
  fairMarketValueInput?: string;
  fairMarketValueTruncated?: true;
  valuationMethod: string;
  alsoInPartV: boolean;
  textTruncated?: true;
  textTruncatedFields?: NonCashTransferTextField[];
};

export function fairMarketValueEdit(text: string, truncated?: true) {
  const cents = truncated ? null : parseUsdCents(text, { nonnegative: true });
  return {
    fairMarketValueUsd: text,
    fairMarketValueCents: cents,
    fairMarketValueInput: cents === null && (truncated || text.trim()) ? text : undefined,
    fairMarketValueTruncated: truncated,
  };
}

// Minimal shape of a detailed Part V row (uploaded, manually added, or saved).
// P0-4 draft fields: what the customer typed is kept; amountMissing marks a
// row with no readable USD amount (amountCents is then 0 in the step, and the
// payload sends null so the server never stores it as a real $0).
export type TxRow = {
  id?: string;
  date: string;
  description: string;
  counterparty: string;
  amountCents: number;
  category: string;
  amountMissing?: boolean;
  amountInput?: string;
  amountInputTruncated?: true;
  dateInput?: string;
  paidVia?: PaidVia;
  currency?: string;
  originalAmountInput?: string;
  originalAmountInputTruncated?: true;
  originalAmount?: number;
};

// "Did you pay any of these personally?" checklist (P0-4): each tick seeds one
// contribution row for the customer to complete. Initial bank funding is money
// moved into the LLC's account, so it is a TRANSFER (plan O3).
export const OWNER_PAID_CHECKLIST: ReadonlyArray<{ key: string; label: string; paidVia: PaidVia }> = [
  { key: "state_fee", label: "State formation fee", paidVia: "OWNER_PAID_PERSONALLY" },
  { key: "registered_agent", label: "Registered agent fee", paidVia: "OWNER_PAID_PERSONALLY" },
  { key: "mailroom", label: "Mailroom or business address service", paidVia: "OWNER_PAID_PERSONALLY" },
  { key: "ein_formation", label: "EIN or formation service fee", paidVia: "OWNER_PAID_PERSONALLY" },
  { key: "bank_funding", label: "Initial bank funding", paidVia: "TRANSFER" },
];

export function checklistRow(item: (typeof OWNER_PAID_CHECKLIST)[number]): TxRow & { rule: string } {
  return {
    id: newRowId(),
    date: "",
    description: item.label,
    counterparty: "",
    amountCents: 0,
    amountMissing: true,
    amountInput: "",
    category: "contribution",
    paidVia: item.paidVia,
    rule: "Owner-paid checklist",
  };
}

// A typed USD amount → the row's amount fields. Never refuses: an unreadable
// amount keeps the text and marks the row missing (A38 for staff).
export function withAmountInput<T extends TxRow>(row: T, raw: string, wasTruncated?: true): T {
  const amountInput = rowAmountInputForSave(raw);
  const amountInputTruncated = clipAmountInput(amountInput, wasTruncated).truncated;
  const parsed = amountInputTruncated ? null : parseUsdCents(amountInput);
  if (parsed === null) return { ...row, amountInput, amountInputTruncated, amountCents: 0, amountMissing: true };
  const cents = Math.abs(parsed);
  return { ...row, amountInput, amountInputTruncated: undefined, amountCents: OUTFLOW.has(row.category) ? -cents : cents, amountMissing: false };
}

export type LoanDraft = { id?: string; amountUsd: string; date: string; amountInputTruncated?: true };

export const EMPTY_LOAN: LoanDraft = { amountUsd: "", date: "" };

// The amount lent per direction, plus the optional opening balance and repaid
// amount Form 5472 Part IV needs (absent until typed or loaded).
export type LoanDrafts = Record<LoanSide, LoanDraft> & Partial<Record<LoanCategory, LoanDraft>>;

// Loans entered through the short "any loans?" question are stored as ordinary
// reportableTransactions rows with these descriptions. On reload, a single row
// with the matching description is pulled back into the loan field.
export const LOAN_DESCRIPTIONS: Record<LoanCategory, string> = {
  loan_from_owner: "Loan from owner to LLC",
  loan_from_owner_opening: "Owner's loan: balance at the start of the year",
  loan_from_owner_repaid: "Total repaid during the year",
  loan_to_owner: "Loan from LLC to owner",
  loan_to_owner_opening: "LLC's loan: balance at the start of the year",
  loan_to_owner_repaid: "Total repaid during the year",
};

export type LoanRow = {
  id?: string;
  date: string;
  description: string;
  counterparty: string;
  amountCents: number | null;
  amountInput?: string;
  amountInputTruncated?: true;
  category: LoanCategory;
  rule: string;
};

// Same USD → cents conversion the step has always used for typed amounts.
export function usdToCents(value: string | number): number {
  return Math.max(0, Math.round((Number(value) || 0) * 100));
}

export function isReportableCategory(category: string): boolean {
  return (PART_V_CATEGORIES as readonly string[]).includes(category);
}

export function isDateInTaxYear(value: string, taxYear: number): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const [year, month, day] = value.split("-").map(Number);
  const parsed = new Date(Date.UTC(year, month - 1, day));
  return (
    parsed.getUTCFullYear() === year &&
    parsed.getUTCMonth() === month - 1 &&
    parsed.getUTCDate() === day &&
    year === taxYear
  );
}

// Pull the loan rows created by the loan question back out of the saved rows so
// they reappear in the loan fields instead of the statement table. Only done
// when exactly one such row exists for a direction; anything else stays a
// detailed row (and is still saved unchanged).
export function extractSimpleLoans<T extends TxRow>(
  rows: T[],
): { rows: T[]; loans: LoanDrafts } {
  const loans: LoanDrafts = {
    loan_from_owner: { ...EMPTY_LOAN },
    loan_to_owner: { ...EMPTY_LOAN },
  };
  let rest = rows;
  for (const direction of LOAN_CATEGORIES) {
    const matches = rest.filter(
      (row) =>
        row.category === direction &&
        row.description.trim() === LOAN_DESCRIPTIONS[direction],
    );
    if (matches.length !== 1) continue;
    const match = matches[0];
    if (match.counterparty || match.paidVia || match.currency || match.originalAmount != null || match.originalAmountInput ||
        match.originalAmountInputTruncated || match.amountInputTruncated) continue;
    loans[direction] = {
      id: match.id,
      amountUsd: match.amountInput ?? (match.amountMissing ? "" : (Math.abs(match.amountCents) / 100).toFixed(2)),
      date: match.dateInput || match.date,
    };
    rest = rest.filter((row) => row !== match);
  }
  return { rows: rest, loans };
}

export function buildLoanRow(direction: LoanCategory, loan: LoanDraft | undefined): LoanRow | null {
  if (!loan) return null;
  const raw = loan.amountUsd.trim();
  if (!raw && !loan.date && !loan.amountInputTruncated) return null;
  const cents = loan.amountInputTruncated ? null : parseUsdCents(raw, { nonnegative: true });
  return {
    id: loan.id,
    date: loan.date,
    description: LOAN_DESCRIPTIONS[direction],
    counterparty: "",
    // Same sign convention as manually added rows: money into the LLC is
    // positive, money out of it negative.
    amountCents: cents === null ? null : OUTFLOW.has(direction) ? -cents : cents,
    ...(raw || loan.amountInputTruncated ? { amountInput: loan.amountUsd } : {}),
    ...(loan.amountInputTruncated ? { amountInputTruncated: true } : {}),
    category: direction,
    rule: LOAN_QUESTION_RULE,
  };
}

// Everything the user can have entered for a year once they answer "Yes".
export type YearAnswerState<T extends TxRow> = {
  taxYear: number;
  // Detailed rows from uploads, manual entry, paste, or a previous save. May
  // include non-reportable categories (revenue etc.); those are never saved.
  transactions: T[];
  manualContributions?: number;
  manualDistributions?: number;
  loans: LoanDrafts;
  otherTransactionsNote: string;
  ownerPaidCosts: OwnerPaidCostRow[];
};

export type CategoryTotals = {
  contributions: number;
  distributions: number;
  contributionRowCount: number;
  distributionRowCount: number;
};

// Per category, detailed rows win over the typed total — mirroring the
// generator, which ignores the bare total when rows of that category exist.
export function categoryTotals(y: {
  transactions: TxRow[];
  manualContributions?: number;
  manualDistributions?: number;
}): CategoryTotals {
  let contributionCents = 0;
  let distributionCents = 0;
  let contributionRowCount = 0;
  let distributionRowCount = 0;
  for (const tx of y.transactions) {
    if (tx.category === "contribution") {
      contributionCents += Math.abs(tx.amountCents);
      contributionRowCount++;
    } else if (tx.category === "distribution") {
      distributionCents += Math.abs(tx.amountCents);
      distributionRowCount++;
    }
  }
  return {
    contributions:
      contributionRowCount > 0 ? contributionCents / 100 : (y.manualContributions ?? 0),
    distributions:
      distributionRowCount > 0 ? distributionCents / 100 : (y.manualDistributions ?? 0),
    contributionRowCount,
    distributionRowCount,
  };
}

export function loanError(loan: LoanDraft, taxYear: number): string | null {
  const raw = loan.amountUsd.trim();
  if (!raw) return loan.date ? "Enter an amount of 0 or more." : null;
  const cents = loan.amountInputTruncated ? null : parseUsdCents(raw, { nonnegative: true });
  if (cents === null) return "Enter an amount of 0 or more.";
  if (cents === 0) return null;
  if (!isDateInTaxYear(loan.date, taxYear)) return `Enter the loan date (within ${taxYear}).`;
  return null;
}

// The loan category a pasted type names, or null when it does not say who lent
// or who repaid ("loan repaid"): the wrong direction would be worse than asking.
export function pastedLoanCategory(type: string): LoanSide | `${LoanSide}_repaid` | null {
  const text = type.toLowerCase();
  const llc = "(?:the )?(?:llc|company)", owner = "(?:the )?owner";
  const has = (pattern: string) => new RegExp(pattern).test(text);
  const repaid = "(?:repa\\w*|pa(?:id|y\\w*) ?back)";
  if (!has(repaid)) return has(`to ${owner}|from ${llc}`) ? "loan_to_owner" : "loan_from_owner";
  const byOwner = has(`^${owner} ${repaid}|${repaid}.*(?:(?:from|by) ${owner}|to ${llc})|${repaid} ${llc}\\b|loan (?:to ${owner}|from ${llc})`);
  const byLlc = has(`^${llc} ${repaid}|${repaid}.*(?:(?:from|by) ${llc}|to ${owner})|${repaid} ${owner}\\b|loan (?:from ${owner}|to ${llc})`);
  return byOwner === byLlc ? null : byOwner ? "loan_to_owner_repaid" : "loan_from_owner_repaid";
}

// An opening balance or a repaid total: the amount only, no date needed.
export function loanBalanceError(loan: LoanDraft | undefined): string | null {
  if (!loan?.amountUsd.trim()) return null;
  return loan.amountInputTruncated || parseUsdCents(loan.amountUsd, { nonnegative: true }) === null ? "Enter an amount of 0 or more." : null;
}

export type YesErrors = {
  // Nothing at all was entered after answering "Yes".
  empty: boolean;
  contributions: string | null;
  distributions: string | null;
  loans: Record<LoanSide, string | null>;
};

export const EMPTY_ANSWER_MESSAGE = "Enter an amount, or answer No above.";

export function yesAnswerErrors<T extends TxRow>(y: YearAnswerState<T>): YesErrors {
  const totals = categoryTotals(y);
  const hasContent =
    totals.contributions > 0 ||
    totals.distributions > 0 ||
    y.transactions.some((tx) => isReportableCategory(tx.category)) ||
    Object.values(y.loans).some((loan) => loan.amountUsd.trim() || loan.date) ||
    y.ownerPaidCosts.length > 0 ||
    y.otherTransactionsNote.trim().length > 0;
  const negative = "Enter an amount of 0 or more.";
  return {
    empty: !hasContent,
    contributions:
      totals.contributionRowCount === 0 && (y.manualContributions ?? 0) < 0 ? negative : null,
    distributions:
      totals.distributionRowCount === 0 && (y.manualDistributions ?? 0) < 0 ? negative : null,
    loans: {
      loan_from_owner: loanError(y.loans.loan_from_owner, y.taxYear) ??
        loanBalanceError(y.loans.loan_from_owner_opening) ?? loanBalanceError(y.loans.loan_from_owner_repaid),
      loan_to_owner: loanError(y.loans.loan_to_owner, y.taxYear) ??
        loanBalanceError(y.loans.loan_to_owner_opening) ?? loanBalanceError(y.loans.loan_to_owner_repaid),
    },
  };
}

export function yesErrorMessages(errors: YesErrors): string[] {
  const out: string[] = [];
  if (errors.empty) out.push(EMPTY_ANSWER_MESSAGE);
  if (errors.contributions) out.push(`Money you put in: ${errors.contributions}`);
  if (errors.distributions) out.push(`Money you took out: ${errors.distributions}`);
  if (errors.loans.loan_from_owner) out.push(`You lent the LLC: ${errors.loans.loan_from_owner}`);
  if (errors.loans.loan_to_owner) out.push(`The LLC lent you: ${errors.loans.loan_to_owner}`);
  return out;
}

// Initial answer to "Did any money move between you and the LLC?" from what is
// already saved for the year.
export function deriveInitialAnswer(saved: {
  explicitYes?: "yes";
  noReportableTransactions?: boolean;
  contributions: number;
  distributions: number;
  reportableRowCount: number;
  ownerPaidCostCount: number;
  otherTransactionsNote?: string | null;
  /** Saved per-category "None this year" answers from the old step. */
  zeroConfirmations?: unknown;
}): YesNo {
  if (saved.noReportableTransactions === true) return "no";
  if (saved.explicitYes) return "yes";
  if (
    saved.contributions !== 0 ||
    saved.distributions !== 0 ||
    saved.reportableRowCount > 0 ||
    saved.ownerPaidCostCount > 0 ||
    (saved.otherTransactionsNote ?? "").trim().length > 0
  ) {
    return "yes";
  }
  // Someone who ticked all five old "None this year" boxes already said no.
  const confirmed = saved.zeroConfirmations as Record<string, unknown> | null | undefined;
  if (confirmed && (Object.keys(ALL_ZERO_CONFIRMATIONS) as ZeroConfirmationKey[]).every((key) => confirmed[key] === true)) {
    return "no";
  }
  return null;
}

// Payload row: a missing amount is sent as null, never as 0.
export type PayloadRow<T extends TxRow> = Omit<T, "amountCents"> & { amountCents: number | null };

export type YearPayload<T extends TxRow> = {
  taxYear: number;
  totalAssetsYearEnd: number;
  contributions: number;
  distributions: number;
  reportableTransactions: Array<PayloadRow<T> | LoanRow>;
  otherTransactionsNote: string;
  noReportableTransactions: boolean;
  replaceReportableTransactions: boolean;
  ownerPaidCosts: OwnerPaidCostRow[];
  zeroConfirmations: ZeroConfirmations;
  nonCashTransfers: NonCashTransferRow[];
};

// Builds the per-year object handed to the wizard's onSubmit (and from there
// PATCHed to /api/filings/[id] as one yearData entry).
// "unanswered" (P0-4, never-block): the customer continued without answering
// the money question. Whatever they entered is saved, but no "None this year"
// confirmations are claimed for them.
export function buildYearPayload<T extends TxRow>(
  answer: "yes" | "no" | "unanswered",
  y: YearAnswerState<T> & {
    totalAssetsYearEnd: number;
    nonCashTransfers: NonCashTransferRow[];
  },
): YearPayload<T> {
  const common = {
    taxYear: y.taxYear,
    totalAssetsYearEnd: y.totalAssetsYearEnd,
    // Always replace: the step holds the full row list for the year, so an
    // empty list means "no rows", not "client didn't rehydrate".
    replaceReportableTransactions: true,
    // Independent of the money question (Part VI).
    nonCashTransfers: y.nonCashTransfers,
  };

  if (answer === "no") {
    // Same shape the old "I had no reportable transactions" path sent. The
    // server additionally zeroes contributions/distributions, rows, owner-paid
    // costs and the note when noReportableTransactions is true.
    return {
      ...common,
      contributions: 0,
      distributions: 0,
      reportableTransactions: [],
      otherTransactionsNote: "",
      noReportableTransactions: true,
      ownerPaidCosts: [],
      zeroConfirmations: { ...ALL_ZERO_CONFIRMATIONS },
    };
  }

  const totals = categoryTotals(y);
  const detailRows: Array<PayloadRow<T>> = y.transactions
    .filter((tx) => isReportableCategory(tx.category))
    .map((tx) => (tx.amountMissing ? { ...tx, amountCents: null } : tx));
  const loanRows = LOAN_CATEGORIES
    .map((direction) => buildLoanRow(direction, y.loans[direction]))
    .filter((row): row is LoanRow => row !== null);
  const reportableTransactions: Array<PayloadRow<T> | LoanRow> = [...detailRows, ...loanRows];

  const hasRows = (category: string) =>
    reportableTransactions.some((tx) => tx.category === category);

  const zeroConfirmations: ZeroConfirmations = {};
  const hasFigures = totals.contributions > 0 || totals.distributions > 0 ||
    reportableTransactions.some((row) => row.amountCents !== null) || y.ownerPaidCosts.length > 0;
  if (answer === "yes" && hasFigures) {
    if (totals.contributions === 0 && !hasRows("contribution")) zeroConfirmations.contributions = true;
    if (totals.distributions === 0 && !hasRows("distribution")) zeroConfirmations.distributions = true;
    if (!hasRows("loan_from_owner")) zeroConfirmations.loansFromOwner = true;
    if (!hasRows("loan_to_owner")) zeroConfirmations.loansToOwner = true;
    if (y.ownerPaidCosts.length === 0) zeroConfirmations.ownerPaidCosts = true;
  }

  return {
    ...common,
    contributions: totals.contributions,
    distributions: totals.distributions,
    reportableTransactions,
    otherTransactionsNote: y.otherTransactionsNote.trim(),
    noReportableTransactions: false,
    ownerPaidCosts: y.ownerPaidCosts,
    zeroConfirmations,
  };
}
