import { Prisma } from "@prisma/client";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { abandonedDraftAudience, findEligibleUsers, irsFilingDate, runCampaign } from "./reminders";

const { findMany, create, deleteMany, send, dashboardFilings, dashboardRow } = vi.hoisted(() => ({
  findMany: vi.fn(),
  dashboardFilings: vi.fn(),
  dashboardRow: vi.fn(() => null),
  create: vi.fn(),
  deleteMany: vi.fn(),
  send: {
    january: vi.fn(),
    march: vi.fn(),
    april: vi.fn(),
    september: vi.fn(),
  },
}));
vi.mock("@/lib/prisma", () => ({
  prisma: {
    user: { findMany }, reminderSent: { create, deleteMany },
    filing: { findMany: dashboardFilings },
    einApplication: { findMany: async () => [] },
    itinApplication: { findMany: async () => [] },
    message: { groupBy: async () => [] },
  },
}));
vi.mock("@/lib/session", () => ({
  requireUser: async () => ({ id: "u1", email: "owner@example.test" }),
  claimAccountFilings: async () => ({ userId: "u1" }),
}));
vi.mock("next-intl/server", () => ({
  getTranslations: async () => Object.assign((key: string) => key, { has: () => true }),
  getLocale: async () => "en",
}));
vi.mock("@/app/(app)/dashboard/DashboardRow", () => ({ DashboardRow: dashboardRow }));
vi.mock("@/lib/email", () => ({
  sendJanuaryReminderEmail: send.january,
  sendMarchReminderEmail: send.march,
  sendAprilReminderEmail: send.april,
  sendSeptemberReminderEmail: send.september,
}));

function account(id: string) {
  return {
    id,
    email: `${id}@example.test`,
    locale: "en",
    filings: [],
    einApplications: [],
    extensionApplications: [],
  };
}

const priorFiling = { llcName: "Prior LLC", taxYears: [2024] };
const paidApplication = { userId: { not: null }, paidAt: { not: null }, status: { not: "CANCELLED" } };
const qualifyingEin = {
  ...paidApplication,
  AND: [
    { OR: [{ llcMembers: 1 }, { llcMembers: null }] },
    { OR: [{ businessType: "LLC" }, { businessType: null }] },
  ],
};
const onTime = new Date("2027-04-15T15:00:00Z");
const filingDate = new Date("2027-04-15T00:00:00Z");
const late = new Date("2027-04-16T18:00:00Z");
const extension = { taxYear: 2026, llcName: "Extended LLC", faxDeliveredAt: onTime };
const priorPurchase = { llcName: "EIN LLC", paidAt: new Date("2025-12-31T23:59:59.999Z"), ownerCitizenship: null, llcFormedDate: null };

beforeEach(() => vi.resetAllMocks());
afterEach(() => vi.restoreAllMocks());

describe("irsFilingDate", () => {
  it.each(["2027-04-15T15:00:00Z", "2027-04-16T03:00:00Z"])("converts %s to April 15 in Denver", (at) => {
    expect(irsFilingDate(new Date(at))).toEqual(filingDate);
  });
});

