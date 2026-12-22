"use client";

import { useWizardText } from "@/components/wizard/useWizardText";

import { useRef, useState, type ClipboardEvent, type DragEvent, type ReactNode } from "react";
import { Upload, FileText, X, Sparkles, AlertTriangle, ArrowUp, ArrowDown, Plus, ClipboardPaste } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Field, Input } from "@/components/ui/input";
import type { CategorizedTransaction, Category } from "@/lib/bank/categorize";
import { formatUsd } from "@/lib/utils";
import { LOAN_CATEGORIES, PAID_VIA, parseDecimalAmount, parseUsdCents, partVRowWarnings, possibleLoanDuplicates, rowAmountInputForSave, toPartVRow, type LoanCategory, type LoanSide, type PaidVia, type PartVRow } from "@/lib/partV";
import {
  ANNUAL_AMOUNT_FIELDS, ANNUAL_AMOUNT_RANGE_MESSAGE, BULK_PASTE_MAX, INTAKE_AMOUNT_FORMAT_MESSAGE, INTAKE_AMOUNT_TRUNCATED_MESSAGE,
  clipNonCashTransferText, MAX_ANNUAL_AMOUNT, MAX_INTAKE_PATCH_BYTES, NON_CASH_TRANSFER_TEXT_TRUNCATED_MESSAGE,
  TRANSACTION_DRAFT_TRUNCATED_MESSAGE, transactionDraftWarnings, type NonCashTransferTextField, type TransactionDraft,
} from "@/lib/schemas";
import { loanOpeningKnown, type LoanYear } from "@/lib/pdf/loanBalances";
import { newRowId, yearJsonRow } from "@/lib/yearJsonRows";
import {
  buildLoanRow,
  buildYearPayload,
  categoryTotals,
  checklistRow,
  clipAmountInput,
  editedAnnualAmounts,
  fairMarketValueEdit,
  OWNER_PAID_CHECKLIST,
  withAmountInput,
  deriveInitialAnswer,
  EMPTY_ANSWER_MESSAGE,
  EMPTY_LOAN,
  extractSimpleLoans,
  loanBalanceError,
  isDateInTaxYear,
  isReportableCategory,
  pastedLoanCategory,
  yesAnswerErrors,
  yesErrorMessages,
  WIZARD_AMOUNT_MAX,
  type AnnualAmountField,
  type AnnualAmountInputs,
  type NonCashTransferRow,
  type LoanDrafts,
  type LoanDraft,
  type YearPayload,
  type ZeroConfirmationKey,
  type TxRow,
  type OwnerPaidCostCategory,
  type OwnerPaidCostRow,
  type YesNo,
  type ZeroConfirmations,
} from "./transactionsAnswers";
import { useStepSave, type RegisterStepSave } from "./useStepSave";
// PlaidConnectButton import temporarily removed while the bank-connect
// button is hidden on the transactions page. Restore alongside the JSX
// when re-enabling.

type ManualOnlyCategory = LoanCategory | "other";
type WizardCategory = Category | ManualOnlyCategory;
// P0-4: plus the line-item draft fields (date/amount as typed, currency, paidVia).
type WizardTransaction = Omit<CategorizedTransaction, "category"> &
  Omit<TxRow, "category"> & Pick<PartVRow, "textTruncated" | "textTruncatedFields"> &
  { category: WizardCategory };

const PAID_VIA_LABELS: Record<PaidVia, string> = {
  OWNER_PAID_PERSONALLY: "Paid personally",
  TRANSFER: "Bank transfer",
  OTHER: "Other",
};

const CATEGORY_LABELS: Record<WizardCategory, string> = {
  contribution: "Contribution (Part V)",
  distribution: "Distribution (Part V)",
  loan_from_owner: "Loan from you to LLC (Part IV)",
  loan_from_owner_opening: "Your loan to the LLC: owed at start of year (Part IV)",
  loan_from_owner_repaid: "LLC repaid your loan (Part IV)",
  loan_to_owner: "Loan from LLC to you (Part IV)",
  loan_to_owner_opening: "LLC's loan to you: owed at start of year (Part IV)",
  loan_to_owner_repaid: "You repaid the LLC's loan (Part IV)",
  other: "Other transaction with you (Part V)",
  revenue: "Revenue",
  vendor_expense: "Vendor expense",
  card_reimbursement: "Card reimbursement",
  internal_transfer: "Internal transfer",
  unknown: "Unknown",
};

const OWNER_PAID_COST_LABELS: Record<OwnerPaidCostCategory, string> = {
  state_filing_fee: "State filing fee",
  registered_agent: "Registered agent",
  formation_or_ein_service: "Formation or EIN service",
  software_subscriptions: "Software or subscriptions",
  initial_bank_funding: "Initial bank funding",
  other: "Other",
};

const LOAN_FIELDS: Array<{ direction: LoanSide; label: string }> = [
  { direction: "loan_from_owner", label: "You lent the LLC" },
  { direction: "loan_to_owner", label: "The LLC lent you" },
];

type Panel = "loans" | "other" | "upload";
type ManualEntry = NonNullable<TransactionDraft["manualEntry"]>;
const EMPTY_MANUAL_ENTRY: ManualEntry = { description: "", amountUsd: "", category: "contribution", date: "" };

type YearState = {
  taxYear: number;
  totalAssetsYearEnd: number;
  // Answer to "Did any money move between you and the LLC?". null = not yet
  // answered.
  moneyMoved: YesNo;
  // Detailed rows: bank-statement uploads, manual/pasted rows, or rows saved
  // earlier. Loans entered through the loan question live in `loans` instead.
  transactions: WizardTransaction[];
  // Typed totals, used per category only when there are no detailed rows of
  // that category (the generator ignores the bare total otherwise).
  manualContributions?: number;
  manualDistributions?: number;
  annualAmountInputs: AnnualAmountInputs;
  truncatedAnnualAmounts: Partial<Record<AnnualAmountField, true>>;
  manualEntry: ManualEntry | null;
  bulkPaste: string | null;
  bulkPasteTruncated?: true;
  bulkPasteLimitReached?: true;
  loans: LoanDrafts;
  uploadWarnings: string[];
  uploadedFiles: { id: string; name: string; type: "csv" | "excel"; addedTxCount: number }[];
  // Plaid connections completed this session — surfaces a "Connected to X"
  // chip below the dropzone. Persistence lives in the PlaidConnection table.
  plaidConnections: { institutionName: string | null; addedTxCount: number }[];
  // Tracks whether the year-end total was auto-derived from the uploaded
  // statements (so we can show a "auto-filled" hint without losing the flag
  // when the user clears and retypes).
  totalAssetsAutoFilled?: boolean;
  // Free-text disclosure of other related-party transactions (sales, services,
  // rent, royalties, etc.) — flows into the Part V supporting statement.
  otherTransactionsNote: string;
  nonCashTransfers: NonCashTransferDraft[];
  // Legacy "costs paid personally" rows from earlier saves. Read-only here
  // (remove only); new costs go into "Money you put in".
  ownerPaidCosts: OwnerPaidCostRow[];
};

type NonCashTransferDraft = NonCashTransferRow & {
  fairMarketValueUsd: string;
  overflowingText?: Partial<Record<NonCashTransferTextField, string>>;
};

const MAX_FILES_PER_YEAR = 13;
const MAX_BULK_IMPORT_ROWS_PER_YEAR = 2_000;
// Reserve room in the PATCH for the remainder and other answers for the year.
const MAX_BULK_IMPORT_ROW_BYTES = 512 * 1024;
const MAX_NON_CASH_TRANSFERS_PER_YEAR = 500;
const patchBytes = (payload: unknown) => new TextEncoder().encode(JSON.stringify(payload)).length;

function normalizeNonCashTransfers(value: unknown): NonCashTransferDraft[] {
  if (!Array.isArray(value)) return [];
  return value.map((row) => {
    const item = yearJsonRow(row) ?? {};
    const cents = typeof item.fairMarketValueCents === "number" ? item.fairMarketValueCents : null;
    const truncated = item.fairMarketValueTruncated === true ? true : undefined;
    const raw = typeof item.fairMarketValueInput === "string" && (truncated || item.fairMarketValueInput.trim())
      ? item.fairMarketValueInput : undefined;
    return {
      id: typeof item.id === "string" ? item.id : undefined,
      date: typeof item.date === "string" ? item.date : "",
      direction: item.direction === "out" ? "out" : "in",
      description: typeof item.description === "string" ? item.description : "",
      fairMarketValueUsd: raw ?? (truncated || cents === null ? "" : (cents / 100).toFixed(2)),
      fairMarketValueInput: raw,
      fairMarketValueCents: truncated || raw !== undefined ? null : cents,
      fairMarketValueTruncated: truncated,
      valuationMethod: typeof item.valuationMethod === "string" ? item.valuationMethod : "",
      alsoInPartV: item.alsoInPartV === true,
      textTruncated: item.textTruncated === true ? true : undefined,
      textTruncatedFields: Array.isArray(item.textTruncatedFields)
        ? item.textTruncatedFields.filter((field): field is NonCashTransferTextField =>
          field === "description" || field === "valuationMethod")
        : undefined,
    };
  });
}

const transferPayloads = new WeakMap<NonCashTransferDraft[], NonCashTransferRow[]>();

function nonCashTransferPayload(transfers: NonCashTransferDraft[]) {
  const cached = transferPayloads.get(transfers);
  if (cached) return cached;
  const rows = transfers.map(({ fairMarketValueUsd: _displayValue, overflowingText, ...row }) => ({ ...row, ...overflowingText }));
  transferPayloads.set(transfers, rows);
  return rows;
}

function normalizeOwnerPaidCosts(value: unknown): OwnerPaidCostRow[] {
  if (!Array.isArray(value)) return [];
  return value.map((row) => {
    const item = row as Record<string, unknown>;
    const category = Object.prototype.hasOwnProperty.call(OWNER_PAID_COST_LABELS, item.category as string)
      ? (item.category as OwnerPaidCostCategory)
      : "state_filing_fee";
    const cents = typeof item.amountCents === "number" ? item.amountCents : 0;
    const note = typeof item.note === "string" ? item.note.trim() : "";
    return {
      category,
      date: typeof item.date === "string" ? item.date : "",
      amountCents: Math.max(0, Math.round(cents)),
      ...(note ? { note } : {}),
    };
  });
}

// P0-4: saved rows are drafts — a row with no amount or date is kept (and
// reopens with what was typed), never dropped.
function normalizeReportableTransactions(value: unknown): WizardTransaction[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((raw): WizardTransaction[] => {
    const item = toPartVRow(raw);
    if (!isReportableCategory(item.category)) return [];
    return [{
      id: item.id,
      date: item.date,
      description: item.description,
      counterparty: item.counterparty ?? "",
      ...(item.textTruncated ? { textTruncated: true, textTruncatedFields: item.textTruncatedFields } : {}),
      amountCents: item.amountCents ?? 0,
      amountMissing: item.amountCents === null,
      category: item.category as WizardCategory,
      rule: item.rule || "Saved transaction",
      ...(item.amountInput ? { amountInput: item.amountInput } : {}),
      ...(item.amountInputTruncated ? { amountInputTruncated: true } : {}),
      ...(item.dateInput ? { dateInput: item.dateInput } : {}),
      ...(item.paidVia ? { paidVia: item.paidVia } : {}),
      ...(item.currency ? { currency: item.currency } : {}),
      ...(item.originalAmount != null ? { originalAmount: item.originalAmount } : {}),
      ...(item.originalAmountInput ? { originalAmountInput: item.originalAmountInput } : {}),
      ...(item.originalAmountInputTruncated ? { originalAmountInputTruncated: true } : {}),
    }];
  });
}

type YearPatch = Pick<YearPayload<WizardTransaction>, "taxYear"> & Partial<YearPayload<WizardTransaction>> & {
  transactionDraft?: TransactionDraft | null;
  annualAmountInputs?: AnnualAmountInputs;
  truncatedAmountFields?: AnnualAmountField[];
};
type IncomeAnswers = { hasUsSourceIncome?: boolean | null; usTaxWithheld?: boolean | null };
type SavedYearRows = { taxYear: number; reportableTransactions?: unknown; nonCashTransfers?: unknown };

type RowTruncationFlags = {
  textTruncated?: true;
  textTruncatedFields?: readonly string[];
  amountInputTruncated?: true;
  originalAmountInputTruncated?: true;
  fairMarketValueTruncated?: true;
};

function withoutRowTruncationFlags<T extends RowTruncationFlags>({
  textTruncated: _text,
  textTruncatedFields: _fields,
  amountInputTruncated: _amount,
  originalAmountInputTruncated: _originalAmount,
  fairMarketValueTruncated: _fairMarketValue,
  ...row
}: T) {
  return row;
}

