import { describe, expect, it } from "vitest";
import { filingCompletionIssues } from "@/lib/completeness";
import { toPartVRow } from "@/lib/partV";
import { selectForm5472Template } from "./fieldMaps";
import { generatePackage } from "./generatePackage";
import { filingToPackageInput } from "./packageInput";
import { runPreflight } from "./preflight";
import { readPrintedFields, validatePackage } from "./validatePackage";
import { F1, finalisedAt } from "./__fixtures__/filings";

// Form 5472 Part IV loans (generator 2.6.0, outstanding balance method).
// Synthetic data only.
const PDF_TIMEOUT = 60_000;
const row = (category: string, amountInput: string, date = "", description = category) => ({ category, amountInput, date, description });
const ALL_ZERO = { contributions: true, distributions: true, loansFromOwner: true, loansToOwner: true, ownerPaidCosts: true };

type YearRows = { rows?: unknown[]; patch?: Record<string, unknown> };
async function build(years: Record<number, YearRows>, filing: Record<string, unknown> = {}) {
  const taxYears = Object.keys(years).map(Number);
  const input = filingToPackageInput({
    ...F1,
    llcDateIncorporated: new Date("2020-01-01T00:00:00.000Z"),
    taxYears,
    yearData: taxYears.map((taxYear) => ({
      ...F1.yearData[0], taxYear, contributions: 0, distributions: 0, zeroConfirmations: {},
      rcsAdminNarrative: "I did not know that the LLC had to file this form.", rcsNoIrsNoticeConfirmed: true,
      reportableTransactions: years[taxYear].rows ?? [], ...years[taxYear].patch,
    })),
    ...filing,
  } as never);
  const pkg = await generatePackage(input, finalisedAt);
  return { pkg, preflight: await runPreflight(pkg.record, pkg.bytes) };
}
type Built = Awaited<ReturnType<typeof build>>;

// What the PDF bytes show, not what the record says: [17a, 17b, 22, 31a, 31b, 36, 1f, 1h].
async function printed({ pkg }: Built, taxYear: number) {
  const m = selectForm5472Template(taxYear).fieldMap;
  const names = [
    m.line17a_borrowedBeginning, m.line17b_borrowedEnding, m.line22_totalReceived,
    m.line31a_loanedBeginning, m.line31b_loanedEnding, m.line36_totalPaid,
    m["1f_totalPaymentsThisForm"], m["1h_totalPaymentsAllForms"],
  ];
  const fields = await readPrintedFields(pkg.bytes, pkg.record, taxYear, { form5472: names });
  return names.map((name) => fields[name]?.text.trim() ?? "");
}
const statement = ({ pkg }: Built, taxYear: number) =>
  pkg.record.authoredDocuments.find((d) => d.kind === "partVStatement" && d.taxYear === taxYear)!.lines.join(" ");
const messages = ({ preflight }: Built, id: string) =>
  [...preflight.failures, ...preflight.warnings].filter((issue) => issue.id === id).map((issue) => issue.message);

