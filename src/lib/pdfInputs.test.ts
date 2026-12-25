import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { filingCompletionIssues, type CompletionInput } from "./completeness";
import { PDF_TEXT_MESSAGE } from "./pdfText";

const fake = vi.hoisted(() => ({
  getOwnedFiling: vi.fn(), bindFilingToEmail: vi.fn(), update: vi.fn(),
  upsert: vi.fn(), transaction: vi.fn(), count: vi.fn(), create: vi.fn(),
  put: vi.fn(), parse: vi.fn(), findUnique: vi.fn(), stripeCreate: vi.fn(),
}));
vi.mock("next/headers", () => ({ cookies: () => ({ get: () => undefined }) }));
vi.mock("@/lib/partner/auth", () => ({ getCurrentPartner: async () => null }));
// Partial mock: the route serialises through the real toClientFiling.
vi.mock("@/lib/session", async (orig) => ({
  ...(await orig<typeof import("@/lib/session")>()),
  getOwnedFiling: fake.getOwnedFiling,
  getSessionId: () => "session_1",
  bindFilingToEmail: fake.bindFilingToEmail,
}));
vi.mock("@/lib/prisma", () => ({ prisma: {
  filing: { update: fake.update, updateMany: async () => ({ count: 1 }), findUnique: fake.findUnique },
  filingYearData: { upsert: fake.upsert },
  bankStatement: { count: fake.count, create: fake.create },
  $transaction: fake.transaction,
} }));
vi.mock("@/lib/storage", () => ({ put: fake.put, makeKey: (key: string) => key, putPdf: vi.fn() }));
vi.mock("@/lib/bank/parsers", () => ({ parseBankCsv: fake.parse, parseBankExcel: fake.parse }));
vi.mock("@/lib/stripe", () => ({ stripe: () => ({ checkout: { sessions: { create: fake.stripeCreate } } }) }));
vi.mock("@/lib/env", () => ({ env: { appUrl: "https://example.test", adminEmail: "admin@example.test" } }));
vi.mock("@/lib/pdf/generatePackage", () => ({ generatePackage: vi.fn() }));
vi.mock("@/lib/email", () => ({ sendOrderConfirmationEmail: vi.fn(), sendNewOrderAdminEmail: vi.fn() }));
vi.mock("@/lib/magicLink", () => ({ makeMagicLink: vi.fn() }));
vi.mock("@/lib/partnerBrand", () => ({ brandForFiling: async () => null }));

import { PATCH } from "@/app/api/filings/[id]/route";
import { POST as uploadStatement } from "@/app/api/filings/[id]/statements/route";
import { POST as checkout } from "@/app/api/checkout/route";