function reportableRowSources(year: YearState) {
  // Same order as buildYearPayload: detailed rows followed by the loan questions.
  return [
    ...year.transactions.filter((row) => isReportableCategory(row.category)),
    ...LOAN_CATEGORIES.flatMap((category) => {
      const loan = year.loans[category];
      return loan && buildLoanRow(category, loan) ? [loan] : [];
    }),
  ];
}

function adoptSavedYearRowIds(patch: YearPatch, saved: SavedYearRows, sent: YearState, live: YearState): YearState {
  const ids = new Map<object, string>();
  function collect(before: { id?: string }[], current: { id?: string }[], stored: unknown) {
    if (!Array.isArray(stored) || stored.length !== before.length) return;
    current.forEach((row, index) => {
      const id = yearJsonRow(stored[index])?.id;
      if (typeof id !== "string" || id === row.id) return;
      // Row edits replace the object. A unique sent ID identifies an edited
      // row that is still at the same position.
      if (row !== before[index] && (row.id === undefined || row.id !== before[index]?.id ||
          before.some((other, i) => i !== index && other.id === row.id))) return;
      ids.set(row, id);
    });
  }
  if (patch.nonCashTransfers) collect(sent.nonCashTransfers, live.nonCashTransfers, saved.nonCashTransfers);
  if (patch.reportableTransactions?.length && live.moneyMoved !== "no") {
    collect(reportableRowSources(sent), reportableRowSources(live), saved.reportableTransactions);
  }
  if (!ids.size) return live;
  const withSavedId = <T extends { id?: string }>(row: T): T => {
    const id = ids.get(row);
    return id === undefined ? row : { ...row, id };
  };
  return {
    ...live,
    nonCashTransfers: live.nonCashTransfers.map(withSavedId),
    transactions: live.transactions.map(withSavedId),
    loans: Object.fromEntries(
      Object.entries(live.loans).map(([category, loan]) => [category, withSavedId(loan)]),
    ) as LoanDrafts,
  };
}

function annualAmountWarning(year: YearState, field: AnnualAmountField) {
  const raw = year.annualAmountInputs[field];
  if (raw !== undefined && year.truncatedAnnualAmounts[field]) return INTAKE_AMOUNT_TRUNCATED_MESSAGE;
  if (!raw?.trim() || parseUsdCents(raw) !== null) return null;
  return parseDecimalAmount(raw) === null ? INTAKE_AMOUNT_FORMAT_MESSAGE : ANNUAL_AMOUNT_RANGE_MESSAGE;
}

function transactionFields(year: YearState) {
  const { taxYear: _year, totalAssetsYearEnd: _assets, nonCashTransfers: _transfers, ...fields } =
    buildYearPayload(year.moneyMoved ?? "unanswered", { ...year, nonCashTransfers: [] });
  if (year.moneyMoved === "yes") {
    // Separately entered totals survive adding or editing detailed rows.
    fields.contributions = year.manualContributions ?? fields.contributions;
    fields.distributions = year.manualDistributions ?? fields.distributions;
    for (const field of ["contributions", "distributions"] as const) {
      if (annualAmountWarning(year, field)) delete fields.zeroConfirmations[field];
    }
  }
  return fields;
}

// The loan rows this year will save, as the generator will read them.
function loanYear(year: YearState): LoanYear {
  const rows = year.moneyMoved === "yes"
    ? [...year.transactions, ...LOAN_CATEGORIES.flatMap((category) => buildLoanRow(category, year.loans[category]) ?? [])] : [];
  return {
    taxYear: year.taxYear,
    noMoneyMoved: year.moneyMoved === "no",
    rows: rows.map(({ date, description, category, amountCents }) =>
      ({ date, description, category, amountCents: amountCents ?? 0, ...(amountCents === null ? { amountMissing: true } : {}) })),
  };
}

function manualTransaction({ date, description, amountUsd, category, amountInputTruncated }: ManualEntry): WizardTransaction {
  // Keep the full description in the PATCH so the server can detect shortening.
  return withAmountInput(
    { id: newRowId(), date, description: description.trim(), counterparty: "", amountCents: 0, category, rule: "Manually entered" },
    amountUsd,
    amountInputTruncated,
  );
}

const promotedTransactions = new WeakMap<ManualEntry, WizardTransaction>();

function promoteManualEntry(year: YearState): YearState {
  const entry = year.manualEntry;
  if (year.moneyMoved !== "yes" || !entry?.description.trim() || entry.amountInputTruncated ||
      parseUsdCents(entry.amountUsd) === null || !isDateInTaxYear(entry.date, year.taxYear)) return year;
  // The diff, retry and local state update all refer to the same promoted row.
  const transaction = promotedTransactions.get(entry) ?? manualTransaction(entry);
  promotedTransactions.set(entry, transaction);
  return {
    ...year,
    transactions: [...year.transactions, transaction],
    manualEntry: year.bulkPaste === null ? null : EMPTY_MANUAL_ENTRY,
  };
}

function pendingTransactionDraft(year: YearState): TransactionDraft {
  const entry = year.manualEntry;
  const bulkPaste = year.bulkPaste ?? "";
  const bulkPasteTruncated = year.bulkPasteTruncated || bulkPaste.length > BULK_PASTE_MAX;
  return {
    ...(year.moneyMoved === "yes" ? { manualTotals: {
      contributions: year.manualContributions !== undefined,
      distributions: year.manualDistributions !== undefined,
    } } : {}),
    ...(entry && (entry.date || entry.description || entry.amountUsd || entry.category !== "contribution")
      ? { manualEntry: entry } : {}),
    ...(bulkPaste || bulkPasteTruncated ? { bulkPaste: bulkPaste.slice(0, BULK_PASTE_MAX).replace(/[\uD800-\uDBFF]$/, "") } : {}),
    ...(bulkPasteTruncated ? { bulkPasteTruncated: true } : {}),
    ...(year.bulkPasteLimitReached ? { bulkPasteLimitReached: true } : {}),
  };
}

function changedYearFields(year: YearState, previous: YearState, savedConfirmations: ZeroConfirmations = {}): YearPatch | null {
  const patch: YearPatch = { taxYear: year.taxYear };
  if (year.totalAssetsYearEnd !== previous.totalAssetsYearEnd) patch.totalAssetsYearEnd = year.totalAssetsYearEnd;
  if (year.nonCashTransfers !== previous.nonCashTransfers &&
      JSON.stringify(year.nonCashTransfers) !== JSON.stringify(previous.nonCashTransfers)) {
    patch.nonCashTransfers = nonCashTransferPayload(year.nonCashTransfers);
  }
  if (year.moneyMoved !== previous.moneyMoved) {
    Object.assign(patch, transactionFields(year));
  } else if (year.moneyMoved !== "no") {
    if (year.otherTransactionsNote !== previous.otherTransactionsNote) patch.otherTransactionsNote = year.otherTransactionsNote.trim();
    if (JSON.stringify(year.ownerPaidCosts) !== JSON.stringify(previous.ownerPaidCosts)) patch.ownerPaidCosts = year.ownerPaidCosts;
    const rowsChanged = year.transactions !== previous.transactions || year.loans !== previous.loans;
    if (rowsChanged || patch.ownerPaidCosts ||
        year.manualContributions !== previous.manualContributions || year.manualDistributions !== previous.manualDistributions ||
        year.annualAmountInputs !== previous.annualAmountInputs) {
      const next = transactionFields(year);
      const before = transactionFields(previous);
      if (next.contributions !== before.contributions) patch.contributions = next.contributions;
      if (next.distributions !== before.distributions) patch.distributions = next.distributions;
      if (rowsChanged && JSON.stringify(next.reportableTransactions) !== JSON.stringify(before.reportableTransactions)) {
        patch.reportableTransactions = next.reportableTransactions;
        patch.replaceReportableTransactions = true;
        // Omitted totals for categories with replacement rows are derived on the server.
        if (year.manualContributions !== undefined && next.reportableTransactions.some((row) => row.category === "contribution")) {
          patch.contributions = year.manualContributions;
        }
        if (year.manualDistributions !== undefined && next.reportableTransactions.some((row) => row.category === "distribution")) {
          patch.distributions = year.manualDistributions;
        }
      }
      const confirmationKeys = new Set([...Object.keys(before.zeroConfirmations), ...Object.keys(next.zeroConfirmations)] as ZeroConfirmationKey[]);
      for (const key of Array.from(confirmationKeys)) {
        if (next.zeroConfirmations[key] === before.zeroConfirmations[key]) continue;
        patch.zeroConfirmations ??= { ...savedConfirmations };
        if (next.zeroConfirmations[key]) patch.zeroConfirmations[key] = true;
        else delete patch.zeroConfirmations[key];
      }
    }
  }
  const totals = categoryTotals(year);
  for (const { field, text, truncated } of editedAnnualAmounts(year, previous)) {
    const hasRows = field !== "totalAssetsYearEnd" && (field === "contributions"
      ? totals.contributionRowCount : totals.distributionRowCount) > 0;
    const cents = truncated ? null : parseUsdCents(text);
    // This input is an explicit edit, separate from the row-derived total.
    (patch.annualAmountInputs ??= {})[field] = cents === null ? text : String(cents / 100);
    if (truncated) (patch.truncatedAmountFields ??= []).push(field);
    if (!hasRows) delete patch[field];
  }
  const pending = pendingTransactionDraft(year);
  const moneyDetailsChanged = patch.reportableTransactions !== undefined || patch.contributions !== undefined ||
    patch.distributions !== undefined || patch.otherTransactionsNote !== undefined || patch.ownerPaidCosts !== undefined;
  if (JSON.stringify(pending) !== JSON.stringify(pendingTransactionDraft(previous)) ||
      year.moneyMoved !== previous.moneyMoved || (year.moneyMoved === "yes" && moneyDetailsChanged)) {
    if (year.moneyMoved === "yes") pending.moneyMoved = "yes";
    patch.transactionDraft = Object.keys(pending).length ? pending : null;
  }
  // PATCH derives row truncation from the submitted values and the stored row ID.
  if (patch.reportableTransactions) patch.reportableTransactions = patch.reportableTransactions.map(withoutRowTruncationFlags);
  if (patch.nonCashTransfers) patch.nonCashTransfers = patch.nonCashTransfers.map(withoutRowTruncationFlags);
  return Object.keys(patch).length > 1 ? patch : null;
}

function panelKey(taxYear: number, panel: Panel) {
  return `${taxYear}:${panel}`;
}

function limitedInputProps(
  clip: (raw: string) => { text: string; truncated?: true },
  onInput: (text: string, truncated: true | undefined, raw: string) => void,
) {
  function accept(raw: string) {
    const { text, truncated } = clip(raw);
    onInput(text, truncated, raw);
  }
  function insert(event: ClipboardEvent<HTMLInputElement> | DragEvent<HTMLInputElement>, text: string) {
    const { value, selectionStart, selectionEnd } = event.currentTarget;
    const raw = value.slice(0, selectionStart ?? value.length) + text.replace(/[\r\n]/g, "") + value.slice(selectionEnd ?? value.length);
    const clipped = clip(raw);
    if (clipped.truncated) {
      event.preventDefault();
      onInput(clipped.text, true, raw);
    }
  }
  return {
    onChange: (event: React.ChangeEvent<HTMLInputElement>) => accept(event.target.value),
    onPaste: (event: ClipboardEvent<HTMLInputElement>) => insert(event, event.clipboardData.getData("text")),
    onDrop: (event: DragEvent<HTMLInputElement>) => insert(event, event.dataTransfer.getData("text")),
  };
}

function amountInputProps(onInput: (text: string, truncated?: true) => void) {
  return { inputMode: "decimal" as const, ...limitedInputProps(clipAmountInput, onInput) };
}

function rowAmountInputProps(onInput: (text: string, truncated?: true) => void) {
  return { inputMode: "decimal" as const, ...limitedInputProps(clipAmountInput, (_text, truncated, raw) =>
    onInput(rowAmountInputForSave(raw), truncated)) };
}

function rowAmountDisplay(text: string, truncated?: true) {
  return truncated ? clipAmountInput(text).text : text;
}

const RADIO_LABEL = "flex items-start gap-2 rounded-md border border-slate-300 p-3 text-sm";
const RADIO_INPUT = "mt-0.5 h-4 w-4 shrink-0 accent-accent";

