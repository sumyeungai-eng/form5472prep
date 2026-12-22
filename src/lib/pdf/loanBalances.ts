import { LOAN_SIDES, OUTFLOW, type LoanSide } from "../partV";
import type { ReportableTx } from "./generatePackage";

// Form 5472 Part IV loans, outstanding balance method (Instructions for Form
// 5472, lines 17 and 31): line "a" is the balance at the start of the tax year,
// line "b" the balance at the end. ending = beginning + lent - repaid.
export type LoanBalance = {
  side: LoanSide;
  openingCents: number;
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
// can be (formation year opens at 0; a year opens at the previous packaged
// year's ending balance), otherwise taken from the opening/repaid rows.
export function loanBalances(years: LoanYear[], formationYear: number | null): Map<number, LoanBalance[]> {
  const out = new Map<number, LoanBalance[]>();
  const packaged = new Set(years.map((year) => year.taxYear));
  for (const { taxYear, rows, noMoneyMoved } of [...years].sort((a, b) => a.taxYear - b.taxYear)) {
    const loans: LoanBalance[] = [];
    for (const side of LOAN_SIDES) {
      const text = SIDE_TEXT[side];
      const real = (row: ReportableTx) => row.amountMissing === true || row.amountCents !== 0;
      const lent = rows.filter((row) => row.category === side && real(row));
      const openingRows = rows.filter((row) => row.category === `${side}_opening`);
      const repaidRows = rows.filter((row) => row.category === `${side}_repaid`);
      const previous = packaged.has(taxYear - 1)
        ? out.get(taxYear - 1)?.find((loan) => loan.side === side)?.closingCents ?? 0
        : null;
      const derived = taxYear === formationYear ? 0 : previous;
      const entered = sum(openingRows);
      const openingCents = derived ?? entered;
      const repaid = repaidRows.filter(real);
      if (!openingCents && !lent.length && !repaid.length && !openingRows.some(real)) continue;

      const issues: string[] = [];
      const openingConfirmed = derived !== null || (openingRows.length > 0 && !openingRows.some((row) => row.amountMissing));
      const repaidConfirmed = repaidRows.length > 0 || noMoneyMoved;
      if (!openingConfirmed) {
        issues.push(`confirm the balance of the ${text.name} at the start of ${taxYear}, then add a "${text.label}: opening balance" line (0 if none)`);
      } else if (derived !== null && openingRows.some((row) => !row.amountMissing) && entered !== derived) {
        issues.push(
          `the opening balance entered for the ${text.name} is ${usd(entered)}, but ` +
            (taxYear === formationYear ? "the LLC was formed this year, so it must be $0.00" : `${taxYear - 1} ends at ${usd(derived)}`) +
            ". Correct whichever year is wrong",
        );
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
      loans.push({ side, openingCents, closingCents: Math.max(0, closing), lent, repaid, openingConfirmed, repaidConfirmed, issues });
    }
    out.set(taxYear, loans);
  }
  return out;
}
