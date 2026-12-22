import type { Prisma } from "@prisma/client";
import type Stripe from "stripe";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { recordCheckoutPayment, recordExtraCheckoutPayment, recordPrepaidFilingPayment } from "./record";

const db = vi.hoisted(() => ({
  filing: { findUnique: vi.fn(), findUniqueOrThrow: vi.fn(), updateMany: vi.fn() },
  user: { upsert: vi.fn() },
  outboxTask: { createMany: vi.fn(), createManyAndReturn: vi.fn(), findUnique: vi.fn() },
  filingChangeLog: { create: vi.fn() },
  $transaction: vi.fn(),
}));
vi.mock("@/lib/prisma", () => ({ prisma: db }));

function checkout(email: string, amountTotal = 14900): Stripe.Checkout.Session {
  const session: Partial<Stripe.Checkout.Session> = {
    id: "cs_1", payment_intent: "pi_1", payment_status: "paid", amount_total: amountTotal,
    currency: "usd", livemode: true, metadata: { filingId: "f1" },
    customer_details: {
      email, address: null, name: null, phone: null, tax_exempt: null, tax_ids: null,
      business_name: null, individual_name: null,
    },
  };
  return session as Stripe.Checkout.Session;
}
const customerTasks = ["filing.magic_link_email", "filing.order_confirmation_email"];

function savedOwner(email: string | null, partnerId: string | null = null, userId: string | null = "u1") {
  db.filing.findUnique.mockImplementation(({ select }) => select.stripePaymentId
    ? { stripePaymentId: null, stripeSessionId: "cs_1", partnerId, linkedToFilingId: null, tier: "standard", taxYears: [2025] }
    : { userId, partnerId, taxYears: [2025], user: userId ? { email } : null });
  db.filing.findUniqueOrThrow.mockResolvedValue({ id: "f1", partnerId, status: "PAID", emailLogs: [] });
}

function queuedTasks(): Prisma.OutboxTaskCreateManyInput[] {
  return db.outboxTask.createManyAndReturn.mock.calls.flatMap(([{ data }]) => data);
}

