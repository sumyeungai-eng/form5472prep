import { FilingStatus, Prisma } from "@prisma/client";
import { PAID_FILING_STATUSES } from "@/lib/admin/traffic";
import { prisma } from "@/lib/prisma";
import {
  sendAprilReminderEmail,
  sendJanuaryReminderEmail,
  sendMarchReminderEmail,
  sendSeptemberReminderEmail,
} from "@/lib/email";
import { makeMagicLink } from "@/lib/magicLink";
import { effectiveDueDateUtc, isExtensionValid } from "@/lib/schemas";
import { makeUnsubscribeLink } from "@/lib/unsubscribeToken";

// Exclude documentation domains before applying cohort limits. A test account
// must never consume the send slot of a real recipient or trigger a daily 422.
const reservedRecipients: Prisma.UserWhereInput[] = [
  "@example.com", "@example.net", "@example.org", ".example.com", ".example.net", ".example.org",
  ".invalid", ".test", ".example", ".localhost",
].map(endsWith => ({ email: { endsWith, mode: "insensitive" } }));

export type Campaign = "january" | "march" | "april" | "september";

// Filing statuses that mean "they paid us money for this year" — used to
// 1) identify customers eligible for the reminder, and 2) skip users who
// have already filed for the year we'd be reminding about.
const PAID_STATUSES: FilingStatus[] = [
  FilingStatus.PAID,
  FilingStatus.PDF_GENERATED,
  FilingStatus.SIGNATURE_PENDING,
  FilingStatus.SIGNED_UPLOADED,
  FilingStatus.FAXED,
  FilingStatus.CONFIRMED,
  FilingStatus.FAILED,
];

export type EligibleUser = {
  locale?: string | null;
  userId: string;
  email: string;
  previousLlcNames: string[];
  extensionTransmittedAt?: Date;
};

// Returns the tax year being reminded about for a given send date. Filings
// for tax year N are due in year N+1, so a send in calendar year Y
// reminds about tax year Y-1.
export function taxYearForSend(sendDate = new Date()): number {
  return sendDate.getUTCFullYear() - 1;
}

export function isValidReminderTaxYear(taxYear: unknown): taxYear is number {
  return typeof taxYear === "number" && Number.isInteger(taxYear) && taxYear >= 2000 && taxYear <= 2100;
}

const irsFilingDateFormat = new Intl.DateTimeFormat("en-US", {
  timeZone: "America/Denver",
  year: "numeric",
  month: "numeric",
  day: "numeric",
});

// Deadline rules compare date-only values, so use the delivery day in Ogden, Utah.
export function irsFilingDate(at: Date): Date {
  const parts = Object.fromEntries(irsFilingDateFormat.formatToParts(at).map(({ type, value }) => [type, value]));
  return new Date(Date.UTC(Number(parts.year), Number(parts.month) - 1, Number(parts.day)));
}

function isUsCitizenship(citizenship: string | null): boolean {
  const normalized = citizenship?.trim().toLowerCase().replace(/\s+/g, " ") ?? "";
  return normalized === "american" || normalized === "american citizen"
    || /(?<!\bnon[- ])\b(?:u\.? ?s(?:\.? ?a)?|united states(?: of america)?)\b/.test(normalized);
}

function formationYear(formedDate: string | null): number | null {
  const iso = formedDate?.trim().match(/^(\d{4})(?:-\d{2}(?:-\d{2})?)?$/);
  if (iso) return Number(iso[1]);

  const years = formedDate?.match(/(?<!\d)(?:19\d{2}|20\d{2}|2100)(?!\d)/g);
  return years?.length === 1 ? Number(years[0]) : null;
}

