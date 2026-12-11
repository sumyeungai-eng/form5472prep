import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const session = vi.hoisted(() => ({
  getOwnedFiling: vi.fn(),
  bindFilingToEmail: vi.fn(),
}));
const db = vi.hoisted(() => {
  const update = vi.fn();
  const upsert = vi.fn();
  return {
    update,
    upsert,
    transaction: vi.fn(
      async (fn: (tx: {
        filing: { update: typeof update };
        filingYearData: { upsert: typeof upsert };
      }) => Promise<unknown>) =>
        fn({ filing: { update }, filingYearData: { upsert } }),
    ),
  };
});

vi.mock("@/lib/session", async (orig) => ({
  ...(await orig<typeof import("@/lib/session")>()),
  getOwnedFiling: session.getOwnedFiling,
  bindFilingToEmail: session.bindFilingToEmail,
}));
const findUnique = vi.hoisted(() => vi.fn());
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
vi.mock("@/lib/storage", () => ({
  del: vi.fn(),
}));

import { GET, PATCH } from "./route";
import { partnerTotalPriceCents, totalPriceCents } from "@/lib/pricing";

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

  it("requires owner postal code unless ownerNoPostalCode is true", async () => {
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
    expect(missing.status).toBe(400);
    await expect(missing.json()).resolves.toMatchObject({
      issues: [{ field: "ownerAddressPostal" }],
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

  it("rejects an ITIN-looking value in ownerFtin", async () => {
    const res = await PATCH(
      new Request("https://example.test/api/filings/filing_1", {
        method: "PATCH",
        body: JSON.stringify({ ownerFtin: "912-34-5678" }),
      }),
      { params: { id: "filing_1" } },
    );

    expect(res.status).toBe(400);
    await expect(res.json()).resolves.toMatchObject({
      issues: [
        {
          field: "ownerFtin",
          message: "This looks like a U.S. ITIN. Put it in the ITIN field instead.",
        },
      ],
    });
  });

  it("rejects degenerate EINs in incremental entity saves", async () => {
    const res = await PATCH(
      new Request("https://example.test/api/filings/filing_1", {
        method: "PATCH",
        body: JSON.stringify({ llcEin: "00-0000000" }),
      }),
      { params: { id: "filing_1" } },
    );

    expect(res.status).toBe(400);
    await expect(res.json()).resolves.toMatchObject({
      issues: [
        {
          field: "llcEin",
          message: "Enter the EIN exactly as it appears on your IRS letter.",
        },
      ],
    });
  });

  it("stores an empty FTIN string when the owner has no FTIN", async () => {
    const res = await PATCH(
      new Request("https://example.test/api/filings/filing_1", {
        method: "PATCH",
        body: JSON.stringify({ ownerHasFtin: false, ownerFtin: "SHOULD_CLEAR" }),
      }),
      { params: { id: "filing_1" } },
    );

    expect(res.status).toBe(200);
    const data = (db.update.mock.calls.at(-1)?.[0] as { data: Record<string, unknown> }).data;
    expect(data).toMatchObject({ ownerHasFtin: false, ownerFtin: "" });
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
