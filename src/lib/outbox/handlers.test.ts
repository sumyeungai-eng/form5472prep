import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { reviewQueueIntake } from "@/lib/admin/reviewQueue";
import { F1, finalisedAt } from "@/lib/pdf/__fixtures__/filings";
import { runTask } from "./handlers";
import { drainOutbox } from "./drain";
import type { LeasedTask } from "./lease";

const db = vi.hoisted(() => ({
  filing: { findUnique: vi.fn(), updateMany: vi.fn() },
  outboxTask: { createMany: vi.fn(), findUnique: vi.fn(), updateMany: vi.fn(), findFirst: vi.fn(), count: vi.fn() },
  emailLog: { findFirst: vi.fn(), create: vi.fn() },
  $queryRaw: vi.fn(),
  $transaction: vi.fn(),
}));
const outbound = vi.hoisted(() => ({
  sendPrepaidDraftEmail: vi.fn(), emailAlreadyHandled: vi.fn(),
  sendEmail: vi.fn(), sendMagicLinkEmail: vi.fn(), sendOrderConfirmationEmail: vi.fn(), sendNewOrderAdminEmail: vi.fn(), putPdf: vi.fn(),
}));
vi.mock("@/lib/prisma", () => ({ prisma: db }));
vi.mock("@/lib/storage", () => ({ putPdf: outbound.putPdf }));
const prefill = vi.hoisted(() => vi.fn());
vi.mock("@/lib/extraPayment/prefillDraft", () => ({ prefillDraftFromExtraPayment: prefill }));
vi.mock("@/lib/email", async (original) => ({
  adminShell: (await original<typeof import("@/lib/email")>()).adminShell,
  sendEmail: outbound.sendEmail,
  sendMagicLinkEmail: outbound.sendMagicLinkEmail,
  sendOrderConfirmationEmail: outbound.sendOrderConfirmationEmail,
  sendNewOrderAdminEmail: outbound.sendNewOrderAdminEmail,
  sendPrepaidDraftEmail: outbound.sendPrepaidDraftEmail,
  emailAlreadyHandled: outbound.emailAlreadyHandled,
}));
const magicLink = vi.hoisted(() => vi.fn());
vi.mock("@/lib/magicLink", () => ({ makeMagicLink: magicLink }));

const task: LeasedTask = {
  id: "task1", kind: "filing.generate_pdf", dedupeKey: "pay:nopay:cs_1:filing.generate_pdf",
  paymentRef: "nopay:cs_1", filingId: "f1", applicationType: null, applicationId: null,
  payload: {}, status: "LEASED", attempts: 1, runAfter: finalisedAt, leaseToken: "lease1",
  leaseExpiresAt: new Date(finalisedAt.getTime() + 60_000), lastErrorCode: null, result: null,
  createdAt: finalisedAt, updatedAt: finalisedAt,
};

function run(overrides: Partial<LeasedTask> = {}) {
  return runTask({ ...task, ...overrides }, () => finalisedAt, new AbortController().signal, () => 10_000);
}

