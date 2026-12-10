import { beforeEach, describe, expect, it, vi } from "vitest";

const db = vi.hoisted(() => ({
  filingFindMany: vi.fn(),
  einGroupBy: vi.fn(async () => [{ status: "RECEIVED", _count: { _all: 2 } }]),
  itinGroupBy: vi.fn(async () => []),
  extGroupBy: vi.fn(async () => [{ status: "IN_REVIEW", _count: { _all: 3 } }]),
}));
vi.mock("@/lib/prisma", () => ({
  prisma: {
    filing: { findMany: db.filingFindMany },
    einApplication: { groupBy: db.einGroupBy },
    itinApplication: { groupBy: db.itinGroupBy },
    extensionApplication: { groupBy: db.extGroupBy },
  },
}));

import { getDashboardSummary } from "./reporting";

const recent = new Date(Date.now() - 2 * 24 * 60 * 60 * 1000);
const baseRows = [
  { status: "PAID", amountPaid: 14900, createdAt: recent, adminHidden: false, supersededAt: null },
  { status: "CONFIRMED", amountPaid: 14900, createdAt: recent, adminHidden: false, supersededAt: null },
  { status: "DRAFT", amountPaid: 14900, createdAt: recent, adminHidden: false, supersededAt: null },
];
const hiddenRows = [
  { status: "DRAFT", amountPaid: 14900, createdAt: recent, adminHidden: true, supersededAt: null },
  { status: "PAID", amountPaid: 9900, createdAt: recent, adminHidden: false, supersededAt: recent },
];
// An archived FINISHED order: hidden by the admin but still a real order.
const archivedConfirmed = { status: "CONFIRMED", amountPaid: 14900, createdAt: recent, adminHidden: true, supersededAt: null };

function mockFilings(rows: unknown[]) {
  db.filingFindMany.mockImplementation(async (args: { select: Record<string, unknown> }) =>
    // The needs-attention query selects `id`; the summary query does not.
    "id" in args.select ? [] : rows,
  );
}

beforeEach(() => vi.clearAllMocks());

describe("getDashboardSummary — hidden DRAFT / superseded filings", () => {
  it("drops hidden drafts and superseded rows from filingsByStatus but leaves revenue and order numbers unchanged", async () => {
    mockFilings([...baseRows, ...hiddenRows]);
    const withHidden = await getDashboardSummary("30d");

    // Reference: what revenue/orders were with the old logic (all rows count).
    expect(withHidden.revenueCents.period).toBe(14900 + 14900 + 9900);
    expect(withHidden.orders.period).toBe(3);
    expect(withHidden.filingsByStatus).toEqual([
      { status: "DRAFT", count: 1 },
      { status: "PAID", count: 1 },
      { status: "CONFIRMED", count: 1 },
    ]);
  });

  it("still counts an archived CONFIRMED filing in filingsByStatus, orders and revenue", async () => {
    mockFilings([...baseRows, archivedConfirmed]);
    const summary = await getDashboardSummary("30d");
    expect(summary.filingsByStatus).toEqual([
      { status: "DRAFT", count: 1 },
      { status: "PAID", count: 1 },
      { status: "CONFIRMED", count: 2 },
    ]);
    expect(summary.orders.period).toBe(3);
    expect(summary.revenueCents.period).toBe(14900 * 3);
  });

  it("keeps the shared findMany where unchanged (no hidden filter there)", async () => {
    mockFilings(baseRows);
    await getDashboardSummary("30d");
    const summaryCall = db.filingFindMany.mock.calls.find((c) => !("id" in c[0].select));
    expect(summaryCall).toBeDefined();
    expect(JSON.stringify(summaryCall![0].where)).not.toContain("adminHidden");
    expect(JSON.stringify(summaryCall![0].where)).not.toContain("supersededAt");
  });

  it("excludes every admin-hidden and superseded row from needs-attention (archived FAILED must not reappear)", async () => {
    mockFilings(baseRows);
    await getDashboardSummary("30d");
    const attentionCall = db.filingFindMany.mock.calls.find((c) => "id" in c[0].select);
    expect(attentionCall![0].where).toMatchObject({ adminHidden: false, supersededAt: null });
  });

  it("adds Form 7004 orders as applicationQueue.extension, existing keys untouched", async () => {
    mockFilings(baseRows);
    const summary = await getDashboardSummary("30d");
    expect(summary.applicationQueue.ein.RECEIVED).toBe(2);
    expect(Object.keys(summary.applicationQueue)).toEqual(["ein", "itin", "extension"]);
    expect(summary.applicationQueue.extension).toEqual({
      PAYMENT_PENDING: 0, IN_REVIEW: 3, PROCESSING: 0, COMPLETED: 0, CANCELLED: 0,
    });
  });
});