describe("recording paid filing email recipients", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    db.$transaction.mockImplementation((work) => work(db));
    db.filing.updateMany.mockResolvedValue({ count: 1 });
    db.outboxTask.createManyAndReturn.mockImplementation(({ data }) => [...data]);
  });

  it.each([
    ["bad..saved@example.com", " Stripe-Buyer@Example.com ", "stripe-buyer@example.com", "mail_checkout_email_used"],
    ["saved@example.com", "stripe-buyer@example.com", "saved@example.com", null],
  ])("uses the validated address when the saved address is %s", async (saved, stripe, expected, finding) => {
    savedOwner(saved);
    await expect(recordCheckoutPayment({ kind: "filing", source: "webhook", session: checkout(stripe) }))
      .resolves.toMatchObject({ claimed: true, filingId: "f1" });

    const tasks = queuedTasks();
    const expectedKinds = finding ? ["filing.order_confirmation_email"] : customerTasks;
    expect(tasks.filter(({ kind }) => customerTasks.includes(kind))).toMatchObject(expectedKinds.map((kind) => ({
      kind, payload: { recipientEmail: expected, recipientUserId: "u1", partnerId: null, ...(finding ? { receiptOnly: true } : {}) },
    })));
    expect(tasks.filter(({ kind }) => kind === "admin.alert").map(({ payload }) => payload))
      .toEqual(finding ? [{ code: finding, sessionId: "cs_1" }] : []);
    expect(db.user.upsert).not.toHaveBeenCalled();
    expect(db.filing.updateMany).toHaveBeenCalledTimes(2);
  });

  it.each([false, true])("keeps staff mail when both addresses are invalid (legacy: %s)", async (legacy) => {
    savedOwner("bad..saved@example.com");
    const legacySince = legacy ? new Date("2026-11-28") : undefined;

    await expect(recordCheckoutPayment({
      kind: "filing", source: "redirect", session: checkout("stripe@example"), legacySince,
    })).resolves.toMatchObject({ claimed: true, filingId: "f1" });

    const tasks = queuedTasks();
    expect(tasks.filter(({ kind }) => kind.endsWith("_email"))).toMatchObject([
      { kind: "filing.admin_new_order_email", payload: { recipientEmail: null, amountCents: 14900, currency: "usd" } },
    ]);
    expect(tasks).toEqual(expect.arrayContaining([
      expect.objectContaining({ kind: "filing.generate_pdf" }),
      expect.objectContaining({ kind: "admin.alert", payload: { code: "mail_no_valid_email", sessionId: "cs_1" } }),
    ]));
    expect(JSON.stringify(tasks)).not.toContain("@example");
    expect(db.user.upsert).not.toHaveBeenCalled();
  });

  it.each([false, true])("preserves partner confirmation routing with a malformed client address (legacy: %s)", async (legacy) => {
    const clientEmail = "bad..saved@example.com";
    savedOwner(clientEmail, "partner1");
    await recordCheckoutPayment({
      kind: "filing", source: "redirect", session: checkout("partner@example.com", 9900),
      legacySince: legacy ? new Date("2026-11-28") : undefined,
    });
    const tasks = queuedTasks();
    expect(tasks.filter(({ kind }) => customerTasks.includes(kind))).toMatchObject([
      { kind: "filing.order_confirmation_email", payload: { recipientEmail: clientEmail, recipientUserId: "u1", partnerId: "partner1" } },
    ]);
    expect(tasks.filter(({ kind }) => kind === "admin.alert")).toMatchObject([
      { payload: { code: "mail_no_valid_email" } },
    ]);
    expect(JSON.stringify(tasks)).not.toContain("partner@example.com");
    expect(db.user.upsert).not.toHaveBeenCalled();
  });

  it("does not bind the Stripe buyer to an unowned partner filing", async () => {
    savedOwner(null, "partner1", null);
    db.filing.findUnique.mockResolvedValueOnce({
      stripePaymentId: null, stripeSessionId: "cs_1", partnerId: null, linkedToFilingId: null, tier: "standard", taxYears: [2025],
    });
    await recordCheckoutPayment({ kind: "filing", source: "webhook", session: checkout("partner@example.com") });
    expect(queuedTasks().some(({ kind }) => customerTasks.includes(kind))).toBe(false);
    expect(db.user.upsert).not.toHaveBeenCalled();
  });

  it("queues no missing-address finding when legacy customer mail is already complete", async () => {
    savedOwner("bad..saved@example.com");
    db.filing.findUniqueOrThrow.mockResolvedValue({
      id: "f1", partnerId: null, status: "PAID", emailLogs: [{ kind: "magic_link" }, { kind: "order_confirmation" }],
    });
    await recordCheckoutPayment({
      kind: "filing", source: "redirect", session: checkout("invalid"), legacySince: new Date("2026-11-28"),
    });
    expect(queuedTasks().map(({ kind }) => kind)).toEqual(["filing.generate_pdf", "filing.admin_new_order_email"]);
  });

  it.each([false, true])("only reports substitution for newly queued customer tasks (legacy: %s)", async (legacy) => {
    savedOwner("bad..saved@example.com");
    db.outboxTask.createManyAndReturn.mockImplementationOnce(({ data }) =>
      data.filter(({ kind }: { kind: string }) => !customerTasks.includes(kind)));
    await recordCheckoutPayment({
      kind: "filing", source: "redirect", session: checkout("stripe-buyer@example.com"),
      legacySince: legacy ? new Date("2026-11-28") : undefined,
    });
    expect(queuedTasks().filter(({ kind }) => kind === "admin.alert")).toMatchObject(legacy
      ? [{ payload: { code: "mail_no_valid_email" } }]
      : []);
  });
});

describe("extra checkout payment tasks", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    db.$transaction.mockImplementation((work) => work(db));
    db.outboxTask.createMany.mockImplementation(({ data }) => ({ count: data.length }));
  });

  it.each([
    ["extra_year", "2025", true],
    ["extra_year", "2017", false],
    ["extra_year", "2025.5", false],
    ["extra_year", "invalid", false],
    ["extra_year", undefined, false],
    ["amendment", "2025", false],
    [undefined, undefined, false],
  ])("enqueues prefill only for an extra year (%s, %s)", async (purpose, taxYear, prefill) => {
    const session = checkout(" Buyer@Example.com ", 9900);
    session.metadata = {
      kind: "extra_payment", product: "additional_year_or_amendment", llcName: "Acme LLC",
      ...(purpose ? { purpose } : {}), ...(taxYear ? { taxYear } : {}),
    };
    await recordExtraCheckoutPayment(session, "pi_1");
    expect(db.outboxTask.createMany).toHaveBeenCalledOnce();
    const [args] = db.outboxTask.createMany.mock.calls[0];
    expect(args.skipDuplicates).toBe(true);
    expect(args.data.map(({ kind }: { kind: string }) => kind)).toEqual([
      "admin_extra_payment", ...(prefill ? ["extra_payment.prefill_draft"] : []),
    ]);
    if (prefill) expect(args.data[1]).toMatchObject({
      dedupeKey: "cs_1:extra_payment.prefill_draft", paymentRef: "pi_1",
      payload: { paymentRef: "pi_1", sessionId: "cs_1", customerEmail: "buyer@example.com", llcName: "Acme LLC", taxYear: 2025, amountCents: 9900, livemode: true },
    });
  });
});

