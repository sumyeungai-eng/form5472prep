import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const session = vi.hoisted(() => ({
  getOwnedFiling: vi.fn(),
  bindFilingToEmail: vi.fn(),
}));
const db = vi.hoisted(() => {
  const update = vi.fn();
  const upsert = vi.fn();
  const userUpsert = vi.fn();
  const enqueue = vi.fn();
  return {
    update,
    upsert,
    userUpsert,
    enqueue,
    logChange: vi.fn(),
    transaction: vi.fn(
      async (fn: (tx: {
        filing: { update: typeof update };
        filingYearData: { upsert: typeof upsert };
      }) => Promise<unknown>) =>
        {
          let stored: unknown;
          return fn({
            filing: {
              update,
              updateMany: async (args: Parameters<typeof update>[0]) => {
                stored = await update(args);
                return { count: stored ? 1 : 0 };
              },
              findUnique: async () => stored,
            },
            filingYearData: { upsert },
            user: { upsert: userUpsert },
            outboxTask: { createMany: enqueue },
          } as Parameters<typeof fn>[0]);
        },
    ),
  };
});

vi.mock("@/lib/session", async (orig) => ({
  ...(await orig<typeof import("@/lib/session")>()),
  getOwnedFiling: session.getOwnedFiling,
  bindFilingToEmail: session.bindFilingToEmail,
  getSessionId: () => "secret-session",
}));
const findUnique = vi.hoisted(() => vi.fn());
vi.mock("next/headers", () => ({ cookies: () => ({ get: () => undefined }) }));
vi.mock("@/lib/partner/auth", () => ({ getCurrentPartner: async () => null }));
vi.mock("@/lib/prisma", () => ({
  prisma: {
    $transaction: db.transaction,
    filing: {
      findUnique,
      update: db.update,
    },
    filingYearData: {
      upsert: db.upsert,
    },
  },
}));
vi.mock("@/lib/admin/mutations", async (original) => ({
  ...await original<typeof import("@/lib/admin/mutations")>(),
  logFilingChange: db.logChange,
}));
vi.mock("@/lib/storage", () => ({
  del: vi.fn(),
}));

import { GET, PATCH } from "./route";
import { partnerTotalPriceCents, totalPriceCents } from "@/lib/pricing";
import { F1, finalisedAt } from "@/lib/pdf/__fixtures__/filings";
import { generatePackage } from "@/lib/pdf/generatePackage";
import { filingToPackageInput } from "@/lib/pdf/packageInput";
import { runPreflight } from "@/lib/pdf/preflight";

describe("customer filing API never exposes staff identities", () => {
  const stored = {
    id: "filing_1",
    sessionId: "secret-session",
    status: "PDF_GENERATED",
    llcName: "Synthetic Test LLC",
    reviewApprovedAt: new Date("2026-10-07T22:49:00Z"),
    reviewApprovedBy: "staff.member@gmail.com",
    reviewedBy: "staff.member@gmail.com",
    preflightOverrideBy: "staff.member@gmail.com",
    preflightOverrideReason: "internal note",
    yearData: [],
  };

  it("GET strips the session id and every staff-only field", async () => {
    session.getOwnedFiling.mockResolvedValue({ id: "filing_1" });
    findUnique.mockResolvedValue(stored);
    const res = await GET(new Request("https://example.test/api/filings/filing_1"), { params: { id: "filing_1" } });
    const body = await res.json();
    const text = JSON.stringify(body);
    expect(text).not.toContain("gmail.com");
    expect(text).not.toContain("internal note");
    expect(body).not.toHaveProperty("sessionId");
    expect(body).toMatchObject({ id: "filing_1", llcName: "Synthetic Test LLC", reviewApprovedAt: "2026-10-07T22:49:00.000Z" });
  });

  it.each([
    ["FAILED", "FAXED"],
    ["CONFIRMED", "CONFIRMED"],
  ])("GET returns %s as %s and strips internal fax fields", async (status, publicStatus) => {
    session.getOwnedFiling.mockResolvedValue({ id: "filing_1" });
    findUnique.mockResolvedValue({
      ...stored,
      status,
      faxStatus: "internal-provider-status",
      faxedPdfKey: "private-faxed-package.pdf",
      faxConfirmationKey: "private-fax-receipt.pdf",
    });
    const res = await GET(new Request("https://example.test/api/filings/filing_1"), { params: { id: "filing_1" } });
    const body = await res.json();
    expect(body.status).toBe(publicStatus);
    expect(body).not.toHaveProperty("faxStatus");
    expect(body).not.toHaveProperty("faxedPdfKey");
    expect(body).not.toHaveProperty("faxConfirmationKey");
  });

  it("GET strips staff-only year-row fields (admin RCS narrative) and preparer settings", async () => {
    session.getOwnedFiling.mockResolvedValue({ id: "filing_1" });
    findUnique.mockResolvedValue({
      ...stored,
      paidPreparerMode: "house",
      irsMayDiscussWithPreparer: "yes",
      yearData: [
        {
          taxYear: 2024,
          rcsWhyMissed: "Customer explanation",
          rcsAdminNarrative: "Admin-only narrative text",
          rcsLearnedOn: new Date("2026-03-01T00:00:00.000Z"),
          rcsSmallCorpParagraph: false,
        },
      ],
    });
    const res = await GET(new Request("https://example.test/api/filings/filing_1"), { params: { id: "filing_1" } });
    const body = await res.json();
    expect(JSON.stringify(body)).not.toContain("Admin-only narrative text");
    expect(body).not.toHaveProperty("paidPreparerMode");
    expect(body).not.toHaveProperty("irsMayDiscussWithPreparer");
    expect(body.yearData).toEqual([{ taxYear: 2024, rcsWhyMissed: "Customer explanation" }]);
  });

  it("GET strips the package key until staff release it (release gate)", async () => {
    session.getOwnedFiling.mockResolvedValue({ id: "filing_1" });
    findUnique.mockResolvedValue({
      ...stored,
      reviewApprovedAt: null,
      generatedPdfKey: "filing_1_unsigned_1.pdf",
      reviewApprovedPdfKey: null,
    });
    const body = await (await GET(new Request("https://example.test/api/filings/filing_1"), { params: { id: "filing_1" } })).json();
    expect(body.generatedPdfKey).toBeNull();
    expect(JSON.stringify(body)).not.toContain("_unsigned_");
  });

  it("GET keeps the released key once staff released it", async () => {
    session.getOwnedFiling.mockResolvedValue({ id: "filing_1" });
    findUnique.mockResolvedValue({
      ...stored,
      generatedPdfKey: "filing_1_unsigned_1.pdf",
      reviewApprovedPdfKey: "filing_1_unsigned_1.pdf",
    });
    const body = await (await GET(new Request("https://example.test/api/filings/filing_1"), { params: { id: "filing_1" } })).json();
    expect(body.reviewApprovedPdfKey).toBe("filing_1_unsigned_1.pdf");
  });

  it("PATCH responses are stripped too", async () => {
    session.getOwnedFiling.mockResolvedValue({ ...stored, taxYears: [2025], tier: "standard", status: "DRAFT" });
    db.update.mockImplementation(async ({ data }: { data: Record<string, unknown> }) => ({ ...stored, ...data }));
    const res = await PATCH(
      new Request("https://example.test/api/filings/filing_1", { method: "PATCH", body: JSON.stringify({ llcName: "Renamed LLC" }) }),
      { params: { id: "filing_1" } },
    );
    expect(res.status).toBe(200);
    expect(JSON.stringify(await res.json())).not.toContain("gmail.com");
  });
});

