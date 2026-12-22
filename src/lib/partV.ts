// Part V line items (P0-4, docs/reviews/2026-10-30-system-update-plan.md).
// Pure module: imported by the wizard (client), the filing PATCH route, the
// admin actions and the package generator. Three layers:
//   (a) customer capture is permissive: toPartVRow keeps what was typed and
//       never throws, so a save, an advance or a payment is never refused;
//   (b) generator input is sanitised: a row with no valid USD amount is kept
//       and flagged (amountMissing), never silently treated as a $0 payment;
//   (c) staff findings are strict: pre-flight A38 / W43 / W44 / W45.

import { unchangedYearField, yearTextTruncation } from "./yearJsonRows";

// The two loans Form 5472 Part IV asks about: line 17 (owner lent the LLC) and
// line 31 (LLC lent the owner).
export const LOAN_SIDES = ["loan_from_owner", "loan_to_owner"] as const;
export type LoanSide = (typeof LOAN_SIDES)[number];
// Loan rows. A bare side is money lent in the year; "_opening" is the balance at
// the start of the year and "_repaid" what was repaid in it. A $0 opening or
// repaid row means "confirmed none"; no row means "not confirmed" (A55).
export const LOAN_CATEGORIES = [
  "loan_from_owner", "loan_from_owner_opening", "loan_from_owner_repaid",
  "loan_to_owner", "loan_to_owner_opening", "loan_to_owner_repaid",
] as const;
export type LoanCategory = (typeof LOAN_CATEGORIES)[number];
// Every reportable row category. Loan rows are reported in Part IV, the rest in Part V.
export const PART_V_CATEGORIES = ["contribution", "distribution", ...LOAN_CATEGORIES, "other"] as const;
export const isLoanCategory = (category: string) => (LOAN_CATEGORIES as readonly string[]).includes(category);
export const isLoanBalanceCategory = (category: string) => isLoanCategory(category) && !(LOAN_SIDES as readonly string[]).includes(category);
// Staff's answer to Form 5472 lines 42a/42b for a year with a loan. Kept in the
// year's zeroConfirmations JSON; customers can neither send nor clear it.
export const LOAN_SAFE_HAVEN = ["in_range", "outside_range", "not_applicable"] as const;
export type LoanSafeHaven = (typeof LOAN_SAFE_HAVEN)[number];
export function loanSafeHavenOf(zeroConfirmations: unknown): LoanSafeHaven | undefined {
  const value = (zeroConfirmations as Record<string, unknown> | null | undefined)?.loanSafeHaven;
  return LOAN_SAFE_HAVEN.find((choice) => choice === value);
}
// The confirmations to store when someone saves the other keys.
export function keepLoanSafeHaven<T extends object | null>(next: T, stored: unknown) {
  const loanSafeHaven = loanSafeHavenOf(stored);
  return loanSafeHaven ? { ...next, loanSafeHaven } : next;
}

// Part V rows that may be the same money as a loan row: same direction, and one
// amount (or either side's total) equals the other.
// shortcut: exact cents only, add a tolerance if bank fees ever hide a real match.
export function possibleLoanDuplicates<T extends { category: string; amountCents: number | null }>(
  loanRows: Array<{ category: string; amountCents: number | null }>,
  partVRows: T[],
): T[] {
  const cents = (row: { amountCents: number | null }) => Math.abs(row.amountCents ?? 0);
  const total = (rows: Array<{ amountCents: number | null }>) => rows.reduce((sum, row) => sum + cents(row), 0);
  const found = new Set<T>();
  for (const category of LOAN_CATEGORIES) {
    if (category.endsWith("_opening")) continue;
    const loans = loanRows.filter((row) => row.category === category);
    const amounts = new Set([...loans.map(cents), total(loans)].filter((amount) => amount > 0));
    const sameWay = partVRows.filter((row) => row.category === (OUTFLOW.has(category) ? "distribution" : "contribution"));
    const matches = amounts.has(total(sameWay)) ? sameWay
      : [...sameWay, ...partVRows.filter((row) => row.category === "other")].filter((row) => amounts.has(cents(row)));
    matches.forEach((row) => found.add(row));
  }
  return partVRows.filter((row) => found.has(row));
}

export const PAID_VIA = ["OWNER_PAID_PERSONALLY", "TRANSFER", "OTHER"] as const;
export type PaidVia = (typeof PAID_VIA)[number];

const PART_V_TEXT_FIELDS = ["description", "counterparty"] as const;
type PartVTextField = (typeof PART_V_TEXT_FIELDS)[number];
const PART_V_TEXT_LIMITS: Record<PartVTextField, number> = { description: 2000, counterparty: 200 };