describe("extra-year payment amount and currency", () => {
  it.each([[9800, "usd"], [9900, "eur"], [null, "usd"], [9900, null]] as const)(
    "alerts staff without scheduling a draft for %s %s", async (amount, currency) => {
      vi.resetAllMocks();
      db.$transaction.mockImplementation((work) => work(db));
      db.outboxTask.createMany.mockImplementation(({ data }) => ({ count: data.length }));
      const session = { ...checkout("buyer@example.com"), amount_total: amount, currency, metadata: {
        kind: "extra_payment", product: "additional_year_or_amendment", purpose: "extra_year", taxYear: "2025",
        llcName: "Private LLC",
      } } as Stripe.Checkout.Session;
      await recordExtraCheckoutPayment(session, "pi_1");
      expect(db.outboxTask.createMany).toHaveBeenCalledWith({
        data: [
          expect.objectContaining({ kind: "admin_extra_payment" }),
          expect.objectContaining({ kind: "admin.alert", paymentRef: "pi_1",
            payload: { sessionId: "cs_1", reason: "amount_mismatch", code: "extra_payment_unmatched" } }),
        ],
        skipDuplicates: true,
      });
    },
  );
});

describe("recording prepaid filing payment", () => {
  const filing = {
    id: "f1", status: "DRAFT", prepaidPaymentRef: "pi_extra", prepaidAmountCents: 9900,
    prepaidTaxYear: 2025, prepaidLivemode: true, taxYears: [2025], prepaidSourceFilingId: "source1",
    partnerId: null, userId: "u1", user: { email: "saved@example.com" }, stripePaymentId: null, tier: "standard",
  };
  beforeEach(() => {
    vi.resetAllMocks();
    db.$transaction.mockImplementation((work) => work(db));
    db.filing.findUnique.mockResolvedValue(filing);
    db.filing.updateMany.mockResolvedValue({ count: 1 });
    db.filing.findUniqueOrThrow.mockResolvedValue({ ...filing, amountPaid: 9900, status: "PAID" });
    db.outboxTask.createManyAndReturn.mockImplementation(({ data }) => data);
  });

  it("claims the prepaid draft and enqueues the entire normal pipeline", async () => {
    const { FILING_TASKS } = await import("./tasks");
    await expect(recordPrepaidFilingPayment("f1")).resolves.toEqual({
      claimed: true, filingId: "f1", paymentRef: "pi_extra", tasksEnqueued: FILING_TASKS.length,
    });
    expect(db.filing.updateMany).toHaveBeenCalledExactlyOnceWith({
      where: { id: "f1", status: "DRAFT", stripePaymentId: null, prepaidPaymentRef: "pi_extra", partnerId: null, userId: "u1" },
      data: { stripePaymentId: "pi_extra", amountPaid: 9900, paidAt: expect.any(Date), status: "PAID", adminHidden: false, partnerHidden: false, supersededAt: null, supersededById: null },
    });
    expect(queuedTasks().map(({ kind }) => kind)).toEqual(FILING_TASKS);
    expect(queuedTasks()).toContainEqual(expect.objectContaining({
      kind: "filing.order_confirmation_email",
      payload: expect.objectContaining({ recipientUserId: "u1", recipientEmail: "saved@example.com", amountCents: 9900, live: true }),
    }));
  });

  it("recognizes an already-claimed prepaid payment without duplicating tasks", async () => {
    db.filing.updateMany.mockResolvedValue({ count: 0 });
    db.filing.findUnique.mockResolvedValue({ ...filing, status: "PAID", stripePaymentId: "pi_extra" });
    await expect(recordPrepaidFilingPayment("f1")).resolves.toMatchObject({ claimed: false, paymentRef: "pi_extra" });
    expect(db.outboxTask.createManyAndReturn).not.toHaveBeenCalled();
  });

  it.each([{ prepaidPaymentRef: "pi_other" }, { prepaidPaymentRef: null }, { status: "SIGNED_UPLOADED" }])(
    "rejects an admin claim if the reference or status changed before the transaction: %j", async (changes) => {
      db.filing.findUnique.mockResolvedValue({ ...filing, ...changes });
      await expect(recordPrepaidFilingPayment("f1", { adminId: "admin1", expectedPrepaidRef: "pi_extra" }))
        .resolves.toEqual({ claimed: false, tasksEnqueued: 0 });
      expect(db.filing.updateMany).not.toHaveBeenCalled();
      expect(db.outboxTask.createManyAndReturn).not.toHaveBeenCalled();
    },
  );

  it("does not regress a draft that progressed beyond PAID while the admin claim was pending", async () => {
    db.filing.updateMany.mockResolvedValue({ count: 0 });
    db.filing.findUnique.mockResolvedValueOnce(filing).mockResolvedValueOnce({
      ...filing, status: "PDF_GENERATED", stripePaymentId: "pi_extra",
    });
    await expect(recordPrepaidFilingPayment("f1", { adminId: "admin1", expectedPrepaidRef: "pi_extra" }))
      .resolves.toEqual({ claimed: false, tasksEnqueued: 0 });
    expect(db.outboxTask.createManyAndReturn).not.toHaveBeenCalled();
  });

  it("rejects a web admin mark-paid if the customer claims the draft first", async () => {
    db.filing.updateMany.mockResolvedValue({ count: 0 });
    db.filing.findUnique.mockResolvedValueOnce(filing).mockResolvedValueOnce({
      ...filing, status: "PAID", stripePaymentId: "pi_extra",
    });
    await expect(recordPrepaidFilingPayment("f1", {
      adminId: "admin1", expectedPrepaidRef: "pi_extra", expectedStatus: "DRAFT",
    })).resolves.toEqual({ claimed: false, tasksEnqueued: 0 });
    expect(db.outboxTask.createManyAndReturn).not.toHaveBeenCalled();
  });

  it("records the admin mark-paid audit in the claim transaction", async () => {
    await recordPrepaidFilingPayment("f1", { adminId: "admin1", reason: "Manual submission" });
    expect(db.filing.updateMany).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({ faxService: true, isDiirsp: expect.any(Boolean) }),
    }));
    expect(db.filingChangeLog.create).toHaveBeenCalledWith({ data: expect.objectContaining({
      source: "admin", adminId: "admin1", field: "status", beforeJson: "DRAFT", afterJson: "PAID", reason: "Manual submission",
    }) });
  });

  it("does not claim or enqueue tasks after the transaction observes a different owner", async () => {
    db.filing.updateMany.mockResolvedValue({ count: 0 });
    db.filing.findUnique.mockResolvedValueOnce(filing).mockResolvedValueOnce({
      ...filing, userId: "other", status: "PAID", stripePaymentId: "pi_extra",
    });
    await expect(recordPrepaidFilingPayment("f1")).resolves.toEqual({ claimed: false, tasksEnqueued: 0 });
    expect(db.filing.updateMany).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({ userId: "u1" }),
    }));
    expect(db.outboxTask.createManyAndReturn).not.toHaveBeenCalled();
  });

  it("warns staff of a changed tier and EIN without blocking payment", async () => {
    db.filing.findUniqueOrThrow.mockResolvedValue({ ...filing, tier: "express", llcEin: "98-7654321", prepaidSourceFilingId: "source1", amountPaid: 9900 });
    db.filing.findUnique.mockResolvedValueOnce(filing).mockResolvedValueOnce({ llcEin: "12-3456789" });
    await expect(recordPrepaidFilingPayment("f1")).resolves.toMatchObject({ claimed: true });
    expect(queuedTasks().filter(({ kind }) => kind === "admin.alert")).toMatchObject([
      { payload: { code: "prepaid_tier_changed" } }, { payload: { code: "prepaid_identity_changed" } },
    ]);
  });

  it("ignores formatting differences in EINs", async () => {
    db.filing.findUniqueOrThrow.mockResolvedValue({ ...filing, llcEin: "123456789", prepaidSourceFilingId: "source1", amountPaid: 9900 });
    db.filing.findUnique.mockResolvedValueOnce(filing).mockResolvedValueOnce({ llcEin: "12-3456789" });
    await expect(recordPrepaidFilingPayment("f1")).resolves.toMatchObject({ claimed: true });
    expect(queuedTasks().filter(({ kind }) => kind === "admin.alert")).toEqual([]);
  });

  it.each([[[]], [[2024]], [[2025, 2024]]])("warns staff about changed tax years %j and accepts payment", async (years) => {
    db.filing.findUniqueOrThrow.mockResolvedValue({ ...filing, taxYears: years, amountPaid: 9900 });
    await expect(recordPrepaidFilingPayment("f1")).resolves.toMatchObject({ claimed: true });
    expect(queuedTasks()).toContainEqual(expect.objectContaining({
      kind: "admin.alert", payload: { code: "prepaid_year_mismatch" },
    }));
  });
});