// Select candidate accounts in one query, then check filing years, extension
// coverage, and purchase dates from the eager-loaded relations.
export async function findEligibleUsers(
  campaign: Campaign,
  taxYear: number,
): Promise<EligibleUser[]> {
  const cutoff = new Date(Date.UTC(taxYear + 1, 0, 1));
  const paidApplication = {
    userId: { not: null },
    paidAt: { not: null },
    status: { not: "CANCELLED" },
  } as const;
  const paidEin = {
    ...paidApplication,
    AND: [
      { OR: [{ llcMembers: 1 }, { llcMembers: null }] },
      { OR: [{ businessType: "LLC" }, { businessType: null }] },
    ],
  };
  const paidFiling = { partnerId: null, status: { in: PAID_STATUSES } };
  const qualifyingExtension = { ...paidApplication, taxYear: { lte: taxYear } };
  const extended = campaign === "september";

  // shortcut: Applications with no userId are skipped by the account relations
  // because there is no account for a magic link or an unsubscribe link.
  const users = await prisma.user.findMany({
    where: {
      emailMarketingOptOut: false,
      NOT: reservedRecipients,
      filings: { none: { OR: [
        { partnerId: { not: null } },
        { status: "DRAFT", prepaidPaymentRef: { not: null }, prepaidTaxYear: taxYear },
      ] } },
      reminders: { none: { year: taxYear, campaign } },
      OR: extended
        ? [{ extensionApplications: { some: { ...paidApplication, taxYear, faxDeliveredAt: { not: null } } } }]
        : [
            { filings: { some: paidFiling } },
            { einApplications: { some: paidEin } },
            { extensionApplications: { some: qualifyingExtension } },
          ],
    },
    select: {
      id: true,
      email: true,
      locale: true,
      filings: {
        where: paidFiling,
        select: { llcName: true, taxYears: true, isFinalReturn: true },
      },
      einApplications: {
        where: paidEin,
        select: { llcName: true, paidAt: true, ownerCitizenship: true, llcFormedDate: true },
      },
      extensionApplications: {
        where: paidApplication,
        select: { llcName: true, taxYear: true, faxDeliveredAt: true },
      },
    },
  });

  return users.flatMap((u) => {
    // shortcut: Coverage is per account, so someone who filed for one LLC
    // gets no reminder for a second. Track per entity if multi-LLC customers become common.
    if (u.filings.some((f) => f.taxYears.includes(taxYear))) return [];

    const qualifyingFilings = u.filings.filter(({ taxYears }) => taxYears.some((year) => year <= taxYear));

    // shortcut: An extension without a tax year excludes nobody.
    // shortcut: Dissolved LLCs (short final years) are not considered for the deadline.
    const validExtensions = u.extensionApplications.flatMap(({ taxYear: applicationYear, faxDeliveredAt, llcName }) => {
      if (applicationYear !== taxYear || faxDeliveredAt == null) return [];
      const transmittedAt = irsFilingDate(faxDeliveredAt);
      return isExtensionValid(taxYear, null, { filed: "yes", transmittedAt }) ? [{ llcName, transmittedAt }] : [];
    });
    const hasExtension = validExtensions.length > 0;
    if (extended !== hasExtension) return [];
    const qualifyingEinApplications = u.einApplications.filter(({ paidAt, ownerCitizenship, llcFormedDate }) => {
      const formedYear = formationYear(llcFormedDate);
      return paidAt !== null && paidAt < cutoff && !isUsCitizenship(ownerCitizenship)
        && (formedYear === null || formedYear <= taxYear);
    });
    const qualifyingExtensionApplications = u.extensionApplications.filter(({ taxYear: applicationYear }) =>
      applicationYear !== null && applicationYear <= taxYear,
    );
    const candidateOrders = [...qualifyingFilings, ...qualifyingEinApplications, ...qualifyingExtensionApplications];
    const closedNames = new Set<string>();
    if (!extended) {
      if (candidateOrders.length === 0) return [];
      let hasUnnamedOpenEntity = [...qualifyingExtensionApplications, ...qualifyingEinApplications]
        .some(({ llcName }) => !llcName?.trim());
      for (const { llcName, isFinalReturn, taxYears } of qualifyingFilings) {
        const name = llcName?.trim().toLowerCase();
        const isClosed = isFinalReturn && taxYears.length > 0 && taxYears.every((year) => year < taxYear);
        if (name && isClosed) closedNames.add(name);
        if (!name && !isClosed) hasUnnamedOpenEntity = true;
      }
      const candidateNames = candidateOrders.map(({ llcName }) => llcName?.trim().toLowerCase() ?? "").filter(Boolean);
      if (!hasUnnamedOpenEntity && candidateNames.length > 0 && candidateNames.every((name) => closedNames.has(name))) return [];
    }

    const previousOrders = extended ? validExtensions : candidateOrders;
    const seenNames = new Set<string>();
    const previousLlcNames: string[] = [];
    for (const { llcName } of previousOrders) {
      if (!llcName) continue;
      const name = llcName.trim().toLowerCase();
      if (!name || closedNames.has(name) || seenNames.has(name)) continue;
      seenNames.add(name);
      previousLlcNames.push(llcName);
    }

    return [{
      userId: u.id,
      email: u.email,
      locale: u.locale,
      extensionTransmittedAt: validExtensions[0]?.transmittedAt,
      previousLlcNames,
    }];
  });
}

export type CampaignResult = {
  campaign: Campaign;
  taxYear: number;
  attempted: number;
  sent: number;
  failed: number;
  errors: { userId: string; message: string }[];
  dryRun: boolean;
};

// A function, not a module-level map: reading the senders at import time breaks
// every test that mocks @/lib/email without them.
function reminderSender(campaign: Campaign) {
  if (campaign === "january") return sendJanuaryReminderEmail;
  if (campaign === "march") return sendMarchReminderEmail;
  if (campaign === "april") return sendAprilReminderEmail;
  return sendSeptemberReminderEmail;
}