// One stored row (FilingYearData.reportableTransactions[i]). date/amountCents
// are the parsed values (""/null when they could not be read); the *Input
// fields are what the customer typed, kept for staff.
export type PartVRow = {
  id?: string;
  date: string;
  description: string;
  counterparty?: string;
  textTruncated?: true;
  textTruncatedFields?: PartVTextField[];
  amountCents: number | null;
  category: string;
  paidVia?: PaidVia;
  currency?: string;
  originalAmount?: number | null;
  dateInput?: string;
  amountInput?: string;
  amountInputTruncated?: true;
  originalAmountInput?: string;
  originalAmountInputTruncated?: true;
  rule?: string;
};

export const OUTFLOW: ReadonlySet<string> = new Set(["distribution", "loan_to_owner", "loan_from_owner_repaid"]);
export const MAX_USD_CENTS = 999_999_999_999_999; // Decimal(15,2)
export const MAX_AMOUNT_INPUT_LENGTH = 1_000;
export const ROW_AMOUNT_INPUT_LIMIT = 64;
export const LOAN_QUESTION_RULE = "Loan question";

function str(value: unknown, max: number): string {
  return typeof value === "string" ? value.trim().slice(0, max) : typeof value === "number" && Number.isFinite(value) ? String(value) : "";
}

export function clipRowAmountInput(raw: string, limit = ROW_AMOUNT_INPUT_LIMIT) {
  return {
    text: raw.slice(0, limit).replace(/[\uD800-\uDBFF]$/, "").replace(/\0/g, "\uFFFD"),
    truncated: raw.length > limit ? true as const : undefined,
  };
}

// Keep enough of an overflowing input for the server to detect the clipping.
export function rowAmountInputForSave(raw: string) {
  return raw.slice(0, ROW_AMOUNT_INPUT_LIMIT + 2).replace(/\0/g, "\uFFFD");
}

export function isIsoDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const d = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === value;
}

export function hasRepeatedLeadingZeros(input: string | undefined): boolean {
  return /^\$?0,?0/.test(input?.trim() ?? "");
}

// Match a complete USD amount before removing thousands separators.
export function parseDecimalAmount(input: unknown): number | null {
  if (typeof input === "number") return Number.isFinite(input) ? input : null;
  if (typeof input !== "string") return null;
  const value = input.trim();
  if (hasRepeatedLeadingZeros(value)) return null;
  if (!/^\$?(?:(?:\d+|\d{1,3}(?:,\d{3})+)(?:\.\d*)?|\.\d+)$/.test(value)) return null;
  const amount = Number(value.replace(/[$,]/g, ""));
  return Number.isFinite(amount) ? amount : null;
}

export function parseUsdCents(input: unknown, { nonnegative = false } = {}): number | null {
  const amount = parseDecimalAmount(input);
  if (amount === null || (nonnegative && amount < 0) || Math.abs(amount) > MAX_USD_CENTS / 100) return null;
  const cents = Math.round(Math.abs(amount) * 100);
  return Number.isSafeInteger(cents) && cents <= MAX_USD_CENTS ? Math.sign(amount) * cents : null;
}

export function hasInvalidLoanAmount(row: Pick<PartVRow, "rule" | "amountInput" | "amountInputTruncated">): boolean {
  return row.rule === LOAN_QUESTION_RULE && !!row.amountInput?.trim() &&
    (row.amountInputTruncated === true || parseUsdCents(row.amountInput, { nonnegative: true }) === null);
}

// "1.500" / "5,000" typed for an amount that parses under $100: probably a
// thousands separator read as a decimal point (customer warning, never blocking).
export function isAmbiguousDecimal(input: string | undefined): boolean {
  const s = (input ?? "").trim().replace(/^[$\s]+/, "");
  if (!/^\d{1,3}[.,]\d{3}$/.test(s)) return false;
  const n = parseDecimalAmount(s);
  return n !== null && Math.abs(n) < 100;
}