describe("findEligibleUsers", () => {
  it.each(["january", "march", "april"] as const)("skips %s reminders for users whose fax is being retried for the target year", async (campaign) => {
    findMany.mockResolvedValueOnce([
      { ...account("failed-current"), filings: [{ llcName: "Example LLC", taxYears: [2024, 2025], status: "FAILED" }] },
      { ...account("faxed-current"), filings: [{ llcName: "Example LLC", taxYears: [2025], status: "FAXED" }] },
      { ...account("failed-prior"), filings: [{ ...priorFiling, status: "FAILED" }] },
    ]);

    await expect(findEligibleUsers(campaign, 2025)).resolves.toEqual([
      { userId: "failed-prior", email: "failed-prior@example.test", locale: "en", previousLlcNames: ["Prior LLC"] },
    ]);
    expect(findMany.mock.lastCall?.[0].select.filings.where).toEqual({
      partnerId: null,
      status: { in: ["PAID", "PDF_GENERATED", "SIGNATURE_PENDING", "SIGNED_UPLOADED", "FAXED", "CONFIRMED", "FAILED"] },
    });
  });

  it.each(["january", "march", "april", "september"] as const)(
    "excludes partner filings, prepaid drafts for the target year, opt-outs, and prior sends from %s at the query boundary",
    async (campaign) => {
      findMany.mockResolvedValueOnce([]);
      await findEligibleUsers(campaign, 2025);
      expect(findMany.mock.lastCall?.[0].where).toMatchObject({
        emailMarketingOptOut: false,
        reminders: { none: { campaign, year: 2025 } },
        filings: { none: { OR: [
          { partnerId: { not: null } },
          { status: "DRAFT", prepaidPaymentRef: { not: null }, prepaidTaxYear: 2025 },
        ] } },
      });
    },
  );

  it("limits EINs at the query boundary to LLC or null business type, one or unknown member count, and paid account purchases", async () => {
    findMany.mockResolvedValueOnce([
      { ...account("before"), einApplications: [priorPurchase] },
      {
        ...account("at-cutoff"),
        einApplications: [{ ...priorPurchase, paidAt: new Date("2026-01-01T00:00:00Z") }],
      },
      {
        ...account("after"),
        einApplications: [{ ...priorPurchase, paidAt: new Date("2026-01-02T00:00:00Z") }],
      },
      { ...account("itin-only"), itinApplications: [priorPurchase] },
    ]);

    await expect(findEligibleUsers("january", 2025)).resolves.toMatchObject([
      { userId: "before", previousLlcNames: ["EIN LLC"] },
    ]);
    const { where, select } = findMany.mock.lastCall?.[0];
    expect(where.OR).toEqual([
      { filings: { some: select.filings.where } },
      { einApplications: { some: qualifyingEin } },
      { extensionApplications: { some: { ...paidApplication, taxYear: { lte: 2025 } } } },
    ]);
    expect(select.einApplications).toEqual({
      where: qualifyingEin,
      select: { llcName: true, paidAt: true, ownerCitizenship: true, llcFormedDate: true },
    });
    expect(select).not.toHaveProperty("itinApplications");
  });

  it.each(["2027-01-05", "2027-01", "2027", "Jan 5, 2027"])(
    "excludes EINs formed in %s from prior-year eligibility and LLC names",
    async (llcFormedDate) => {
      const futureEin = { ...priorPurchase, llcFormedDate };
      findMany.mockResolvedValueOnce([
        { ...account("ein-only"), einApplications: [futureEin] },
        { ...account("direct"), filings: [priorFiling], einApplications: [futureEin] },
      ]);

      await expect(findEligibleUsers("january", 2026)).resolves.toMatchObject([
        { userId: "direct", previousLlcNames: ["Prior LLC"] },
      ]);
    },
  );

  it.each(["january", "march", "april"] as const)(
    "uses the earliest paid filing year for %s eligibility and LLC names",
    async (campaign) => {
      const laterFiling = { llcName: "Future LLC", taxYears: [2027] };
      const qualifyingFiling = { llcName: "Acme LLC", taxYears: [2027, 2025] };
      findMany.mockResolvedValueOnce([
        { ...account("future-only"), filings: [laterFiling] },
        { ...account("no-years"), filings: [{ ...laterFiling, taxYears: [] }] },
        {
          ...account("qualifying"),
          filings: [laterFiling, qualifyingFiling],
          einApplications: [{ ...priorPurchase, llcName: " ACME LLC " }],
        },
        {
          ...account("already-filed"),
          filings: [{ ...qualifyingFiling, taxYears: [2025, 2026] }],
          einApplications: [priorPurchase],
        },
      ]);

      await expect(findEligibleUsers(campaign, 2026)).resolves.toMatchObject([
        { userId: "qualifying", previousLlcNames: ["Acme LLC"] },
      ]);
    },
  );

  it.each(["2026-11-30", "soon", null, "2027 or 2028", "12027"])(
    "includes qualifying EIN purchases with formation date %s",
    async (llcFormedDate) => {
      findMany.mockResolvedValueOnce([
        { ...account("ein-only"), einApplications: [{ ...priorPurchase, llcFormedDate }] },
      ]);

      await expect(findEligibleUsers("january", 2026)).resolves.toMatchObject([
        { userId: "ein-only", previousLlcNames: ["EIN LLC"] },
      ]);
    },
  );

  it("excludes US-citizen EIN owners and includes foreign and unknown citizenship", async () => {
    const usCitizenships = [
      "US", " usa ", "U.S.", "U.S.A.", "U. S.", " United   States ", "UNITED STATES OF AMERICA",
      "United States (US)", "American", "american citizen", "US citizen", "UK/US", "dual: UK and US", "UK (U.S.A.)",
    ];
    const otherCitizenships = [
      "Canada", "Russia", "Australia", "Belarus", "Cyprus", "Mauritius", "Unknown", null,
      "non-US", "non-U.S.", "Latin American", "South American", "Central American",
    ];
    findMany.mockResolvedValueOnce([
      ...usCitizenships.map((ownerCitizenship, index) => ({
        ...account(`us-${index}`),
        einApplications: [{ ...priorPurchase, ownerCitizenship }],
      })),
      ...otherCitizenships.map((ownerCitizenship, index) => ({
        ...account(`other-${index}`),
        einApplications: [{ ...priorPurchase, ownerCitizenship }],
      })),
      {
        ...account("direct"),
        filings: [priorFiling],
        einApplications: [{ ...priorPurchase, ownerCitizenship: "US" }],
      },
    ]);

    await expect(findEligibleUsers("january", 2025)).resolves.toMatchObject([
      ...otherCitizenships.map((_, index) => ({ userId: `other-${index}`, previousLlcNames: ["EIN LLC"] })),
      { userId: "direct", previousLlcNames: ["Prior LLC"] },
    ]);
  });

  it.each(["january", "march", "april"] as const)("removes closed LLCs from %s", async (campaign) => {
    const finalFiling = { llcName: "Closed LLC", taxYears: [2024, 2023], isFinalReturn: true };
    const closedEin = { ...priorPurchase, llcName: " closed llc " };
    findMany.mockResolvedValueOnce([
      {
        ...account("closed-only"),
        filings: [finalFiling],
        einApplications: [closedEin],
        extensionApplications: [{ ...extension, taxYear: 2024, llcName: "CLOSED LLC" }],
      },
      {
        ...account("open-extension"),
        filings: [finalFiling],
        extensionApplications: [{ ...extension, taxYear: 2024, llcName: "Extension-only Name" }],
      },
      {
        ...account("mixed"),
        filings: [finalFiling],
        einApplications: [closedEin, { ...priorPurchase, llcName: "Open LLC" }],
        extensionApplications: [{ ...extension, taxYear: 2024, llcName: "CLOSED LLC" }],
      },
      { ...account("future-final"), filings: [{ ...finalFiling, taxYears: [2027, 2024] }] },
      { ...account("current-final"), filings: [{ ...finalFiling, taxYears: [2024, 2026] }] },
      { ...account("unnamed"), filings: [{ ...finalFiling, llcName: " " }] },
      {
        ...account("unnamed-open"),
        filings: [finalFiling, { ...priorFiling, llcName: null, isFinalReturn: false }],
      },
      {
        ...account("unnamed-final"),
        filings: [finalFiling, { ...finalFiling, llcName: null }],
      },
      {
        ...account("unnamed-extension"),
        filings: [finalFiling],
        extensionApplications: [{ ...extension, taxYear: 2026, llcName: null, faxDeliveredAt: null }],
      },
      {
        ...account("unnamed-future-extension"),
        filings: [finalFiling],
        extensionApplications: [{ ...extension, taxYear: 2027, llcName: null }],
      },
      {
        ...account("unnamed-ein"),
        filings: [finalFiling],
        einApplications: [{ ...priorPurchase, llcName: " " }],
      },
      {
        ...account("unnamed-future-ein"),
        filings: [finalFiling],
        einApplications: [{ ...priorPurchase, llcName: " ", llcFormedDate: "2027" }],
      },
    ]);

    await expect(findEligibleUsers(campaign, 2026)).resolves.toMatchObject([
      { userId: "open-extension", previousLlcNames: ["Extension-only Name"] },
      { userId: "mixed", previousLlcNames: ["Open LLC"] },
      { userId: "future-final", previousLlcNames: ["Closed LLC"] },
      { userId: "unnamed", previousLlcNames: [] },
      { userId: "unnamed-open", previousLlcNames: [] },
      { userId: "unnamed-extension", previousLlcNames: [] },
      { userId: "unnamed-ein", previousLlcNames: [] },
    ]);
    expect(findMany.mock.lastCall?.[0].select.filings.select.isFinalReturn).toBe(true);
  });

  it.each(["january", "march", "april"] as const)(
    "excludes only on-time delivered extensions from %s and retains paid LLC names",
    async (campaign) => {
      const priorCustomer = { ...account("direct"), filings: [priorFiling] };
      findMany.mockResolvedValueOnce([
        { ...account("extended"), extensionApplications: [extension] },
        { ...account("undelivered"), extensionApplications: [{ ...extension, faxDeliveredAt: null }] },
        { ...account("late"), extensionApplications: [{ ...extension, faxDeliveredAt: late }] },
        {
          ...priorCustomer,
          einApplications: [
            { ...priorPurchase, llcName: "Prior LLC" },
            priorPurchase,
            { llcName: "Post-cutoff LLC", paidAt: new Date("2027-01-02T00:00:00Z") },
          ],
          extensionApplications: [
            { ...extension, taxYear: null, llcName: "Unknown Year LLC" },
            { ...extension, taxYear: 2024, llcName: "  " },
          ],
        },
      ]);
      await expect(findEligibleUsers(campaign, 2026)).resolves.toMatchObject([
        { userId: "undelivered", previousLlcNames: ["Extended LLC"] },
        { userId: "late", previousLlcNames: ["Extended LLC"] },
        { userId: "direct", previousLlcNames: ["Prior LLC", "EIN LLC"] },
      ]);
      expect(findMany.mock.lastCall?.[0].select.extensionApplications).toEqual({
        where: paidApplication,
        select: { llcName: true, taxYear: true, faxDeliveredAt: true },
      });
    },
  );

  it.each(["january", "march", "april"] as const)(
    "uses only paid extensions from the target year or earlier for %s eligibility and LLC names",
    async (campaign) => {
      const laterExtension = { ...extension, taxYear: 2027, llcName: "Future LLC", faxDeliveredAt: null };
      findMany.mockResolvedValueOnce([
        { ...account("future-only"), extensionApplications: [laterExtension] },
        { ...account("unknown-only"), extensionApplications: [{ ...extension, taxYear: null }] },
        {
          ...account("same-year"),
          extensionApplications: [{ ...extension, faxDeliveredAt: late }, laterExtension],
        },
        {
          ...account("earlier-year"),
          extensionApplications: [{ ...extension, taxYear: 2025, faxDeliveredAt: null }, laterExtension],
        },
      ]);

      await expect(findEligibleUsers(campaign, 2026)).resolves.toMatchObject([
        { userId: "same-year", previousLlcNames: ["Extended LLC"] },
        { userId: "earlier-year", previousLlcNames: ["Extended LLC"] },
      ]);
    },
  );

  it("names only distinct, non-blank LLCs with on-time delivered extensions for September", async () => {
    findMany.mockResolvedValueOnce([
      {
        ...account("extended"),
        filings: [{ ...priorFiling, llcName: extension.llcName, isFinalReturn: true }],
        einApplications: [priorPurchase],
        extensionApplications: [
          extension,
          { ...extension, llcName: " EXTENDED LLC " },
          { ...extension, llcName: " " },
          { ...extension, llcName: "Second Extended LLC" },
          { ...extension, llcName: "Wrong Year LLC", taxYear: 2024 },
          { ...extension, llcName: "Late LLC", faxDeliveredAt: late },
          { ...extension, llcName: "Undelivered LLC", faxDeliveredAt: null },
        ],
      },
      { ...account("already-filed"), extensionApplications: [extension], filings: [{ taxYears: [2026] }] },
      { ...account("undelivered"), extensionApplications: [{ ...extension, faxDeliveredAt: null }] },
      { ...account("late"), extensionApplications: [{ ...extension, faxDeliveredAt: late }] },
      { ...account("unspecified"), extensionApplications: [{ ...extension, taxYear: null }] },
      { ...account("other-year"), extensionApplications: [{ ...extension, taxYear: 2024 }] },
    ]);
    await expect(findEligibleUsers("september", 2026)).resolves.toMatchObject([
      {
        userId: "extended",
        previousLlcNames: ["Extended LLC", "Second Extended LLC"],
        extensionTransmittedAt: filingDate,
      },
    ]);
    expect(findMany.mock.lastCall?.[0].where.OR).toEqual([
      { extensionApplications: { some: { ...paidApplication, taxYear: 2026, faxDeliveredAt: { not: null } } } },
    ]);
  });
});

