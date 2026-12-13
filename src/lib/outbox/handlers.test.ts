import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { reviewQueueIntake } from "@/lib/admin/reviewQueue";
import { F1, finalisedAt } from "@/lib/pdf/__fixtures__/filings";
import { runTask } from "./handlers";
import type { LeasedTask } from "./lease";

const db = vi.hoisted(() => ({
  filing: { findUnique: vi.fn(), updateMany: vi.fn() },
  outboxTask: { createMany: vi.fn(), findUnique: vi.fn(), updateMany: vi.fn() },
  emailLog: { findFirst: vi.fn(), create: vi.fn() },
  $queryRaw: vi.fn(),
  $transaction: vi.fn(),
}));
const outbound = vi.hoisted(() => ({
  sendEmail: vi.fn(), sendMagicLinkEmail: vi.fn(), sendOrderConfirmationEmail: vi.fn(), sendNewOrderAdminEmail: vi.fn(), putPdf: vi.fn(),
}));
vi.mock("@/lib/prisma", () => ({ prisma: db }));
vi.mock("@/lib/storage", () => ({ putPdf: outbound.putPdf }));
vi.mock("@/lib/email", () => ({
  sendEmail: outbound.sendEmail,
  sendMagicLinkEmail: outbound.sendMagicLinkEmail,
  sendOrderConfirmationEmail: outbound.sendOrderConfirmationEmail,
  sendNewOrderAdminEmail: outbound.sendNewOrderAdminEmail,
  emailAlreadyHandled: async () => false,
}));
vi.mock("@/lib/magicLink", () => ({ makeMagicLink: () => "https://example.test/auth/token" }));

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
  db.$transaction.mockImplementation((work) => work(db));
  db.filing.updateMany.mockResolvedValue({ count: 1 });
  db.outboxTask.updateMany.mockResolvedValue({ count: 1 });
  db.filing.findUnique.mockResolvedValue({
    ...F1, id: "f1", status: "PAID", generatedPdfKey: null, updatedAt: finalisedAt,
    yearData: F1.yearData.map((year) => ({ ...year, id: `year-${year.taxYear}`, updatedAt: finalisedAt })),
  });
});

afterEach(() => {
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

describe("post-payment mail delivery", () => {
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