// Layer (a)/(b): any stored or posted row → a PartVRow. Never throws.
export function toPartVRow(item: unknown): PartVRow {
  if (!item || typeof item !== "object" || Array.isArray(item)) {
    return { date: "", description: "(unreadable row)", amountCents: null, category: "other" };
  }
  const r = item as Record<string, unknown>;
  const category = str(r.category, 40) || "other";
  const rawDate = str(r.date, 40);
  const dateInput = str(r.dateInput, 40) || (rawDate && !isIsoDate(rawDate) ? rawDate : "");
  const date = isIsoDate(rawDate) ? rawDate : isIsoDate(dateInput) ? dateInput : "";
  const rawAmountInput = typeof r.amountInput === "string" ? r.amountInput : str(r.amountInput, MAX_AMOUNT_INPUT_LENGTH);
  const { text: amountInput } = clipRowAmountInput(rawAmountInput, MAX_AMOUNT_INPUT_LENGTH);
  const amountInputTruncated = r.amountInputTruncated === true || rawAmountInput.length > MAX_AMOUNT_INPUT_LENGTH;
  const rule = str(r.rule, 80);
  const parsedCents = parseUsdCents(r.amountInput);
  let amountCents: number | null = null;
  if (!amountInputTruncated && (!amountInput.trim() || parsedCents !== null) && !hasInvalidLoanAmount({ rule, amountInput })) {
    if (typeof r.amountCents === "number") {
      const cents = Math.round(r.amountCents);
      if (Number.isSafeInteger(cents) && Math.abs(cents) <= MAX_USD_CENTS) amountCents = cents;
    } else if (r.amountCents !== null && parsedCents !== null) {
      amountCents = OUTFLOW.has(category) ? -Math.abs(parsedCents) : Math.abs(parsedCents);
    }
  }
  const originalAmountInput = typeof r.originalAmountInput === "string"
    ? clipRowAmountInput(r.originalAmountInput).text : str(r.originalAmountInput, ROW_AMOUNT_INPUT_LIMIT);
  const originalAmount = r.originalAmountInputTruncated === true || hasRepeatedLeadingZeros(originalAmountInput) ? null :
    typeof r.originalAmount === "number" && Number.isFinite(r.originalAmount)
      ? r.originalAmount
      : parseDecimalAmount(originalAmountInput);
  const currency = str(r.currency, 8).toUpperCase();
  const paidVia = (PAID_VIA as readonly string[]).includes(r.paidVia as string) ? (r.paidVia as PaidVia) : undefined;
  const counterparty = str(r.counterparty, PART_V_TEXT_LIMITS.counterparty);
  const textTruncation = yearTextTruncation(r, r, PART_V_TEXT_FIELDS);
  return {
    ...(typeof r.id === "string" && r.id ? { id: r.id } : {}),
    date,
    description: str(r.description, PART_V_TEXT_LIMITS.description),
    ...(counterparty ? { counterparty } : {}),
    ...(textTruncation.textTruncated ? textTruncation : {}),
    amountCents,
    category,
    ...(paidVia ? { paidVia } : {}),
    ...(currency ? { currency } : {}),
    ...(originalAmount !== null ? { originalAmount } : {}),
    ...(dateInput ? { dateInput } : {}),
    ...(amountInput ? { amountInput } : {}),
    ...(amountInputTruncated ? { amountInputTruncated: true } : {}),
    ...(originalAmountInput ? { originalAmountInput } : {}),
    ...(r.originalAmountInputTruncated === true ? { originalAmountInputTruncated: true } : {}),
    ...(rule ? { rule } : {}),
  };
}

export function clipPartVRowAmounts(
  row: Record<string, unknown> & { id: string },
  stored: Record<string, unknown> | undefined,
  { staff = false } = {},
) {
  const saved = { ...row };
  for (const field of ["amountInput", "originalAmountInput"] as const) {
    const flag = `${field}Truncated` as const;
    const raw = row[field];
    if (staff && stored && stored[field] === raw) {
      saved[flag] = stored[flag] === true ? true : undefined;
      continue;
    }
    const limit = !staff && field === "amountInput" && stored?.[field] === raw
      ? MAX_AMOUNT_INPUT_LENGTH : ROW_AMOUNT_INPUT_LIMIT;
    const clipped = typeof raw === "string" ? clipRowAmountInput(raw, limit) : undefined;
    const value = clipped ? clipped.text : raw;
    saved[field] = value;
    saved[flag] = clipped?.truncated ||
      (stored?.[flag] === true && unchangedYearField(stored, field, staff ? value : raw)) || undefined;
  }
  // Text stays raw for staff validation and is clipped by toPartVRow.
  const shortened = PART_V_TEXT_FIELDS.filter((field) => {
    const raw = row[field];
    return typeof raw === "string" && raw.trim().length > PART_V_TEXT_LIMITS[field];
  });
  return Object.assign(saved, yearTextTruncation(row, stored, PART_V_TEXT_FIELDS, shortened));
}

export function savePartVRow(row: Record<string, unknown> & { id: string }, stored: Record<string, unknown> | undefined): PartVRow {
  return toPartVRow(clipPartVRowAmounts(row, stored));
}

// Never drops a row: every captured row reaches storage, the generator and staff.
export function toPartVRows(value: unknown): PartVRow[] {
  return Array.isArray(value) ? value.map(toPartVRow) : [];
}

// Rule on a stored row that carries a bare year total kept by "Convert to line
// items"; the generator treats it as total-only (W44).
export const CONVERTED_TOTAL_RULE = "Year total kept at conversion";

// A row in a currency other than USD (or with an original amount typed).
export function isForeignCurrencyRow(row: { currency?: string; originalAmount?: number | null; originalAmountInput?: string }): boolean {
  return (!!row.currency && row.currency !== "USD") || row.originalAmount != null || !!row.originalAmountInput?.trim();
}