describe("Part IV loans", () => {
  it("formation year: opens at 0 without being asked, lines 17/22 and 1f carry the ending balance", async () => {
    const built = await build(
      { 2025: { rows: [row("loan_from_owner", "2000", "2025-05-01", "Loan to the LLC"), row("loan_from_owner_repaid", "0")] } },
      { llcDateIncorporated: new Date("2025-02-03T00:00:00.000Z") },
    );
    expect(await printed(built, 2025)).toEqual(["0", "2000", "2000", "", "", "0", "2000", "2000"]);
    expect(built.preflight.failures).toEqual([]);
    expect(built.pkg.record.taxYears[0].partVRows).toEqual([]);
    expect(built.pkg.record.taxYears[0].partVTotalCents).toBe(0);
    expect(statement(built, 2025)).toContain("Part IV Loan Detail (not included in the Part V total)");
    expect(statement(built, 2025)).not.toContain("Total Part V reportable transactions");
    expect(statement(built, 2025)).toContain("Form 5472 lines 1f and 1h include $2,000 from Part IV");
  }, PDF_TIMEOUT);

  it("two packaged years: the second opens at the first one's ending balance, with no new lending and a \"No\" answer", async () => {
    const built = await build({
      2024: { rows: [row("loan_from_owner_opening", "1000"), row("loan_from_owner", "5000", "2024-03-01"), row("loan_from_owner_repaid", "1500", "2024-09-01")] },
      2025: { patch: { zeroConfirmations: ALL_ZERO } },
    });
    expect((await printed(built, 2024)).slice(0, 3)).toEqual(["1000", "4500", "4500"]);
    expect(await printed(built, 2025)).toEqual(["4500", "4500", "4500", "", "", "0", "4500", "4500"]);
    expect(messages(built, "A55")).toEqual([]);
    expect(messages(built, "A56")).toEqual([]);
    expect(messages(built, "A41")).toEqual([]);
  }, PDF_TIMEOUT);

  it("a balance outstanding from an earlier, unpackaged year is reported in a year with no new lending", async () => {
    const built = await build({ 2025: { rows: [row("loan_from_owner_opening", "3000.60"), row("loan_from_owner_repaid", "0")] } });
    expect(await printed(built, 2025)).toEqual(["3001", "3001", "3001", "", "", "0", "3001", "3001"]);
    expect(built.preflight.failures).toEqual([]);
  }, PDF_TIMEOUT);

  it("a loan repaid in full within the year prints 0 on the form and stays visible in the statement", async () => {
    const built = await build({ 2025: { rows: [
      row("loan_from_owner_opening", "0"), row("loan_from_owner", "2000", "2025-02-01", "Short loan"),
      row("loan_from_owner_repaid", "2000", "2025-11-30", "Loan returned"),
    ] } });
    expect(await printed(built, 2025)).toEqual(["0", "0", "0", "", "", "0", "0", "0"]);
    expect(statement(built, 2025)).toContain("02/01/2025 Short loan $2,000.00");
    expect(statement(built, 2025)).toContain("11/30/2025 Repayment: Loan returned -$2,000.00");
    expect(built.preflight.failures).toEqual([]);
  }, PDF_TIMEOUT);

  it("LLC-to-owner loan with contributions and Part VI: each amount is counted once", async () => {
    const built = await build({ 2025: {
      rows: [
        row("contribution", "1000", "2025-01-10", "Owner capital"), row("distribution", "250", "2025-06-30", "Owner draw"),
        row("loan_from_owner_opening", "400"), row("loan_from_owner_repaid", "400", "2025-04-01"),
        row("loan_to_owner_opening", "0"), row("loan_to_owner", "3000", "2025-03-01", "Advance to me"), row("loan_to_owner_repaid", "1200", "2025-10-01"),
      ],
      patch: { nonCashTransfers: [{ date: "2025-04-01", direction: "in", description: "Laptop", fairMarketValueCents: 800_00, valuationMethod: "Purchase invoice", alsoInPartV: false }] },
    } });
    // 1f = 22 (0) + 36 (1,800) + Part V (1,250) + Part VI (800).
    expect(await printed(built, 2025)).toEqual(["400", "0", "0", "0", "1800", "1800", "3850", "3850"]);
    expect(statement(built, 2025)).toContain("Total Part V reportable transactions, tax year 2025 $1,250.00");
    expect(built.preflight.failures).toEqual([]);
  }, PDF_TIMEOUT);

  it("never guesses: an unconfirmed opening balance or repayment prints MISSING and fails A55 for staff", async () => {
    const built = await build({ 2025: { rows: [row("loan_from_owner", "2000", "2025-05-01")] } });
    const a55 = messages(built, "A55");
    expect(a55).toHaveLength(2);
    expect(a55[0]).toContain('confirm the balance of the owner\'s loan to the LLC at the start of 2025, then add a "Loan from owner: opening balance" line');
    expect(a55[1]).toContain('the LLC repaid the owner in 2025, then add a "Loan from owner: repaid" line');
    expect(statement(built, 2025).match(/MISSING/g)).toHaveLength(2);
    // The customer is not held up: the same (non-blocking) intake notes as without the loan.
    const intake = (rows: unknown[]) => filingCompletionIssues(
      { ...F1 } as never, [{ ...F1.yearData[0], reportableTransactions: [row("contribution", "100", "2025-01-10"), ...rows] }] as never,
    );
    expect(intake([row("loan_from_owner", "2000", "2025-05-01")])).toEqual(intake([]));
    // The Part IV arithmetic still agrees, so A55 is the only finding.
    expect(built.preflight.failures.map(({ id }) => id)).toEqual(["A55", "A55"]);
  }, PDF_TIMEOUT);

  it("an unreadable opening balance is not a confirmation", async () => {
    const built = await build({ 2025: { rows: [row("loan_from_owner_opening", "about 3k"), row("loan_from_owner_repaid", "0")] } });
    expect(messages(built, "A55")).toEqual([expect.stringContaining("confirm the balance of the owner's loan")]);
    expect(statement(built, 2025)).toContain("(line 17a) MISSING");
  }, PDF_TIMEOUT);

  it("flags contradicting balances and overpayment", async () => {
    const built = await build({
      2024: { rows: [row("loan_from_owner_opening", "0"), row("loan_from_owner", "5000", "2024-03-01"), row("loan_from_owner_repaid", "0")] },
      2025: { rows: [row("loan_from_owner_opening", "4000"), row("loan_from_owner_repaid", "6000", "2025-05-05")] },
    });
    const a55 = messages(built, "A55").join("\n");
    expect(a55).toContain("is $4,000.00, but 2024 ends at $5,000.00");
    expect(a55).toContain("are $1,000.00 more than was owed");
    expect((await printed(built, 2025)).slice(0, 3)).toEqual(["5000", "0", "0"]);
  }, PDF_TIMEOUT);

  it("legacy rows: a wrong-way amount and a repayment kept as a distribution are pointed out, not reinterpreted", async () => {
    const built = await build({ 2025: { rows: [
      { category: "loan_from_owner", date: "2025-05-01", description: "Wire out", amountCents: -500_00 },
      { category: "distribution", date: "2025-06-01", description: "Loan repayment", amountCents: -100_00 },
      row("loan_from_owner_opening", "0"), row("loan_from_owner_repaid", "0"),
    ] } });
    expect(messages(built, "A55")).toEqual([expect.stringContaining('"Wire out" $500.00 has the opposite sign')]);
    expect(messages(built, "W49")).toEqual([expect.stringContaining('"Loan repayment"')]);
    expect((await printed(built, 2025)).slice(-2)).toEqual(["600", "600"]);
  }, PDF_TIMEOUT);

  it("a $0 loan answer is not a loan", async () => {
    const built = await build({ 2025: { rows: [row("contribution", "100", "2025-01-10"), row("loan_from_owner", "0")] } });
    expect(await printed(built, 2025)).toEqual(["", "", "0", "", "", "0", "100", "100"]);
    expect(built.preflight.failures).toEqual([]);
  }, PDF_TIMEOUT);

  it("the validator reads the PDF back: a form that disagrees with the statement fails A56 and A41", async () => {
    const rows = (lent: string) => ({ 2025: { rows: [row("loan_from_owner_opening", "0"), row("loan_from_owner", lent, "2025-05-01"), row("loan_from_owner_repaid", "0")] } });
    const good = await build(rows("2000"));
    // Same package layout, but this record's statement pages point at the form of another amount.
    const { PDFDocument } = await import("pdf-lib");
    const other = await PDFDocument.load((await build(rows("2500"))).pkg.bytes);
    const mixed = await PDFDocument.load(good.pkg.bytes);
    const page = good.pkg.record.pageOrder.find((p) => p.label === "Form 5472")!.startPage + 1;
    const [swapped] = await mixed.copyPages(other, [page - 1]);
    mixed.removePage(page - 1);
    mixed.insertPage(page - 1, swapped);
    const failures = (await validatePackage(await mixed.save(), good.pkg.record)).failures.map(({ id }) => id);
    expect(failures).toContain("A56");
    expect(failures).toContain("A41");
  }, PDF_TIMEOUT);

  it("stores repayments with the right sign", () => {
    expect(toPartVRow(row("loan_from_owner_repaid", "10")).amountCents).toBe(-1000);
    expect(toPartVRow(row("loan_to_owner_repaid", "10")).amountCents).toBe(1000);
  });
});