describe("filing PATCH Form 7004 extension fields", () => {
  const filing = {
    id: "filing_1",
    status: "DRAFT",
    taxYears: [2025],
    extensionFiled: null,
    extensionTransmittedAt: null,
    extensionMethod: null,
    extensionDestination: null,
    isFinalReturn: false,
    dissolvedAt: null,
    ownerAddressState: "Ontario",
    ownerAddressPostal: "M5H 2N2",
    ownerNoPostalCode: false,
    llcDateIncorporated: new Date("2020-01-01T00:00:00.000Z"),
    tier: "standard",
  };

  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-09-21T12:00:00.000Z"));
    session.getOwnedFiling.mockResolvedValue(filing);
    db.update.mockImplementation(async ({ data }) => ({ ...filing, ...data }));
    db.transaction.mockClear();
    db.update.mockClear();
    db.upsert.mockClear();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("accepts extensionFiled yes without a transmission date", async () => {
    const res = await PATCH(
      new Request("https://example.test/api/filings/filing_1", {
        method: "PATCH",
        body: JSON.stringify({ extensionFiled: "yes" }),
      }),
      { params: { id: "filing_1" } },
    );

    expect(res.status).toBe(200);
    const data = (db.update.mock.calls.at(-1)?.[0] as { data: Record<string, unknown> }).data;
    expect(data).toMatchObject({
      extensionFiled: "yes",
      extensionTransmittedAt: null,
      extensionMethod: null,
      extensionDestination: null,
      isDiirsp: false,
    });
  });

  it.each(["unexpected", "yes"])("warns about invalid radio values and stores null (%s)", async (extensionFiled) => {
    const res = await PATCH(new Request("https://example.test/api/filings/filing_1", {
      method: "PATCH",
      body: JSON.stringify({
        priorForm5472Filed: "maybe",
        extensionFiled,
        extensionMethod: "pigeon",
        extensionDestination: "moon",
      }),
    }), { params: { id: "filing_1" } });
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body).toMatchObject({
      priorForm5472Filed: null,
      extensionFiled: extensionFiled === "yes" ? "yes" : null,
      extensionMethod: null,
      extensionDestination: null,
    });
    expect(body.warnings.map(({ field }: { field: string }) => field)).toEqual(expect.arrayContaining([
      "priorForm5472Filed", "extensionMethod", "extensionDestination",
      ...(extensionFiled === "yes" ? [] : ["extensionFiled"]),
    ]));
  });

  it("warns about the owner postal code unless ownerNoPostalCode is true", async () => {
    const missing = await PATCH(
      new Request("https://example.test/api/filings/filing_1", {
        method: "PATCH",
        body: JSON.stringify({
          ownerAddressState: "Ontario",
          ownerAddressPostal: "",
          ownerNoPostalCode: false,
        }),
      }),
      { params: { id: "filing_1" } },
    );
    expect(missing.status).toBe(200);
    await expect(missing.json()).resolves.toMatchObject({
      warnings: [{ field: "ownerAddressPostal" }],
    });

    const allowed = await PATCH(
      new Request("https://example.test/api/filings/filing_1", {
        method: "PATCH",
        body: JSON.stringify({
          ownerAddressState: "Ontario",
          ownerAddressPostal: "",
          ownerNoPostalCode: true,
        }),
      }),
      { params: { id: "filing_1" } },
    );
    expect(allowed.status).toBe(200);
  });

  it("warns about an ITIN-looking value in ownerFtin", async () => {
    const res = await PATCH(
      new Request("https://example.test/api/filings/filing_1", {
        method: "PATCH",
        body: JSON.stringify({ ownerFtin: "912-34-5678" }),
      }),
      { params: { id: "filing_1" } },
    );

    expect(res.status).toBe(200);
    await expect(res.json()).resolves.toMatchObject({
      warnings: [
        {
          field: "ownerFtin",
          message: "This looks like a U.S. ITIN. Put it in the ITIN field instead.",
        },
      ],
    });
  });

  it.each([
    ["541611", [{ field: "llcBusinessCode", message: "Choose a business activity code from the IRS list." }]],
    ["541600", []],
  ])("saves business activity code %s and reports an off-list selection", async (llcBusinessCode, warnings) => {
    const res = await PATCH(new Request("https://example.test/api/filings/filing_1", {
      method: "PATCH", body: JSON.stringify({ llcBusinessCode }),
    }), { params: { id: "filing_1" } });
    expect(res.status).toBe(200);
    await expect(res.json()).resolves.toMatchObject({ llcBusinessCode, warnings });
  });

  it("warns about degenerate EINs in incremental entity saves", async () => {
    const res = await PATCH(
      new Request("https://example.test/api/filings/filing_1", {
        method: "PATCH",
        body: JSON.stringify({ llcEin: "00-0000000" }),
      }),
      { params: { id: "filing_1" } },
    );

    expect(res.status).toBe(200);
    await expect(res.json()).resolves.toMatchObject({
      warnings: [
        {
          field: "llcEin",
          message: "Enter the EIN exactly as it appears on your IRS letter.",
        },
      ],
    });
  });

  it("preserves typed FTIN text if the customer changes their answer to no", async () => {
    const res = await PATCH(
      new Request("https://example.test/api/filings/filing_1", {
        method: "PATCH",
        body: JSON.stringify({ ownerHasFtin: false, ownerFtin: "SHOULD_CLEAR" }),
      }),
      { params: { id: "filing_1" } },
    );

    expect(res.status).toBe(200);
    const data = (db.update.mock.calls.at(-1)?.[0] as { data: Record<string, unknown> }).data;
    expect(data).toMatchObject({ ownerHasFtin: false, ownerFtin: "SHOULD_CLEAR" });
  });

  it("persists valid non-cash transfers and reasonable-cause fields", async () => {
    const res = await PATCH(
      new Request("https://example.test/api/filings/filing_1", {
        method: "PATCH",
        body: JSON.stringify({
          yearData: [
            {
              taxYear: 2025,
              totalAssetsYearEnd: 0,
              contributions: 0,
              distributions: 0,
              nonCashTransfers: [
                {
                  date: "2025-06-01",
                  direction: "in",
                  description: "Shares",
                  fairMarketValueCents: 100_00,
                  valuationMethod: "Broker statement",
                  alsoInPartV: true,
                },
              ],
              rcsWhyMissed: "I did not know the form was required.",
              rcsWhenLearned: "I learned in 2026.",
              rcsNoIrsNoticeConfirmed: true,
            },
          ],
        }),
      }),
      { params: { id: "filing_1" } },
    );

    expect(res.status).toBe(200);
    expect(db.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        update: expect.objectContaining({
          nonCashTransfers: [
            expect.objectContaining({
              date: "2025-06-01",
              direction: "in",
              fairMarketValueCents: 100_00,
            }),
          ],
          rcsNoIrsNoticeConfirmed: true,
        }),
      }),
    );
  });

  it("keeps an incomplete non-cash transfer and a negative amount", async () => {
    const body = { yearData: [{
      taxYear: 2025, contributions: -10, nonCashTransfers: [{ description: "", fairMarketValueCents: -500 }, {}],
    }] };
    const res = await PATCH(new Request("https://example.test/api/filings/filing_1", {
      method: "PATCH", body: JSON.stringify(body),
    }), { params: { id: "filing_1" } });
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({
      warnings: [{ field: "yearData.2025.contributions" }, { field: "yearData.2025.nonCashTransfers" }],
    });
    expect(db.upsert).toHaveBeenCalledWith(expect.objectContaining({
      update: expect.objectContaining({ contributions: -10, nonCashTransfers: body.yearData[0].nonCashTransfers.map((row) => ({
        ...row, id: expect.stringMatching(/^[a-f0-9-]{36}$/),
      })) }),
    }));
  });

  it("updates a reasonable-cause answer without replacing any transaction fields", async () => {
    const res = await PATCH(new Request("https://example.test/api/filings/filing_1", {
      method: "PATCH", body: JSON.stringify({ yearData: [{ taxYear: 2025, rcsWhyMissed: "I learned about it later." }] }),
    }), { params: { id: "filing_1" } });
    expect(res.status).toBe(200);
    const { update } = db.upsert.mock.calls[0][0];
    expect(JSON.parse(JSON.stringify(update))).toEqual({ rcsWhyMissed: "I learned about it later." });
  });

  it("keeps the original amount flag and W48 when replacing an unusable Part V row ID", async () => {
    const row = {
      id: "x".repeat(101), date: "2025-01-10", description: "Equipment", category: "other", currency: "EUR",
      originalAmountInput: "12".padEnd(64), originalAmountInputTruncated: true, amountCents: null,
    };
    const year = { ...F1.yearData[0], reportableTransactions: [row] };
    session.getOwnedFiling.mockResolvedValue({ ...filing, yearData: [year] });
    const edited = { ...row, description: "Office equipment", originalAmountInputTruncated: undefined };
    const res = await PATCH(new Request("https://example.test/api/filings/filing_1", {
      method: "PATCH", body: JSON.stringify({ yearData: [{ taxYear: 2025, reportableTransactions: [edited] }] }),
    }), { params: { id: "filing_1" } });

    expect(res.status).toBe(200);
    const { reportableTransactions } = db.upsert.mock.calls[0][0].update;
    expect(reportableTransactions).toEqual([{
      ...edited, id: expect.stringMatching(/^[a-f0-9-]{36}$/), originalAmountInputTruncated: true,
    }]);
    vi.useRealTimers();
    const input = filingToPackageInput({ ...F1, yearData: [{ ...year, reportableTransactions }] });
    const pkg = await generatePackage(input, finalisedAt);
    expect((await runPreflight(pkg.record, pkg.bytes)).warnings).toContainEqual({
      id: "W48", message: "Tax year 2025: A transaction amount was shortened. Confirm the original amount.",
    });
  }, 20_000);

  it("derives Part V text flags and keeps them by row ID until each field changes", async () => {
    const description = "x".repeat(2000);
    const counterparty = "y".repeat(200);
    const save = async (reportableTransactions: unknown) => {
      const res = await PATCH(new Request("https://example.test/api/filings/filing_1", {
        method: "PATCH", body: JSON.stringify({ yearData: [{ taxYear: 2025, reportableTransactions }] }),
      }), { params: { id: "filing_1" } });
      expect(res.status).toBe(200);
      const saved = db.upsert.mock.lastCall![0].update.reportableTransactions;
      session.getOwnedFiling.mockResolvedValue({
        ...filing, yearData: [{ ...F1.yearData[0], reportableTransactions: saved }],
      });
      return saved;
    };

    const [first, second] = await save([
      { description: description + "x", counterparty: counterparty + "y" },
      { description, counterparty, textTruncated: true, textTruncatedFields: ["description", "counterparty"] },
    ]);
    expect(first).toMatchObject({ description, counterparty, textTruncated: true, textTruncatedFields: ["description", "counterparty"] });
    expect(second).not.toHaveProperty("textTruncated");

    const [, edited] = await save([second, { id: first.id, description: "Equipment", counterparty }]);
    expect(edited).toMatchObject({ id: first.id, textTruncated: true, textTruncatedFields: ["counterparty"] });
    const [corrected] = await save([{ ...edited, counterparty: "Supplier" }]);
    expect(corrected).not.toHaveProperty("textTruncated");
    expect(corrected).not.toHaveProperty("textTruncatedFields");
  });

  it("does not carry flags from a different unusable ID at the same position", async () => {
    const row = {
      id: "x".repeat(101), description: "Equipment", category: "other",
      originalAmountInput: "12".padEnd(64), originalAmountInputTruncated: true, amountCents: null,
    };
    session.getOwnedFiling.mockResolvedValue({ ...filing, yearData: [{ taxYear: 2025, reportableTransactions: [row] }] });
    const res = await PATCH(new Request("https://example.test/api/filings/filing_1", {
      method: "PATCH",
      body: JSON.stringify({ yearData: [{ taxYear: 2025, reportableTransactions: [{ ...row, id: "y".repeat(101) }] }] }),
    }), { params: { id: "filing_1" } });
    expect(res.status).toBe(200);
    const { reportableTransactions } = db.upsert.mock.calls[0][0].update;
    expect(reportableTransactions[0]).toMatchObject({ originalAmount: 12 });
    expect(reportableTransactions[0]).not.toHaveProperty("originalAmountInputTruncated");
  });

  it("strips NUL from customer year text and replaces it in unparsed amount drafts", async () => {
    const res = await PATCH(new Request("https://example.test/api/filings/filing_1", {
      method: "PATCH",
      body: JSON.stringify({ yearData: [{
        taxYear: 2025,
        reportableTransactions: [{ description: "Office\0 equipment", counterparty: "Sup\0plier" }],
        nonCashTransfers: [{ description: "Sh\0ares", valuationMethod: "Qu\0ote" }],
        ownerPaidCosts: [{ category: "other", date: "2025-01-10", amountCents: 100, note: "Fi\0ling" }],
        transactionDraft: {
          bulkPaste: "Wire\t1\0" + "200",
          manualEntry: { description: "Wi\0re", amountUsd: "1\0" + "200", date: "", category: "contribution" },
        },
        annualAmountInputs: { contributions: "unk\0nown" },
        rcsWhyMissed: "Ove\0rsight",
      }] }),
    }), { params: { id: "filing_1" } });
    expect(res.status).toBe(200);
    expect(db.upsert.mock.calls[0][0].update).toMatchObject({
      reportableTransactions: [{ description: "Office equipment", counterparty: "Supplier" }],
      nonCashTransfers: [{ description: "Shares", valuationMethod: "Quote" }],
      ownerPaidCosts: [{ note: "Filing" }],
      rcsWhyMissed: "Oversight",
    });
    await expect(res.json()).resolves.toMatchObject({
      validationIssuesJson: { customerDraft: {
        transactionDrafts: { 2025: {
          bulkPaste: "Wire\t1\uFFFD200",
          manualEntry: { description: "Wire", amountUsd: "1\uFFFD200" },
        } },
        annualAmounts: { 2025: { contributions: "unk\uFFFDnown" } },
      } },
    });
  });

  it("truncates overlong narratives and year text and records a warning for each field", async () => {
    const raw = "Line one.\n\n" + "a".repeat(20_000);
    const res = await PATCH(new Request("https://example.test/api/filings/filing_1", {
      method: "PATCH",
      body: JSON.stringify({
        reasonableCauseNarrative: raw,
        yearData: [{
          taxYear: 2025,
          rcsWhyMissed: raw,
          rcsWhyMissedRaw: raw,
          rcsWhenLearned: raw,
          otherTransactionsNote: raw,
        }],
      }),
    }), { params: { id: "filing_1" } });
    expect(res.status).toBe(200);
    const fields = [
      "reasonableCauseNarrative",
      "yearData.2025.rcsWhyMissed",
      "yearData.2025.rcsWhyMissedRaw",
      "yearData.2025.rcsWhenLearned",
      "yearData.2025.otherTransactionsNote",
    ];
    expect(await res.json()).toMatchObject({
      warnings: expect.arrayContaining(fields.map((field) => ({ field, message: "This answer was shortened to 20,000 characters." }))),
      validationIssuesJson: { customerDraft: { truncatedTextFields: fields } },
    });
    expect(db.update.mock.calls[0][0].data.reasonableCauseNarrative).toBe(raw.slice(0, 20_000));
    expect(db.upsert.mock.calls[0][0].update).toMatchObject({
      rcsWhyMissed: raw.slice(0, 20_000),
      rcsWhyMissedRaw: raw.slice(0, 20_000),
      rcsWhenLearned: raw.slice(0, 20_000),
      otherTransactionsNote: raw.slice(0, 20_000),
    });
  });

  it.each(["description", "valuationMethod"] as const)("clips a copy of oversized legacy text in a new row's %s", async (field) => {
    const legacy = {
      date: "2025-01-10", direction: "in", description: field === "description" ? "資".repeat(400) : "Shares",
      valuationMethod: field === "valuationMethod" ? "資".repeat(400) : "Market quote",
      fairMarketValueCents: 100, alsoInPartV: false,
    };
    const hydrated = { ...legacy, id: "legacy:2025:nonCashTransfers:0" };
    const copy = { ...legacy, id: "new-copy" };
    session.getOwnedFiling.mockResolvedValue({ ...filing, yearData: [{ taxYear: 2025, nonCashTransfers: [legacy] }] });
    const res = await PATCH(new Request("https://example.test/api/filings/filing_1", {
      method: "PATCH",
      body: JSON.stringify({ yearData: [{ taxYear: 2025, nonCashTransfers: [copy, hydrated] }] }),
    }), { params: { id: "filing_1" } });
    expect(res.status).toBe(200);
    expect((await res.json()).warnings).toContainEqual({
      field: "yearData.2025.nonCashTransfers", message: "This transfer text was shortened. Please review it.",
    });
    expect(db.upsert.mock.calls[0][0].update.nonCashTransfers).toEqual([
      { ...copy, [field]: "資".repeat(333), textTruncated: true, textTruncatedFields: [field] }, hydrated,
    ]);
  });

  it("keeps oversized posted numeric transfer amounts out of the calculated value", async () => {
    const res = await PATCH(new Request("https://example.test/api/filings/filing_1", {
      method: "PATCH",
      body: JSON.stringify({
        yearData: [{ taxYear: 2025, nonCashTransfers: [{ fairMarketValueCents: 1_000_000_000_000_000 }] }],
      }),
    }), { params: { id: "filing_1" } });
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ warnings: [{ field: "yearData.2025.nonCashTransfers" }] });
    expect(db.upsert.mock.calls[0][0].update.nonCashTransfers)
      .toEqual([{ id: expect.any(String), fairMarketValueCents: null, fairMarketValueInput: "10000000000000" }]);
  });

  it("accepts the pre-order year from an open LLC, but keeps the final-return warning for a partner filing", async () => {
    const patch = () => PATCH(new Request("https://example.test/api/filings/filing_1", {
      method: "PATCH", body: JSON.stringify({ taxYears: [2026], isFinalReturn: false }),
    }), { params: { id: "filing_1" } });
    const retail = await (await patch()).json();
    expect(retail).toMatchObject({ taxYears: [2026] });
    expect(JSON.stringify(retail.warnings ?? [])).not.toContain("as a final return");
    const current = await session.getOwnedFiling();
    session.getOwnedFiling.mockResolvedValue({ ...current, partnerId: "p1" });
    expect((await (await patch()).json()).warnings).toContainEqual({
      field: "taxYears", message: expect.stringContaining("as a final return"),
    });
  });

  it("keeps years before formation and the pre-order year when unmarking final, with a warning", async () => {
    const res = await PATCH(new Request("https://example.test/api/filings/filing_1", {
      method: "PATCH", body: JSON.stringify({ taxYears: [2026, 2019], isFinalReturn: false }),
    }), { params: { id: "filing_1" } });
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({
      taxYears: [2019, 2026],
      isFinalReturn: false,
      warnings: [
        { field: "taxYears", code: "yearBeforeFormation", params: { formationYear: 2020 } },
      ],
    });
  });

  it("P0-3: stores the step-5 textarea as typed (line breaks kept) and never refuses it", async () => {
    const typed = "I moved countries in 2024.\n\nMy mail was not forwarded,\nso I missed the letter — café “closed”.";
    const res = await PATCH(
      new Request("https://example.test/api/filings/filing_1", {
        method: "PATCH",
        body: JSON.stringify({
          yearData: [
            {
              taxYear: 2025,
              totalAssetsYearEnd: 0,
              contributions: 0,
              distributions: 0,
              rcsWhyMissed: "I moved countries in 2024. My mail was not forwarded, so I missed the letter.",
              rcsWhyMissedRaw: typed,
              rcsNoIrsNoticeConfirmed: true,
            },
          ],
        }),
      }),
      { params: { id: "filing_1" } },
    );
    expect(res.status).toBe(200);
    const call = db.upsert.mock.calls[0][0];
    expect(call.update.rcsWhyMissedRaw).toBe(typed);
    expect(call.create.rcsWhyMissedRaw).toBe(typed);

    // Thai script in the raw box is stored too (staff see A37 only if they print it).
    db.upsert.mockClear();
    const thai = await PATCH(
      new Request("https://example.test/api/filings/filing_1", {
        method: "PATCH",
        body: JSON.stringify({ yearData: [{ taxYear: 2025, rcsWhyMissedRaw: "ฉันไม่ทราบ" }] }),
      }),
      { params: { id: "filing_1" } },
    );
    expect(thai.status).toBe(200);
    expect(db.upsert.mock.calls[0][0].update.rcsWhyMissedRaw).toBe("ฉันไม่ทราบ");
  });

  it("persists owner-paid costs, zero confirmations, and explicit empty transaction replacements", async () => {
    const res = await PATCH(
      new Request("https://example.test/api/filings/filing_1", {
        method: "PATCH",
        body: JSON.stringify({
          yearData: [
            {
              taxYear: 2025,
              totalAssetsYearEnd: 0,
              contributions: 0,
              distributions: 0,
              reportableTransactions: [],
              replaceReportableTransactions: true,
              ownerPaidCosts: [
                {
                  category: "state_filing_fee",
                  date: "2025-01-15",
                  amountCents: 150_00,
                },
              ],
              zeroConfirmations: {
                distributions: true,
                loansFromOwner: true,
                loansToOwner: true,
              },
            },
          ],
        }),
      }),
      { params: { id: "filing_1" } },
    );

    expect(res.status).toBe(200);
    expect(db.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        update: expect.objectContaining({
          reportableTransactions: [],
          ownerPaidCosts: [
            expect.objectContaining({
              category: "state_filing_fee",
              amountCents: 150_00,
            }),
          ],
          zeroConfirmations: expect.objectContaining({
            distributions: true,
            loansFromOwner: true,
            loansToOwner: true,
          }),
        }),
      }),
    );
  });

  it("a customer save neither sets, clears nor is blocked by staff's loan interest answer", async () => {
    const saved = await session.getOwnedFiling();
    const save = async (stored: unknown, sent: unknown) => {
      db.upsert.mockClear();
      session.getOwnedFiling.mockResolvedValueOnce({ ...saved, yearData: [{ taxYear: 2025, zeroConfirmations: stored }] });
      const res = await PATCH(
        new Request("https://example.test/api/filings/filing_1", { method: "PATCH", body: JSON.stringify({ yearData: [{ taxYear: 2025, zeroConfirmations: sent }] }) }),
        { params: { id: "filing_1" } },
      );
      expect(res.status).toBe(200);
      return db.upsert.mock.calls[0][0].update.zeroConfirmations;
    };
    expect(await save({ loanSafeHaven: "in_range" }, { distributions: true })).toEqual({ distributions: true, loanSafeHaven: "in_range" });
    expect(await save({}, { distributions: true, loanSafeHaven: "in_range" })).toEqual({ distributions: true });
  });

  it("rejects owner-paid costs outside the saved tax year", async () => {
    const res = await PATCH(
      new Request("https://example.test/api/filings/filing_1", {
        method: "PATCH",
        body: JSON.stringify({
          yearData: [
            {
              taxYear: 2025,
              totalAssetsYearEnd: 0,
              contributions: 0,
              distributions: 0,
              ownerPaidCosts: [
                {
                  category: "registered_agent",
                  date: "2024-12-31",
                  amountCents: 150_00,
                },
              ],
            },
          ],
        }),
      }),
      { params: { id: "filing_1" } },
    );

    expect(res.status).toBe(400);
    await expect(res.json()).resolves.toMatchObject({
      error: "Invalid owner-paid costs",
    });
  });

  it("does not clear saved reasonable-cause answers or non-cash transfers when a later year save omits those keys", async () => {
    const saveAnswers = await PATCH(
      new Request("https://example.test/api/filings/filing_1", {
        method: "PATCH",
        body: JSON.stringify({
          yearData: [
            {
              taxYear: 2025,
              totalAssetsYearEnd: 0,
              contributions: 0,
              distributions: 0,
              nonCashTransfers: [
                {
                  date: "2025-06-01",
                  direction: "in",
                  description: "Shares",
                  fairMarketValueCents: 100_00,
                  valuationMethod: "Broker statement",
                  alsoInPartV: true,
                },
              ],
              rcsWhyMissed: "I did not know the form was required.",
              rcsWhenLearned: "I learned in 2026.",
              rcsNoIrsNoticeConfirmed: true,
            },
          ],
        }),
      }),
      { params: { id: "filing_1" } },
    );
    expect(saveAnswers.status).toBe(200);
    expect(db.upsert.mock.calls.at(-1)?.[0]).toEqual(
      expect.objectContaining({
        update: expect.objectContaining({
          nonCashTransfers: expect.any(Array),
          rcsWhyMissed: "I did not know the form was required.",
          rcsWhenLearned: "I learned in 2026.",
          rcsNoIrsNoticeConfirmed: true,
        }),
      }),
    );

    db.upsert.mockClear();
    const saveTransactions = await PATCH(
      new Request("https://example.test/api/filings/filing_1", {
        method: "PATCH",
        body: JSON.stringify({
          yearData: [
            {
              taxYear: 2025,
              totalAssetsYearEnd: 500,
              contributions: 100,
              distributions: 0,
              reportableTransactions: [
                {
                  date: "2025-07-01",
                  description: "Owner contribution",
                  amountCents: 100_00,
                  category: "contribution",
                },
              ],
            },
          ],
        }),
      }),
      { params: { id: "filing_1" } },
    );

    expect(saveTransactions.status).toBe(200);
    const update = (db.upsert.mock.calls.at(-1)?.[0] as { update: Record<string, unknown> }).update;
    expect(update).not.toHaveProperty("nonCashTransfers");
    expect(update).not.toHaveProperty("rcsWhyMissed");
    expect(update).not.toHaveProperty("rcsWhenLearned");
    expect(update).not.toHaveProperty("rcsNoIrsNoticeConfirmed");
  });

  it("rejects invalid non-cash transfer payloads", async () => {
    const res = await PATCH(
      new Request("https://example.test/api/filings/filing_1", {
        method: "PATCH",
        body: JSON.stringify({
          yearData: [
            {
              taxYear: 2025,
              totalAssetsYearEnd: 0,
              contributions: 0,
              distributions: 0,
              nonCashTransfers: [
                {
                  date: "2025/06/01",
                  direction: "sideways",
                  description: "Shares",
                  fairMarketValueCents: -1,
                  valuationMethod: "Broker statement",
                  alsoInPartV: false,
                },
              ],
            },
          ],
        }),
      }),
      { params: { id: "filing_1" } },
    );

    expect(res.status).toBe(400);
  });
});