const filing: CompletionInput & { id: string; status: string; tier: string; stripeSessionId: null; userId: string } = {
  id: "filing_1", status: "DRAFT", tier: "budget", stripeSessionId: null,
  userId: "user_1",
  llcCountryBusiness: "USA", llcName: "Example LLC", llcEin: "12-3456789", llcAddress: "123 Main Street",
  llcCity: "Cheyenne", llcState: "WY", llcZip: "82001", llcCountry: "USA",
  llcDateIncorporated: new Date("2023-01-01"), llcBusinessActivity: "Software",
  llcBusinessCode: "541512", ownerName: "José Müller", ownerAddress: "123 Main Street",
  ownerCountryCitizenship: "Germany", ownerCountryTaxResidence: "Germany",
  ownerCountryBusiness: "Germany", ownerFtin: "DE12345", ownerItin: "", ownerReferenceId: "JOSE123",
  taxYears: [2023], isFinalReturn: false, dissolvedAt: null,
  isDiirsp: true, reasonableCauseNarrative: "I did not know about the filing requirement.",
  extensionFiled: "no", extensionTransmittedAt: null,
};
const transaction = { date: "2023-03-01", description: "Services from José Müller", counterparty: "José Müller", amountCents: 10000, category: "contribution" };
const params = { params: { id: filing.id } };
function patch(body: unknown) {
  return PATCH(new Request("https://example.test/api/filings/filing_1", { method: "PATCH", body: JSON.stringify(body) }), params);
}
function upload(excel = false) {
  const form = new FormData();
  form.set("file", new Blob(["mocked bank data"], { type: excel ? "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" : "text/csv" }), excel ? "statement.xlsx" : "statement.csv");
  form.set("taxYear", "2023");
  return uploadStatement(new Request("https://example.test/api/filings/filing_1/statements", { method: "POST", body: form }), params);
}
function pay() {
  return checkout(new Request("https://example.test/api/checkout", { method: "POST", body: JSON.stringify({ filingId: filing.id, email: "customer@example.test" }) }));
}
beforeEach(() => {
  vi.resetAllMocks();
  vi.spyOn(console, "warn").mockImplementation(() => {});
  fake.getOwnedFiling.mockResolvedValue({ ...filing });
  fake.bindFilingToEmail.mockResolvedValue({ id: "user_1", email: "customer@example.test" });
  fake.update.mockResolvedValue({ ...filing });
  fake.upsert.mockResolvedValue({ id: "year_1" });
  fake.transaction.mockImplementation(async (fn) => {
    let row = { ...filing };
    return fn({
      filing: {
        updateMany: async (args: { data: Partial<typeof filing> }) => {
          await fake.update(args);
          row = { ...row, ...args.data };
          return { count: 1 };
        },
        findUnique: async () => row,
      },
      filingYearData: { upsert: fake.upsert },
    });
  });
  fake.count.mockResolvedValue(0);
  fake.create.mockResolvedValue({ id: "statement_1" });
  fake.parse.mockReturnValue({ provider: "generic", transactions: [{ ...transaction }], warnings: [] });
  fake.findUnique.mockResolvedValue({ user: { email: "customer@example.test" }, yearData: [{ taxYear: 2023, otherTransactionsNote: "Consulting fees" }] });
  fake.stripeCreate.mockResolvedValue({ id: "cs_new", url: "https://example.test/pay" });
});
afterEach(() => vi.restoreAllMocks());

describe("PATCH PDF text validation", () => {
  it.each(["reasonableCauseNarrative", "llcCountry", "ownerAddressStreet", "ownerAddressCity", "ownerAddressState", "ownerAddressPostal", "ownerAddressCountry"])("preserves non-encodable %s with a PDF warning", async (field) => {
    const response = await patch({ [field]: "王小明" });
    expect(response.status).toBe(200);
    const saved = await response.json();
    expect(saved.warnings).toContainEqual({ field, message: PDF_TEXT_MESSAGE });
    expect(saved[field]).toBe("王小明");
  });
  it("keeps supporting-statement notes as typed and warns about PDF text", async () => {
    const response = await patch({ yearData: [{ taxYear: 2023, otherTransactionsNote: "Paid 王小明" }] });
    expect(response.status).toBe(200);
    expect((await response.json()).warnings).toContainEqual({ field: "otherTransactionsNote", message: PDF_TEXT_MESSAGE });
    expect(fake.upsert).toHaveBeenCalledWith(expect.objectContaining({
      update: expect.objectContaining({ otherTransactionsNote: "Paid 王小明" }),
    }));
  });
  it("preserves Latin narrative, country, address components, notes and transaction text", async () => {
    const text = "Services from José Müller — consulting";
    const body = { reasonableCauseNarrative: text, llcCountry: "USA", ownerAddressStreet: "123 Main Street", ownerAddressCity: "Berlin", ownerAddressState: "Berlin", ownerAddressPostal: "10115", ownerAddressCountry: "Germany", yearData: [{ taxYear: 2023, otherTransactionsNote: text, reportableTransactions: [transaction] }] };
    expect((await patch(body)).status).toBe(200);
    expect(fake.update).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ reasonableCauseNarrative: text, llcCountry: "USA", ownerAddressCountry: "Germany" }) }));
    expect(fake.upsert).toHaveBeenCalledWith(expect.objectContaining({ update: expect.objectContaining({
      otherTransactionsNote: text,
      reportableTransactions: [{ ...transaction, id: expect.any(String) }],
    }) }));
  });
  it("keeps explicit no-transactions clearing and absent/null notes working", async () => {
    for (const note of [undefined, null, "王小明"]) {
      expect((await patch({ yearData: [{ taxYear: 2023, otherTransactionsNote: note, noReportableTransactions: true }] })).status).toBe(200);
    }
    expect(fake.upsert).toHaveBeenLastCalledWith(expect.objectContaining({ update: expect.objectContaining({ otherTransactionsNote: "", reportableTransactions: [] }) }));
  });
});