beforeEach(() => {
  vi.resetAllMocks();
  magicLink.mockReturnValue("https://example.test/auth/token");
  outbound.emailAlreadyHandled.mockResolvedValue(false);
  db.$transaction.mockImplementation((work) => work(db));
  db.filing.updateMany.mockResolvedValue({ count: 1 });
  db.outboxTask.updateMany.mockResolvedValue({ count: 1 });
  db.filing.findUnique.mockResolvedValue({
    ...F1, id: "f1", status: "PAID", generatedPdfKey: null, updatedAt: finalisedAt,
    yearData: F1.yearData.map((year) => ({ ...year, id: `year-${year.taxYear}`, updatedAt: finalisedAt })),
  });
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("paid filing PDF generation", () => {
  it.each([
    ["a foreign mailing address without a postal code", { llcCountry: "Hong Kong", llcState: "Hong Kong", llcZip: null }, null],
    ["a blank EIN", { llcEin: "" }, { id: "A53", warning: "Confirm the LLC's EIN." }],
    ["a missing U.S. ZIP code", { llcZip: null }, { id: "A54", warning: "Confirm the LLC mailing ZIP code." }],
  ] as const)("generates and saves pre-flight for %s", async (_, fields, finding) => {
    const filing = { ...await db.filing.findUnique(), ...fields };
    db.filing.findUnique.mockResolvedValue(filing);

    await expect(run()).resolves.toEqual({ completed: 1 });
    expect(outbound.putPdf).toHaveBeenCalledOnce();
    const { data } = db.filing.updateMany.mock.calls[0][0];
    expect(data).toMatchObject({ status: "PDF_GENERATED", generatedPdfKey: expect.any(String) });
    expect(data.preflightPdfKey).toBe(data.generatedPdfKey);
    if (finding) {
      expect(data.preflightFailures).toContainEqual(expect.objectContaining({ id: finding.id }));
      expect(data.preflightWarnings).toContainEqual({ id: "W48", message: finding.warning });
    } else {
      expect(data.preflightFailures).not.toContainEqual(expect.objectContaining({ id: "A54" }));
    }
  });

  it("keeps the blank EIN and malformed state visible after automatic generation", async () => {
    const filing = { ...await db.filing.findUnique(), llcEin: "", llcState: "F", llcCountry: "USA" };
    db.filing.findUnique.mockResolvedValue(filing);
    await expect(run()).resolves.toEqual({ completed: 1 });

    const { data } = db.filing.updateMany.mock.calls[0][0];
    expect(data).toMatchObject({ status: "PDF_GENERATED", generatedPdfKey: expect.any(String) });
    expect(data.preflightWarnings).toContainEqual({ id: "W48", message: "Confirm the LLC's EIN." });
    expect(reviewQueueIntake({ ...filing, ...data }, finalisedAt)).toMatchObject({
      packageMissing: false,
      warnings: expect.arrayContaining(["llcEin", "llcState"]),
    });
  });

  it("generates with partial owner details and shows the same warnings in the queue and pre-flight", async () => {
    const filing = {
      ...await db.filing.findUnique(),
      ownerName: "Jane Marie",
      validationIssuesJson: { customerDraft: { ownerNameParts: { first: "Jane", middle: "Marie", last: " " } } },
      ownerAddress: "United States",
      ownerAddressStreet: null,
      ownerAddressCity: null,
      ownerAddressCountry: "United States",
      ownerAddressState: null,
      ownerAddressPostal: null,
    };
    db.filing.findUnique.mockResolvedValue(filing);
    const warnings = [
      "Confirm the owner's last name.",
      "Confirm the owner's street address.",
      "Confirm the owner's city.",
      "Confirm the owner's U.S. state.",
      "Confirm the owner's postal code.",
    ];

    expect(reviewQueueIntake(filing, finalisedAt)?.warnings).toEqual(expect.arrayContaining(warnings));
    await expect(run()).resolves.toEqual({ completed: 1 });
    expect(outbound.putPdf).toHaveBeenCalledOnce();
    const { data } = db.filing.updateMany.mock.calls[0][0];
    expect(data.status).toBe("PDF_GENERATED");
    expect(data.preflightWarnings).toEqual(expect.arrayContaining(warnings.map((message) => ({ id: "W48", message }))));
    expect(reviewQueueIntake({ ...filing, ...data }, finalisedAt)?.warnings).toEqual(expect.arrayContaining(warnings));
  });

  it("leaves missing structured address parts alone when a legacy line may contain them", async () => {
    const filing = {
      ...await db.filing.findUnique(),
      ownerAddress: "10 Main Street, Dover, DE 19901, United States",
      ownerAddressStreet: null, ownerAddressCity: null, ownerAddressCountry: "USA",
      ownerAddressState: null, ownerAddressPostal: null,
    };
    db.filing.findUnique.mockResolvedValue(filing);
    await expect(run()).resolves.toEqual({ completed: 1 });
    const { preflightWarnings } = db.filing.updateMany.mock.calls[0][0].data;
    expect(preflightWarnings.filter(({ id, message }: { id: string; message: string }) =>
      id === "W48" && message.startsWith("Confirm the owner's"))).toEqual([]);
    expect(reviewQueueIntake(filing, finalisedAt)?.warnings.filter((message) => message.startsWith("Confirm the owner's"))).toEqual([]);
  });

  it.each([
    [{ ownerAddress: null }, "owner address"],
    [{ taxYears: [] }, "tax year"],
  ])("identifies required fields that prevent generation (%s)", async (fields, label) => {
    const filing = await db.filing.findUnique();
    db.filing.findUnique.mockResolvedValue({ ...filing, ...fields });

    await expect(run()).resolves.toEqual({ completed: 1 });
    expect(outbound.putPdf).not.toHaveBeenCalled();
    expect(db.filing.updateMany.mock.calls[0][0].data.preflightFailures).toEqual([
      { id: "PDF_MISSING_FIELDS", message: `Complete the following fields before generating the package: ${label}.` },
    ]);
    if (label === "owner address") {
      const incomplete = { ...filing, ownerAddress: null, ownerName: "Owner", ownerAddressStreet: null, ownerAddressCity: null,
        ownerAddressCountry: "USA", ownerAddressState: null, ownerAddressPostal: null,
        validationIssuesJson: { customerDraft: { ownerNameParts: { first: "", middle: "", last: "Owner" } } },
      };
      expect(reviewQueueIntake(incomplete, finalisedAt)).toMatchObject({ packageMissing: true, warnings: expect.arrayContaining([
        "Confirm the owner's first name.", "Confirm the owner's street address.", "Confirm the owner's city.",
        "Confirm the owner's U.S. state.", "Confirm the owner's postal code.",
      ]) });
    }
  });
});

describe("prepaid SSN staff alerts", () => {
  it.each([
    ["prepaid_ssn_cleared", "Inherited SSN cleared after customer owner edit — staff review needed"],
    ["prepaid_ssn_owner_changed", "Owner changed while inherited SSN remains on file — staff review needed"],
  ])("only identifies the filing in the delivered %s message", async (code, subject) => {
    vi.stubEnv("TELEGRAM_BOT_TOKEN", undefined);
    await run({ kind: "admin.alert", paymentRef: "filing:f1", payload: { code } });
    expect(outbound.sendEmail).toHaveBeenCalledWith(expect.objectContaining({
      subject,
      text: expect.stringContaining("Order: f1"),
    }));
    const message = outbound.sendEmail.mock.calls[0][0];
    expect(message.text).not.toContain("Payment:");
    expect(message.text).not.toContain("filing:f1");
    expect(message.text).not.toContain("buyer@example.com");
  });
});

describe("post-payment mail delivery", () => {
  it.each([["nopay:cs_extra", true], [null, false]])("passes the prepaid receipt marker only for a matching payment", async (prepaidPaymentRef, prepaid) => {
    const filing = await db.filing.findUnique();
    db.filing.findUnique.mockResolvedValue({
      ...filing, tier: "standard", prepaidPaymentRef, prepaidSourceFilingId: "source1", partnerId: null,
      user: { id: "u1", email: "buyer@example.com" },
    });
    await run({ kind: "filing.order_confirmation_email", paymentRef: "nopay:cs_extra", payload: {
      recipientEmail: "buyer@example.com", recipientUserId: "u1", partnerId: null,
      amountCents: prepaid ? 9900 : 14900, currency: "usd",
    } });
    expect(outbound.sendOrderConfirmationEmail).toHaveBeenCalledWith(expect.objectContaining({
      prepaid, amountPaidCents: prepaid ? 9900 : 14900, email: "buyer@example.com",
    }));
  });

  it("itemizes a prepaid receipt-only email in both formats", async () => {
    const filing = await db.filing.findUnique();
    db.filing.findUnique.mockResolvedValue({
      ...filing, tier: "standard", prepaidPaymentRef: "nopay:cs_extra", prepaidSourceFilingId: "source1", partnerId: null,
    });
    await run({ kind: "filing.order_confirmation_email", paymentRef: "nopay:cs_extra", payload: {
      recipientEmail: "buyer@example.com", recipientUserId: "u1", partnerId: null,
      amountCents: 9900, currency: "usd", receiptOnly: true,
    } });
    expect(outbound.sendEmail).toHaveBeenCalledWith(expect.objectContaining({
      text: expect.stringContaining("Additional tax year (prepaid): $99.00\nTotal paid: $99.00"),
      html: expect.stringContaining("Additional tax year (prepaid): $99.00<br>Total paid: $99.00"),
    }));
  });

  it("redirects a partner client's confirmation and rewrites the client sign-in link", async () => {
    const partnerEmail = "partner@example.com";
    const clientEmail = "bad..saved@example.com";
    const filing = await db.filing.findUnique();
    db.filing.findUnique.mockResolvedValue({ ...filing, tier: "standard", partnerId: "partner1" });
    db.$queryRaw.mockResolvedValue([{ id: "f1", llcName: F1.llcName, userId: "u1", partnerId: "partner1", partnerEmail }]);
    const email = await vi.importActual<typeof import("@/lib/email")>("@/lib/email");
    outbound.sendOrderConfirmationEmail.mockImplementationOnce(email.sendOrderConfirmationEmail);
    vi.stubEnv("EMAIL_PREVIEW_DIR", undefined);
    vi.stubEnv("RESEND_API_KEY", "re_test");
    const fetchMock = vi.fn(async (_url: string, _init: RequestInit) => Response.json({ id: "mail1" }));
    vi.stubGlobal("fetch", fetchMock);

    await run({ kind: "filing.order_confirmation_email", payload: {
      recipientEmail: clientEmail, recipientUserId: "u1", partnerId: "partner1", amountCents: 14900, currency: "usd",
    } });
    expect(fetchMock).toHaveBeenCalledOnce();
    const body = JSON.parse(String(fetchMock.mock.calls[0][1].body));
    expect(body).toMatchObject({ to: partnerEmail, subject: expect.stringContaining(`[Your client: ${F1.llcName}]`) });
    expect(body.html).toContain("/partner");
    expect(body.text).toContain("/partner");
    expect(JSON.stringify(body)).not.toContain("/auth/token");
  });

  it("sends the admin new-order notice without a customer address", async () => {
    await run({ kind: "filing.admin_new_order_email", payload: {
      recipientEmail: null, recipientUserId: null, partnerId: null, amountCents: 14900, currency: "usd",
    } });
    expect(outbound.sendNewOrderAdminEmail).toHaveBeenCalledWith(expect.objectContaining({
      customerEmail: null, amountPaidCents: 14900,
    }));
  });

  it("holds an invalid partner destination and delivers the partner-specific staff alert", async () => {
    const filing = await db.filing.findUnique();
    db.filing.findUnique.mockResolvedValue({ ...filing, tier: "standard", partnerId: "partner1" });
    db.$queryRaw.mockResolvedValue([{ id: "f1", userId: "u1", partnerId: "partner1", partnerEmail: "bad..partner@example.com" }]);
    const email = await vi.importActual<typeof import("@/lib/email")>("@/lib/email");
    outbound.sendOrderConfirmationEmail.mockImplementationOnce(email.sendOrderConfirmationEmail);
    vi.stubEnv("EMAIL_PREVIEW_DIR", undefined);
    vi.stubEnv("TELEGRAM_BOT_TOKEN", undefined);
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);

    await expect(run({ kind: "filing.order_confirmation_email", payload: {
      recipientEmail: "owner@example.com", recipientUserId: "u1", partnerId: "partner1", amountCents: 14900, currency: "usd",
    } })).resolves.toEqual({ completed: 1 });
    expect(fetchMock).not.toHaveBeenCalled();
    expect(db.outboxTask.updateMany).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({ status: "DONE", result: { finding: "mail_partner_email_invalid" } }),
    }));
    const [alert] = db.outboxTask.createMany.mock.calls[0][0].data;
    expect(alert.payload).toEqual({ code: "mail_partner_email_invalid", taskId: "task1" });

    await run(alert);
    expect(outbound.sendEmail).toHaveBeenCalledWith(expect.objectContaining({
      subject: "Held: the partner email is invalid",
      text: expect.stringContaining("the partner email is invalid"),
    }));
  });

  it.each(["filing.magic_link_email", "filing.order_confirmation_email"])("guards older tasks with a substituted address for %s", async (kind) => {
    const filing = await db.filing.findUnique();
    db.filing.findUnique.mockResolvedValue({
      ...filing, tier: "standard", user: { id: "new-owner", email: "new-owner@example.com" },
    });
    const recipientEmail = "stripe-buyer@example.com";
    await expect(run({ kind, payload: {
      recipientEmail, recipientUserId: "u1", partnerId: null, amountCents: 14900, currency: "usd",
    } })).resolves.toEqual({ completed: 1 });

    expect(outbound.sendMagicLinkEmail).not.toHaveBeenCalled();
    expect(outbound.sendOrderConfirmationEmail).not.toHaveBeenCalled();
    expect(outbound.sendEmail).not.toHaveBeenCalled();
    expect(db.outboxTask.createMany).toHaveBeenCalledWith(expect.objectContaining({ data: [expect.objectContaining({
      kind: "admin.alert", payload: { code: "mail_recipient_changed", taskId: "task1" },
    })] }));
  });
});

