import { prisma } from "@/lib/prisma";
import { PREORDER_WHERE } from "./filingSections";

export type AdminCounters = {
  filingsInReview: number;
  unfinishedDrafts: number;
  applicationsAwaiting: number;
  unreadMessages: number;
  unreadFaxes: number;
  openQuestions: number;
  preorders: number;
};

export async function getAdminCounters(): Promise<AdminCounters> {
  const [
    filingsInReview,
    unfinishedDrafts,
    einApplicationsAwaiting,
    itinApplicationsAwaiting,
    extensionApplicationsAwaiting,
    unreadMessages,
    unreadFaxes,
    openQuestions,
    preorders,
  ] = await Promise.all([
    prisma.filing.count({
      where: {
        inReview: true,
        adminHidden: false,
        supersededAt: null,
      },
    }),
    prisma.filing.count({
      where: {
        status: "DRAFT",
        testStatus: null,
        prepaidPaymentRef: null,
        userId: { not: null },
        adminHidden: false,
        supersededAt: null,
        // Mirrors the admin filings page's unfinished-draft audience, but the
        // sidebar badge is all-time so an old recovery lead does not disappear.
      },
    }),
    prisma.einApplication.count({ where: { status: "IN_REVIEW" } }),
    prisma.itinApplication.count({ where: { status: "IN_REVIEW" } }),
    // Paid Form 7004 orders not yet started (manual fax fulfilment).
    prisma.extensionApplication.count({ where: { status: "IN_REVIEW" } }),
    prisma.message.count({
      where: {
        fromAdmin: false,
        readAt: null,
      },
    }),
    prisma.receivedFax.count({ where: { readAt: null, archivedAt: null } }),
    prisma.websiteQuestion.count({ where: { repliedAt: null, archivedAt: null } }),
    prisma.filing.count({
      where: { ...PREORDER_WHERE, testStatus: null, adminHidden: false, supersededAt: null },
    }),
  ]);

  return {
    filingsInReview,
    unfinishedDrafts,
    applicationsAwaiting: einApplicationsAwaiting + itinApplicationsAwaiting + extensionApplicationsAwaiting,
    unreadMessages,
    unreadFaxes,
    openQuestions,
    preorders,
  };
}