// The exact body the wizard's reasonable-cause step sends when the year has
// no saved row yet (incident 2026-10-10: every answer failed with a bare
// "Invalid input" because an over-long answer hit the then 2,000-char cap).
function rcsStepBody(rcsWhyMissed: string) {
  return { yearData: [{
    taxYear: 2023, totalAssetsYearEnd: 0, contributions: 0, distributions: 0,
    otherTransactionsNote: "", noReportableTransactions: false, reportableTransactions: [],
    nonCashTransfers: [], ownerPaidCosts: [], zeroConfirmations: {},
    rcsWhyMissed, rcsWhenLearned: "", rcsNoIrsNoticeConfirmed: true,
  }] };
}

describe("PATCH reasonable-cause step", () => {
  it("accepts a long multi-paragraph statement under the 20,000 cap", async () => {
    const why = "The Owner was not aware of the filing requirement. ".repeat(60).trim();
    expect(why.length).toBeGreaterThan(2000);
    expect((await patch(rcsStepBody(why))).status).toBe(200);
  });
  it("accepts the wizard's reasonable-cause body", async () => {
    const why = "The Owner was not aware that a foreign-owned single-member LLC must file Form 5472 with a pro forma Form 1120, even when no U.S. tax is owed.";
    expect((await patch(rcsStepBody(why))).status).toBe(200);
    expect(fake.upsert).toHaveBeenCalledWith(expect.objectContaining({ update: expect.objectContaining({ rcsWhyMissed: why, rcsNoIrsNoticeConfirmed: true }) }));
  });
  it("truncates an over-long answer and returns a readable warning", async () => {
    const response = await patch(rcsStepBody("x".repeat(20050)));
    expect(response.status).toBe(200);
    const json = await response.json();
    expect(json.warnings).toContainEqual({ field: "yearData.2023.rcsWhyMissed", message: "This answer was shortened to 20,000 characters." });
    expect(fake.upsert).toHaveBeenCalledWith(expect.objectContaining({
      update: expect.objectContaining({ rcsWhyMissed: "x".repeat(20_000) }),
    }));
  });
  it("stores a negative amount and returns a specific warning", async () => {
    const response = await patch({ yearData: [{ ...rcsStepBody("Reason.").yearData[0], totalAssetsYearEnd: -5 }] });
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({
      warnings: [{ field: "yearData.2023.totalAssetsYearEnd", message: "Confirm the negative amount with our team." }],
    });
    expect(fake.upsert).toHaveBeenCalledWith(expect.objectContaining({
      update: expect.objectContaining({ totalAssetsYearEnd: -5 }),
    }));
  });
});