describe("PATCH draft amountPaid", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    db.update.mockImplementation(async ({ data }) => ({ id: "f1", ...data }));
  });

  it.each(["p1", null])("recomputes a tier-only change with partnerId %s using the saved years", async (partnerId) => {
    for (const [from, tier, expected] of [["standard", "express", partnerId ? 19800 : 29800], ["express", "standard", partnerId ? 14800 : 24800]] as const) {
      session.getOwnedFiling.mockResolvedValue({
        id: "f1", status: "DRAFT", tier: from, partnerId, taxYears: [2024, 2025], isFinalReturn: false,
      });
      const res = await PATCH(new Request("http://x/api/filings/f1", {
        method: "PATCH", body: JSON.stringify({ tier }),
      }), { params: { id: "f1" } });
      expect(res.status).toBe(200);
      expect(db.update).toHaveBeenLastCalledWith(expect.objectContaining({
        data: expect.objectContaining({ tier, amountPaid: expected }),
      }));
    }
  });

  it.each(["standard", "express"])("stores %s totals for partners and retail", async (tier) => {
    for (const partnerId of ["p1", null]) {
      for (const years of [1, 2, 3]) {
        session.getOwnedFiling.mockResolvedValue({ id: "f1", status: "DRAFT", tier: "standard", partnerId, taxYears: [2025], isFinalReturn: false });
        const res = await PATCH(new Request("http://x/api/filings/f1", {
          method: "PATCH",
          body: JSON.stringify({ tier, taxYears: Array.from({ length: years }, (_, i) => 2025 - i) }),
        }), { params: { id: "f1" } });
        expect(res.status).toBe(200);
        expect(db.update).toHaveBeenLastCalledWith(expect.objectContaining({
          data: expect.objectContaining({ amountPaid: partnerId ? partnerTotalPriceCents(tier, years) : totalPriceCents(tier, years) }),
        }));
      }
    }
  });
});

