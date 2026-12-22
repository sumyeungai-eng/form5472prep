import { describe, expect, it } from "vitest";
import { filingCompletionIssues } from "@/lib/completeness";
import { toPartVRow } from "@/lib/partV";
import { form5472PartVIIQuestions, selectForm5472Template } from "./fieldMaps";
import { generatePackage } from "./generatePackage";
import { loanOpeningKnown } from "./loanBalances";
import { filingToPackageInput } from "./packageInput";
import { runPreflight } from "./preflight";
import { readPrintedFields, validatePackage } from "./validatePackage";
import { F1, finalisedAt } from "./__fixtures__/filings";

// Form 5472 Part IV loans (generator 2.6.0, outstanding balance method).
// Synthetic data only.
const PDF_TIMEOUT = 60_000;
const row = (category: string, amountInput: string, date = "", description = category) => ({ category, amountInput, date, description });
const ALL_ZERO = { contributions: true, distributions: true, loansFromOwner: true, loansToOwner: true, ownerPaidCosts: true };

const NOT_APPLICABLE = { loanSafeHaven: "not_applicable" };

type YearRows = { rows?: unknown[]; patch?: Record<string, unknown> };
async function build(years: Record<number, YearRows>, filing: Record<string, unknown> = {}) {
  const taxYears = Object.keys(years).map(Number);
  const input = filingToPackageInput({
    ...F1,
    llcDateIncorporated: new Date("2020-01-01T00:00:00.000Z"),
    taxYears,
    yearData: taxYears.map((taxYear) => ({
      ...F1.yearData[0], taxYear, contributions: 0, distributions: 0, zeroConfirmations: NOT_APPLICABLE,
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
      2025: { patch: { zeroConfirmations: { ...ALL_ZERO, ...NOT_APPLICABLE } } },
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

  it("review case 1: the same money as a repayment and an imported distribution blocks release and names the rows", async () => {
    const typed = [row("loan_from_owner_opening", "5000"), { ...row("loan_from_owner_repaid", "2000", "", "Total repaid during the year"), rule: "Loan question" }];
    const imported = await build({ 2025: { rows: [...typed, row("distribution", "2000", "2025-06-01", "Transfer to owner")] } });
    // Both figures stay: nothing is removed automatically.
    expect((await printed(imported, 2025)).slice(0, 2)).toEqual(["5000", "3000"]);
    expect(imported.pkg.record.taxYears[0].partVTotalCents).toBe(2000_00);
    expect(messages(imported, "A57")).toEqual([expect.stringMatching(/Part V has .*"Transfer to owner".* \$2,000\.00.*"Total repaid during the year".* \$2,000\.00/)]);
    // The customer recategorises the bank row: it is subtracted next to the typed total.
    const recategorised = await build({ 2025: { rows: [...typed, row("loan_from_owner_repaid", "2000", "2025-06-01", "Transfer to owner")] } });
    expect((await printed(recategorised, 2025)).slice(0, 2)).toEqual(["5000", "1000"]);
    expect(messages(recategorised, "A57")).toEqual([expect.stringMatching(/total is entered beside itemised rows.*"Total repaid during the year".*"Transfer to owner"/)]);
    // Repaid in instalments among ordinary draws: no equal amount, so staff get a warning.
    const instalments = await build({ 2025: { rows: [...typed, row("distribution", "1200", "2025-03-01"), row("distribution", "800", "2025-06-01"), row("distribution", "500", "2025-07-01")] } });
    expect(messages(instalments, "A57")).toEqual([]);
    expect(messages(instalments, "W50")).toEqual([expect.stringMatching(/"Total repaid during the year".*\$1,200\.00.*\$800\.00.*\$500\.00/)]);
    // Different amounts, and itemised rows only, are fine.
    const separate = await build({ 2025: { rows: [
      row("loan_from_owner_opening", "3000"), row("loan_from_owner_opening", "2000", "", "Second loan"), row("loan_from_owner_repaid", "1500", "2025-03-01"), row("loan_from_owner_repaid", "500", "2025-06-01"),
      row("distribution", "700", "2025-06-01"), row("contribution", "2000", "2025-07-01"),
    ] } });
    expect(messages(separate, "A57")).toEqual([]);
    expect(messages(separate, "W50")).toEqual([]);
  }, PDF_TIMEOUT);

  it("review case 2: an unanswered earlier year is not a zero balance", async () => {
    const built = await build({
      2024: { patch: { zeroConfirmations: {} } },
      2025: { rows: [row("loan_from_owner", "1000", "2025-05-01"), row("loan_from_owner_repaid", "0")] },
    });
    expect(messages(built, "A55")).toEqual([expect.stringContaining("confirm the balance of the owner's loan to the LLC at the start of 2025")]);
    expect(statement(built, 2025)).toContain("(line 17a) MISSING");
    // An earlier loan that 2024 does not mention is a contradiction, not a silent jump.
    const jump = await build({ 2024: {}, 2025: { rows: [row("loan_from_owner_opening", "3000"), row("loan_from_owner_repaid", "0")] } });
    expect(messages(jump, "A55")).toEqual([expect.stringContaining("but 2024 reports no such loan")]);
  }, PDF_TIMEOUT);

  it("review case 2: which years count as known", () => {
    const year = (taxYear: number, ...rows: ReturnType<typeof row>[]) =>
      ({ taxYear, noMoneyMoved: false, rows: rows.map((r) => toPartVRow(r)).map((r) => ({ ...r, amountCents: r.amountCents ?? 0 })) });
    const known = (years: ReturnType<typeof year>[], formed: number, taxYear = 2025) => loanOpeningKnown(years, formed, taxYear, "loan_from_owner");
    expect(known([year(2024), year(2025)], 2020)).toBe(false);
    expect(known([year(2024), year(2025)], 2024)).toBe(true);
    expect(known([year(2025)], 2025)).toBe(true);
    // Only the immediately preceding year counts.
    expect(known([year(2023), year(2025)], 2023)).toBe(false);
    expect(known([year(2024, row("loan_from_owner_opening", "0")), year(2025)], 2020)).toBe(true);
    // A loan whose repayments nobody confirmed does not settle the next year.
    expect(known([year(2024, row("loan_from_owner", "500", "2024-02-01")), year(2025)], 2024)).toBe(false);
  });

  it("review case 3: lines 42a and 42b print staff's recorded choice, and block until there is one", async () => {
    const answers = async (loanSafeHaven: string | undefined, taxYear = 2025, rows: unknown[] = [row("loan_from_owner_opening", "1000"), row("loan_from_owner_repaid", "0")]) => {
      const built = await build({ [taxYear]: { rows, patch: { zeroConfirmations: { loanSafeHaven } } } });
      const names = form5472PartVIIQuestions(selectForm5472Template(taxYear).fieldMap).required.filter(([line]) => line.startsWith("42")).flatMap(([, yes, no]) => [yes, no]);
      const fields = await readPrintedFields(built.pkg.bytes, built.pkg.record, taxYear, { form5472: names });
      return { built, checked: names.map((name) => fields[name]?.checked === true) };
    };
    for (const taxYear of [2025, 2026]) {
      for (const [choice, checked] of [
        ["in_range", [true, false, false, true]], ["outside_range", [false, true, true, false]], ["not_applicable", [false, true, false, true]],
      ] as const) {
        const result = await answers(choice, taxYear);
        expect(result.checked, `${taxYear} ${choice}`).toEqual(checked);
        for (const id of ["A04", "A43", "A58"]) expect(messages(result.built, id)).toEqual([]);
      }
    }
    const unanswered = await answers(undefined);
    expect(unanswered.checked).toEqual([false, false, false, false]);
    expect(messages(unanswered.built, "A58")).toEqual([expect.stringContaining("within the relevant safe-haven range (100% to 130% of the Applicable Federal Rate (AFR) for the relevant term)")]);
    expect([...messages(unanswered.built, "A04"), ...messages(unanswered.built, "A43")]).toEqual([]);
    // No loan: both No as before, whatever was recorded.
    const noLoan = await answers("outside_range", 2025, [row("contribution", "100", "2025-01-10")]);
    expect(noLoan.checked).toEqual([false, true, false, true]);
    expect(messages(noLoan.built, "A58")).toEqual([]);
  }, 4 * PDF_TIMEOUT);

  it("review case 4: a converted opening balance shows its rate and triggers W45 when that is missing", async () => {
    const opening = (extra: Record<string, unknown>) => ({ 2025: { rows: [{ ...row("loan_from_owner_opening", "1100"), currency: "EUR", ...extra }, row("loan_from_owner_repaid", "0")] } });
    const good = await build(opening({ originalAmount: 1000, originalAmountInput: "1000" }));
    expect(statement(good, 2025)).toMatch(/1,000\.00 EUR|EUR 1,000\.00/);
    expect(messages(good, "W45")).toEqual([]);
    expect(messages(await build(opening({})), "W45")).toHaveLength(1);
  }, PDF_TIMEOUT);

  it("stores repayments with the right sign", () => {
    expect(toPartVRow(row("loan_from_owner_repaid", "10")).amountCents).toBe(-1000);
    expect(toPartVRow(row("loan_to_owner_repaid", "10")).amountCents).toBe(1000);
  });
});