describe("stored PDF text completeness", () => {
  it("uses staff-corrected dates ahead of stale customer drafts", () => {
    const issues = filingCompletionIssues({
      ...filing,
      isFinalReturn: true,
      dissolvedAt: new Date("2023-04-30"),
      extensionFiled: "yes",
      extensionTransmittedAt: new Date("2023-08-01"),
      validationIssuesJson: {
        customerDraft: { dissolvedAt: "bad date", extensionTransmittedAt: "2023-02-31" },
      },
    }, [2023]);
    expect(issues).not.toContain("dissolvedAt");
    expect(issues).not.toContain("extensionTransmittedAt");
  });

  it("reports the narrative field even when reasonable cause is not required", () => {
    expect(filingCompletionIssues(filing, [2023])).toEqual([]);
    expect(filingCompletionIssues({ ...filing, reasonableCauseNarrative: "王小明" }, [2023])).toEqual(["reasonableCauseNarrative"]);
  });
  it("reports notes from any stored year once by field name", () => {
    expect(filingCompletionIssues(filing, [{ taxYear: 2023, otherTransactionsNote: "Latin" }, { taxYear: 2023, otherTransactionsNote: "王小明" }, { taxYear: 2023, otherTransactionsNote: "王小明" }])).toEqual(["otherTransactionsNote"]);
  });
  // P0-4: Part V rows are customer drafts; their text never blocks payment
  // (the generator prints them through toPdfSafe; staff review the package).
  it.each(["date", "description", "counterparty", "category"])("never flags stored Part V row text (%s)", (field) => {
    expect(filingCompletionIssues(filing, [{ taxYear: 2023, reportableTransactions: [{ ...transaction, [field]: "王小明" }] }])).toEqual([]);
  });
  it("accepts Latin text, blank/null notes and filings with no optional notes", () => {
    expect(filingCompletionIssues(filing, [{ taxYear: 2023, otherTransactionsNote: "José Müller — consulting", reportableTransactions: [transaction] }, { taxYear: 2023, otherTransactionsNote: "" }, { taxYear: 2023, otherTransactionsNote: null }])).toEqual([]);
    expect(filingCompletionIssues(filing, [2023])).toEqual([]);
  });
  it("checks notes provided on the filing and country text", () => {
    expect(filingCompletionIssues({ ...filing, yearData: [{ taxYear: 2023, otherTransactionsNote: "王小明" }] }, [2023])).toEqual(["otherTransactionsNote"]);
    expect(filingCompletionIssues({ ...filing, llcCountry: "中国" }, [2023])).toEqual(["llcCountry"]);
  });
});

describe("statement imports", () => {
  it.each([false, true])("rejects non-encodable imported descriptions before saving (Excel=%s)", async (excel) => {
    fake.parse.mockReturnValue({ provider: "generic", transactions: [{ ...transaction, description: "Paid 王小明" }], warnings: [] });
    const response = await upload(excel);
    expect(response.status).toBe(400);
    expect((await response.json()).issues).toContainEqual({ field: "transactions.0.description", message: PDF_TEXT_MESSAGE });
    expect(fake.put).not.toHaveBeenCalled();
    expect(fake.create).not.toHaveBeenCalled();
  });
  it.each([false, true])("accepts and preserves Latin statement descriptions (Excel=%s)", async (excel) => {
    const response = await upload(excel);
    expect(response.status).toBe(200);
    expect((await response.json()).transactions[0].description).toBe(transaction.description);
    expect(fake.put).toHaveBeenCalledOnce();
    expect(fake.create).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ parseResult: expect.objectContaining({ transactions: [expect.objectContaining({ description: transaction.description })] }) }) }));
  });
});

describe("checkout PDF text warnings", () => {
  it("warns about a stored Chinese narrative and creates a payment session", async () => {
    fake.getOwnedFiling.mockResolvedValue({ ...filing, reasonableCauseNarrative: "王小明" });
    const response = await pay();
    expect(response.status).toBe(200);
    expect((await response.json()).warnings).toContain("reasonableCauseNarrative");
    expect(fake.stripeCreate).toHaveBeenCalledOnce();
  });
  it("accepts Latin narrative and stored notes", async () => {
    expect((await pay()).status).toBe(200);
    expect(fake.stripeCreate).toHaveBeenCalledOnce();
  });
});