describe("PATCH write-time ownership", () => {
  const params = { params: { id: "f1" } };
  const request = (body: object) => new Request("https://example.test/api/filings/f1", {
    method: "PATCH", body: JSON.stringify(body),
  });
  const draft = { id: "f1", status: "DRAFT", taxYears: [], tier: "standard" };

  beforeEach(() => vi.clearAllMocks());

  it.each([
    [null, 404, "Not found"],
    [{ ...draft, status: "PAID" }, 409, "Filing is locked"],
  ])("rejects a missing or locked filing at the initial check", async (row, status, error) => {
    session.getOwnedFiling.mockResolvedValue(row);
    const res = await PATCH(request({ llcName: "Unwritable" }), params);
    expect(res.status).toBe(status);
    await expect(res.json()).resolves.toEqual({ error });
    expect(db.transaction).not.toHaveBeenCalled();
  });

  it.each([
    [null, 404],
    [{ ...draft, status: "PAID" }, 409],
    [{ ...draft, prepaidPaymentRef: "pi_preorder" }, 409],
    [{ ...draft, chargingAt: new Date() }, 409],
  ])("rejects a write when ownership or draft status changes during the request", async (row, status) => {
    session.getOwnedFiling.mockResolvedValueOnce(draft).mockResolvedValueOnce(row);
    db.update.mockResolvedValueOnce(null);
    const res = await PATCH(request({ llcZip: "bad", yearData: [{ taxYear: 2025 }] }), params);
    expect(res.status).toBe(status);
    expect(db.update).toHaveBeenCalledWith(expect.objectContaining({
      where: { id: "f1", status: "DRAFT", prepaidPaymentRef: null, chargingAt: null, testStatus: null, OR: [{ sessionId: "secret-session" }] },
    }));
    expect(db.upsert).not.toHaveBeenCalled();
  });

  it.each([
    { llcZip: 12345 },
    { llcName: "x".repeat(20_001) },
    { status: "PAID" },
    { yearData: [{ taxYear: 2025, rcsAdminNarrative: "staff only" }] },
    { taxYears: Array.from({ length: 21 }, () => 2025) },
    { yearData: Array.from({ length: 21 }, () => ({ taxYear: 2025 })) },
    { yearData: [{ taxYear: 2025 }, { taxYear: 2025 }] },
  ])("rejects wrong types, oversized fields and fields outside the allowlist", async (body) => {
    session.getOwnedFiling.mockResolvedValue(draft);
    expect((await PATCH(request(body), params)).status).toBe(400);
    expect(db.transaction).not.toHaveBeenCalled();
  });
});