export function TransactionsReview({
  filingId,
  // ownerName and plaidEnabled are still passed in by the wizard so the
  // call-site signature doesn't have to change while the Plaid UI is
  // hidden. Both go back into the JSX when we re-enable the bank-connect
  // button — see the matching commented block below the UploadDropzone.
  ownerName: _ownerName,
  plaidEnabled: _plaidEnabled = false,
  formationYear,
  formationDate = null,
  isFinalReturn = false,
  initialYears,
  initialHasUsSourceIncome,
  initialUsTaxWithheld,
  onSubmit,
  onSaveReady,
  onContinue,
  onBack,
  saving,
}: {
  filingId: string;
  ownerName: string | null;
  plaidEnabled?: boolean;
  formationYear: number | null;
  // YYYY-MM-DD, for the "before the LLC was formed" row warning (P0-4).
  formationDate?: string | null;
  // True when this package is the LLC's FINAL (short-year) return. Copy-only:
  // a closing LLC almost always pays its remaining cash out to the owner, and
  // customers don't recognise that wind-up transfer as a Part V distribution.
  // Optional so existing call sites keep compiling; absent behaves as false.
  isFinalReturn?: boolean;
  initialYears: {
    taxYear: number;
    totalAssetsYearEnd: number;
    contributions?: number;
    distributions?: number;
    annualAmountInputs?: AnnualAmountInputs;
    transactionDraft?: TransactionDraft;
    truncatedTextFields?: string[];
    otherTransactionsNote?: string;
    noReportableTransactions?: boolean;
    reportableTransactions?: unknown;
    nonCashTransfers?: unknown;
    ownerPaidCosts?: unknown;
    // Only read to pre-answer the money question; confirmations are derived on save.
    zeroConfirmations?: unknown;
  }[];
  initialHasUsSourceIncome: boolean | null;
  initialUsTaxWithheld: boolean | null;
  onSubmit: (years: YearPatch[], incomeAnswers: IncomeAnswers) => Promise<SavedYearRows[] | undefined>;
  onSaveReady?: RegisterStepSave;
  onContinue?: () => Promise<void>;
  onBack: () => void;
  saving: boolean;
}) {
  const w = useWizardText();
  const [years, setYearState] = useState<YearState[]>(() =>
    initialYears.map((y) => {
      const savedRows = normalizeReportableTransactions(y.reportableTransactions);
      const ownerPaidCosts = normalizeOwnerPaidCosts(y.ownerPaidCosts);
      const { rows, loans } = extractSimpleLoans(savedRows);
      const manualTotals = y.transactionDraft?.manualTotals;
      const annualAmountInputs: AnnualAmountInputs = {};
      const truncatedAnnualAmounts: YearState["truncatedAnnualAmounts"] = {};
      for (const field of ANNUAL_AMOUNT_FIELDS) {
        const raw = y.annualAmountInputs?.[field];
        if (raw === undefined) continue;
        const savedTruncation = y.truncatedTextFields?.includes(`yearData.${y.taxYear}.${field}`);
        const { text, truncated } = clipAmountInput(raw, savedTruncation ? true : undefined);
        annualAmountInputs[field] = text;
        if (truncated) truncatedAnnualAmounts[field] = true;
      }
      const savedTotal = (field: "contributions" | "distributions", category: "contribution" | "distribution") => {
        if (annualAmountInputs[field] !== undefined || manualTotals?.[field] === false) return undefined;
        if (y[field] === 0 && !manualTotals?.[field] && !rows.some((row) => row.category === category)) return undefined;
        return y[field];
      };
      const entry = y.transactionDraft?.manualEntry;
      const manualAmount = entry && clipAmountInput(entry.amountUsd, entry.amountInputTruncated);
      const bulkPaste = y.transactionDraft?.bulkPaste ?? null;
      return {
        taxYear: y.taxYear,
        totalAssetsYearEnd: truncatedAnnualAmounts.totalAssetsYearEnd ? 0 : y.totalAssetsYearEnd,
        moneyMoved: deriveInitialAnswer({
          explicitYes: y.transactionDraft?.moneyMoved ??
            (y.annualAmountInputs?.contributions || y.annualAmountInputs?.distributions ? "yes" : undefined),
          noReportableTransactions: y.noReportableTransactions,
          contributions: y.contributions ?? 0,
          distributions: y.distributions ?? 0,
          reportableRowCount: savedRows.length,
          ownerPaidCostCount: ownerPaidCosts.length,
          otherTransactionsNote: y.otherTransactionsNote,
          zeroConfirmations: y.zeroConfirmations,
        }),
        transactions: rows,
        manualContributions: savedTotal("contributions", "contribution"),
        manualDistributions: savedTotal("distributions", "distribution"),
        annualAmountInputs,
        truncatedAnnualAmounts,
        manualEntry: entry && manualAmount
          ? { ...entry, amountUsd: rowAmountInputForSave(entry.amountUsd), amountInputTruncated: manualAmount.truncated }
          : bulkPaste !== null ? EMPTY_MANUAL_ENTRY : null,
        bulkPaste,
        bulkPasteTruncated: y.transactionDraft?.bulkPasteTruncated,
        bulkPasteLimitReached: y.transactionDraft?.bulkPasteLimitReached,
        loans,
        uploadWarnings: [],
        uploadedFiles: [],
        plaidConnections: [],
        totalAssetsAutoFilled: false,
        otherTransactionsNote: y.otherTransactionsNote ?? "",
        nonCashTransfers: normalizeNonCashTransfers(y.nonCashTransfers),
        ownerPaidCosts,
      };
    }),
  );
  const liveYears = useRef(years);
  function setYears(update: (current: YearState[]) => YearState[]) {
    // The save loop can read the next snapshot before React renders again.
    const next = update(liveYears.current);
    liveYears.current = next;
    setYearState(next);
  }
  const [hasUsSourceIncome, setHasUsSourceIncome] = useState<boolean | null>(
    initialHasUsSourceIncome,
  );
  const [usTaxWithheld, setUsTaxWithheld] = useState<boolean | null>(
    initialUsTaxWithheld,
  );
  const savedConfirmations = useRef(
    new Map(initialYears.map((year) => [year.taxYear, (year.zeroConfirmations ?? {}) as ZeroConfirmations])),
  );
  const snapshot = { years, hasUsSourceIncome, usTaxWithheld };
  const saveStep = useStepSave(() => ({ ...snapshot, years: liveYears.current }), snapshot, async (values, previous) => {
    const promotedYears = values.years.map(promoteManualEntry);
    const yearData = promotedYears.flatMap((year, index) => {
      const patch = changedYearFields(year, previous.years[index], savedConfirmations.current.get(year.taxYear));
      return patch ? [patch] : [];
    });
    const incomeAnswers: IncomeAnswers = {};
    if (values.hasUsSourceIncome !== previous.hasUsSourceIncome) {
      incomeAnswers.hasUsSourceIncome = values.hasUsSourceIncome;
    }
    if (values.usTaxWithheld !== previous.usTaxWithheld || (values.hasUsSourceIncome !== previous.hasUsSourceIncome && !values.hasUsSourceIncome)) {
      incomeAnswers.usTaxWithheld = values.hasUsSourceIncome ? values.usTaxWithheld : null;
    }
    const savedYears = [...values.years];
    async function submitPatches(patches: YearPatch[], income: IncomeAnswers) {
      const saved = await onSubmit(patches, income);
      setYears((current) => current.map((year, index) => {
        const patch = patches.find((item) => item.taxYear === year.taxYear);
        if (!patch) return year;
        const sent = promotedYears[index];
        const original = values.years[index];
        const promoted = patch.reportableTransactions !== undefined && sent !== original;
        if (promoted) savedYears[index] = sent;
        const live = promoted && year.manualEntry === original.manualEntry
          ? promoteManualEntry(year) : year;
        const stored = saved?.find((item) => item.taxYear === year.taxYear);
        if (!stored) return live;
        savedYears[index] = adoptSavedYearRowIds(patch, stored, sent, savedYears[index]);
        return adoptSavedYearRowIds(patch, stored, sent, live);
      }));
    }
    const needsSeparateSaves = patchBytes({ yearData, ...incomeAnswers }) > MAX_INTAKE_PATCH_BYTES;
    if (needsSeparateSaves) {
      const patches = yearData.flatMap((patch) => {
        if (!patch.nonCashTransfers || patchBytes({ yearData: [patch] }) <= MAX_INTAKE_PATCH_BYTES) return [patch];
        const { nonCashTransfers, ...otherFields } = patch;
        return [otherFields, { taxYear: patch.taxYear, nonCashTransfers }];
      });
      for (let index = 0; index < patches.length; index++) {
        await submitPatches([patches[index]], index === 0 ? incomeAnswers : {});
      }
    } else if (yearData.length || Object.keys(incomeAnswers).length) {
      await submitPatches(yearData, incomeAnswers);
    }
    for (const year of yearData) {
      if (year.zeroConfirmations) savedConfirmations.current.set(year.taxYear, year.zeroConfirmations);
    }
    return { ...values, years: savedYears };
  }, onSaveReady);
  // Which collapsible sections are open, keyed by panelKey(). Seeded once from
  // what's already entered so saved answers are visible, then user-controlled
  // (so clearing a field doesn't snap its section shut).
  const [openPanels, setOpenPanels] = useState<Record<string, boolean>>(() => {
    const open: Record<string, boolean> = {};
    for (const y of years) {
    if (Object.values(y.loans).some((loan) => loan.amountUsd || loan.date)) {
        open[panelKey(y.taxYear, "loans")] = true;
      }
      if (y.otherTransactionsNote.trim()) open[panelKey(y.taxYear, "other")] = true;
      if (y.transactions.length > 0 || y.manualEntry || y.bulkPaste !== null) open[panelKey(y.taxYear, "upload")] = true;
    }
    return open;
  });
  const [uploading, setUploading] = useState<number | null>(null);

  // Refs to the description input per year — so we can auto-focus after each
  // commit for rapid multi-entry.
  const descRefs = useRef<Record<number, HTMLInputElement | null>>({});

  function isPanelOpen(taxYear: number, panel: Panel) {
    return openPanels[panelKey(taxYear, panel)] === true;
  }
  function setPanelOpen(taxYear: number, panel: Panel, open: boolean) {
    setOpenPanels((p) => ({ ...p, [panelKey(taxYear, panel)]: open }));
  }

  function updateYear(taxYear: number, patch: Partial<YearState>) {
    setYears((all) => all.map((y) => (y.taxYear === taxYear ? { ...y, ...patch } : y)));
  }

  function setLoan(taxYear: number, direction: LoanCategory, patch: Partial<LoanDraft>) {
    setYears((all) =>
      all.map((y) =>
        y.taxYear === taxYear
          ? { ...y, loans: { ...y.loans, [direction]: {
              ...EMPTY_LOAN, ...y.loans[direction], ...patch, id: y.loans[direction]?.id ?? newRowId(),
            } } }
          : y,
      ),
    );
  }

  function startDraft(taxYear: number) {
    updateYear(taxYear, { manualEntry: EMPTY_MANUAL_ENTRY });
    // Focus the description input after the form mounts.
    setTimeout(() => descRefs.current[taxYear]?.focus(), 0);
  }
  function updateDraft(year: YearState, patch: Partial<ManualEntry>) {
    setYears((all) => all.map((current) => current.taxYear === year.taxYear
      ? { ...current, manualEntry: {
          ...EMPTY_MANUAL_ENTRY,
          ...current.manualEntry,
          ...patch,
        } }
      : current));
  }
  function commitDraft(year: YearState) {
    const draft = year.manualEntry;
    if (!draft) return;
    // Never refused (P0-4): anything typed becomes a row; an unreadable or
    // missing amount shows a warning and staff see A38.
    if (!draft.description.trim() && !draft.amountUsd.trim()) return;
    updateYear(year.taxYear, {
      transactions: [...year.transactions, manualTransaction(draft)],
      manualEntry: EMPTY_MANUAL_ENTRY,
    });
    setTimeout(() => descRefs.current[year.taxYear]?.focus(), 0);
  }

  function commitBulkPaste(year: YearState) {
    if (!year.bulkPaste) return;
    const lines = year.bulkPaste.split(/\r?\n/);
    const cutLine = year.bulkPasteTruncated ? lines.pop() : undefined;
    const existingRows = transactionFields(year).reportableTransactions;
    const available = Math.max(0, MAX_BULK_IMPORT_ROWS_PER_YEAR - existingRows.length);
    const encoder = new TextEncoder();
    let rowBytes = encoder.encode(JSON.stringify(existingRows)).length;
    const remaining: string[] = [];
    const added: WizardTransaction[] = [];
    let limitReached = false;
    for (const line of lines) {
      if (!line.trim()) continue;
      if (limitReached || added.length === available) {
        limitReached = true;
        remaining.push(line);
        continue;
      }
      const parts = line.split(line.includes("\t") ? "\t" : ",").map((part) => part.trim());
      const [rawDescription, amountUsd, rawType = ""] = parts;
      const description = rawDescription.replace(/[\0\uFFFD]/g, "").trim();
      const type = rawType.replace(/[\0\uFFFD]/g, "").trim();
      if (parts.length < 2 || parts.length > 3 || /^\d/.test(type) || (!description && !amountUsd)) {
        remaining.push(line);
        continue;
      }
      let category: ManualEntry["category"] = "contribution";
      const typeHint = type.toLowerCase();
      if (typeHint.includes("loan")) {
        const loanCategory = pastedLoanCategory(type);
        if (!loanCategory) {
          // Stays in the paste box, which is saved and shown to staff.
          remaining.push(line);
          continue;
        }
        category = loanCategory;
      } else if (typeHint.includes("dist") || typeHint.includes("out")) {
        category = "distribution";
      }
      const row = manualTransaction({ description, amountUsd, category, date: "" });
      rowBytes += encoder.encode(JSON.stringify(row)).length + 1;
      if (rowBytes > MAX_BULK_IMPORT_ROW_BYTES) {
        limitReached = true;
        remaining.push(line);
      } else {
        added.push(row);
      }
    }
    if (cutLine !== undefined) remaining.push(cutLine);
    if (added.length > 0 || limitReached) {
      const remainder = remaining.length ? remaining.join("\n") : null;
      const truncated = remainder !== null && remainder.length > BULK_PASTE_MAX;
      updateYear(year.taxYear, {
        transactions: added.length ? [...year.transactions, ...added] : year.transactions,
        bulkPaste: truncated ? remainder.slice(0, BULK_PASTE_MAX).replace(/[\uD800-\uDBFF]$/, "") : remainder,
        bulkPasteTruncated: truncated || cutLine !== undefined ? true : undefined,
        bulkPasteLimitReached: limitReached ? true : undefined,
      });
    } else if (cutLine === undefined) {
      alert(w("Couldn't parse any rows. Use one transaction per line: description, amount [, contribution|distribution]"));
    }
  }

  async function uploadFiles(taxYear: number, files: File[]) {
    const year = years.find((y) => y.taxYear === taxYear);
    if (!year) return;
    const remaining = MAX_FILES_PER_YEAR - year.uploadedFiles.length;
    if (remaining <= 0) {
      alert(w("You've already uploaded {v0} files for {v1}.", { v0: MAX_FILES_PER_YEAR, v1: taxYear }));
      return;
    }
    const toUpload = files.slice(0, remaining);
    if (toUpload.length < files.length) {
      alert(
        w("Only the first {v0} files were accepted (limit: {v1}/year).", { v0: remaining, v1: MAX_FILES_PER_YEAR }),
      );
    }

    setUploading(taxYear);
    try {
      // Upload sequentially — Prisma + pdf-parse won't love a burst of parallel writes.
      for (const file of toUpload) {
        const fd = new FormData();
        fd.append("file", file);
        fd.append("taxYear", String(taxYear));
        const res = await fetch(`/api/filings/${filingId}/statements`, {
          method: "POST",
          body: fd,
        });
        if (!res.ok) {
          const errorText = await res.text();
          alert(w("Upload failed for {v0}: {v1}", { v0: file.name, v1: errorText }));
          continue;
        }
        const data: {
          statementId: string;
          transactions: CategorizedTransaction[];
          warnings: string[];
          fileName: string;
          fileType: "csv" | "excel";
        } = await res.json();
        // Tag every transaction with the BankStatement id it came from so we
        // can remove just this file's rows if the user deletes it.
        const tagged = data.transactions.map((t) => ({
          ...t,
          id: newRowId(),
          bankStatementId: data.statementId,
        }));
        setYears((all) =>
          all.map((y) => {
            if (y.taxYear !== taxYear) return y;
            const nextTxs = [...y.transactions, ...tagged];
            const netCashUsd =
              nextTxs.reduce((sum, t) => sum + t.amountCents, 0) / 100;
            const shouldAutoFill = y.totalAssetsYearEnd === 0 && !y.annualAmountInputs.totalAssetsYearEnd && netCashUsd > 0;
            return {
              ...y,
              transactions: nextTxs,
              uploadWarnings: [...y.uploadWarnings, ...data.warnings],
              uploadedFiles: [
                ...y.uploadedFiles,
                {
                  id: data.statementId,
                  name: data.fileName,
                  type: data.fileType,
                  addedTxCount: tagged.length,
                },
              ],
              totalAssetsYearEnd: shouldAutoFill
                ? Math.round(netCashUsd * 100) / 100
                : y.totalAssetsYearEnd,
              totalAssetsAutoFilled: shouldAutoFill || y.totalAssetsAutoFilled,
            };
          }),
        );
      }
    } finally {
      setUploading(null);
    }
  }

  function setCategory(taxYear: number, idx: number, category: WizardCategory) {
    setYears((all) =>
      all.map((y) =>
        y.taxYear === taxYear
          ? {
              ...y,
              transactions: y.transactions.map((t, i) => {
                if (i !== idx) return t;
                const next = { ...t, category, rule: "Manual override" };
                // A typed amount has no sign of its own: it follows the category.
                return t.amountInput?.trim() ? withAmountInput(next, t.amountInput, t.amountInputTruncated) : next;
              }),
            }
          : y,
      ),
    );
  }

  // P0-4 line-item edits (all optional, never refused).
  function updateTx(taxYear: number, idx: number, patch: Partial<WizardTransaction>) {
    if ("originalAmountInput" in patch) {
      patch = { ...patch, originalAmount: undefined };
    }
    setYears((all) =>
      all.map((y) =>
        y.taxYear === taxYear
          ? {
              ...y,
              transactions: y.transactions.map((t, i) => {
                if (i !== idx) return t;
                const next = { ...t, ...patch };
                return patch.amountInput !== undefined ? withAmountInput(next, patch.amountInput, patch.amountInputTruncated) : next;
              }),
            }
          : y,
      ),
    );
  }

  // The owner-paid checklist: ticking seeds one contribution row to complete,
  // unticking removes that row while it is still untouched.
  function toggleChecklist(taxYear: number, item: (typeof OWNER_PAID_CHECKLIST)[number], on: boolean) {
    setYears((all) =>
      all.map((y) => {
        if (y.taxYear !== taxYear) return y;
        if (on) return { ...y, transactions: [...y.transactions, checklistRow(item) as WizardTransaction] };
        const at = y.transactions.findIndex(
          (t) => t.rule === "Owner-paid checklist" && t.description === item.label && t.amountMissing && !t.date,
        );
        return at < 0 ? y : { ...y, transactions: y.transactions.filter((_, i) => i !== at) };
      }),
    );
    if (on) setPanelOpen(taxYear, "upload", true);
  }

  function removeTx(taxYear: number, idx: number) {
    setYears((all) =>
      all.map((y) =>
        y.taxYear === taxYear
          ? { ...y, transactions: y.transactions.filter((_, i) => i !== idx) }
          : y,
      ),
    );
  }

  // Plaid Link returned with a set of transactions for the year — fold them
  // into our year state the same way uploaded files do. Unused while the
  // Plaid button is hidden; kept here so re-enabling is one-edit only.
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  function _onPlaidTransactions(
    taxYear: number,
    institutionName: string | null,
    fresh: CategorizedTransaction[],
  ) {
    setYears((all) =>
      all.map((y) => {
        if (y.taxYear !== taxYear) return y;
        const nextTxs = [...y.transactions, ...fresh.map((row) => ({ ...row, id: newRowId() }))];
        const netCashUsd = nextTxs.reduce((s, t) => s + t.amountCents, 0) / 100;
        const shouldAutoFill = y.totalAssetsYearEnd === 0 && !y.annualAmountInputs.totalAssetsYearEnd && netCashUsd > 0;
        return {
          ...y,
          transactions: nextTxs,
          plaidConnections: [
            ...y.plaidConnections,
            { institutionName, addedTxCount: fresh.length },
          ],
          totalAssetsYearEnd: shouldAutoFill
            ? Math.round(netCashUsd * 100) / 100
            : y.totalAssetsYearEnd,
          totalAssetsAutoFilled: shouldAutoFill || y.totalAssetsAutoFilled,
        };
      }),
    );
  }

  async function removeFile(taxYear: number, statementId: string) {
    const year = years.find((y) => y.taxYear === taxYear);
    const file = year?.uploadedFiles.find((f) => f.id === statementId);
    if (!file) return;
    if (!confirm(w("Remove \"{v0}\" and its {v1} transaction(s)?", { v0: file.name, v1: file.addedTxCount }))) return;

    const res = await fetch(`/api/filings/${filingId}/statements/${statementId}`, {
      method: "DELETE",
    });
    if (!res.ok) {
      alert(w("Couldn't remove that file: {v0}", { v0: await res.text() }));
      return;
    }

    setYears((all) =>
      all.map((y) =>
        y.taxYear === taxYear
          ? {
              ...y,
              uploadedFiles: y.uploadedFiles.filter((f) => f.id !== statementId),
              transactions: y.transactions.filter(
                (t) => t.bankStatementId !== statementId,
              ),
            }
          : y,
      ),
    );
  }

  function bulkReclassify(taxYear: number, from: WizardCategory, to: WizardCategory) {
    setYears((all) =>
      all.map((y) =>
        y.taxYear === taxYear
          ? {
              ...y,
              transactions: y.transactions.map((t) =>
                t.category === from
                  ? { ...t, category: to, rule: `Bulk reclassified ${from} → ${to}` }
                  : t,
              ),
            }
          : y,
      ),
    );
  }

  function setManual(year: YearState, field: AnnualAmountField, text: string, truncated?: true) {
    const cents = truncated ? null : parseUsdCents(text);
    setYears((all) => all.map((current) => {
      if (current.taxYear !== year.taxYear) return current;
      const next = {
        ...current,
        annualAmountInputs: { ...current.annualAmountInputs, [field]: text },
        truncatedAnnualAmounts: { ...current.truncatedAnnualAmounts, [field]: truncated },
      };
      if (field === "totalAssetsYearEnd") return { ...next, totalAssetsYearEnd: (cents ?? 0) / 100, totalAssetsAutoFilled: false };
      return {
        ...next,
        [field === "contributions" ? "manualContributions" : "manualDistributions"]: cents === null ? undefined : cents / 100,
      };
    }));
  }

  function removeOwnerPaidCost(taxYear: number, index: number) {
    const year = years.find((y) => y.taxYear === taxYear);
    if (!year) return;
    updateYear(taxYear, { ownerPaidCosts: year.ownerPaidCosts.filter((_, i) => i !== index) });
  }

  function openStatementPanel(taxYear: number) {
    setPanelOpen(taxYear, "upload", true);
    setTimeout(() => {
      document.getElementById(`statement-${taxYear}`)?.scrollIntoView({ behavior: "smooth", block: "start" });
    }, 0);
  }

  const yearIssues = years
    .map((y) => {
      const messages = y.moneyMoved === "yes"
        ? yesErrorMessages(yesAnswerErrors(y))
        : y.moneyMoved === null ? ["Answer whether any money moved between you and the LLC."] : [];
      const { contributions, distributions, contributionRowCount, distributionRowCount } = categoryTotals(y);
      const amounts = y.moneyMoved === "no" ? [y.totalAssetsYearEnd] : [y.totalAssetsYearEnd, contributions, distributions];
      if (amounts.some((amount) => Math.abs(amount) > MAX_ANNUAL_AMOUNT)) {
        messages.push(ANNUAL_AMOUNT_RANGE_MESSAGE);
      }
      for (const field of Object.keys(y.annualAmountInputs) as (keyof AnnualAmountInputs)[]) {
        if (field !== "totalAssetsYearEnd" && y.moneyMoved !== "yes") continue;
        if ((field === "contributions" && contributionRowCount > 0) ||
            (field === "distributions" && distributionRowCount > 0)) continue;
        const warning = annualAmountWarning(y, field);
        if (warning && !messages.includes(warning)) messages.push(warning);
      }
      if (y.bulkPasteTruncated) messages.push(TRANSACTION_DRAFT_TRUNCATED_MESSAGE);
      if (y.manualEntry?.amountInputTruncated || y.nonCashTransfers.some((row) =>
        row.fairMarketValueTruncated || (row.fairMarketValueInput?.length ?? 0) > WIZARD_AMOUNT_MAX) ||
          Object.values(y.loans).some((loan) => loan.amountInputTruncated) ||
          y.transactions.some((row) => row.amountInputTruncated || row.originalAmountInputTruncated)) {
        if (!messages.includes(INTAKE_AMOUNT_TRUNCATED_MESSAGE)) messages.push(INTAKE_AMOUNT_TRUNCATED_MESSAGE);
      }
      messages.push(...transactionDraftWarnings(pendingTransactionDraft(promoteManualEntry(y))));
      return { taxYear: y.taxYear, messages };
    })
    .filter((row) => row.messages.length > 0);
  const transactionsIncomplete = yearIssues.length > 0;

  function setNonCashTransfers(taxYear: number, rows: NonCashTransferDraft[]) {
    updateYear(taxYear, { nonCashTransfers: rows });
  }

  function addNonCashTransfer(taxYear: number) {
    const year = years.find((y) => y.taxYear === taxYear);
    if (!year || year.nonCashTransfers.length >= MAX_NON_CASH_TRANSFERS_PER_YEAR) return;
    const row: NonCashTransferDraft = {
      id: newRowId(),
      date: `${taxYear}-12-31`,
      direction: "in",
      description: "",
      fairMarketValueUsd: "",
      valuationMethod: "",
      alsoInPartV: false,
    };
    setNonCashTransfers(taxYear, [...year.nonCashTransfers, row]);
  }

  function updateNonCashTransfer(
    taxYear: number,
    index: number,
    patch: Partial<NonCashTransferDraft>,
  ) {
    setYears((current) => current.map((year) => year.taxYear === taxYear
      ? { ...year, nonCashTransfers: year.nonCashTransfers.map((row, i) => i === index ? { ...row, ...patch } : row) }
      : year));
  }

  function transferTextInputProps(taxYear: number, index: number, row: NonCashTransferDraft, field: NonCashTransferTextField) {
    return limitedInputProps((raw) => clipNonCashTransferText(raw.replace(/\0/g, "\uFFFD")), (text, truncated, raw) => {
      const unchanged = raw.trim() === row[field].trim();
      const legacy = row.textTruncated && row.textTruncatedFields === undefined;
      const fields = (row.textTruncatedFields ?? []).filter((key) => key !== field || unchanged);
      if (truncated && !fields.includes(field)) fields.push(field);
      const overflowingText = { ...row.overflowingText };
      // One code point past the byte limit is enough for PATCH to detect the overflow.
      if (truncated) overflowingText[field] = raw.slice(0, text.length + 2).replace(/\0/g, "\uFFFD");
      else delete overflowingText[field];
      updateNonCashTransfer(taxYear, index, {
        [field]: text,
        overflowingText,
        textTruncated: fields.length || (legacy && unchanged) ? true : undefined,
        textTruncatedFields: fields.length ? fields : undefined,
      });
    });
  }

  function removeNonCashTransfer(taxYear: number, index: number) {
    const year = years.find((y) => y.taxYear === taxYear);
    if (!year) return;
    setNonCashTransfers(taxYear, year.nonCashTransfers.filter((_, i) => i !== index));
  }

  const continueToReview = () => void (onContinue ?? saveStep)().catch(() => undefined);
  if (years.length === 0) {
    return (
      <div className="space-y-4">
        <div>
          <h2 className="text-xl font-semibold">{w("Transactions per year")}</h2>
          <p className="text-sm text-slate-500 mt-1">
            {w("Pick at least one tax year first — this step shows a card per year so you can enter the totals.")}</p>
        </div>
        <div className="rounded-md border border-amber-200 bg-amber-50 p-4 text-sm text-amber-800">
          {w("You haven't selected any tax years yet. Head back to the ")}<strong>{w("Tax years")}</strong>{" "}
          {w("step to pick the year(s) you're filing for, then come back here.")}</div>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <Button type="button" variant="outline" onClick={onBack}>{w("← Go to Tax years")}</Button>
          <Button type="button" onClick={continueToReview} disabled={saving}>
            {saving ? w("Saving…") : w("Continue to Review")}
          </Button>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-xl font-semibold">{w("Transactions per year")}</h2>
        <p className="text-sm text-slate-500 mt-1">
          {w("Enter amounts in US dollars. For a payment made in another currency, also enter the currency and the original amount on that line. To convert, use the")}{" "}
          <a
            href="https://www.irs.gov/individuals/international-taxpayers/yearly-average-currency-exchange-rates"
            target="_blank"
            rel="noreferrer"
            className="underline"
          >
            {w("IRS yearly average rate")}</a>
          .
        </p>
      </div>

      <div className="space-y-6">
        {years.map((y) => {
          const totals = categoryTotals(y);
          const errors = y.moneyMoved === "yes" ? yesAnswerErrors(y) : null;
          const isFormationYear = formationYear !== null && y.taxYear === formationYear;
          const hasLegacyCosts = y.ownerPaidCosts.length > 0;
          const loansOpen = isPanelOpen(y.taxYear, "loans");
          const otherOpen = isPanelOpen(y.taxYear, "other");
          const uploadOpen = isPanelOpen(y.taxYear, "upload");
          const transferLimitReached = y.nonCashTransfers.length >= MAX_NON_CASH_TRANSFERS_PER_YEAR;
          return (
            <div key={y.taxYear} className="border border-slate-200 rounded-md bg-white p-4 sm:p-5">
              <p className="font-medium mb-4">{w("Tax year ")}{y.taxYear}</p>

              {/* 1. Money between the owner and the LLC (Part V). */}
              <fieldset>
                <legend className="text-sm font-medium text-slate-900">
                  {w("Did any money move between you and the LLC in ")}{y.taxYear}?
                </legend>
                <p className="mt-1 text-xs text-slate-500">
                  {isFormationYear
                    ? w("This includes LLC costs you paid personally when forming the LLC in {v0} — the state filing fee, registered agent fee and any annual report fee — and any bank deposit you made.", { v0: y.taxYear })
                    : w("Includes LLC costs you paid personally, such as the state filing fee, registered agent fee or annual report fee.")}
                  {!isFormationYear && <>{" "}{w("Answer Yes too if a loan between you and the LLC was still unpaid at the start of the year.")}</>}
                </p>
                <div className="mt-3 grid grid-cols-1 sm:grid-cols-2 gap-2">
                  <label className={RADIO_LABEL}>
                    <input
                      type="radio"
                      name={`money-moved-${y.taxYear}`}
                      checked={y.moneyMoved === "yes"}
                      onChange={() => updateYear(y.taxYear, { moneyMoved: "yes" })}
                      className={RADIO_INPUT}
                    />
                    <span>{w("Yes")}</span>
                  </label>
                  <label className={RADIO_LABEL}>
                    <input
                      type="radio"
                      name={`money-moved-${y.taxYear}`}
                      checked={y.moneyMoved === "no"}
                      onChange={() => updateYear(y.taxYear, { moneyMoved: "no" })}
                      className={RADIO_INPUT}
                    />
                    <span>{w("No")}</span>
                  </label>
                </div>
              </fieldset>

              {y.moneyMoved === "yes" && errors && (
                <div className="mt-4 space-y-4 rounded-md border border-slate-200 bg-slate-50 p-3 sm:p-4">
                  {hasLegacyCosts && (
                    <div>
                      <p className="text-sm font-medium text-slate-700">
                        {w("Costs you already told us you paid personally")}</p>
                      <ul className="mt-2 divide-y divide-slate-100 rounded-md border border-slate-200 bg-white">
                        {y.ownerPaidCosts.map((row, index) => (
                          <li
                            key={index}
                            className="flex items-start justify-between gap-3 px-3 py-2 text-sm"
                          >
                            <span className="min-w-0">
                              <span className="block text-slate-900">
                                {w(OWNER_PAID_COST_LABELS[row.category])}
                                {row.note ? w(" — {v0}", { v0: row.note }) : ""}
                              </span>
                              <span className="block text-xs text-slate-500">
                                {row.date} · {formatUsd(row.amountCents)}
                              </span>
                            </span>
                            <button
                              type="button"
                              onClick={() => removeOwnerPaidCost(y.taxYear, index)}
                              className="flex-none text-sm text-red-600 hover:underline"
                            >
                              {w("Remove")}</button>
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}

                  <fieldset>
                    <legend className="text-sm font-medium text-slate-700">
                      {w("Did you pay any of these for the LLC in ")}{y.taxYear} {w(" from your own money?")}</legend>
                    <p className="mt-1 text-xs text-slate-500">
                      {w("Tick each one. We add a line for it below; enter the date and amount if you have them.")}</p>
                    <div className="mt-2 grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                      {OWNER_PAID_CHECKLIST.map((item) => {
                        const checked = y.transactions.some(
                          (t) => t.rule === "Owner-paid checklist" && t.description === item.label,
                        );
                        return (
                          <label key={item.key} className="flex items-center gap-2 text-sm text-slate-800">
                            <input
                              type="checkbox"
                              checked={checked}
                              onChange={(e) => toggleChecklist(y.taxYear, item, e.target.checked)}
                              className="h-4 w-4 accent-accent"
                            />
                            {w(item.label)}
                          </label>
                        );
                      })}
                    </div>
                  </fieldset>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    {totals.contributionRowCount > 0 ? (
                      <StatementTotal
                        label={
                          hasLegacyCosts
                            ? w("Other money you put in (not listed above)")
                            : w("Money you put in (including LLC costs you paid yourself)")
                        }
                        amount={totals.contributions}
                        count={totals.contributionRowCount}
                        onEdit={() => openStatementPanel(y.taxYear)}
                      />
                    ) : (
                      <Field
                        label={
                          hasLegacyCosts
                            ? w("Other money you put in (not listed above)")
                            : w("Money you put in (including LLC costs you paid yourself)")
                        }
                        error={w(annualAmountWarning(y, "contributions") ?? errors.contributions ?? "") || undefined}
                      >
                        <Input
                          {...amountInputProps((text, truncated) => setManual(y, "contributions", text, truncated))}
                          placeholder="0.00"
                          value={y.annualAmountInputs.contributions ?? y.manualContributions ?? ""}
                        />
                      </Field>
                    )}
                    {totals.distributionRowCount > 0 ? (
                      <StatementTotal
                        label={w("Money you took out")}
                        amount={totals.distributions}
                        count={totals.distributionRowCount}
                        onEdit={() => openStatementPanel(y.taxYear)}
                      />
                    ) : (
                      <Field
                        label={w("Money you took out")}
                        // On a final return the biggest distribution of the year is
                        // usually the closing sweep of the remaining bank balance
                        // back to the owner — which customers think of as "closing
                        // the account", not as money taken out. Say so.
                        hint={
                          isFinalReturn
                            ? w("Including anything that came back to you when the LLC closed.")
                            : undefined
                        }
                        error={w(annualAmountWarning(y, "distributions") ?? errors.distributions ?? "") || undefined}
                      >
                        <Input
                          {...amountInputProps((text, truncated) => setManual(y, "distributions", text, truncated))}
                          placeholder="0.00"
                          value={y.annualAmountInputs.distributions ?? y.manualDistributions ?? ""}
                        />
                      </Field>
                    )}
                  </div>

                  {/* Loans — stored as loan_from_owner / loan_to_owner rows. */}
                  <div>
                    <PanelToggle
                      open={loansOpen}
                      onToggle={() => setPanelOpen(y.taxYear, "loans", !loansOpen)}
                    >
                      {w("Any loans between you and the LLC?")}</PanelToggle>
                    {loansOpen && (
                      <div className="mt-3 space-y-4">
                        <p className="text-xs text-slate-500">
                          {w("Include a loan from an earlier year that was still unpaid, even if no money moved this year. Enter 0 if nothing was owed or repaid.")}
                        </p>
                        {LOAN_FIELDS.map(({ direction, label }) => {
                          const loan = y.loans[direction];
                          const statementRows = y.transactions.filter(
                            (tx) => tx.category === direction,
                          );
                          const repaidRows = y.transactions.filter((tx) => tx.category === `${direction}_repaid`);
                          const typedRows = ([direction, `${direction}_repaid`] as const)
                            .flatMap((category) => buildLoanRow(category, y.loans[category]) ?? []);
                          const sameMoney = possibleLoanDuplicates([...statementRows, ...repaidRows, ...typedRows], y.transactions);
                          const error = errors.loans[direction];
                          return (
                            <div key={direction}>
                              <p className="text-sm font-medium text-slate-700">{w(label)}</p>
                              {statementRows.length > 0 && (
                                <p className="mt-1 text-xs text-slate-500">
                                  {w("Your statement already includes")}{" "}
                                  {formatUsd(
                                    statementRows.reduce((s, tx) => s + Math.abs(tx.amountCents), 0),
                                  )}{" "}
                                  {w("from ")}{statementRows.length}{" "}
                                  {statementRows.length === 1 ? w("transaction") : w("transactions")} {w(" — only enter a loan here if it isn't listed there.")}</p>
                              )}
                              {repaidRows.length > 0 && (
                                <p className="mt-1 text-xs text-slate-500">
                                  {w("Your transactions already include {v0} repaid on this loan. Enter only repayments that are not listed there.", {
                                    v0: formatUsd(repaidRows.reduce((s, tx) => s + Math.abs(tx.amountCents), 0)),
                                  })}</p>
                              )}
                              {sameMoney.length > 0 && (
                                <p className="mt-1 text-xs text-amber-700">
                                  {w("This may be the same money as this loan: {v0}. If it is, change that transaction to the matching loan type and leave the amount here empty, so it is counted once.", {
                                    v0: sameMoney.map((tx) => `${tx.description.trim() || w(CATEGORY_LABELS[tx.category])} ${formatUsd(Math.abs(tx.amountCents))}`).join("; "),
                                  })}</p>
                              )}
                              <div className="mt-2 grid grid-cols-1 sm:grid-cols-2 gap-3">
                                <label className="block text-xs font-medium text-slate-600">
                                  {w("Amount (USD)")}<Input
                                    type="text"
                                    {...rowAmountInputProps((text, truncated) => setLoan(y.taxYear, direction, { amountUsd: text, amountInputTruncated: truncated }))}
                                    placeholder="0.00"
                                    value={rowAmountDisplay(loan.amountUsd, loan.amountInputTruncated)}
                                    aria-invalid={error ? true : undefined}
                                    className="mt-1"
                                  />
                                </label>
                                <label className="block text-xs font-medium text-slate-600">
                                  {w("Date")}<Input
                                    type="date"
                                    min={`${y.taxYear}-01-01`}
                                    max={`${y.taxYear}-12-31`}
                                    value={loan.date}
                                    onChange={(e) =>
                                      setLoan(y.taxYear, direction, { date: e.target.value })
                                    }
                                    aria-invalid={error ? true : undefined}
                                    className="mt-1"
                                  />
                                </label>
                                {([
                                  [`${direction}_opening`, w("Still owed at the start of {v0}", { v0: y.taxYear })],
                                  [`${direction}_repaid`, w("Repaid during {v0}", { v0: y.taxYear })],
                                ] as const).map(([category, balanceLabel]) => {
                                  const balance = y.loans[category] ?? EMPTY_LOAN;
                                  // Not asked when the generator already knows it (first year, or confirmed figures for the year before).
                                  if (category.endsWith("_opening") && !balance.amountUsd &&
                                      loanOpeningKnown(years.map(loanYear), formationYear, y.taxYear, direction)) return null;
                                  return (
                                    <label key={category} className="block text-xs font-medium text-slate-600">
                                      {balanceLabel}<Input
                                        type="text"
                                        {...rowAmountInputProps((text, truncated) => setLoan(y.taxYear, category, { amountUsd: text, amountInputTruncated: truncated }))}
                                        placeholder="0.00"
                                        value={rowAmountDisplay(balance.amountUsd, balance.amountInputTruncated)}
                                        aria-invalid={loanBalanceError(balance) ? true : undefined}
                                        className="mt-1"
                                      />
                                    </label>
                                  );
                                })}
                              </div>
                              {error && <p className="mt-1 text-xs text-red-600">{w(error)}</p>}
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>

                  {/* Other related-party transactions → otherTransactionsNote. */}
                  <div>
                    <PanelToggle
                      open={otherOpen}
                      onToggle={() => setPanelOpen(y.taxYear, "other", !otherOpen)}
                    >
                      {w("Anything else between you and the LLC (sales, services, rent, royalties)?")}</PanelToggle>
                    {otherOpen && (
                      <div className="mt-3">
                        <label
                          htmlFor={`other-tx-${y.taxYear}`}
                          className="block text-xs text-slate-500"
                        >
                          {w("Describe each one with its amount and date.")}</label>
                        <textarea
                          id={`other-tx-${y.taxYear}`}
                          rows={3}
                          value={y.otherTransactionsNote}
                          onChange={(e) =>
                            updateYear(y.taxYear, { otherTransactionsNote: e.target.value })
                          }
                          className="mt-1 w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-accent/30 focus:border-accent"
                        />
                      </div>
                    )}
                  </div>

                  {/* Bank-statement upload + manual/pasted rows. */}
                  <div id={`statement-${y.taxYear}`}>
                    <PanelToggle
                      open={uploadOpen}
                      onToggle={() => setPanelOpen(y.taxYear, "upload", !uploadOpen)}
                    >
                      {w("Line items: add each payment, or upload a bank statement")}</PanelToggle>
                    {uploadOpen && (
                      <div className="mt-3">
                        <p className="mb-3 text-xs text-slate-500">
                          {w("We sort the transactions for you. Only rows marked Contribution, Distribution or Loan are reported.")}</p>
                        <UploadDropzone
                          disabled={uploading === y.taxYear || y.uploadedFiles.length >= MAX_FILES_PER_YEAR}
                          uploading={uploading === y.taxYear}
                          uploadedCount={y.uploadedFiles.length}
                          limit={MAX_FILES_PER_YEAR}
                          onFiles={(files) => uploadFiles(y.taxYear, files)}
                        />

                        {/* Plaid bank-connect button + "or" divider + connected-bank
                            list are hidden until further notice. All backend/import
                            code, the PlaidConnectButton component, the
                            /api/plaid/* routes, and the plaidConnections state stay
                            intact so this is a one-block-restore if we re-enable it.
                            See git history for the original JSX. */}

                        <div className="mt-3">
                          {y.manualEntry ? (
                            <div className="border border-slate-200 rounded-md p-3 bg-white">
                              <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
                                <p className="text-xs font-medium text-slate-700">
                                  {w("Add transactions — press ")}<kbd className="px-1 py-0.5 bg-white border border-slate-300 rounded text-[10px] font-mono">{w("Enter")}</kbd> {w(" after amount to add and continue")}</p>
                                <button
                                  type="button"
                                  onClick={() => updateYear(y.taxYear, { bulkPaste: y.bulkPaste ?? "" })}
                                  className="inline-flex items-center gap-1 text-xs text-accent hover:underline"
                                >
                                  <ClipboardPaste className="h-3 w-3" />
                                  {w("Paste from spreadsheet")}</button>
                              </div>
                              <div className="grid grid-cols-1 sm:grid-cols-12 gap-2">
                                <div className="sm:col-span-3">
                                  <label className="text-xs text-slate-500 mb-1 block">{w("Date")}</label>
                                  <Input
                                    type="date"
                                    value={y.manualEntry.date}
                                    onChange={(e) => updateDraft(y, { date: e.target.value })}
                                  />
                                </div>
                                <div className="sm:col-span-3">
                                  <label className="text-xs text-slate-500 mb-1 block">{w("Description")}</label>
                                  <Input
                                    ref={(el) => {
                                      descRefs.current[y.taxYear] = el;
                                    }}
                                    placeholder={w("e.g., Owner capital injection")}
                                    value={y.manualEntry.description}
                                    onChange={(e) =>
                                      updateDraft(y, { description: e.target.value })
                                    }
                                    onKeyDown={(e) => {
                                      if (e.key === "Enter") {
                                        e.preventDefault();
                                        commitDraft(y);
                                      }
                                    }}
                                  />
                                </div>
                                <div className="sm:col-span-3">
                                  <label className="text-xs text-slate-500 mb-1 block">{w("Amount (USD)")}</label>
                                  <Input
                                    {...rowAmountInputProps((text, truncated) => updateDraft(y, { amountUsd: text, amountInputTruncated: truncated }))}
                                    placeholder="0.00"
                                    value={rowAmountDisplay(y.manualEntry.amountUsd, y.manualEntry.amountInputTruncated)}
                                    onKeyDown={(e) => {
                                      if (e.key === "Enter") {
                                        e.preventDefault();
                                        commitDraft(y);
                                      }
                                    }}
                                  />
                                </div>
                                <div className="sm:col-span-3">
                                  <label className="text-xs text-slate-500 mb-1 block">{w("Type")}</label>
                                  <select
                                    value={y.manualEntry.category}
                                    onChange={(e) =>
                                      updateDraft(y, {
                                        category: e.target.value as ManualEntry["category"],
                                      })
                                    }
                                    className="w-full text-sm border border-slate-300 rounded-md px-2 py-2 bg-white focus:outline-none focus:ring-2 focus:ring-accent/30 focus:border-accent"
                                  >
                                    <option value="contribution">{w("Contribution (you → LLC)")}</option>
                                    <option value="distribution">{w("Distribution (LLC → you)")}</option>
                                    <option value="loan_from_owner">{w("Loan from you to the LLC")}</option>
                                    <option value="loan_to_owner">{w("Loan from the LLC to you")}</option>
                                    <option value="loan_from_owner_repaid">{w(CATEGORY_LABELS.loan_from_owner_repaid)}</option>
                                    <option value="loan_to_owner_repaid">{w(CATEGORY_LABELS.loan_to_owner_repaid)}</option>
                                    <option value="other">{w("Other transaction with you")}</option>
                                  </select>
                                </div>
                              </div>
                              <div className="mt-3 flex items-center gap-2 justify-end">
                                <button
                                  type="button"
                                  onClick={() => updateYear(y.taxYear, { manualEntry: y.bulkPaste === null ? null : EMPTY_MANUAL_ENTRY })}
                                  className="text-sm px-3 py-1.5 text-slate-600 hover:text-slate-900"
                                >
                                  {w("Done")}</button>
                                <Button
                                  type="button"
                                  size="sm"
                                  onClick={() => commitDraft(y)}
                                  disabled={
                                    !y.manualEntry.description.trim() &&
                                    !y.manualEntry.amountUsd.trim()
                                  }
                                >
                                  {w("Add to list")}</Button>
                              </div>

                              {y.bulkPaste !== null && (
                                <div className="mt-3 pt-3 border-t border-slate-200">
                                  <label className="text-xs text-slate-600 mb-1 block">
                                    {w("Paste rows from Excel or Google Sheets — one transaction per line. Columns: ")}<span className="font-mono">{w("description, amount [, type]")}</span>.</label>
                                  <textarea
                                    value={y.bulkPaste ?? ""}
                                    onChange={(e) =>
                                      updateYear(y.taxYear, { bulkPaste: e.target.value, bulkPasteTruncated: undefined, bulkPasteLimitReached: undefined })
                                    }
                                    placeholder={w("Owner capital injection, 5000\nManagement fee paid out, 1200, distribution\nLoan from owner, 10000")}
                                    rows={5}
                                    className="w-full text-sm font-mono border border-slate-300 rounded-md px-3 py-2 bg-white focus:outline-none focus:ring-2 focus:ring-accent/30 focus:border-accent"
                                  />
                                  <div className="mt-2 flex items-center gap-2 justify-end">
                                    <button
                                      type="button"
                                      onClick={() => updateYear(y.taxYear, { bulkPaste: null, bulkPasteTruncated: undefined, bulkPasteLimitReached: undefined })}
                                      className="text-sm px-3 py-1.5 text-slate-600 hover:text-slate-900"
                                    >
                                      {w("Cancel")}</button>
                                    <Button
                                      type="button"
                                      size="sm"
                                      onClick={() => commitBulkPaste(y)}
                                      disabled={!(y.bulkPaste ?? "").trim()}
                                    >
                                      {w("Add all rows")}</Button>
                                  </div>
                                </div>
                              )}
                            </div>
                          ) : (
                            <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                              <button
                                type="button"
                                onClick={() => startDraft(y.taxYear)}
                                className="inline-flex items-center gap-1.5 text-sm text-accent hover:underline"
                              >
                                <Plus className="h-3.5 w-3.5" />
                                {w("Add transaction manually")}</button>
                              <span className="text-slate-300">·</span>
                              <button
                                type="button"
                                onClick={() => {
                                  updateYear(y.taxYear, { manualEntry: EMPTY_MANUAL_ENTRY, bulkPaste: "" });
                                }}
                                className="inline-flex items-center gap-1.5 text-sm text-accent hover:underline"
                              >
                                <ClipboardPaste className="h-3.5 w-3.5" />
                                {w("Paste from spreadsheet")}</button>
                            </div>
                          )}
                        </div>

                        {y.uploadedFiles.length > 0 && (
                          <UploadedFilesList
                            files={y.uploadedFiles}
                            onRemove={(id) => removeFile(y.taxYear, id)}
                          />
                        )}

                        {y.uploadWarnings.length > 0 && (
                          <ul className="mt-3 text-xs text-amber-700 bg-amber-50 border border-amber-200 rounded-md p-3 space-y-1">
                            {y.uploadWarnings.map((warning, i) => (
                              <li key={i}>{w(warning)}</li>
                            ))}
                          </ul>
                        )}

                        {y.transactions.length > 0 && (
                          <div className="mt-4">
                            <CategorySummary
                              transactions={y.transactions}
                              onBulkReclassify={(from, to) =>
                                bulkReclassify(y.taxYear, from, to)
                              }
                            />
                            <p className="text-xs text-slate-500 mt-3 mb-2 flex items-center gap-1">
                              <Sparkles className="h-3.5 w-3.5" />
                              {w("Auto-categorized. Override any row you disagree with — totals update live.")}</p>
                            <div className="border border-slate-200 rounded-md overflow-hidden bg-white">
                              <div className="overflow-x-auto max-h-96">
                                <table className="w-full text-sm">
                                  <thead className="bg-slate-50 text-left text-xs text-slate-500 sticky top-0">
                                    <tr>
                                      <th className="py-2 px-3 font-medium">{w("Date")}</th>
                                      <th className="py-2 px-3 font-medium">{w("Description")}</th>
                                      <th className="py-2 px-3 font-medium text-right">{w("Amount (USD)")}</th>
                                      <th className="py-2 px-3 font-medium">{w("Currency / original")}</th>
                                      <th className="py-2 px-3 font-medium">{w("Paid how")}</th>
                                      <th className="py-2 px-3 font-medium">{w("Category")}</th>
                                      <th className="py-2 px-3 w-8"></th>
                                    </tr>
                                  </thead>
                                  <tbody className="divide-y divide-slate-200">
                                    {y.transactions.map((tx, i) => {
                                      const reportable = isReportableCategory(tx.category);
                                      const warnings = reportable
                                        ? partVRowWarnings(toPartVRow(tx), y.taxYear, formationDate)
                                        : [];
                                      return (
                                      <tr
                                        key={tx.id ?? i}
                                        className={reportable ? "bg-accent-50/40 align-top" : "align-top"}
                                      >
                                        <td className="py-2 px-3 text-slate-600 whitespace-nowrap">
                                          <input
                                            type="date"
                                            aria-label={w("Date")}
                                            value={tx.date}
                                            onChange={(e) => updateTx(y.taxYear, i, { date: e.target.value, dateInput: undefined })}
                                            className="text-xs border border-slate-300 rounded px-1.5 py-1 bg-white"
                                          />
                                        </td>
                                        <td className="py-2 px-3 text-slate-900 max-w-xs">
                                          <span className="block truncate" title={tx.description}>{tx.description || "—"}</span>
                                          {warnings.length > 0 && (
                                            <ul className="mt-1 space-y-0.5 text-[11px] text-amber-800">
                                              {warnings.map((warning) => <li key={warning}>{w(warning)}</li>)}
                                            </ul>
                                          )}
                                        </td>
                                        <td className="py-2 px-3 text-right whitespace-nowrap">
                                          <input
                                            {...rowAmountInputProps((text, truncated) => updateTx(y.taxYear, i, { amountInput: text, amountInputTruncated: truncated }))}
                                            aria-label={w("Amount in US dollars")}
                                            placeholder="0.00"
                                            value={tx.amountInput !== undefined ? rowAmountDisplay(tx.amountInput, tx.amountInputTruncated) : (tx.amountMissing ? "" : (Math.abs(tx.amountCents) / 100).toFixed(2))}
                                            className="w-24 text-right font-mono text-xs border border-slate-300 rounded px-1.5 py-1 bg-white"
                                          />
                                        </td>
                                        <td className="py-2 px-3 whitespace-nowrap">
                                          <input
                                            aria-label={w("Currency (3 letters)")}
                                            placeholder="USD"
                                            maxLength={3}
                                            value={tx.currency ?? ""}
                                            onChange={(e) => updateTx(y.taxYear, i, { currency: e.target.value.toUpperCase() || undefined })}
                                            className="w-14 text-xs uppercase border border-slate-300 rounded px-1.5 py-1 bg-white"
                                          />{" "}
                                          <input
                                            {...rowAmountInputProps((text, truncated) => updateTx(y.taxYear, i, { originalAmountInput: text || undefined, originalAmountInputTruncated: truncated }))}
                                            aria-label={w("Original amount")}
                                            placeholder={w("original")}
                                            value={tx.originalAmountInput !== undefined ? rowAmountDisplay(tx.originalAmountInput, tx.originalAmountInputTruncated) : (tx.originalAmount != null ? String(tx.originalAmount) : "")}
                                            className="w-20 text-xs border border-slate-300 rounded px-1.5 py-1 bg-white"
                                          />
                                        </td>
                                        <td className="py-2 px-3">
                                          <select
                                            aria-label={w("How it was paid")}
                                            value={tx.paidVia ?? ""}
                                            onChange={(e) => updateTx(y.taxYear, i, { paidVia: (e.target.value || undefined) as PaidVia | undefined })}
                                            className="text-xs border border-slate-300 rounded px-2 py-1 bg-white"
                                          >
                                            <option value="">—</option>
                                            {PAID_VIA.map((v) => (
                                              <option key={v} value={v}>{w(PAID_VIA_LABELS[v])}</option>
                                            ))}
                                          </select>
                                        </td>
                                        <td className="py-2 px-3">
                                          <select
                                            value={tx.category}
                                            onChange={(e) =>
                                              setCategory(y.taxYear, i, e.target.value as WizardCategory)
                                            }
                                            className="text-xs border border-slate-300 rounded px-2 py-1 bg-white"
                                          >
                                            {(Object.keys(CATEGORY_LABELS) as WizardCategory[]).map((k) => (
                                              <option key={k} value={k}>
                                                {w(CATEGORY_LABELS[k])}
                                              </option>
                                            ))}
                                          </select>
                                        </td>
                                        <td className="py-2 px-3">
                                          <button
                                            type="button"
                                            onClick={() => removeTx(y.taxYear, i)}
                                            className="text-slate-400 hover:text-red-600"
                                            title={w("Remove this row")}
                                            aria-label={w("Remove this row")}
                                          >
                                            <X className="h-3.5 w-3.5" />
                                          </button>
                                        </td>
                                      </tr>
                                      );
                                    })}
                                  </tbody>
                                </table>
                              </div>
                            </div>
                          </div>
                        )}
                      </div>
                    )}
                  </div>

                  {errors.empty && (
                    <p className="rounded-md border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900">
                      {w(EMPTY_ANSWER_MESSAGE)}
                    </p>
                  )}
                </div>
              )}

              {/* 2. Total assets at year end → pro forma 1120 item D. */}
              <div className="mt-5 pt-5 border-t border-slate-100">
                <Field
                  label={w("LLC's total assets at the end of {v0}", { v0: y.taxYear })}
                  hint={
                    y.totalAssetsAutoFilled
                      ? w("Filled in from your statement. Check it matches the LLC's bank balance on the last day of the year.")
                      : w("Usually the LLC's bank balance on the last day of the year. Enter 0 if it had no bank account.")
                  }
                  help={
                    <>
                      <p>
                        {w("The value of everything the LLC owns on the last day of the year. Goes on")}{" "}
                        <strong>{w("Form 1120 item D")}</strong>.
                      </p>
                      <p className="mt-2">
                        {w("For a typical single-member LLC with one bank account, this is just the year-end bank balance. Add any other assets the LLC holds at year end, such as another business account, unpaid customer invoices, equipment or crypto held by the LLC.")}</p>
                      <p className="mt-2">
                        {w("Don't include anything in your personal accounts, or debts the LLC owes.")}</p>
                    </>
                  }
                >
                  <Input
                    {...amountInputProps((text, truncated) => setManual(y, "totalAssetsYearEnd", text, truncated))}
                    className="sm:max-w-xs"
                    value={y.annualAmountInputs.totalAssetsYearEnd ?? y.totalAssetsYearEnd}
                  />
                </Field>
              </div>

              {/* 3. Non-cash transfers → Part VI (pre-flight A14). */}
              <div className="mt-5 pt-5 border-t border-slate-100">
                <fieldset>
                  <legend className="block text-sm font-medium text-slate-900">
                    {w("Did you move anything other than cash into or out of the LLC in ")}{y.taxYear}{w(", such as shares, crypto or equipment?")}</legend>
                  <div className="mt-3 grid grid-cols-1 sm:grid-cols-2 gap-2">
                    <label className={RADIO_LABEL}>
                      <input
                        type="radio"
                        name={`non-cash-${y.taxYear}`}
                        checked={y.nonCashTransfers.length > 0}
                        onChange={() => {
                          if (y.nonCashTransfers.length === 0) addNonCashTransfer(y.taxYear);
                        }}
                        className={RADIO_INPUT}
                      />
                      <span>{w("Yes")}</span>
                    </label>
                    <label className={RADIO_LABEL}>
                      <input
                        type="radio"
                        name={`non-cash-${y.taxYear}`}
                        checked={y.nonCashTransfers.length === 0}
                        onChange={() => setNonCashTransfers(y.taxYear, [])}
                        className={RADIO_INPUT}
                      />
                      <span>{w("No")}</span>
                    </label>
                  </div>
                </fieldset>
                {y.nonCashTransfers.length > 0 && (
                  <div className="mt-4 space-y-4">
                    {y.nonCashTransfers.map((row, index) => (
                      <div
                        key={row.id ?? index}
                        className="rounded-md border border-slate-200 bg-slate-50 p-3"
                      >
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                          <label className="block text-xs font-medium text-slate-600">
                            {w("Date")}<Input
                              type="date"
                              value={row.date}
                              onChange={(e) =>
                                updateNonCashTransfer(y.taxYear, index, { date: e.target.value })
                              }
                              className="mt-1"
                            />
                          </label>
                          <label className="block text-xs font-medium text-slate-600">
                            {w("Direction")}<select
                              value={row.direction}
                              onChange={(e) =>
                                updateNonCashTransfer(y.taxYear, index, {
                                  direction: e.target.value === "out" ? "out" : "in",
                                })
                              }
                              className="mt-1 w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-accent/30 focus:border-accent"
                            >
                              <option value="in">{w("Into the LLC")}</option>
                              <option value="out">{w("Out of the LLC")}</option>
                            </select>
                          </label>
                          <label className="block text-xs font-medium text-slate-600 sm:col-span-2">
                            {w("Description of what was transferred")}<Input
                              value={row.description}
                              {...transferTextInputProps(y.taxYear, index, row, "description")}
                              className="mt-1"
                            />
                          </label>
                          <label className="block text-xs font-medium text-slate-600">
                            {w("Fair market value in USD")}<Input
                              type="text"
                              {...rowAmountInputProps((text, truncated) => updateNonCashTransfer(y.taxYear, index, fairMarketValueEdit(text,
                                truncated || (text.trim() === (row.fairMarketValueInput ?? "").trim() ? row.fairMarketValueTruncated : undefined))))}
                              value={rowAmountDisplay(row.fairMarketValueUsd, row.fairMarketValueTruncated)}
                              className="mt-1"
                            />
                            {row.fairMarketValueInput?.trim() && (
                              <span className="text-amber-700">{w("Check the fair market value in USD.")}</span>
                            )}
                          </label>
                          <label className="block text-xs font-medium text-slate-600">
                            {w("How the value was worked out")}<Input
                              value={row.valuationMethod}
                              {...transferTextInputProps(y.taxYear, index, row, "valuationMethod")}
                              className="mt-1"
                            />
                          </label>
                        </div>
                        {row.textTruncated && (
                          <p className="mt-2 text-xs text-amber-700">{w(NON_CASH_TRANSFER_TEXT_TRUNCATED_MESSAGE)}</p>
                        )}
                        <div className="mt-3 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                          <label className="flex items-start gap-2 text-sm text-slate-700">
                            <input
                              type="checkbox"
                              checked={row.alsoInPartV}
                              onChange={(e) =>
                                updateNonCashTransfer(y.taxYear, index, {
                                  alsoInPartV: e.target.checked,
                                })
                              }
                              className="mt-0.5 h-4 w-4 shrink-0 accent-accent"
                            />
                            <span>{w("I also listed this as a cash contribution above")}</span>
                          </label>
                          <button
                            type="button"
                            onClick={() => removeNonCashTransfer(y.taxYear, index)}
                            className="self-start text-sm text-red-600 hover:underline"
                          >
                            {w("Remove")}</button>
                        </div>
                      </div>
                    ))}
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      disabled={transferLimitReached}
                      onClick={() => addNonCashTransfer(y.taxYear)}
                    >
                      {w("Add another non-cash transfer")}</Button>
                    {transferLimitReached && (
                      <p className="text-xs text-slate-600">{w("You can add up to 500 non-cash transfers per year.")}</p>
                    )}
                  </div>
                )}
              </div>
            </div>
          );
        })}
      </div>

      {/* 4. Asked once per filing. */}
      <fieldset className="rounded-md border border-slate-200 bg-white p-4">
        <legend className="text-sm font-medium text-slate-900">
          {w("Did the LLC earn any U.S.-source income, such as dividends from U.S. shares?")}</legend>
        <div className="mt-3 grid grid-cols-1 sm:grid-cols-2 gap-2">
          <label className={RADIO_LABEL}>
            <input
              type="radio"
              name="us-source-income"
              checked={hasUsSourceIncome === true}
              onChange={() => setHasUsSourceIncome(true)}
              className={RADIO_INPUT}
            />
            <span>{w("Yes")}</span>
          </label>
          <label className={RADIO_LABEL}>
            <input
              type="radio"
              name="us-source-income"
              checked={hasUsSourceIncome === false}
              onChange={() => {
                setHasUsSourceIncome(false);
                setUsTaxWithheld(null);
              }}
              className={RADIO_INPUT}
            />
            <span>{w("No")}</span>
          </label>
        </div>
        {hasUsSourceIncome === true && (
          <fieldset className="mt-4">
            <legend className="text-sm font-medium text-slate-900">
              {w("Was U.S. tax withheld at source?")}</legend>
            <div className="mt-3 grid grid-cols-1 sm:grid-cols-2 gap-2">
              <label className={RADIO_LABEL}>
                <input
                  type="radio"
                  name="us-tax-withheld"
                  checked={usTaxWithheld === true}
                  onChange={() => setUsTaxWithheld(true)}
                  className={RADIO_INPUT}
                />
                <span>{w("Yes")}</span>
              </label>
              <label className={RADIO_LABEL}>
                <input
                  type="radio"
                  name="us-tax-withheld"
                  checked={usTaxWithheld === false}
                  onChange={() => setUsTaxWithheld(false)}
                  className={RADIO_INPUT}
                />
                <span>{w("No")}</span>
              </label>
            </div>
          </fieldset>
        )}
      </fieldset>

      <div className="flex justify-between gap-3">
        <Button type="button" variant="outline" onClick={onBack}>
          {w("Back")}</Button>
        <div className="flex flex-col items-end gap-2">
          {transactionsIncomplete && (
            <div className="max-w-sm text-right text-xs text-amber-700">
              <p className="font-medium">{w("You can continue now and our team will follow up on:")}</p>
              {yearIssues.map((row) => (
                <p key={row.taxYear}>
                  {row.taxYear}: {row.messages.map((message) => w(message)).join(" ")}
                </p>
              ))}
            </div>
          )}
          <Button
            type="button"
            onClick={continueToReview}
            disabled={saving}
          >
            {saving ? w("Saving…") : w("Continue")}
          </Button>
        </div>
      </div>
    </div>
  );
}

function PanelToggle({
  open,
  onToggle,
  children,
}: {
  open: boolean;
  onToggle: () => void;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onToggle}
      aria-expanded={open}
      className="text-left text-sm font-medium text-accent hover:underline"
    >
      {open ? "− " : "+ "}
      {children}
    </button>
  );
}

// Read-only total for a category that already has detailed rows. The generator
// ignores the typed total in that case, so we don't offer a competing input.
function StatementTotal({
  label,
  amount,
  count,
  onEdit,
}: {
  label: string;
  amount: number;
  count: number;
  onEdit: () => void;
}) {
  const w = useWizardText();
  return (
    <div>
      <p className="text-sm font-medium text-slate-700 mb-1.5">{w(label)}</p>
      <div className="rounded-md border border-slate-200 bg-white px-3 py-2 text-sm">
        <span className="font-semibold text-slate-900">{formatUsd(Math.round(amount * 100))}</span>{" "}
        <span className="text-slate-500">
          {w("from ")}{count} {count === 1 ? w("transaction") : w("transactions")} {w(" in your statement")}</span>
      </div>
      <button
        type="button"
        onClick={onEdit}
        className="mt-1 text-xs text-accent hover:underline"
      >
        {w("Edit transactions")}</button>
    </div>
  );
}

function UploadDropzone({
  onFiles,
  uploading,
  disabled,
  uploadedCount,
  limit,
}: {
  onFiles: (files: File[]) => void;
  uploading: boolean;
  disabled: boolean;
  uploadedCount: number;
  limit: number;
}) {
  const w = useWizardText();
  const [hover, setHover] = useState(false);
  const atLimit = uploadedCount >= limit;
  return (
    <label
      onDragOver={(e) => {
        if (atLimit || disabled) return;
        e.preventDefault();
        setHover(true);
      }}
      onDragLeave={() => setHover(false)}
      onDrop={(e) => {
        e.preventDefault();
        setHover(false);
        if (atLimit || disabled) return;
        const files = Array.from(e.dataTransfer.files);
        if (files.length > 0) onFiles(files);
      }}
      className={`block border border-dashed rounded-md p-6 text-center cursor-pointer transition-colors ${
        hover ? "border-accent bg-accent-50" : "border-slate-300 bg-slate-50"
      } ${disabled || atLimit ? "opacity-60 cursor-not-allowed" : ""}`}
    >
      <input
        type="file"
        accept=".csv,text/csv,.xlsx,.xls,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,application/vnd.ms-excel"
        multiple
        className="sr-only"
        disabled={disabled || atLimit}
        onChange={(e) => {
          const files = Array.from(e.target.files ?? []);
          if (files.length > 0) onFiles(files);
          e.target.value = ""; // allow re-selecting the same files later
        }}
      />
      <div className="flex flex-col items-center gap-2 text-sm">
        {uploading ? (
          <>
            <FileText className="h-6 w-6 text-accent animate-pulse" />
            <span className="text-slate-600">{w("Parsing…")}</span>
          </>
        ) : atLimit ? (
          <>
            <FileText className="h-6 w-6 text-slate-400" />
            <span className="text-slate-700 font-medium">
              {w("Limit reached — ")}{uploadedCount} / {limit} {w(" files uploaded")}</span>
            <span className="text-xs text-slate-500">
              {w("Remove an existing file to upload another.")}</span>
          </>
        ) : (
          <>
            <Upload className="h-6 w-6 text-slate-400" />
            <span className="text-slate-700 font-medium">
              {w("Drop your bank statements here or click to browse (optional)")}</span>
            <span className="text-xs text-slate-500">
              {w("CSV or Excel (.xlsx, .xls) · Mercury · Wise · Relay · Brex · or generic · up to")}{" "}
              {limit - uploadedCount} {w(" {count, plural, one {more file} other {more files}}", { count: limit - uploadedCount })}
            </span>
          </>
        )}
      </div>
    </label>
  );
}

function UploadedFilesList({
  files,
  onRemove,
}: {
  files: { id: string; name: string; type: "csv" | "excel"; addedTxCount: number }[];
  onRemove: (id: string) => void;
}) {
  const w = useWizardText();
  return (
    <ul className="mt-3 border border-slate-200 rounded-md divide-y divide-slate-100 bg-white">
      {files.map((f) => (
        <li
          key={f.id}
          className="flex items-center justify-between gap-3 px-3 py-2 text-xs"
        >
          <div className="flex items-center gap-2 min-w-0 flex-1">
            <span
              className={`flex-none rounded px-1.5 py-0.5 text-[10px] font-semibold uppercase ${
                f.type === "excel"
                  ? "bg-emerald-100 text-emerald-700"
                  : "bg-accent-100 text-accent"
              }`}
            >
              {f.type}
            </span>
            <span className="text-slate-700 truncate">{f.name}</span>
          </div>
          <span className="flex-none text-slate-500">
            {f.addedTxCount} {f.addedTxCount === 1 ? w("transaction") : w("transactions")}
          </span>
          <button
            type="button"
            onClick={() => onRemove(f.id)}
            className="flex-none text-slate-400 hover:text-red-600 rounded p-1 -mr-1"
            aria-label={w("Remove {v0}", { v0: f.name })}
            title={w("Remove this file and its transactions")}
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </li>
      ))}
    </ul>
  );
}

// Pill row showing how many transactions landed in each category. The Unknown
// pill turns amber and offers a one-click bulk-reclassify into Contribution or
// Distribution — the most common manual fix when the auto-categorizer can't
// match opaque counterparty codes.
function CategorySummary({
  transactions,
  onBulkReclassify,
}: {
  transactions: WizardTransaction[];
  onBulkReclassify: (from: WizardCategory, to: WizardCategory) => void;
}) {
  const w = useWizardText();
  const counts = transactions.reduce(
    (acc, t) => {
      acc[t.category] = (acc[t.category] ?? 0) + 1;
      return acc;
    },
    {} as Record<WizardCategory, number>,
  );

  const unknownCount = counts.unknown ?? 0;

  const pillTone: Record<WizardCategory, string> = {
    contribution: "bg-accent-50 text-accent border-accent/20",
    distribution: "bg-accent-50 text-accent border-accent/20",
    loan_from_owner: "bg-accent-50 text-accent border-accent/20",
    loan_from_owner_opening: "bg-accent-50 text-accent border-accent/20",
    loan_from_owner_repaid: "bg-accent-50 text-accent border-accent/20",
    loan_to_owner: "bg-accent-50 text-accent border-accent/20",
    loan_to_owner_opening: "bg-accent-50 text-accent border-accent/20",
    loan_to_owner_repaid: "bg-accent-50 text-accent border-accent/20",
    other: "bg-accent-50 text-accent border-accent/20",
    revenue: "bg-emerald-50 text-emerald-700 border-emerald-200",
    vendor_expense: "bg-slate-100 text-slate-700 border-slate-200",
    card_reimbursement: "bg-slate-100 text-slate-700 border-slate-200",
    internal_transfer: "bg-slate-100 text-slate-700 border-slate-200",
    unknown: "bg-amber-100 text-amber-800 border-amber-300",
  };

  // Order: reportable first, then non-reportable, then unknown last.
  const order: WizardCategory[] = [
    "contribution",
    "distribution",
    ...LOAN_CATEGORIES,
    "other",
    "revenue",
    "vendor_expense",
    "card_reimbursement",
    "internal_transfer",
    "unknown",
  ];

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap gap-2">
        {order
          .filter((cat) => counts[cat] > 0)
          .map((cat) => (
            <span
              key={cat}
              className={`inline-flex items-center gap-1.5 text-xs font-medium rounded-full border px-2.5 py-1 ${pillTone[cat]}`}
            >
              {w(CATEGORY_LABELS[cat])}
              <span className="font-normal opacity-70">{counts[cat]}</span>
            </span>
          ))}
      </div>

      {unknownCount > 0 && (
        <div className="rounded-md border border-amber-200 bg-amber-50 p-3">
          <div className="flex items-start gap-2">
            <AlertTriangle className="flex-none h-4 w-4 text-amber-600 mt-0.5" />
            <div className="flex-1 text-xs text-amber-900">
              <p className="font-medium">
                {unknownCount} {unknownCount === 1 ? w("row") : w("rows")} {w(" not auto-categorized")}</p>
              <p className="mt-0.5 text-amber-800">
                {w("We couldn't tell from the bank description who these counterparties are. Pick a category for each row in the table below — they don't count toward your Form 5472 totals until you do.")}</p>
              <div className="mt-2 flex flex-wrap items-center gap-2">
                <span className="text-amber-800 font-medium">{w("Bulk actions:")}</span>
                <button
                  type="button"
                  onClick={() => onBulkReclassify("unknown", "contribution")}
                  className="inline-flex items-center gap-1 rounded border border-amber-300 bg-white text-amber-900 hover:bg-amber-100 px-2 py-1 transition-colors"
                >
                  <ArrowUp className="h-3 w-3" />
                  {w("Mark all as Contribution")}</button>
                <button
                  type="button"
                  onClick={() => onBulkReclassify("unknown", "distribution")}
                  className="inline-flex items-center gap-1 rounded border border-amber-300 bg-white text-amber-900 hover:bg-amber-100 px-2 py-1 transition-colors"
                >
                  <ArrowDown className="h-3 w-3" />
                  {w("Mark all as Distribution")}</button>
                <button
                  type="button"
                  onClick={() => onBulkReclassify("unknown", "revenue")}
                  className="inline-flex items-center gap-1 rounded border border-amber-300 bg-white text-amber-900 hover:bg-amber-100 px-2 py-1 transition-colors"
                >
                  {w("Mark all as Revenue")}</button>
                <button
                  type="button"
                  onClick={() => onBulkReclassify("unknown", "vendor_expense")}
                  className="inline-flex items-center gap-1 rounded border border-amber-300 bg-white text-amber-900 hover:bg-amber-100 px-2 py-1 transition-colors"
                >
                  {w("Mark all as Vendor expense")}</button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
