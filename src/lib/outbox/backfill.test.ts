import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { backfillLegacyOutbox, parseBackfillArgs } from "../../../scripts/outbox-backfill-legacy";

const mock = vi.hoisted(() => ({
  filing: { findMany: vi.fn(), findFirst: vi.fn() },
  outboxTask: { findMany: vi.fn(), findUnique: vi.fn(), createManyAndReturn: vi.fn() },
  retrieve: vi.fn(), record: vi.fn(), $transaction: vi.fn(),
}));
vi.mock("@/lib/prisma", () => ({ prisma: mock }));
vi.mock("@/lib/stripe", () => ({ stripe: () => ({ checkout: { sessions: { retrieve: mock.retrieve } } }) }));
vi.mock("./record", () => ({ PAYMENT_TRANSACTION_OPTIONS: { maxWait: 8000 }, recordCheckoutPayment: mock.record }));

const claimed = {
  id: "f1", stripePaymentId: "pi_1", stripeSessionId: "cs_1", status: "PDF_GENERATED", generatedPdfKey: null,
  paidAt: new Date("2026-12-01"),
  userId: "u1", partnerId: null, user: { email: "customer@example.test" }, emailLogs: [{ kind: "order_confirmation" }],
};
const redirect = {
  ...claimed, id: "f2", stripeSessionId: "cs_2", stripePaymentId: null,
  generatedPdfKey: "stored", emailLogs: [{ kind: "order_confirmation" }, { kind: "magic_link" }],
};
const since = new Date("2026-11-28T00:00:00Z");

beforeEach(() => {
  vi.resetAllMocks();
  vi.spyOn(console, "log").mockImplementation(() => {});
  vi.spyOn(console, "warn").mockImplementation(() => {});
  mock.filing.findMany.mockImplementation(async ({ select, where }) => {
    if (!select.emailLogs) return [];
    return where.stripePaymentId === null ? [redirect] : [claimed];
  });
  mock.filing.findFirst.mockResolvedValue(claimed);
  mock.outboxTask.findMany.mockResolvedValue([]);
  mock.$transaction.mockImplementation((fn) => fn(mock));
});
afterEach(() => vi.restoreAllMocks());