describe("prepaid draft PATCH", () => {
  const original = {
    id: "prepaid1", status: "DRAFT", userId: "u1", prepaidPaymentRef: "pi_extra",
    prepaidSourceFilingId: "source1", prepaidAt: new Date("2026-12-17"), tier: "standard", amountPaid: 0, taxYears: [2025],
    ownerName: "Jane Owner", ownerItin: "912345678", ownerFtin: "old-ftin",
    ownerSsnCiphertext: "encrypted", ownerSsnLast4: "5678",
    ownerSsnSubmittedAt: new Date("2025-01-01"), ownerSsnSubmittedBy: "client",
    ownerSsnConfirmedAt: null,
  };
  let saved: Record<string, unknown>;
  const patch = (body: Record<string, unknown>) => PATCH(new Request("https://example.test/api/filings/prepaid1", {
    method: "PATCH", body: JSON.stringify(body),
  }), { params: { id: "prepaid1" } });

  beforeEach(() => {
    saved = { ...original };
    session.getOwnedFiling.mockImplementation(async () => ({ ...saved }));
    db.update.mockImplementation(async ({ data }) => ({ ...Object.assign(saved, data) }));
    db.update.mockClear();
    db.logChange.mockClear();
    db.enqueue.mockClear();
  });

  it("saves years and ignores an email rebind and an express tier without requoting", async () => {
    expect((await patch({ email: "other@example.test", tier: "express", taxYears: [2024, 2025] })).status).toBe(200);
    expect(saved).toMatchObject({ taxYears: [2024, 2025], tier: "standard", amountPaid: 0, userId: "u1" });
  });

  it("keeps the tier a pre-order was paid at", async () => {
    Object.assign(saved, { prepaidSourceFilingId: null, tier: "express", taxYears: [2026] });
    expect((await patch({ tier: "standard", llcName: "Updated LLC" })).status).toBe(200);
    expect(saved).toMatchObject({ tier: "express", llcName: "Updated LLC", amountPaid: 0 });
  });

  it("ignores even a malformed tier change while saving other fields", async () => {
    expect((await patch({ tier: null, llcName: "Updated LLC" })).status).toBe(200);
    expect(saved).toMatchObject({ tier: "standard", llcName: "Updated LLC", amountPaid: 0 });
  });

  it.each([{ ownerName: "New Owner" }, { ownerItin: "923456789" }, { ownerFtin: "new-ftin" }])("clears inherited SSN when owner identity changes: %j", async (body) => {
    expect((await patch(body)).status).toBe(200);
    expect(saved).toMatchObject({ ...body, ownerSsnCiphertext: null, ownerSsnLast4: null, ownerSsnSubmittedAt: null, ownerSsnSubmittedBy: null });
    expect(db.update).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({ ...body, ownerSsnCiphertext: null, ownerSsnLast4: null }),
    }));
    expect(db.logChange).toHaveBeenCalledWith(expect.objectContaining({ field: "ownerSsn", before: { ssn: "•••-••-••••" }, after: { ssn: null } }));
    expect(db.enqueue).toHaveBeenCalledExactlyOnceWith({
      data: [{
        kind: "admin.alert", filingId: "prepaid1", paymentRef: "filing:prepaid1",
        dedupeKey: "pay:filing:prepaid1:admin.alert:prepaid_ssn_cleared",
        payload: { code: "prepaid_ssn_cleared" },
      }],
      skipDuplicates: true,
    });
    expect(db.update).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({ status: "DRAFT", generatedPdfKey: null, reviewApprovedPdfKey: null, signedPdfKey: null, faxedPdfKey: null }),
      data: expect.objectContaining({ ownerSsnCiphertext: null }),
    }));
    const log = db.logChange.mock.calls[0][0];
    expect(JSON.stringify({ before: log.before, after: log.after, reason: log.reason })).not.toMatch(/5678|encrypted/);
  });

  it("keeps the SSN for a normalized equivalent name or blank taxpayer ID", async () => {
    expect((await patch({ ownerName: "  JANE   OWNER ", ownerFtin: "" })).status).toBe(200);
    expect(saved.ownerSsnCiphertext).toBe("encrypted");
    expect(db.logChange).not.toHaveBeenCalled();
    expect(db.enqueue).not.toHaveBeenCalled();
  });

  it.each(["generatedPdfKey", "reviewApprovedPdfKey", "signedPdfKey", "faxedPdfKey"])(
    "keeps inherited SSN without blocking the customer when a %s artefact exists", async (key) => {
      saved[key] = "package.pdf";
      expect((await patch({ ownerName: "New Owner" })).status).toBe(200);
      expect(saved).toMatchObject({ ownerName: "New Owner", ownerSsnCiphertext: "encrypted", ownerSsnLast4: "5678" });
      expect(db.enqueue).toHaveBeenCalledExactlyOnceWith({
        data: [{
          kind: "admin.alert", filingId: "prepaid1", paymentRef: "filing:prepaid1",
          dedupeKey: expect.stringMatching(/^pay:filing:prepaid1:admin\.alert:prepaid_ssn_owner_changed:[0-9a-f-]+$/),
          payload: { code: "prepaid_ssn_owner_changed" },
        }],
        skipDuplicates: true,
      });
      expect(db.logChange).not.toHaveBeenCalled();
    },
  );

  it("enqueues distinct alerts for two consecutive blocked inherited-SSN owner changes", async () => {
    saved.generatedPdfKey = "package.pdf";
    expect((await patch({ ownerName: "New Owner" })).status).toBe(200);
    expect((await patch({ ownerName: "Another Owner" })).status).toBe(200);
    expect(saved).toMatchObject({ ownerName: "Another Owner", ownerSsnCiphertext: "encrypted" });
    expect(db.enqueue).toHaveBeenCalledTimes(2);
    const alerts = db.enqueue.mock.calls.map(([args]) => args.data[0]);
    expect(new Set(alerts.map((alert) => alert.dedupeKey)).size).toBe(2);
    for (const alert of alerts) {
      expect(alert).toEqual({
        kind: "admin.alert", filingId: "prepaid1", paymentRef: "filing:prepaid1",
        dedupeKey: expect.stringMatching(/^pay:filing:prepaid1:admin\.alert:prepaid_ssn_owner_changed:[0-9a-f-]+$/),
        payload: { code: "prepaid_ssn_owner_changed" },
      });
    }
  });

  it("preserves an SSN entered after the prepaid payment", async () => {
    const submittedAt = new Date("2026-12-18");
    saved.ownerSsnSubmittedAt = submittedAt;
    expect((await patch({ ownerName: "New Owner" })).status).toBe(200);
    expect(saved).toMatchObject({ ownerName: "New Owner", ownerSsnCiphertext: "encrypted", ownerSsnSubmittedAt: submittedAt });
    expect(db.logChange).not.toHaveBeenCalled();
  });

  it("keeps a revoked draft bound to its original account while saving other fields", async () => {
    saved = { ...original, prepaidPaymentRef: null };
    expect((await patch({ email: "other@example.test", llcName: "Updated LLC" })).status).toBe(200);
    expect(saved).toMatchObject({ userId: "u1", llcName: "Updated LLC" });
  });

  it("rebinds an ordinary draft and persists other intake data in the same statement", async () => {
    saved = { ...original, prepaidPaymentRef: null, prepaidSourceFilingId: null };
    db.userUpsert.mockResolvedValueOnce({ id: "u2" });
    expect((await patch({ email: "other@example.test", reviewEmail: "other@example.test", llcName: "Changed LLC" })).status).toBe(200);
    expect(saved).toMatchObject({ userId: "u2", llcName: "Changed LLC" });
    const rebinding = db.update.mock.calls.filter(([args]) => args.data.userId === "u2");
    expect(rebinding).toHaveLength(1);
    expect(JSON.stringify(rebinding[0][0].data.validationIssuesJson)).toContain("other@example.test");
  });
});