describe("runCampaign", () => {
  beforeEach(() => vi.useFakeTimers({ toFake: ["Date"] }));
  afterEach(() => vi.useRealTimers());

  it.each([
    ["2026-12-13T12:00:00Z", 2026],
    ["2027-01-01T03:00:00Z", 2026], // Still December 31 in Denver.
    ["2027-01-12T12:00:00Z", 2027],
  ])("blocks live January sends on %s for unfinished tax year %i but still counts a dry run", async (now, taxYear) => {
    vi.setSystemTime(new Date(now));
    await expect(runCampaign({ campaign: "january", taxYear })).resolves.toMatchObject({
      attempted: 0,
      sent: 0,
      errors: [{ userId: "-", message: `tax year ${taxYear} has not ended` }],
    });
    expect(findMany).not.toHaveBeenCalled();

    findMany.mockResolvedValueOnce([{ ...account("prior"), filings: [priorFiling] }]);
    await expect(runCampaign({ campaign: "january", taxYear, dryRun: true })).resolves.toMatchObject({
      attempted: 1,
      sent: 1,
      errors: [],
    });
    expect(create).not.toHaveBeenCalled();
    expect(send.january).not.toHaveBeenCalled();
  });

  it("sends the January reminder for tax year 2026 on January 12, 2027", async () => {
    vi.setSystemTime(new Date("2027-01-12T12:00:00Z"));
    findMany.mockResolvedValueOnce([{ ...account("prior"), filings: [priorFiling] }]);

    await expect(runCampaign({ campaign: "january", taxYear: 2026 })).resolves.toMatchObject({
      attempted: 1,
      sent: 1,
      errors: [],
    });
    expect(send.january).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ taxYearToFile: 2026 }));
  });

  it.each([1e309, 2026.5, 1999, 2101, "2026", null])("rejects invalid tax year %s before querying", async (taxYear) => {
    await expect(runCampaign({ campaign: "april", taxYear: taxYear as number, dryRun: true }))
      .resolves.toMatchObject({
        attempted: 0,
        sent: 0,
        errors: [{ userId: "-", message: "invalid taxYear" }],
      });
    expect(findMany).not.toHaveBeenCalled();
    expect(create).not.toHaveBeenCalled();
    expect(send.april).not.toHaveBeenCalled();
  });

  it("passes the recipient, locale, and extension filing date to the September sender", async () => {
    vi.setSystemTime(new Date("2027-10-15T23:59:59.999Z"));
    findMany.mockResolvedValueOnce([
      { ...account("extension-only"), locale: "fr", extensionApplications: [extension] },
    ]);

    await expect(runCampaign({ campaign: "september", taxYear: 2026 })).resolves.toMatchObject({ sent: 1 });
    expect(send.september).toHaveBeenCalledExactlyOnceWith({
      email: "extension-only@example.test",
      locale: "fr",
      taxYearToFile: 2026,
      previousLlcNames: ["Extended LLC"],
      extensionTransmittedAt: filingDate,
      startLink: expect.any(String),
      unsubscribeUrl: expect.any(String),
    });
  });

  it("reports a failed claim and skips only a known Prisma unique violation silently", async () => {
    vi.setSystemTime(new Date("2026-01-10T14:00:00Z"));
    findMany.mockResolvedValueOnce([
      { ...account("failed"), filings: [priorFiling] },
      { ...account("duplicate"), filings: [priorFiling] },
    ]);
    create.mockRejectedValueOnce(new Error("database unavailable")).mockRejectedValueOnce(
      new Prisma.PrismaClientKnownRequestError("Unique constraint failed", { code: "P2002", clientVersion: "6" }),
    );

    await expect(runCampaign({ campaign: "january", taxYear: 2025 })).resolves.toMatchObject({
      attempted: 2,
      sent: 0,
      failed: 1,
      errors: [{ userId: "failed", message: "database unavailable" }],
    });
    expect(send.january).not.toHaveBeenCalled();
  });

  it("reports the send error and the failure to release its claim", async () => {
    vi.setSystemTime(new Date("2027-01-10T14:00:00Z"));
    findMany.mockResolvedValueOnce([{ ...account("prior"), filings: [priorFiling] }]);
    send.january.mockRejectedValueOnce(new Error("send failed"));
    deleteMany.mockRejectedValueOnce(new Error("database unavailable"));

    await expect(runCampaign({ campaign: "january", taxYear: 2026 })).resolves.toMatchObject({
      attempted: 1,
      sent: 0,
      failed: 1,
      errors: [
        { userId: "prior", message: "send failed" },
        { userId: "prior", message: "Could not release reminder claim. Delete the ReminderSent row before retrying. database unavailable" },
      ],
    });
    expect(deleteMany).toHaveBeenCalledWith({ where: { userId: "prior", year: 2026, campaign: "january" } });
  });

  it.each(["january", "march"] as const)("blocks %s sends after the rolled original deadline but still counts a dry-run audience", async (campaign) => {
    vi.setSystemTime(new Date("2028-04-19T12:00:00Z"));
    await expect(runCampaign({ campaign, taxYear: 2027 })).resolves.toMatchObject({
      attempted: 0,
      sent: 0,
      errors: [{ userId: "-", message: `${campaign} reminder after the deadline` }],
    });
    expect(findMany).not.toHaveBeenCalled();

    findMany.mockResolvedValueOnce([{ ...account("prior"), filings: [priorFiling] }]);
    await expect(runCampaign({ campaign, taxYear: 2027, dryRun: true })).resolves.toMatchObject({
      attempted: 1,
      sent: 1,
      errors: [],
    });
    expect(create).not.toHaveBeenCalled();
    expect(send[campaign]).not.toHaveBeenCalled();
  });

  it("blocks September sends after the rolled extended deadline but still counts a dry-run audience", async () => {
    vi.setSystemTime(new Date("2028-10-17T12:00:00Z"));
    await expect(runCampaign({ campaign: "september", taxYear: 2027 })).resolves.toMatchObject({
      attempted: 0,
      sent: 0,
      errors: [{ userId: "-", message: "september reminder after the extended deadline" }],
    });
    expect(findMany).not.toHaveBeenCalled();

    findMany.mockResolvedValueOnce([{
      ...account("extended"),
      extensionApplications: [{ ...extension, taxYear: 2027, faxDeliveredAt: new Date("2028-04-18T15:00:00Z") }],
    }]);
    await expect(runCampaign({ campaign: "september", taxYear: 2027, dryRun: true })).resolves.toMatchObject({
      attempted: 1,
      sent: 1,
      errors: [],
    });
    expect(create).not.toHaveBeenCalled();
    expect(send.september).not.toHaveBeenCalled();
  });

  it("blocks April sends through the rolled deadline but still counts a dry-run audience", async () => {
    vi.setSystemTime(new Date("2028-04-19T03:00:00Z"));
    await expect(runCampaign({ campaign: "april", taxYear: 2027 })).resolves.toMatchObject({
      attempted: 0,
      sent: 0,
      errors: [{ userId: "-", message: "april reminder before the deadline" }],
    });
    expect(findMany).not.toHaveBeenCalled();

    findMany.mockResolvedValueOnce([{ ...account("prior"), filings: [priorFiling] }]);
    await expect(runCampaign({ campaign: "april", taxYear: 2027, dryRun: true })).resolves.toMatchObject({
      attempted: 1,
      sent: 1,
      errors: [],
    });
    expect(create).not.toHaveBeenCalled();
    expect(send.april).not.toHaveBeenCalled();
  });

  it("allows April sends on the IRS filing day after the rolled deadline", async () => {
    vi.setSystemTime(new Date("2028-04-19T12:00:00Z"));
    findMany.mockResolvedValueOnce([{ ...account("prior"), filings: [priorFiling] }]);

    await expect(runCampaign({ campaign: "april", taxYear: 2027 })).resolves.toMatchObject({
      attempted: 1,
      sent: 1,
      errors: [],
    });
    expect(send.april).toHaveBeenCalledOnce();
  });

  it("allows April sends on the 183rd IRS filing day after the rolled deadline", async () => {
    vi.setSystemTime(new Date("2028-10-19T03:00:00Z")); // October 18 in Denver.
    findMany.mockResolvedValueOnce([{ ...account("prior"), filings: [priorFiling] }]);

    await expect(runCampaign({ campaign: "april", taxYear: 2027 })).resolves.toMatchObject({
      attempted: 1,
      sent: 1,
      errors: [],
    });
    expect(send.april).toHaveBeenCalledOnce();
  });

  it("blocks April sends on the 184th IRS filing day but still counts a dry-run audience", async () => {
    vi.setSystemTime(new Date("2028-10-19T06:00:00Z"));

    await expect(runCampaign({ campaign: "april", taxYear: 2027 })).resolves.toMatchObject({
      attempted: 0,
      sent: 0,
      errors: [{ userId: "-", message: "april reminder too long after the deadline" }],
    });
    expect(findMany).not.toHaveBeenCalled();

    findMany.mockResolvedValueOnce([{ ...account("prior"), filings: [priorFiling] }]);
    await expect(runCampaign({ campaign: "april", taxYear: 2027, dryRun: true })).resolves.toMatchObject({
      attempted: 1,
      sent: 1,
      errors: [],
    });
    expect(create).not.toHaveBeenCalled();
    expect(send.april).not.toHaveBeenCalled();
  });

  it("allows March sends on the rolled original due day", async () => {
    vi.setSystemTime(new Date("2028-04-18T20:00:00Z"));
    findMany.mockResolvedValueOnce([{ ...account("prior"), filings: [priorFiling] }]);

    await expect(runCampaign({ campaign: "march", taxYear: 2027 })).resolves.toMatchObject({
      attempted: 1,
      sent: 1,
      errors: [],
    });
    expect(send.march).toHaveBeenCalledOnce();
  });

  it("allows September sends while it is still the rolled extended due day in Denver", async () => {
    vi.setSystemTime(new Date("2028-10-17T03:00:00Z"));
    findMany.mockResolvedValueOnce([{
      ...account("extended"),
      extensionApplications: [{ ...extension, taxYear: 2027, faxDeliveredAt: new Date("2028-04-18T15:00:00Z") }],
    }]);

    await expect(runCampaign({ campaign: "september", taxYear: 2027 })).resolves.toMatchObject({
      attempted: 1,
      sent: 1,
      errors: [],
    });
    expect(send.september).toHaveBeenCalledOnce();
  });
});