describe("legacy outbox backfill", () => {
  it("requires a valid ISO date for both dry run and apply", () => {
    for (const args of [[], ["--apply"], ["--since", "yesterday"], ["--since", "2026-02-30"]]) {
      expect(() => parseBackfillArgs(args)).toThrow();
    }
    expect(parseBackfillArgs(["--since", "2026-11-28"])).toEqual({ since, apply: false });
    expect(parseBackfillArgs(["--apply", "--since", since.toISOString()])).toEqual({ since, apply: true });
  });

  it("lists the individual missing effects in both date-bounded classes without writes", async () => {
    expect(await backfillLegacyOutbox({ since })).toEqual({ tasksEnqueued: 0 });
    expect(console.log).toHaveBeenCalledWith("claimed", {
      filingId: "f1", sessionId: "cs_1", missing: ["filing.generate_pdf", "filing.magic_link_email", "filing.admin_new_order_email"],
    });
    expect(console.log).toHaveBeenCalledWith("redirect", {
      filingId: "f2", sessionId: "cs_2", missing: ["filing.admin_new_order_email"],
    });
    const [, claimedQuery, redirectQuery] = mock.filing.findMany.mock.calls.map(([query]) => query);
    for (const query of [claimedQuery, redirectQuery]) {
      expect(query.where).toMatchObject({
        linkedToFilingId: null, status: { in: ["PAID", "PDF_GENERATED"] },
        OR: [{ paidAt: { gte: since } }, { paidAt: null }],
      });
      expect(query.select.emailLogs.where.status).toEqual({ not: "failed" });
    }
    expect(claimedQuery.where.stripePaymentId).toEqual({ not: null, notIn: ["test_no_payment"] });
    expect(redirectQuery.where).toMatchObject({ stripePaymentId: null, stripeSessionId: { not: null } });
    expect(mock.$transaction).not.toHaveBeenCalled();
    expect(mock.outboxTask.createManyAndReturn).not.toHaveBeenCalled();
    expect(mock.retrieve).not.toHaveBeenCalled();
  });

  it("lists hidden paid filings for staff review regardless of fulfilment status", async () => {
    mock.filing.findMany.mockResolvedValueOnce([{ id: "superseded", status: "PAID" }, { id: "archived", status: "CONFIRMED" }]);
    await backfillLegacyOutbox({ since });
    expect(mock.filing.findMany).toHaveBeenNthCalledWith(1, expect.objectContaining({
      where: {
        status: { not: "DRAFT" },
        AND: [
          { OR: [{ paidAt: { gte: since } }, { paidAt: null }] },
          { OR: [{ supersededAt: { not: null } }, { adminHidden: true }] },
        ],
      },
    }));
    expect(console.log).toHaveBeenCalledWith("hidden paid — review", { filingId: "superseded", status: "PAID" });
    expect(console.log).toHaveBeenCalledWith("hidden paid — review", { filingId: "archived", status: "CONFIRMED" });
    expect(mock.$transaction).not.toHaveBeenCalled();
  });

  it("rejects a cutoff before EmailLog coverage in both the CLI and backfill", async () => {
    expect(parseBackfillArgs(["--since", "2026-09-29"]).since.toISOString()).toBe("2026-09-29T00:00:00.000Z");
    expect(() => parseBackfillArgs(["--since", "2026-09-28"])).toThrow(/2026-09-29/);
    await expect(backfillLegacyOutbox({ since: new Date("2026-09-28"), apply: true })).rejects.toThrow(/2026-09-29/);
    expect(mock.filing.findMany).not.toHaveBeenCalled();
  });

  it("passes the optional ID allow-list to the candidate and hidden review queries", async () => {
    const options = parseBackfillArgs(["--ids", "f2, f1,f2", "--since", "2026-11-28"]);
    expect(options.ids).toEqual(["f2", "f1"]);
    expect(() => parseBackfillArgs(["--since", "2026-11-28", "--ids", "f2,"])).toThrow();
    await backfillLegacyOutbox(options);
    for (const [query] of mock.filing.findMany.mock.calls) {
      expect(query.where.id).toEqual({ in: options.ids });
    }
  });

  it("lists undated rows for manual review without checking Stripe or enqueuing effects", async () => {
    mock.filing.findMany.mockReset()
      .mockResolvedValueOnce([{ ...claimed, paidAt: null, updatedAt: since }])
      .mockResolvedValueOnce([{ ...redirect, paidAt: null, updatedAt: since }]);
    expect(await backfillLegacyOutbox({ since, apply: true })).toEqual({ tasksEnqueued: 0 });
    expect(vi.mocked(console.log).mock.calls).toEqual([
      ["manual review", { filingId: "f1", sessionId: "cs_1", reason: "missing paidAt" }],
      ["manual review", { filingId: "f2", sessionId: "cs_2", reason: "missing paidAt" }],
    ]);
    expect(mock.retrieve).not.toHaveBeenCalled();
    expect(mock.$transaction).not.toHaveBeenCalled();
    expect(mock.record).not.toHaveBeenCalled();
    expect(mock.outboxTask.createManyAndReturn).not.toHaveBeenCalled();
  });

  it("requires the row to remain dated and in a mail-eligible status when applying", async () => {
    mock.filing.findMany.mockReset().mockResolvedValueOnce([claimed]).mockResolvedValueOnce([]);
    mock.filing.findFirst.mockResolvedValue(null);
    mock.retrieve.mockResolvedValue({ id: "cs_1", payment_status: "paid", payment_intent: "pi_1", metadata: { filingId: "f1" } });
    expect(await backfillLegacyOutbox({ since, apply: true })).toEqual({ tasksEnqueued: 0 });
    expect(mock.filing.findFirst).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({ paidAt: { gte: since }, status: { in: ["PAID", "PDF_GENERATED"] } }),
    }));
    expect(mock.outboxTask.createManyAndReturn).not.toHaveBeenCalled();
  });

  it("queues a receipt only to the validated checkout address for a claimed legacy filing", async () => {
    const filing = { ...claimed, user: { email: "bad..saved@example.test" }, generatedPdfKey: "stored", emailLogs: [{ kind: "admin_new_order" }] };
    mock.filing.findMany.mockReset().mockResolvedValueOnce([filing]).mockResolvedValueOnce([]);
    mock.filing.findFirst.mockResolvedValue(filing);
    mock.retrieve.mockResolvedValue({
      id: "cs_1", payment_status: "paid", payment_intent: "pi_1", metadata: { filingId: "f1" },
      customer_details: { email: " Checkout@Example.Test " },
    });
    mock.outboxTask.createManyAndReturn.mockImplementation(async ({ data }) => [...data]);

    expect(await backfillLegacyOutbox({ since, apply: true })).toEqual({ tasksEnqueued: 2 });
    expect(mock.outboxTask.createManyAndReturn.mock.calls.flatMap(([{ data }]) => data)).toMatchObject([
      { kind: "filing.order_confirmation_email", payload: { recipientEmail: "checkout@example.test", receiptOnly: true } },
      { kind: "admin.alert", payload: { code: "mail_checkout_email_used", sessionId: "cs_1" } },
    ]);
  });

  it("does not flag an invalid address when only staff mail is missing", async () => {
    const filing = { ...claimed, user: { email: "bad..saved@example.test" }, generatedPdfKey: "stored" };
    mock.filing.findMany.mockReset().mockResolvedValueOnce([filing]).mockResolvedValueOnce([]);
    mock.filing.findFirst.mockResolvedValue(filing);
    mock.outboxTask.findMany.mockResolvedValue([{ kind: "filing.magic_link_email" }]);
    mock.retrieve.mockResolvedValue({ id: "cs_1", payment_status: "paid", payment_intent: "pi_1", metadata: { filingId: "f1" } });
    mock.outboxTask.createManyAndReturn.mockImplementation(async ({ data }) => data);

    expect(await backfillLegacyOutbox({ since, apply: true })).toEqual({ tasksEnqueued: 1 });
    expect(mock.outboxTask.createManyAndReturn.mock.calls.flatMap(([{ data }]) => data)).toMatchObject([
      { kind: "filing.admin_new_order_email" },
    ]);
  });

  it.each([false, true])("flags a missing sign-in link with an invalid saved address unless checkout was already flagged (%s)", async (alertExists) => {
    const filing = { ...claimed, user: { email: "bad..saved@example.test" }, generatedPdfKey: "stored" };
    mock.filing.findMany.mockReset().mockResolvedValueOnce([filing]).mockResolvedValueOnce([]);
    mock.filing.findFirst.mockResolvedValue(filing);
    mock.outboxTask.findUnique.mockResolvedValue(alertExists ? { id: "previous-alert" } : null);
    mock.retrieve.mockResolvedValue({
      id: "cs_1", payment_status: "paid", payment_intent: "pi_1", metadata: { filingId: "f1" },
      customer_details: { email: "checkout@example.test" },
    });
    mock.outboxTask.createManyAndReturn.mockImplementation(async ({ data }) => [...data]);

    expect(await backfillLegacyOutbox({ since, apply: true })).toEqual({ tasksEnqueued: alertExists ? 1 : 2 });
    expect(mock.outboxTask.findUnique).toHaveBeenCalledWith(expect.objectContaining({
      where: { dedupeKey: "pay:pi_1:admin.alert:mail_checkout_email_used" },
    }));
    expect(mock.outboxTask.createManyAndReturn.mock.calls.flatMap(([{ data }]) => data)).toMatchObject([
      { kind: "filing.admin_new_order_email" },
      ...(!alertExists ? [{ kind: "admin.alert", payload: { code: "mail_no_valid_email", sessionId: "cs_1" } }] : []),
    ]);
  });

  it.each([false, true])("reports exactly the inserted rows for a verified legacy session (free: %s)", async (free) => {
    const claimedSession = { id: "cs_1", payment_status: "paid", payment_intent: "pi_1", metadata: { filingId: "f1" } };
    const legacySession = {
      id: "cs_2", metadata: { filingId: "f2" },
      ...(free ? { payment_status: "no_payment_required", payment_intent: null } : { payment_status: "paid", payment_intent: "pi_2" }),
    };
    mock.retrieve.mockResolvedValueOnce(claimedSession).mockResolvedValueOnce(legacySession);
    const inserted = { filingId: "f1", kind: "filing.generate_pdf", dedupeKey: "pay:pi_1:filing.generate_pdf" };
    const insertedLegacy = free
      ? { filingId: "f2", kind: "filing.admin_new_order_email", dedupeKey: "pay:nopay:cs_2:filing.admin_new_order_email" }
      : { filingId: "f2", kind: "admin.alert", dedupeKey: "pay:pi_2:admin.alert:overpaid" };
    mock.outboxTask.createManyAndReturn.mockResolvedValue([inserted]);
    mock.record.mockResolvedValue({ tasksEnqueued: 1, enqueued: [insertedLegacy] });
    expect(await backfillLegacyOutbox({ since, apply: true })).toEqual({ tasksEnqueued: 2 });
    expect(mock.outboxTask.createManyAndReturn.mock.calls[0][0].data.map(({ kind }: { kind: string }) => kind)).toEqual([
      "filing.generate_pdf", "filing.magic_link_email", "filing.admin_new_order_email",
    ]);
    expect(mock.record).toHaveBeenCalledWith({ kind: "filing", session: legacySession, source: "redirect", legacySince: since });
    expect(vi.mocked(console.log).mock.calls).toEqual([["enqueued", inserted], ["enqueued", insertedLegacy]]);
  });
});