export async function runCampaign(args: {
  campaign: Campaign;
  taxYear?: number;
  dryRun?: boolean;
}): Promise<CampaignResult> {
  const taxYear = args.taxYear === undefined ? taxYearForSend() : args.taxYear;
  const dryRun = !!args.dryRun;
  const result: CampaignResult = {
    campaign: args.campaign,
    taxYear,
    attempted: 0,
    sent: 0,
    failed: 0,
    errors: [],
    dryRun,
  };

  if (!isValidReminderTaxYear(taxYear)) {
    result.errors.push({ userId: "-", message: "invalid taxYear" });
    return result;
  }

  if (!dryRun) {
    const today = irsFilingDate(new Date());
    if (today.getTime() < Date.UTC(taxYear + 1, 0, 1)) {
      result.errors.push({ userId: "-", message: `tax year ${taxYear} has not ended` });
      return result;
    }
    const extended = args.campaign === "september";
    const extension = extended ? { filed: "yes", transmittedAt: null } : null;
    const daysAfterDeadline = (today.getTime() - effectiveDueDateUtc(taxYear, null, extension)) / 86_400_000;
    const afterDeadline = daysAfterDeadline > 0;
    if (args.campaign === "april" && !afterDeadline) {
      result.errors.push({ userId: "-", message: "april reminder before the deadline" });
      return result;
    }
    if (args.campaign === "april" && daysAfterDeadline > 183) {
      result.errors.push({ userId: "-", message: "april reminder too long after the deadline" });
      return result;
    }
    if (args.campaign !== "april" && afterDeadline) {
      const deadline = extended ? "extended deadline" : "deadline";
      result.errors.push({ userId: "-", message: `${args.campaign} reminder after the ${deadline}` });
      return result;
    }
  }

  const eligible = await findEligibleUsers(args.campaign, taxYear);
  result.attempted = eligible.length;
  const startPath =
    "/start?utm_source=email&utm_medium=lifecycle&utm_campaign=" + args.campaign + "-reminder";

  for (const u of eligible) {
    if (dryRun) {
      result.sent += 1;
      continue;
    }
    // Claim the send slot BEFORE emailing. The @@unique([userId,year,campaign])
    // constraint makes this atomic: if two runs overlap (the Vercel cron and the
    // admin "Run campaign" button), only one create() succeeds — the other
    // throws P2002 and skips, so the customer can't be emailed twice. (The old
    // order — send, then create — let both runs pass the eligibility filter and
    // both send before either wrote the row.)
    try {
      await prisma.reminderSent.create({
        data: { userId: u.userId, year: taxYear, campaign: args.campaign },
      });
    } catch (err) {
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002") continue;
      result.failed += 1;
      result.errors.push({
        userId: u.userId,
        message: err instanceof Error ? err.message : String(err),
      });
      continue;
    }
    try {
      // The magic-link wrapper signs the customer in before they reach /start.
      const startLink = makeMagicLink(u.userId) + "?next=" + encodeURIComponent(startPath);
      await reminderSender(args.campaign)({
        locale: u.locale,
        email: u.email,
        taxYearToFile: taxYear,
        previousLlcNames: u.previousLlcNames,
        extensionTransmittedAt: u.extensionTransmittedAt,
        startLink,
        unsubscribeUrl: makeUnsubscribeLink(u.userId),
      });
      result.sent += 1;
    } catch (err) {
      // Send failed after claiming the slot — roll the claim back so a later
      // run can retry this user instead of silently never reminding them.
      // shortcut: A provider timeout after acceptance can cause a duplicate on
      // retry. Use a provider idempotency key if this happens.
      result.failed += 1;
      result.errors.push({
        userId: u.userId,
        message: err instanceof Error ? err.message : String(err),
      });
      await prisma.reminderSent
        .deleteMany({ where: { userId: u.userId, year: taxYear, campaign: args.campaign } })
        .catch((rollbackError) => {
          const detail = rollbackError instanceof Error ? rollbackError.message : String(rollbackError);
          result.errors.push({
            userId: u.userId,
            message: `Could not release reminder claim. Delete the ReminderSent row before retrying. ${detail}`,
          });
        });
    }
  }

  return result;
}

// Who may receive a "you did not finish" email. Exclusions include:
//   - the account has a partner filing. The partner owns the relationship.
//   - the customer already paid for a filing. Telling a paying customer their
//     filing is unfinished is the worst email we can send, and a leftover junk
//     draft on the same account used to trigger exactly that.
//   - the draft is empty. Without an LLC name there is nothing to pick up, so
//     the email would point at a blank wizard.
//   - the admin archived the draft, or the system superseded it.
export function abandonedDraftAudience(): Prisma.FilingWhereInput {
  return {
    status: "DRAFT",
    supersededAt: null,
    adminHidden: false,
    partnerId: null,
    userId: { not: null },
    llcName: { not: null },
    user: {
      is: {
        emailMarketingOptOut: false,
        NOT: reservedRecipients,
        filings: {
          none: {
            OR: [
              { status: { in: [...PAID_FILING_STATUSES] } },
              { stripePaymentId: { not: null } },
              { partnerId: { not: null } },
            ],
          },
        },
      },
    },
  };
}