describe("extra-payment prefill delivery", () => {
  const extraTask = {
    kind: "extra_payment.prefill_draft", filingId: null, paymentRef: "pi_extra",
    dedupeKey: "cs_extra:extra_payment.prefill_draft",
    payload: { paymentRef: "pi_extra", sessionId: "cs_extra", customerEmail: "buyer@example.com", llcName: "Private LLC", taxYear: 2025, amountCents: 9900, livemode: true },
  };

  beforeEach(() => {
    vi.stubEnv("RESEND_API_KEY", "test-key");
    vi.stubEnv("EMAIL_PREVIEW_DIR", "");
    db.filing.findUnique.mockResolvedValue({
      status: "DRAFT", stripePaymentId: null, prepaidPaymentRef: "pi_extra", userId: "u1", partnerId: null, llcName: "Private LLC", user: { email: "buyer@example.com" }, partner: null,
    });
  });

  it.each([
    { purpose: "amendment", amountCents: 9900, currency: "usd" },
    { purpose: "extra_year", amountCents: 9800, currency: "usd" },
    { purpose: "extra_year", amountCents: 9900, currency: "eur" },
    { purpose: "extra_year", amountCents: 9900, currency: "unknown" },
  ])("tells staff to handle payment manually for %j", async (fields) => {
    await run({ ...extraTask, kind: "admin_extra_payment", payload: {
      ...extraTask.payload, label: "Additional tax year or amended filing", ...fields,
    } });
    expect(outbound.sendEmail).toHaveBeenCalledWith(expect.objectContaining({
      html: expect.stringContaining("No automatic draft — handle manually."),
      text: expect.stringContaining("No automatic draft — handle manually."),
    }));
    expect(outbound.sendEmail.mock.calls[0][0].text).not.toContain("pre-filled draft");
  });

  it.each(["created", "exists"])("sends a sign-in link for outcome %s", async (outcome) => {
    prefill.mockResolvedValue({ outcome, filingId: "draft1" });
    await run(extraTask);
    expect(outbound.sendPrepaidDraftEmail).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
      email: "buyer@example.com", filingId: "draft1", userId: "u1", llcName: "Private LLC", taxYear: 2025, amountCents: 9900,
      link: "https://example.test/auth/token?next=%2Ffilings%2Fdraft1%2Fedit",
      idempotencyKey: extraTask.dedupeKey,
    }));
  });

  it.each([[2026, true], [2025, false]])("words the %i email as a pre-order: %s", async (taxYear, preorder) => {
    prefill.mockResolvedValue({ outcome: "created", filingId: "draft1" });
    await run({ ...extraTask, payload: { ...extraTask.payload, taxYear } });
    expect(outbound.sendPrepaidDraftEmail).toHaveBeenCalledWith(expect.objectContaining({ taxYear, preorder }));
  });

  it("does not resend after the email log records successful delivery", async () => {
    prefill.mockResolvedValue({ outcome: "exists", filingId: "draft1" });
    outbound.emailAlreadyHandled.mockResolvedValue(true);
    await run(extraTask);
    expect(outbound.emailAlreadyHandled).toHaveBeenCalledWith(extraTask.dedupeKey);
    expect(outbound.sendPrepaidDraftEmail).not.toHaveBeenCalled();
  });

  it("retries a failed delivery for the existing draft with the same dedupe key", async () => {
    prefill.mockResolvedValueOnce({ outcome: "created", filingId: "draft1" })
      .mockResolvedValueOnce({ outcome: "exists", filingId: "draft1" });
    const actual = await vi.importActual<typeof import("@/lib/magicLink")>("@/lib/magicLink");
    magicLink.mockImplementation(actual.makeMagicLink);
    vi.useFakeTimers();
    vi.setSystemTime(finalisedAt);
    outbound.sendPrepaidDraftEmail.mockRejectedValueOnce(new Error("network"));
    await expect(run(extraTask)).rejects.toThrow("network");
    vi.setSystemTime(new Date(finalisedAt.getTime() + 120_000));
    db.filing.findUnique.mockResolvedValue({
      status: "DRAFT", stripePaymentId: null, prepaidPaymentRef: "pi_extra", userId: "u1", partnerId: null, llcName: "Edited LLC", user: { email: "buyer@example.com" }, partner: null,
    });
    await run(extraTask);
    expect(magicLink).toHaveBeenCalledWith("u1", finalisedAt);
    const [first, second] = outbound.sendPrepaidDraftEmail.mock.calls.map(([{ signal: _signal, ...args }]) => args);
    expect(second).toEqual(first);
    expect(outbound.sendPrepaidDraftEmail.mock.calls.map(([args]) => args.idempotencyKey))
      .toEqual([extraTask.dedupeKey, extraTask.dedupeKey]);
  });

  it.each(["no_email", "no_account", "no_llc_match", "multiple_llcs", "partner_order", "year_already_filed"])("alerts staff only for %s", async (outcome) => {
    prefill.mockResolvedValue({ outcome });
    await expect(run(extraTask)).resolves.toEqual({ completed: 1 });
    expect(db.$transaction).toHaveBeenCalledOnce();
    expect(db.outboxTask.updateMany).toHaveBeenCalledWith({
      where: { id: task.id, status: "LEASED", leaseToken: task.leaseToken, leaseExpiresAt: { gt: finalisedAt } },
      data: { status: "DONE", leaseToken: null, leaseExpiresAt: null, lastErrorCode: null, result: { outcome } },
    });
    expect(db.outboxTask.updateMany.mock.invocationCallOrder[0]).toBeLessThan(db.outboxTask.createMany.mock.invocationCallOrder[0]);
    expect(outbound.sendPrepaidDraftEmail).not.toHaveBeenCalled();
    expect(db.outboxTask.createMany).toHaveBeenCalledExactlyOnceWith({
      data: [expect.objectContaining({
        kind: "admin.alert", paymentRef: "pi_extra",
        payload: { code: "extra_payment_unmatched", sessionId: "cs_extra", reason: outcome },
      })],
      skipDuplicates: true,
    });
  });

  it("does not enqueue an unmatched alert after losing the task lease", async () => {
    prefill.mockResolvedValue({ outcome: "no_account" });
    db.outboxTask.updateMany.mockResolvedValueOnce({ count: 0 });
    await expect(run(extraTask)).resolves.toEqual({ completed: 0 });
    expect(db.outboxTask.createMany).not.toHaveBeenCalled();
  });

  it.each([
    { status: "PAID", stripePaymentId: "pi_extra" },
    { status: "PDF_GENERATED", stripePaymentId: "pi_extra" },
    { status: "DRAFT", stripePaymentId: "pi_other" },
    { status: "FAILED", stripePaymentId: null },
  ])("does not send a ready email after the filing changes to %j", async (changes) => {
    prefill.mockResolvedValue({ outcome: "exists", filingId: "draft1" });
    db.filing.findUnique.mockResolvedValue({
      prepaidPaymentRef: "pi_extra", userId: "u1", partnerId: null, user: { email: "buyer@example.com" }, ...changes,
    });
    await run(extraTask);
    expect(outbound.sendPrepaidDraftEmail).not.toHaveBeenCalled();
    expect(db.outboxTask.createMany).not.toHaveBeenCalled();
  });

  it("holds the email if the account email changed", async () => {
    prefill.mockResolvedValue({ outcome: "exists", filingId: "draft1" });
    db.filing.findUnique.mockResolvedValue({ status: "DRAFT", stripePaymentId: null, prepaidPaymentRef: "pi_extra", userId: "u1", partnerId: null, user: { email: "changed@example.com" } });
    await run(extraTask);
    expect(outbound.sendPrepaidDraftEmail).not.toHaveBeenCalled();
    expect(db.outboxTask.createMany).toHaveBeenCalledWith(expect.objectContaining({
      data: [expect.objectContaining({ payload: { code: "extra_payment_unmatched", sessionId: "cs_extra", reason: "mail_recipient_changed" } })],
    }));
  });

  it("does not send a ready-to-finish email if prepaid was revoked during matching", async () => {
    prefill.mockResolvedValue({ outcome: "exists", filingId: "draft1" });
    db.filing.findUnique.mockResolvedValue({ prepaidPaymentRef: null, userId: "u1", user: { email: "buyer@example.com" } });
    await run(extraTask);
    expect(outbound.sendPrepaidDraftEmail).not.toHaveBeenCalled();
  });
});

describe("extra payment failure alerts", () => {
  it("uses a separate kind-specific dedupe key when both tasks exhaust retries", async () => {
    const paymentRef = "pi_extra";
    const kinds = ["extra_payment.prefill_draft", "admin_extra_payment"];
    for (const [index, kind] of Array.from(kinds.entries())) {
      db.outboxTask.findFirst.mockResolvedValueOnce({
        ...task, id: `task${index}`, kind, paymentRef, attempts: 8,
        filingId: null, payload: { sessionId: "cs_extra" },
      });
    }
    db.outboxTask.findFirst.mockResolvedValueOnce(null);
    db.outboxTask.count.mockResolvedValue(0);
    await expect(drainOutbox({ paymentRef, now: finalisedAt, budgetMs: 30_000 })).resolves.toMatchObject({ failed: 2 });
    const keys = db.outboxTask.createMany.mock.calls.map(([{ data }]) => data[0].dedupeKey);
    expect(keys).toEqual(kinds.map((kind, index) => `pay:${paymentRef}:admin.alert:extra_payment_task_failed:${kind}:task${index}`));
  });
});
