import { beforeEach, describe, expect, it, vi } from "vitest";

const db = vi.hoisted(() => ({
  filingCount: vi.fn(),
  einApplicationCount: vi.fn(),
  itinApplicationCount: vi.fn(),
  extensionApplicationCount: vi.fn(),
  messageCount: vi.fn(),
  receivedFaxCount: vi.fn(),
  websiteQuestionCount: vi.fn(),
}));

vi.mock("@/lib/prisma", () => ({
  prisma: {
    filing: {
      count: db.filingCount,
    },
    einApplication: {
      count: db.einApplicationCount,
    },
    itinApplication: {
      count: db.itinApplicationCount,
    },
    extensionApplication: {
      count: db.extensionApplicationCount,
    },
    message: {
      count: db.messageCount,
    },
    receivedFax: {
      count: db.receivedFaxCount,
    },
    websiteQuestion: {
      count: db.websiteQuestionCount,
    },
  },
}));

import { getAdminCounters } from "./counters";

describe("getAdminCounters", () => {
  beforeEach(() => {
    db.filingCount.mockReset();
    db.einApplicationCount.mockReset();
    db.itinApplicationCount.mockReset();
    db.extensionApplicationCount.mockReset();
    db.extensionApplicationCount.mockResolvedValue(0);
    db.messageCount.mockReset();
    db.receivedFaxCount.mockReset();
    db.receivedFaxCount.mockResolvedValue(0);
    db.websiteQuestionCount.mockReset();
    db.websiteQuestionCount.mockResolvedValue(0);
  });

  it("counts website questions that are neither answered nor archived", async () => {
    db.filingCount.mockResolvedValue(0);
    db.einApplicationCount.mockResolvedValue(0);
    db.itinApplicationCount.mockResolvedValue(0);
    db.messageCount.mockResolvedValue(0);
    db.websiteQuestionCount.mockResolvedValue(4);

    await expect(getAdminCounters()).resolves.toMatchObject({ openQuestions: 4 });
    expect(db.websiteQuestionCount).toHaveBeenCalledWith({ where: { repliedAt: null, archivedAt: null } });
  });

  it("counts visible filings currently marked for review", async () => {
    db.filingCount.mockResolvedValueOnce(3).mockResolvedValueOnce(0);
    db.einApplicationCount.mockResolvedValue(0);
    db.itinApplicationCount.mockResolvedValue(0);
    db.messageCount.mockResolvedValue(0);

    await expect(getAdminCounters()).resolves.toMatchObject({ filingsInReview: 3 });

    expect(db.filingCount).toHaveBeenNthCalledWith(1, {
      where: {
        inReview: true,
        adminHidden: false,
        supersededAt: null,
      },
    });
  });

  it("counts all-time unfinished drafts that belong to a user and are not hidden or superseded", async () => {
    db.filingCount.mockResolvedValueOnce(0).mockResolvedValueOnce(7);
    db.einApplicationCount.mockResolvedValue(0);
    db.itinApplicationCount.mockResolvedValue(0);
    db.messageCount.mockResolvedValue(0);

    await expect(getAdminCounters()).resolves.toMatchObject({ unfinishedDrafts: 7 });

    expect(db.filingCount).toHaveBeenNthCalledWith(2, {
      where: {
        status: "DRAFT",
        prepaidPaymentRef: null,
        testStatus: null,
        userId: { not: null },
        adminHidden: false,
        supersededAt: null,
      },
    });
  });

  it("counts visible pre-orders and prepaid years awaiting submission", async () => {
    db.filingCount.mockResolvedValueOnce(0).mockResolvedValueOnce(0).mockResolvedValueOnce(5);
    db.einApplicationCount.mockResolvedValue(0);
    db.itinApplicationCount.mockResolvedValue(0);
    db.messageCount.mockResolvedValue(0);

    await expect(getAdminCounters()).resolves.toMatchObject({ preorders: 5 });
    expect(db.filingCount).toHaveBeenNthCalledWith(3, {
      where: {
        status: "DRAFT",
        prepaidPaymentRef: { not: null },
        stripePaymentId: null,
        testStatus: null,
        adminHidden: false,
        supersededAt: null,
      },
    });
  });

  it("sums EIN, ITIN and paid Form 7004 orders awaiting review", async () => {
    db.filingCount.mockResolvedValue(0);
    db.einApplicationCount.mockResolvedValue(2);
    db.itinApplicationCount.mockResolvedValue(5);
    db.extensionApplicationCount.mockResolvedValue(3);
    db.messageCount.mockResolvedValue(0);

    await expect(getAdminCounters()).resolves.toMatchObject({ applicationsAwaiting: 10 });

    expect(db.einApplicationCount).toHaveBeenCalledWith({ where: { status: "IN_REVIEW" } });
    expect(db.itinApplicationCount).toHaveBeenCalledWith({ where: { status: "IN_REVIEW" } });
    expect(db.extensionApplicationCount).toHaveBeenCalledWith({ where: { status: "IN_REVIEW" } });
  });

  it("counts unread customer-authored messages and excludes admin-authored messages", async () => {
    db.filingCount.mockResolvedValue(0);
    db.einApplicationCount.mockResolvedValue(0);
    db.itinApplicationCount.mockResolvedValue(0);
    db.messageCount.mockResolvedValue(4);

    await expect(getAdminCounters()).resolves.toMatchObject({ unreadMessages: 4 });

    expect(db.messageCount).toHaveBeenCalledWith({
      where: {
        fromAdmin: false,
        readAt: null,
      },
    });
  });
});