describe("abandonedDraftAudience", () => {
  it("filters documentation accounts before a reminder slot is claimed", () => {
    expect(abandonedDraftAudience().user).toMatchObject({
      is: { NOT: expect.arrayContaining([
        { email: { endsWith: "@example.com", mode: "insensitive" } },
        { email: { endsWith: ".test", mode: "insensitive" } },
      ]) },
    });
  });

  it("excludes partner drafts and other drafts of customers with any partner filing", () => {
    const where = abandonedDraftAudience();
    expect(where.partnerId).toBeNull();
    expect(where.user).toMatchObject({
      is: { filings: { none: { OR: expect.arrayContaining([{ partnerId: { not: null } }]) } } },
    });
  });

  it("excludes customers who already paid for a filing", () => {
    const where = abandonedDraftAudience();
    const none = where.user && "is" in where.user ? where.user.is?.filings?.none : undefined;
    expect(none).toBeTruthy();
    const or = (none as { OR?: unknown[] }).OR ?? [];
    expect(or).toContainEqual({ status: { in: expect.arrayContaining(["PAID", "CONFIRMED"]) } });
    expect(or).toContainEqual({ stripePaymentId: { not: null } });
  });

  it("only reminds about drafts that name a company and are still live", () => {
    const where = abandonedDraftAudience();
    expect(where.status).toBe("DRAFT");
    expect(where.llcName).toEqual({ not: null });
    expect(where.adminHidden).toBe(false);
    expect(where.supersededAt).toBeNull();
  });
});