describe("newer stored year text at PATCH and checkout", () => {
  const cases = [
    ["rcsWhyMissed", { rcsWhyMissed: "王小明" }],
    ["rcsWhenLearned", { rcsWhenLearned: "王小明" }],
    ["otherTransactionsNote", { otherTransactionsNote: "王小明" }],
    ["valuationMethod", { nonCashTransfers: [{ date: "2023-01-01", direction: "in", description: "Equipment", fairMarketValueCents: 100, valuationMethod: "王小明" }] }],
    ["note", { ownerPaidCosts: [{ date: "2023-01-01", category: "other", amountCents: 100, note: "王小明" }] }],
  ] as const;
  it.each(cases)("warns at checkout for stored %s without refusing payment", async (field, data) => {
    const row = { taxYear: 2023, ...data };
    fake.findUnique.mockResolvedValue({ yearData: [row] });
    const payment = await pay();
    expect(payment.status).toBe(200);
    expect((await payment.json()).warnings).toContain(field);
    expect(fake.stripeCreate).toHaveBeenCalledOnce();
  });
  it("P0-4: incomplete or invalid Part V rows save (200) and still reach Stripe", async () => {
    const rows = [
      { description: "Owner capital", amountInput: "abc", category: "contribution" },
      { dateInput: "31/02/2023", description: "王小明 transfer", amountInput: "1.500", category: "contribution", currency: "EUR" },
      { amountInput: "100-200", category: "other", paidVia: "TRANSFER" },
      { date: "2023-05-01", description: "Registered agent", amountCents: 49_00, category: "contribution", paidVia: "OWNER_PAID_PERSONALLY", currency: "Euro", originalAmountInput: "x" },
      "not even an object",
    ];
    const response = await patch({ yearData: [{ taxYear: 2023, reportableTransactions: rows, replaceReportableTransactions: true }] });
    expect(response.status).toBe(200);
    const stored = fake.upsert.mock.calls.at(-1)![0].update.reportableTransactions;
    expect(stored).toHaveLength(5);
    expect(stored[0]).toMatchObject({ amountCents: null, amountInput: "abc", date: "" });
    expect(stored[1]).toMatchObject({ amountCents: 150, amountInput: "1.500", dateInput: "31/02/2023", date: "", currency: "EUR" });
    expect(stored[2]).toMatchObject({ amountCents: null, amountInput: "100-200", category: "other", paidVia: "TRANSFER" });
    expect(stored[4]).toMatchObject({ description: "(unreadable row)", amountCents: null });
    fake.findUnique.mockResolvedValue({ yearData: [{ taxYear: 2023, reportableTransactions: stored }] });
    const payment = await pay();
    expect(payment.status).toBe(200);
    expect(fake.stripeCreate).toHaveBeenCalledOnce();
  });
  it("uses the stored per-year reasonable cause answers when deciding completeness", async () => {
    fake.getOwnedFiling.mockResolvedValue({ ...filing, reasonableCauseNarrative: null });
    fake.findUnique.mockResolvedValue({ yearData: [{ taxYear: 2023, rcsWhyMissed: "Jose Muller did not know", rcsNoIrsNoticeConfirmed: true }] });
    expect((await pay()).status).toBe(200);
    expect(fake.stripeCreate).toHaveBeenCalledOnce();
  });
});

// Generator 2.4.0 (fix spec P0-2): the state of formation is asked for but
// never required — owner rule, a customer is never blocked from paying.
describe("state of formation never blocks saving or paying", () => {
  it.each([["wy", "WY"], ["Wyoming", "WY"], ["Wyo", "Wyo"], ["", ""]] as const)(
    "PATCH stores %j as %j with a 200",
    async (input, stored) => {
      const response = await patch({ llcFormationState: input });
      expect(response.status).toBe(200);
      expect(fake.update).toHaveBeenCalledWith(
        expect.objectContaining({ data: expect.objectContaining({ llcFormationState: stored }) }),
      );
    },
  );
  it("a bad-data order (no formation state, spaced FTIN) still reaches Stripe", async () => {
    fake.getOwnedFiling.mockResolvedValue({ ...filing, llcFormationState: null, ownerFtin: "12 34 567 890 123" });
    expect((await pay()).status).toBe(200);
    expect(fake.stripeCreate).toHaveBeenCalledOnce();
  });
});