// The FX sentence for one row, or null. Only for a set 3-letter non-USD
// currency, a finite positive original amount and a USD amount, so NaN or
// Infinity can never reach the PDF. Rate = USD / original, 4 decimals.
export function fxSentence(row: {
  description: string;
  amountCents: number | null;
  amountMissing?: boolean;
  currency?: string;
  originalAmount?: number | null;
}): string | null {
  const currency = row.currency ?? "";
  const original = row.originalAmount;
  if (!/^[A-Z]{3}$/.test(currency) || currency === "USD") return null;
  if (typeof original !== "number" || !Number.isFinite(original) || original <= 0) return null;
  if (row.amountMissing || row.amountCents === null || row.amountCents === 0) return null;
  const usd = Math.abs(row.amountCents) / 100;
  const rate = usd / original;
  if (!Number.isFinite(rate) || rate <= 0) return null;
  const money = (n: number) => n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const what = row.description.trim() || "This payment";
  return `${what}: ${money(original)} ${currency} converted to $${money(usd)} at ${rate.toFixed(4)} USD per ${currency}.`;
}

// W45: a foreign-currency row whose currency or original amount is missing,
// zero or malformed (so no FX sentence prints).
export function hasFxProblem(row: Parameters<typeof fxSentence>[0] & { originalAmountInput?: string }): boolean {
  return isForeignCurrencyRow(row) && !row.amountMissing && row.amountCents !== null && fxSentence(row) === null;
}

// Customer-side warnings for one row (never blocking).
export function partVRowWarnings(row: PartVRow, taxYear: number, formationDate?: string | null): string[] {
  const out: string[] = [];
  if (row.date) {
    if (!row.date.startsWith(`${taxYear}-`)) out.push(`The date is outside ${taxYear}.`);
    else if (formationDate && isIsoDate(formationDate) && row.date < formationDate) out.push("The date is before the LLC was formed.");
  } else if (row.dateInput) {
    out.push("We could not read the date.");
  }
  if (row.amountCents === null) out.push("Enter the amount in US dollars.");
  if (isForeignCurrencyRow(row) && (!/^[A-Z]{3}$/.test(row.currency ?? "") || row.currency === "USD" || !(typeof row.originalAmount === "number" && row.originalAmount > 0))) {
    out.push("For a payment in another currency, enter the currency and the original amount.");
  }
  if (isAmbiguousDecimal(row.amountInput)) {
    out.push(`Check the amount "${row.amountInput}": it reads as under $100. If you meant thousands, type it without the separator.`);
  }
  return out;
}

// ── "Convert to line items" (admin, explicit only) ─────────────────────────
const LEGACY_COST_LABELS: Record<string, string> = {
  state_filing_fee: "State filing fee",
  registered_agent: "Registered agent fee",
  formation_or_ein_service: "Formation or EIN service fee",
  software_subscriptions: "Software or subscription costs",
  initial_bank_funding: "Initial bank funding",
};

// One legacy owner-paid cost as a Part V row (same amount and date; paid
// personally, except initial bank funding = transfer).
export function legacyCostToLineItem(cost: Record<string, unknown>): PartVRow {
  const category = String(cost.category ?? "other");
  const note = typeof cost.note === "string" ? cost.note.trim() : "";
  const cents = typeof cost.amountCents === "number" && Number.isFinite(cost.amountCents) ? Math.abs(Math.round(cost.amountCents)) : null;
  return {
    ...toPartVRow({ date: cost.date, description: LEGACY_COST_LABELS[category] ?? (note || "Cost"), category: "contribution" }),
    amountCents: cents,
    paidVia: category === "initial_bank_funding" ? "TRANSFER" : "OWNER_PAID_PERSONALLY",
    rule: "Converted from owner-paid costs",
  };
}

// The year's rows after conversion. A bare contribution total that had no
// contribution rows printed through the generator's fallback; converted rows
// are contribution rows and would switch that fallback off, so the total is
// kept as its own row (dated like the fallback) and the Part V total does not
// change. Never matched or netted by amount.
export function convertLegacyCosts(
  before: PartVRow[],
  contributionsTotal: number,
  costs: Array<Record<string, unknown>>,
  periodEndIso: string,
): PartVRow[] {
  const totalCents = Math.round((Number.isFinite(contributionsTotal) ? contributionsTotal : 0) * 100);
  const keepTotal: PartVRow[] =
    totalCents > 0 && !before.some((row) => row.category === "contribution")
      ? [{
          date: periodEndIso,
          description: "Capital contributions during the tax year (total)",
          amountCents: totalCents,
          category: "contribution",
          rule: CONVERTED_TOTAL_RULE,
        }]
      : [];
  return [...before, ...keepTotal, ...costs.map(legacyCostToLineItem)];
}