describe("dashboard renewal coverage and prepaid drafts", () => {
  const prior = {
    id: "prior", status: "PAID", llcName: "Example LLC", taxYears: [2025],
    tier: "standard", updatedAt: new Date("2026-11-20"), amountPaid: 14900,
  };
  const draft = {
    ...prior, id: "draft", status: "DRAFT", taxYears: [],
    prepaidTaxYear: 2026, prepaidPaymentRef: "pi_extra", prepaidAmountCents: 9900, stripePaymentId: null,
  };

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2027-01-12T12:00:00Z"));
    dashboardRow.mockReturnValue(null);
  });
  afterEach(() => vi.useRealTimers());

  it("counts the prepaid year as covered even when the edited taxYears are empty", async () => {
    const { default: DashboardPage } = await import("@/app/(app)/dashboard/page");
    dashboardFilings.mockResolvedValueOnce([prior, draft]);
    expect(renderToStaticMarkup(await DashboardPage())).not.toContain('href="/start"');
    dashboardFilings.mockResolvedValueOnce([prior, { ...draft, prepaidPaymentRef: null }]);
    expect(renderToStaticMarkup(await DashboardPage())).toContain('href="/start"');
  });

  it("passes the finish-and-submit label and prepaid amount to the dashboard row", async () => {
    const { default: DashboardPage } = await import("@/app/(app)/dashboard/page");
    dashboardFilings.mockResolvedValueOnce([{ ...draft, prepaidTaxYear: 2025, taxYears: [2025] }]);
    renderToStaticMarkup(await DashboardPage());
    expect(dashboardRow).toHaveBeenLastCalledWith(expect.objectContaining({
      statusLabel: "Draft · Prepaid — finish and submit", amountPaid: 9900, canDelete: false,
    }), expect.anything());
  });

  it("tells a pre-order customer to wait for our email while the year has no Form 1120", async () => {
    const { default: DashboardPage } = await import("@/app/(app)/dashboard/page");
    dashboardFilings.mockResolvedValueOnce([draft]);
    renderToStaticMarkup(await DashboardPage());
    expect(dashboardRow).toHaveBeenLastCalledWith(expect.objectContaining({
      statusLabel: "Pre-order paid — we'll email you in January", amountPaid: 9900, canDelete: false,
    }), expect.anything());

    dashboardFilings.mockResolvedValueOnce([{ ...draft, isFinalReturn: true, dissolvedAt: null }]);
    renderToStaticMarkup(await DashboardPage());
    expect(dashboardRow).toHaveBeenLastCalledWith(expect.objectContaining({
      statusLabel: "Pre-order paid. If your LLC closed before 31 December 2026, add the closing date to finish now.",
    }), expect.anything());
  });
});
