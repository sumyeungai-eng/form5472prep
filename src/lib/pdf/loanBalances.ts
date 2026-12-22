import { LOAN_SIDES, OUTFLOW, type LoanSide } from "../partV";
import type { ReportableTx } from "./generatePackage";

// Form 5472 Part IV loans, outstanding balance method (Instructions for Form
// 5472, lines 17 and 31): line "a" is the balance at the start of the tax year,
// line "b" the balance at the end. ending = beginning + lent - repaid.
export type LoanBalance = {
  side: LoanSide;
  openingCents: number;
  opening: ReportableTx[]; // The entered opening rows, if any.
  closingCents: number;
  lent: ReportableTx[];
  repaid: ReportableTx[];
  // False when nobody confirmed the figure: counted as 0, printed "MISSING", fails A55.
  openingConfirmed: boolean;
  repaidConfirmed: boolean;
  // What staff must confirm or correct before release (A55).
  issues: string[];
};

export type LoanYear = { taxYear: number; rows: ReportableTx[]; noMoneyMoved: boolean };

const SIDE_TEXT: Record<LoanSide, { name: string; repaidBy: string; label: string; otherWay: string }> = {
  loan_from_owner: { name: "owner's loan to the LLC", repaidBy: "the LLC repaid the owner", label: "Loan from owner", otherWay: "Loan to owner" },
  loan_to_owner: { name: "LLC's loan to the owner", repaidBy: "the owner repaid the LLC", label: "Loan to owner", otherWay: "Loan from owner" },
};
const sum = (rows: ReportableTx[]) => rows.reduce((total, row) => total + Math.abs(row.amountCents), 0);
const usd = (cents: number) => `$${(cents / 100).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

// Balances of every loan that exists in each packaged year. Derived where it
// can be (formation year opens at 0; a year opens at the ending balance of the
// year before when that year is packaged and its figures are confirmed),
// otherwise taken from the opening/repaid rows.
export function loanBalances(years: LoanYear[], formationYear: number | null): Map<number, LoanBalance[]> {
  const out = new Map<number, LoanBalance[]>();
  const packaged = new Set(years.map((year) => year.taxYear));
  // Confirmed ending balances by "year-side". An unanswered year is not a 0.
  const confirmedClosing = new Map<string, number>();
  for (const { taxYear, rows, noMoneyMoved } of [...years].sort((a, b) => a.taxYear - b.taxYear)) {
    const loans: LoanBalance[] = [];
    for (const side of LOAN_SIDES) {
      const text = SIDE_TEXT[side];
      const real = (row: ReportableTx) => row.amountMissing === true || row.amountCents !== 0;
      const lent = rows.filter((row) => row.category === side && real(row));
      const openingRows = rows.filter((row) => row.category === `${side}_opening`);
      const repaidRows = rows.filter((row) => row.category === `${side}_repaid`);
      const previousLoan = out.get(taxYear - 1)?.find((loan) => loan.side === side);
      const derived = taxYear === formationYear ? 0 : confirmedClosing.get(`${taxYear - 1}-${side}`) ?? null;
      const entered = sum(openingRows);
      const openingCents = derived ?? entered;
      const repaid = repaidRows.filter(real);
      const openingConfirmed = derived !== null || (openingRows.length > 0 && !openingRows.some((row) => row.amountMissing));
      if (!openingCents && !lent.length && !repaid.length && !openingRows.some(real) && !previousLoan?.closingCents) {
        // An empty year only counts as 0 when somebody said so (or it is the first year).
        if (taxYear === formationYear || (openingConfirmed && (openingRows.length > 0 || noMoneyMoved))) {
          confirmedClosing.set(`${taxYear}-${side}`, 0);
        }
        continue;
      }

      const issues: string[] = [];
      const repaidConfirmed = repaidRows.length > 0 || noMoneyMoved;
      if (!openingConfirmed && previousLoan) {
        issues.push(`confirm the ${taxYear - 1} figures of the ${text.name} first: ${taxYear} opens at the ${taxYear - 1} ending balance`);
      } else if (!openingConfirmed) {
        issues.push(`confirm the balance of the ${text.name} at the start of ${taxYear}, then add a "${text.label}: opening balance" line (0 if none)`);
      } else if (derived !== null && openingRows.some((row) => !row.amountMissing) && entered !== derived) {
        issues.push(
          `the opening balance entered for the ${text.name} is ${usd(entered)}, but ` +
            (taxYear === formationYear ? "the LLC was formed this year, so it must be $0.00" : `${taxYear - 1} ends at ${usd(derived)}`) +
            ". Correct whichever year is wrong",
        );
      }
      if (derived === null && entered > 0 && packaged.has(taxYear - 1) && !previousLoan) {
        issues.push(`the ${text.name} opens ${taxYear} at ${usd(entered)}, but ${taxYear - 1} reports no such loan. Add its figures to ${taxYear - 1} too`);
      }
      if (!repaidConfirmed) {
        issues.push(
          `confirm how much of the ${text.name} ${text.repaidBy} in ${taxYear}, then add a "${text.label}: repaid" line (0 if none). ` +
            `Check that no repayment was entered as "${text.otherWay}", a contribution or a distribution`,
        );
      }
      const wrongWay = [...openingRows, ...lent, ...repaid].filter((row) => OUTFLOW.has(row.category) ? row.amountCents > 0 : row.amountCents < 0);
      if (wrongWay.length > 0) {
        issues.push(
          `${wrongWay.map((row) => `"${row.description.trim() || "(no description)"}" ${usd(Math.abs(row.amountCents))}`).join(", ")} ` +
            `has the opposite sign to its "${text.label}" category. If it is something else (such as a repayment), change its category; if not, retype its amount`,
        );
      }
      const closing = openingCents + sum(lent) - sum(repaid);
      if (closing < 0) issues.push(`repayments of the ${text.name} are ${usd(-closing)} more than was owed. Correct the opening balance, the amount lent or the amount repaid`);
      if (openingConfirmed && repaidConfirmed && ![...lent, ...repaid].some((row) => row.amountMissing)) {
        confirmedClosing.set(`${taxYear}-${side}`, Math.max(0, closing));
      }
      loans.push({ side, openingCents, opening: openingRows.filter(real), closingCents: Math.max(0, closing), lent, repaid, openingConfirmed, repaidConfirmed, issues });
    }
    out.set(taxYear, loans);
  }
  return out;
}

// Whether the generator already knows this year's opening balance. Asks
// loanBalances itself (a probe loan with no opening row), so the wizard and the
// generator cannot disagree about when the customer has to be asked.
export function loanOpeningKnown(years: LoanYear[], formationYear: number | null, taxYear: number, side: LoanSide): boolean {
  const probe: ReportableTx = { date: "", description: "", amountCents: 1, category: side };
  return !!loanBalances(years.map((year) => (year.taxYear === taxYear ? { ...year, rows: [probe] } : year)), formationYear)
    .get(taxYear)?.find((loan) => loan.side === side)?.openingConfirmed;
}
