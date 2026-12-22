import { Prisma } from "@prisma/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// Prisma is mocked so the updateField tests below assert on the exact `data`
// object handed to the DB — the grouped extension rules (cascade + isDiirsp
// recompute) live entirely in that object, so this is the cheapest place to
// pin them without a database.
const db = vi.hoisted(() => ({
  findUnique: vi.fn(),
  queryRaw: vi.fn(),
  update: vi.fn((args: unknown) => ({ op: "filing.update", args })),
  // retryFax's claim/release; count 1 = the claim won.
  updateMany: vi.fn(async (_args: unknown) => ({ count: 1 })),
  yearFindUnique: vi.fn(),
  yearUpdate: vi.fn((args: unknown) => ({ op: "filingYearData.update", args })),
  createLog: vi.fn((args: unknown) => ({ op: "log.create", args })),
  updateOutbox: vi.fn(),
  // Latest "preflightOverride" change-log row (the override's approvedFailures).
  findFirstLog: vi.fn(async (_args: unknown): Promise<unknown> => null),
  // Change-log rows for the SSN fax hold (latest signed-PDF upload).
  findManyLog: vi.fn(async (_args: unknown): Promise<unknown[]> => []),
  // Array form returns the ops; callback form runs with a tx that reuses the
  // same mocks (filing.updateMany / filingChangeLog.create).
  transaction: vi.fn(async (ops: unknown): Promise<unknown> =>
    typeof ops === "function"
      ? (ops as (tx: unknown) => Promise<unknown>)({
          filing: { updateMany: db.updateMany, update: db.update, findUnique: db.findUnique },
          filingChangeLog: { create: db.createLog },
          outboxTask: { updateMany: db.updateOutbox },
        })
      : ops),
}));
const fax = vi.hoisted(() => ({
  submitFax: vi.fn(async (_opts: unknown) => ({ id: "fax_job_1", status: "queued" })),
  TelnyxSubmitRejectedError: class TelnyxSubmitRejectedError extends Error {
    readonly httpStatus: number;
    constructor(httpStatus: number, body: string) {
      super(`Telnyx fax failed: ${httpStatus} ${body}`);
      this.httpStatus = httpStatus;
    }
  },
}));
const storage = vi.hoisted(() => ({
  get: vi.fn(async () => new Uint8Array([1, 2, 3])),
  put: vi.fn(),
  putPdf: vi.fn(),
  publicUrl: vi.fn(async () => "https://example.test/faxed.pdf"),
}));
const email = vi.hoisted(() => ({
  sendMagicLinkEmail: vi.fn(),
  sendOrderConfirmationEmail: vi.fn(),
  sendReadyToSignEmail: vi.fn(),
  sendFaxDeliveredEmail: vi.fn(),
}));
const brand = vi.hoisted(() => ({
  brandForFiling: vi.fn(async (): Promise<{ name: string; replyTo?: string } | null> => null),
}));
const pdf = vi.hoisted(() => ({
  generatePackage: vi.fn(async () => ({
    bytes: new Uint8Array([37, 80, 68, 70]),
    signatures: [],
    record: { generatorVersion: "test-version", commit: "test-commit" },
  })),
  runPreflight: vi.fn(
    async (): Promise<{
      ok: boolean;
      failures: Array<{ id: string; message: string }>;
      warnings: Array<{ id: string; message: string }>;
    }> => ({ ok: true, failures: [], warnings: [] }),
  ),
}));

vi.mock("@/lib/prisma", () => ({
  prisma: {
    filing: { findUnique: db.findUnique, update: db.update, updateMany: db.updateMany },
    filingYearData: { findUnique: db.yearFindUnique, update: db.yearUpdate },
    filingChangeLog: { create: db.createLog, findFirst: db.findFirstLog, findMany: db.findManyLog },
    $transaction: db.transaction,
    $queryRaw: db.queryRaw,
  },
}));
const prepaidPayment = vi.hoisted(() => ({ record: vi.fn(), drain: vi.fn() }));
vi.mock("@/lib/outbox/record", () => ({ recordPrepaidFilingPayment: prepaidPayment.record }));
vi.mock("@/lib/outbox/drain", () => ({ drainPaymentOutbox: prepaidPayment.drain }));
vi.mock("@/lib/fax", () => ({
  submitFax: fax.submitFax,
  TelnyxSubmitRejectedError: fax.TelnyxSubmitRejectedError,
}));
vi.mock("@/lib/storage", () => ({
  get: storage.get,
  put: storage.put,
  putPdf: storage.putPdf,
  publicUrl: storage.publicUrl,
}));
vi.mock("@/lib/email", () => ({
  sendMagicLinkEmail: email.sendMagicLinkEmail,
  sendOrderConfirmationEmail: email.sendOrderConfirmationEmail,
  sendReadyToSignEmail: email.sendReadyToSignEmail,
  sendFaxDeliveredEmail: email.sendFaxDeliveredEmail,
}));
vi.mock("@/lib/partnerBrand", () => ({ brandForFiling: brand.brandForFiling }));
vi.mock("@/lib/magicLink", () => ({ makeMagicLink: () => "https://example.test/magic" }));
vi.mock("@/lib/pdf/generatePackage", async (orig) => ({
  ...(await orig<typeof import("@/lib/pdf/generatePackage")>()),
  generatePackage: pdf.generatePackage,
}));
vi.mock("@/lib/pdf/preflight", () => ({ runPreflight: pdf.runPreflight }));
vi.mock("@/lib/env", () => ({
  env: {
    appUrl: "https://example.test",
    telnyx: { destination: "+18558877737" },
  },
}));

import {
  canResendFaxConfirmation,
  FILING_ACTION_NAMES,
  FilingActionError,
  isPackageDataChangeField,
  isReviewedPdfKey,
  isValidForceOverride,
  MANUAL_FAX_CLAIM,
  PACKAGE_DATA_CHANGE_WHERE,
  refaxDecision,
  runFilingAction,
  SIDE_EFFECTING_ACTIONS,
  WEB_ADMIN_ONLY_FILING_ACTIONS,
} from "./filingActions";
import { filingToPackageInput } from "@/lib/pdf/packageInput";
import { hasInheritedSsn } from "@/lib/extraPayment/prefillDraft";
import { ownerSsnNewerThanPackage, saveOwnerSsn } from "@/lib/ownerSsn";
import { decryptPii, encryptPii } from "@/lib/crypto/pii";
import { generatePackage as mockedGeneratePackage, PackageDataError } from "@/lib/pdf/generatePackage";

describe("SIDE_EFFECTING_ACTIONS", () => {
  it("contains exactly the externally side-effecting filing actions", () => {
    expect(Array.from(SIDE_EFFECTING_ACTIONS).sort()).toEqual([
      "approveForSignature",
      "regeneratePdf",
      "requestOwnerSsn",
      "resendFaxConfirmation",
      "resendMagicLink",
      "resendOrderConfirmation",
      "retryFax",
      "sendSignReminder",
    ]);
  });

  it("keeps the plaintext-SSN actions out of the v1 (iOS) API allow-list (SSN capture S3)", () => {
    expect(FILING_ACTION_NAMES).toContain("requestOwnerSsn");
    expect(FILING_ACTION_NAMES).not.toContain("revealOwnerSsn");
    expect(FILING_ACTION_NAMES).not.toContain("setOwnerSsn");
    expect(FILING_ACTION_NAMES).not.toContain("revokePrepaid");
    expect(FILING_ACTION_NAMES).not.toContain("clearInheritedSsn");
    expect(FILING_ACTION_NAMES).not.toContain("confirmInheritedSsn");
    expect([...WEB_ADMIN_ONLY_FILING_ACTIONS].sort()).toEqual(["clearInheritedSsn", "confirmInheritedSsn", "revealOwnerSsn", "revokePrepaid", "setOwnerSsn"]);
  });

  it("offers rerunPreflight as an action that needs no idempotency key (it writes no PDF and sends nothing)", () => {
    expect(FILING_ACTION_NAMES).toContain("rerunPreflight");
    expect(SIDE_EFFECTING_ACTIONS.has("rerunPreflight")).toBe(false);
  });
});

describe("admin prepaid draft actions", () => {
  const filing = {
    id: "prepaid1", status: "DRAFT", prepaidPaymentRef: "pi_extra", stripePaymentId: null,
    prepaidSourceFilingId: "source1", prepaidAt: new Date("2026-12-17"), taxYears: [2025],
    createdAt: new Date("2026-12-17"),
    ownerName: "Jane Owner", ownerItin: "912345678", ownerFtin: "old-ftin",
    ownerSsnCiphertext: "encrypted", ownerSsnLast4: "5678",
    ownerSsnSubmittedAt: new Date("2025-01-01"), ownerSsnSubmittedBy: "client",
    ownerSsnConfirmedAt: null, ownerSsnConfirmedBy: null,
    generatedPdfKey: null, reviewApprovedPdfKey: null, signedPdfKey: null, faxedPdfKey: null,
  };
  const ctx = { adminId: "admin_1", force: true, reason: "legacy admin override" };
  beforeEach(() => {
    vi.clearAllMocks();
    db.findUnique.mockResolvedValue(filing);
    db.updateMany.mockResolvedValue({ count: 1 });
    prepaidPayment.record.mockResolvedValue({ claimed: true, paymentRef: "pi_extra" });
    prepaidPayment.drain.mockResolvedValue(undefined);
  });

  it.each([["ownerName", "New Owner"], ["ownerItin", "923456789"], ["ownerFtin", "new-ftin"]])(
    "clears inherited SSN in the same transaction when staff change %s", async (field, value) => {
      await runFilingAction(filing.id, "updateField", { field, value }, ctx);
      expect(db.transaction).toHaveBeenCalledWith(expect.any(Function));
      expect(db.updateMany).toHaveBeenLastCalledWith(expect.objectContaining({
        where: { id: filing.id, status: "DRAFT", generatedPdfKey: null, reviewApprovedPdfKey: null, signedPdfKey: null, faxedPdfKey: null },
        data: expect.objectContaining({ [field]: value, ownerSsnCiphertext: null, ownerSsnLast4: null, ownerSsnSubmittedAt: null, ownerSsnSubmittedBy: null }),
      }));
      expect(db.createLog).toHaveBeenCalledWith(expect.objectContaining({
        data: expect.objectContaining({ source: "admin", field: "ownerSsn", beforeJson: { ssn: "•••-••-••••" }, afterJson: { ssn: null } }),
      }));
    },
  );

  it.each([["ownerName", "  JANE   OWNER "], ["ownerFtin", ""]])("retains the SSN for %s normalization/blank", async (field, value) => {
    await runFilingAction(filing.id, "updateField", { field, value }, ctx);
    expect(db.update.mock.calls.at(-1)?.[0]).not.toMatchObject({ data: { ownerSsnCiphertext: null } });
  });

  it("preserves plain linked return owner-edit behavior", async () => {
    db.findUnique.mockResolvedValue({ ...filing, prepaidPaymentRef: null, prepaidSourceFilingId: null, linkedToFilingId: "source1" });
    await runFilingAction(filing.id, "updateField", { field: "ownerName", value: "New Owner" }, ctx);
    expect(db.update.mock.calls.at(-1)?.[0]).not.toMatchObject({ data: { ownerSsnCiphertext: null } });
    expect(db.createLog).not.toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ field: "ownerSsn" }) }));
  });

  it("returns 409 if an artefact appears before the guarded owner edit", async () => {
    db.updateMany.mockResolvedValueOnce({ count: 0 });
    await expect(runFilingAction(filing.id, "updateField", { field: "ownerName", value: "New Owner" }, ctx))
      .rejects.toMatchObject({ status: 409, message: "Package changed — reload" });
  });

  it("does not clear a newly submitted SSN during an owner edit or revocation", async () => {
    db.findUnique.mockResolvedValue({ ...filing, ownerSsnSubmittedAt: new Date("2026-12-18") });
    await runFilingAction(filing.id, "updateField", { field: "ownerName", value: "New Owner" }, ctx);
    expect(db.updateMany).not.toHaveBeenCalled();
    await runFilingAction(filing.id, "revokePrepaid", { reason: "Refunded", expectedPrepaidRef: "pi_extra" }, ctx);
    expect(db.updateMany.mock.calls[0][0]).toMatchObject({ data: { prepaidPaymentRef: null, stripeSessionId: null } });
    expect(db.updateMany.mock.calls[0][0]).not.toHaveProperty("data.prepaidAt");
    expect(db.updateMany.mock.calls[0][0]).not.toMatchObject({ data: { ownerSsnCiphertext: null } });
    expect(db.createLog).not.toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ field: "ownerSsn" }) }));
  });

  it("allows owner correction with an artefact when the SSN was entered after prepayment", async () => {
    db.findUnique.mockResolvedValue({
      ...filing, status: "PAID", stripePaymentId: "pi_extra", generatedPdfKey: "package.pdf",
      ownerSsnSubmittedAt: new Date("2026-12-18"),
    });
    await expect(runFilingAction(filing.id, "updateField", { field: "ownerName", value: "New Owner" }, ctx))
      .resolves.toMatchObject({ ok: true });
    expect(db.update).toHaveBeenCalledWith(expect.objectContaining({ data: { ownerName: "New Owner" } }));
    expect(db.createLog).not.toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ field: "ownerSsn" }) }));
  });

  it("clears an inherited SSN only with a reason and writes a masked log", async () => {
    await expect(runFilingAction(filing.id, "clearInheritedSsn", { reason: " " }, ctx)).rejects.toMatchObject({ status: 400 });
    await runFilingAction(filing.id, "clearInheritedSsn", { reason: "Wrong owner" }, ctx);
    expect(db.updateMany).toHaveBeenCalledWith(expect.objectContaining({
      data: { ownerSsnCiphertext: null, ownerSsnLast4: null, ownerSsnSubmittedAt: null, ownerSsnSubmittedBy: null, faxCopyToClient: false },
    }));
    expect(db.createLog).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({
      field: "ownerSsn", beforeJson: { ssn: "•••-••-••••" }, afterJson: { ssn: null }, reason: "Wrong owner",
    }) }));
    db.findUnique.mockResolvedValue({ ...filing, ownerSsnSubmittedAt: new Date("2026-12-18") });
    await expect(runFilingAction(filing.id, "clearInheritedSsn", { reason: "Wrong owner" }, ctx)).rejects.toMatchObject({ status: 409 });
  });

  it.each(["PAID", "PDF_GENERATED", "SIGNATURE_PENDING", "SIGNED_UPLOADED", "FAXED", "CONFIRMED", "FAILED"])(
    "confirms the inherited SSN in %s without modifying the SSN or any package", async (status) => {
      const current = { ...filing, status };
      db.findUnique.mockResolvedValue(current);
      const now = new Date("2026-12-18T10:00:00Z");
      vi.useFakeTimers({ toFake: ["Date"] });
      vi.setSystemTime(now);
      try {
        await expect(runFilingAction(filing.id, "confirmInheritedSsn", { reason: "Verified with client" }, ctx)).resolves.toEqual({ ok: true });
      } finally {
        vi.useRealTimers();
      }
      expect(db.updateMany).toHaveBeenCalledWith({
        where: {
          id: filing.id, status, prepaidSourceFilingId: filing.prepaidSourceFilingId, prepaidAt: filing.prepaidAt,
          ownerSsnCiphertext: filing.ownerSsnCiphertext, ownerSsnSubmittedAt: filing.ownerSsnSubmittedAt,
          ownerSsnConfirmedAt: null,
        },
        data: { ownerSsnConfirmedAt: now, ownerSsnConfirmedBy: ctx.adminId },
      });
      expect(hasInheritedSsn({ ...current, ownerSsnConfirmedAt: now })).toBe(false);
      expect(db.createLog).toHaveBeenCalledWith({ data: {
        filingId: filing.id, adminId: ctx.adminId, source: "admin", field: "ownerSsnConfirmedAt",
        beforeJson: { ssn: "•••-••-••••", inherited: true },
        afterJson: { ssn: "•••-••-••••", inherited: false, confirmedBy: "admin" },
        reason: "Staff confirmed the SSN belongs to the current owner. Verified with client",
      } });
      expect(pdf.generatePackage).not.toHaveBeenCalled();
    },
  );

  it("refuses to confirm an inherited SSN on a draft", async () => {
    await expect(runFilingAction(filing.id, "confirmInheritedSsn", { reason: "Checked" }, ctx))
      .rejects.toMatchObject({ status: 409, code: "ssn_confirm_not_allowed" });
    expect(db.updateMany).not.toHaveBeenCalled();
    expect(db.createLog).not.toHaveBeenCalled();
  });

  it("allows staff to correct the owner after confirming the inherited SSN", async () => {
    const current = { ...filing, status: "PAID", stripePaymentId: "pi_extra", generatedPdfKey: "package.pdf" };
    db.findUnique.mockResolvedValue(current);
    db.updateMany.mockImplementationOnce(async (arg) => {
      Object.assign(current, (arg as { data: unknown }).data);
      return { count: 1 };
    });
    await expect(runFilingAction(filing.id, "updateField", { field: "ownerName", value: "New Owner" }, ctx))
      .rejects.toMatchObject({ code: "inherited_ssn" });
    await runFilingAction(filing.id, "confirmInheritedSsn", { reason: "Verified with client" }, ctx);
    expect(hasInheritedSsn(current)).toBe(false);
    await expect(runFilingAction(filing.id, "updateField", { field: "ownerName", value: "New Owner" }, ctx)).resolves.toMatchObject({ ok: true });
    expect(db.update).toHaveBeenCalledWith(expect.objectContaining({ data: { ownerName: "New Owner" } }));
    expect(current.ownerSsnCiphertext).toBe(filing.ownerSsnCiphertext);
  });

  it("confirms a legacy inherited SSN without changing its missing prepaidAt", async () => {
    db.findUnique.mockResolvedValue({ ...filing, status: "PAID", prepaidAt: null });
    await runFilingAction(filing.id, "confirmInheritedSsn", { reason: "Verified with client" }, ctx);
    const data = (db.updateMany.mock.calls[0][0] as { data: { ownerSsnConfirmedAt: Date; ownerSsnConfirmedBy: string } }).data;
    expect(data).toEqual({ ownerSsnConfirmedAt: expect.any(Date), ownerSsnConfirmedBy: ctx.adminId });
    expect(hasInheritedSsn({ ...filing, prepaidAt: null, ...data })).toBe(false);
  });

  it("requires a reason and an admin identity and refuses a missing or already-confirmed SSN", async () => {
    db.findUnique.mockResolvedValue({ ...filing, status: "PAID" });
    await expect(runFilingAction(filing.id, "confirmInheritedSsn", { reason: " " }, ctx)).rejects.toMatchObject({ code: "reason_required" });
    await expect(runFilingAction(filing.id, "confirmInheritedSsn", { reason: "Checked" }, { adminId: null })).rejects.toMatchObject({ code: "identity_required" });
    for (const changes of [{ ownerSsnCiphertext: null }, { ownerSsnSubmittedAt: new Date("2026-12-18") }, { ownerSsnConfirmedAt: new Date() }]) {
      db.findUnique.mockResolvedValue({ ...filing, status: "PAID", ...changes });
      await expect(runFilingAction(filing.id, "confirmInheritedSsn", { reason: "Checked" }, ctx)).rejects.toMatchObject({ code: "ssn_not_inherited" });
    }
    expect(db.updateMany).not.toHaveBeenCalled();
    expect(db.createLog).not.toHaveBeenCalled();
  });

  it("does not record a confirmation if the inherited SSN changed concurrently", async () => {
    db.findUnique.mockResolvedValue({ ...filing, status: "PAID" });
    db.updateMany.mockResolvedValueOnce({ count: 0 });
    await expect(runFilingAction(filing.id, "confirmInheritedSsn", { reason: "Checked" }, ctx)).rejects.toMatchObject({ code: "filing_state_changed" });
    expect(db.createLog).not.toHaveBeenCalled();
  });

  it.each(["clearInheritedSsn", "confirmInheritedSsn", "revokePrepaid"] as const)(
    "rejects SSN-shaped reasons before %s can write to the change log", async (action) => {
      db.findUnique.mockResolvedValue({ ...filing, status: action === "confirmInheritedSsn" ? "PAID" : "DRAFT" });
      for (const reason of [
        "Checked 123-45-6789", "Checked 123 45 6789", "Checked 123-45 6789",
        "Checked 123\u201045\u20106789", "Checked 123\u201145\u20116789",
        "Checked 123\u201245\u20136789", "Checked 123\u201445\u22126789",
        "Checked １２３-４５-６７８９", "Checked 123.45.6789", "Checked 123/45/6789",
        "Checked 123⁄45⁄6789", "Checked 123∕45∕6789", "Checked 123／45／6789",
        "Checked 123_45_6789", "Checked 123,45,6789", "Checked ١٢٣-٤٥-٦٧٨٩",
        "Checked ١٢٣٤٥٦٧٨٩٠", "Checked 123\u00ad45\u00ad6789",
        "Checked 123\u200b45\u200b6789", "Checked 12\u200d3-4\u200c5-67\u00ad89",
        "Ref 01234567890", "x".repeat(498) + "123-45-6789",
      ]) {
        await expect(runFilingAction(filing.id, action, { reason }, ctx)).rejects.toMatchObject({
          status: 400, message: "Please don't include an SSN in the reason.",
        });
      }
      expect(db.findUnique).not.toHaveBeenCalled();
      expect(db.transaction).not.toHaveBeenCalled();
      expect(db.updateMany).not.toHaveBeenCalled();
      expect(db.update).not.toHaveBeenCalled();
      expect(db.createLog).not.toHaveBeenCalled();
    },
  );

  it.each(["customer", "admin"] as const)("invalidates confirmation only when %s enters a different SSN", async (source) => {
    vi.stubEnv("PII_ENCRYPTION_KEY", Buffer.alloc(32, 1).toString("base64"));
    try {
      const current = {
        ...filing, status: "PAID",
        ownerSsnCiphertext: encryptPii("123456789"), ownerSsnLast4: "6789",
        ownerSsnConfirmedAt: new Date("2026-12-18"), ownerSsnConfirmedBy: "admin_1",
      };
      db.findUnique.mockResolvedValue(current);
      const entry = {
        filingId: filing.id, source, submittedBy: source === "admin" ? "admin_1" : "client",
        adminId: source === "admin" ? "admin_1" : null,
      };
      await expect(saveOwnerSsn({ ...entry, ssn: "123-45-6789", confirm: "123456789" }))
        .resolves.toMatchObject({ unchanged: true });
      expect(db.updateMany).not.toHaveBeenCalled();
      expect(db.createLog).not.toHaveBeenCalled();

      await expect(saveOwnerSsn({ ...entry, ssn: "234-56-7890", confirm: "234567890" }))
        .resolves.toMatchObject({ unchanged: false, replaced: true });
      expect(db.updateMany).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
        data: expect.objectContaining({
          ownerSsnCiphertext: expect.any(String), ownerSsnLast4: "7890",
          ownerSsnConfirmedAt: null, ownerSsnConfirmedBy: null,
        }),
      }));
      const { data } = db.updateMany.mock.calls[0][0] as { data: { ownerSsnCiphertext: string } };
      expect(decryptPii(data.ownerSsnCiphertext)).toBe("234567890");
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it("preserves confirmation for a legacy same-number entry missing its submission timestamp", async () => {
    vi.stubEnv("PII_ENCRYPTION_KEY", Buffer.alloc(32, 1).toString("base64"));
    try {
      const current = {
        ...filing, status: "PAID", ownerSsnCiphertext: encryptPii("123456789"),
        ownerSsnLast4: "6789", ownerSsnSubmittedAt: null,
        ownerSsnConfirmedAt: new Date("2026-12-18"), ownerSsnConfirmedBy: "admin_1",
      };
      db.findUnique.mockResolvedValue(current);
      await saveOwnerSsn({
        filingId: filing.id, source: "admin", submittedBy: "admin_1", adminId: "admin_1",
        ssn: "123456789", confirm: "123456789",
      });
      expect(db.updateMany).toHaveBeenCalledExactlyOnceWith({
        where: expect.objectContaining({ ownerSsnCiphertext: current.ownerSsnCiphertext }),
        data: { ownerSsnLast4: "6789", ownerSsnSubmittedAt: expect.any(Date), ownerSsnSubmittedBy: "admin_1" },
      });
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it.each(["generatedPdfKey", "reviewApprovedPdfKey", "signedPdfKey", "faxedPdfKey"])(
    "refuses owner edits with an inherited SSN and %s", async (key) => {
      db.findUnique.mockResolvedValue({ ...filing, status: "DRAFT", [key]: "package.pdf" });
      await expect(runFilingAction(filing.id, "updateField", { field: "ownerName", value: "New Owner" }, ctx))
        .rejects.toMatchObject({ status: 409, code: "inherited_ssn" });
      expect(db.updateMany).not.toHaveBeenCalled();
      expect(db.createLog).not.toHaveBeenCalled();
      await expect(runFilingAction(filing.id, "clearInheritedSsn", { reason: "Wrong owner" }, ctx))
        .rejects.toMatchObject({ status: 409 });
      expect(db.updateMany).not.toHaveBeenCalled();
    },
  );

  it.each(["PAID", "PDF_GENERATED", "SIGNATURE_PENDING", "SIGNED_UPLOADED", "FAXED", "CONFIRMED", "FAILED"])(
    "refuses both inherited SSN clear paths in %s even without artefacts", async (status) => {
      db.findUnique.mockResolvedValue({ ...filing, status, stripePaymentId: "pi_extra" });
      await expect(runFilingAction(filing.id, "updateField", { field: "ownerName", value: "New Owner" }, ctx))
        .rejects.toMatchObject({ status: 409, message: "This return carries an SSN copied from the customer's earlier order. Enter the new owner's SSN with the SSN tool first, then change the owner." });
      await expect(runFilingAction(filing.id, "clearInheritedSsn", { reason: "Wrong owner" }, ctx))
        .rejects.toMatchObject({ status: 409 });
      expect(db.updateMany).not.toHaveBeenCalled();
      expect(db.createLog).not.toHaveBeenCalled();
    },
  );

  it.each([null, "source1"])("allows normally paid web admin rewinds with source %s and the legacy force override", async (source) => {
    db.findUnique.mockResolvedValue({ ...filing, prepaidPaymentRef: null, prepaidSourceFilingId: source, stripePaymentId: "pi_normal", status: "SIGNED_UPLOADED" });
    await expect(runFilingAction(filing.id, "setStatus", {
      status: "PDF_GENERATED", expectedStatus: "SIGNED_UPLOADED", expectedPrepaidRef: null,
    }, ctx)).resolves.toEqual({ ok: true });
    expect(db.updateMany).toHaveBeenCalledWith({
      where: { id: filing.id, status: "SIGNED_UPLOADED", prepaidPaymentRef: null },
      data: { status: "PDF_GENERATED" },
    });
  });

  it("preserves the iOS legacy force override path without web status fields", async () => {
    db.findUnique.mockResolvedValue({ ...filing, prepaidPaymentRef: null, prepaidSourceFilingId: null, status: "SIGNED_UPLOADED" });
    await expect(runFilingAction(filing.id, "setStatus", { status: "PDF_GENERATED" }, ctx))
      .resolves.toEqual({ ok: true });
    expect(db.update).toHaveBeenCalledWith({
      where: { id: filing.id }, data: { status: "PDF_GENERATED" }, select: { id: true },
    });
  });

  it("rejects a stale expected status before writing", async () => {
    db.findUnique.mockResolvedValue({ ...filing, prepaidPaymentRef: null, prepaidSourceFilingId: null, status: "SIGNED_UPLOADED" });
    await expect(runFilingAction(filing.id, "setStatus", {
      status: "PDF_GENERATED", expectedStatus: "PAID", expectedPrepaidRef: null,
    }, ctx)).rejects.toMatchObject({ status: 409, message: "This order changed — reload" });
    expect(db.updateMany).not.toHaveBeenCalled();
  });

  it.each([null, "pi_extra"])("rejects prepaid backwards status even with expected ref %s", async (ref) => {
    db.findUnique.mockResolvedValue({ ...filing, status: "SIGNED_UPLOADED" });
    await expect(runFilingAction(filing.id, "setStatus", { status: "PDF_GENERATED", expectedPrepaidRef: ref }, ctx))
      .rejects.toMatchObject({ status: 409 });
    expect(db.updateMany).not.toHaveBeenCalled();
  });

  it("fences an otherwise forward status change from a stale browser", async () => {
    db.findUnique.mockResolvedValue({ ...filing, prepaidPaymentRef: null, status: "PAID" });
    db.updateMany.mockResolvedValueOnce({ count: 0 });
    await expect(runFilingAction(filing.id, "setStatus", { status: "PDF_GENERATED", expectedStatus: "PAID", expectedPrepaidRef: null }, ctx))
      .rejects.toMatchObject({ status: 409, message: "This order changed — reload" });
    expect(db.updateMany).toHaveBeenCalledWith({ where: { id: filing.id, status: "PAID", prepaidPaymentRef: null }, data: { status: "PDF_GENERATED" } });
    expect(db.createLog).not.toHaveBeenCalled();
  });

  it("uses the prepaid payment claim and inline outbox for an admin mark paid", async () => {
    await expect(runFilingAction(filing.id, "setStatus", { status: "PAID", expectedPrepaidRef: "pi_extra" }, ctx)).resolves.toEqual({ ok: true });
    expect(prepaidPayment.record).toHaveBeenCalledWith(filing.id, {
      adminId: ctx.adminId, reason: ctx.reason, expectedPrepaidRef: "pi_extra",
    });
    expect(prepaidPayment.drain).toHaveBeenCalledWith("pi_extra", expect.any(Number));
    expect(prepaidPayment.drain.mock.calls[0][1]).toBeLessThanOrEqual(performance.now());
    expect(db.update).not.toHaveBeenCalled();
  });

  it.each([
    { prepaidPaymentRef: null }, { prepaidPaymentRef: "pi_other" },
    { status: "PDF_GENERATED", stripePaymentId: "pi_extra" },
    { status: "SIGNED_UPLOADED", stripePaymentId: "pi_extra" },
  ])("rejects a stale mark-paid button after %j", async (changes) => {
    db.findUnique.mockResolvedValue({ ...filing, ...changes });
    await expect(runFilingAction(filing.id, "setStatus", { status: "PAID", expectedPrepaidRef: "pi_extra" }, ctx))
      .rejects.toMatchObject({ status: 409, message: "This order changed — reload" });
    expect(prepaidPayment.record).not.toHaveBeenCalled();
    expect(db.update).not.toHaveBeenCalled();
  });

  it("uses the guarded claim even if the caller omits the expected reference", async () => {
    await runFilingAction(filing.id, "setStatus", { status: "PAID" }, ctx);
    expect(prepaidPayment.record).toHaveBeenCalledWith(filing.id, expect.objectContaining({ expectedPrepaidRef: "pi_extra" }));
    expect(db.update).not.toHaveBeenCalled();
  });

  it("refuses any other status override", async () => {
    await expect(runFilingAction(filing.id, "setStatus", { status: "FAILED" }, ctx)).rejects.toMatchObject({
      status: 409, message: "Use Revoke prepaid first.",
    });
    expect(db.update).not.toHaveBeenCalled();
  });

  it.each(["regeneratePdf", "retryFax", "uploadReviewedPdf", "approveForSignature", "uploadSignedPdf", "resendOrderConfirmation"] as const)(
    "refuses %s until submitted", async (action) => {
      await expect(runFilingAction(filing.id, action, {}, ctx)).rejects.toMatchObject({ status: 409, message: "Submit or mark paid first" });
      expect(db.update).not.toHaveBeenCalled();
    },
  );

  it("requires a real reason and atomically revokes only the unclaimed prepaid reference", async () => {
    const body = { reason: "Refunded", expectedPrepaidRef: "pi_extra" };
    await expect(runFilingAction(filing.id, "revokePrepaid", { expectedPrepaidRef: "pi_extra" }, ctx)).rejects.toMatchObject({ status: 400 });
    for (const expectedPrepaidRef of [undefined, null, "", "pi_older"]) {
      await expect(runFilingAction(filing.id, "revokePrepaid", { ...body, expectedPrepaidRef }, ctx)).rejects.toMatchObject({ status: 409, code: "filing_state_changed" });
    }
    expect(db.updateMany).not.toHaveBeenCalled();
    await runFilingAction(filing.id, "revokePrepaid", body, ctx);
    expect(db.updateMany).toHaveBeenCalledWith({
      where: { id: filing.id, status: "DRAFT", stripePaymentId: null, prepaidPaymentRef: "pi_extra", ownerSsnCiphertext: filing.ownerSsnCiphertext, ownerSsnSubmittedAt: filing.ownerSsnSubmittedAt, ownerSsnConfirmedAt: null, generatedPdfKey: null, reviewApprovedPdfKey: null, signedPdfKey: null, faxedPdfKey: null },
      data: {
        prepaidPaymentRef: null, prepaidAmountCents: null, prepaidTaxYear: null, prepaidLivemode: null, stripeSessionId: null,
        ownerSsnCiphertext: null, ownerSsnLast4: null, ownerSsnSubmittedAt: null, ownerSsnSubmittedBy: null,
      },
    });
    expect(db.createLog).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({ field: "ownerSsn", beforeJson: { ssn: "•••-••-••••" }, afterJson: { ssn: null } }),
    }));
    expect(db.createLog).toHaveBeenCalledWith({ data: expect.objectContaining({ field: "prepaidPaymentRef", beforeJson: "pi_extra", reason: "Refunded" }) });
    expect(db.updateOutbox).toHaveBeenCalledWith(expect.objectContaining({
      where: { paymentRef: "pi_extra", kind: "extra_payment.prefill_draft" },
      data: expect.objectContaining({ status: "DONE", result: { prepaidRevoked: true } }),
    }));
    db.updateMany.mockResolvedValueOnce({ count: 0 });
    await expect(runFilingAction(filing.id, "revokePrepaid", body, ctx)).rejects.toMatchObject({ status: 409 });
    db.findUnique.mockResolvedValue({ ...filing, stripePaymentId: "pi_extra", status: "PAID" });
    await expect(runFilingAction(filing.id, "revokePrepaid", body, ctx)).rejects.toMatchObject({ status: 409 });
  });
});

describe("isValidForceOverride", () => {
  it.each([
    [{ force: true, reason: "legacy admin override" }, true],
    [{ force: true, reason: "  documented override  " }, true],
    [{ force: true, reason: "" }, false],
    [{ force: true, reason: "   " }, false],
    [{ force: true }, false],
    [{ force: false, reason: "documented override" }, false],
    [{ reason: "documented override" }, false],
  ] as const)("returns %s for %o", (ctx, expected) => {
    expect(isValidForceOverride(ctx)).toBe(expected);
  });
});

describe("updateField — Form 7004 grouped rules", () => {
  // Delinquency reads the clock, so pin it: 2024 is long past due, 2025 is past
  // its April 15 2026 due date but still inside the extended (Oct 15 2026)
  // window — which is the whole point of the extension gate.
  const NOW = new Date("2026-08-25T12:00:00.000Z");

  const baseFiling = {
    id: "filing_1",
    status: "PAID",
    llcName: "Acme LLC",
    taxYears: [2025],
    isDiirsp: true,
    isFinalReturn: false,
    dissolvedAt: null,
    extensionFiled: null as string | null,
    extensionTransmittedAt: null as Date | null,
    extensionMethod: null as string | null,
    extensionDestination: null as string | null,
    extensionProofKey: null as string | null,
    user: { id: "u1", email: "a@b.com" },
  };

  function givenFiling(overrides: Partial<typeof baseFiling> = {}) {
    db.findUnique.mockResolvedValue({ ...baseFiling, ...overrides });
  }

  // The `data` object the single filing.update in the transaction received.
  function updatedData(): Record<string, unknown> {
    const call = db.update.mock.calls.at(-1)?.[0] as { data: Record<string, unknown> };
    return call.data;
  }

  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
    db.findUnique.mockReset();
    db.update.mockClear();
    db.createLog.mockClear();
    db.transaction.mockClear();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("cascades: setting extensionFiled to 'no' clears the details, the proof and re-derives isDiirsp", async () => {
    givenFiling({
      extensionFiled: "yes",
      extensionTransmittedAt: new Date("2026-04-10T00:00:00.000Z"),
      extensionMethod: "fax",
      extensionDestination: "ogden",
      extensionProofKey: "filing_1_7004.pdf",
      isDiirsp: false,
    });

    const res = await runFilingAction(
      "filing_1",
      "updateField",
      { field: "extensionFiled", value: "no" },
      { adminId: "admin_1" },
    );

    expect(updatedData()).toEqual({
      extensionFiled: "no",
      extensionTransmittedAt: null,
      extensionMethod: null,
      extensionDestination: null,
      extensionProofKey: null,
      // No extension → 2025 is past its April 15 2026 deadline → late again.
      isDiirsp: true,
    });
    expect(res).toMatchObject({ ok: true, field: "extensionFiled", after: "no" });
    // One row for the named field + one per derived column, so the change log
    // explains the values nobody typed.
    expect(db.createLog).toHaveBeenCalledTimes(6);
  });

  it("rejects an extensionTransmittedAt that is not a real YYYY-MM-DD calendar date", async () => {
    givenFiling();

    for (const bad of ["2026-02-31", "2026-13-01", "2026-04-10T12:00:00Z", "April 10 2026"]) {
      await expect(
        runFilingAction(
          "filing_1",
          "updateField",
          { field: "extensionTransmittedAt", value: bad },
          { adminId: "admin_1" },
        ),
      ).rejects.toBeInstanceOf(FilingActionError);
    }
    expect(db.update).not.toHaveBeenCalled();
  });

  it("accepts extensionFiled='yes' when no transmittal date is stored or provided", async () => {
    givenFiling({ extensionFiled: null, extensionTransmittedAt: null });

    await expect(
      runFilingAction(
        "filing_1",
        "updateField",
        { field: "extensionFiled", value: "yes" },
        { adminId: "admin_1" },
      ),
    ).resolves.toMatchObject({ ok: true, field: "extensionFiled", after: "yes" });

    expect(updatedData()).toEqual({ extensionFiled: "yes", isDiirsp: false });
  });

  it("recomputes isDiirsp: a valid stored 7004 makes the latest year timely again", async () => {
    givenFiling({
      extensionFiled: null,
      // Sent before the original April 15 2026 deadline → valid, extends to
      // October 15 2026, which is still ahead of the pinned clock.
      extensionTransmittedAt: new Date("2026-04-10T00:00:00.000Z"),
      isDiirsp: true,
    });

    await runFilingAction(
      "filing_1",
      "updateField",
      { field: "extensionFiled", value: "yes" },
      { adminId: "admin_1" },
    );

    expect(updatedData()).toEqual({ extensionFiled: "yes", isDiirsp: false });
  });

  it("does not recompute when the admin sets isDiirsp explicitly — the manual override wins", async () => {
    givenFiling({ isDiirsp: true });

    await runFilingAction(
      "filing_1",
      "updateField",
      { field: "isDiirsp", value: "false" },
      { adminId: "admin_1" },
    );

    expect(updatedData()).toEqual({ isDiirsp: false });
  });
});

describe("regeneratePdf", () => {
  const initialFiling = {
    id: "filing_1",
    status: "PDF_GENERATED",
    llcName: "Acme LLC",
    taxYears: [2026],
    signedPdfKey: "signed.pdf",
    generatedPdfKey: "old.pdf",
    preflightStatus: "passed",
    preflightOverrideBy: "admin_old",
    preflightOverrideAt: new Date("2026-09-20T00:00:00.000Z"),
    preflightOverrideReason: "Prior override reason.",
    reviewApprovedAt: new Date("2026-09-21T00:00:00.000Z"),
    reviewApprovedBy: "admin_old",
    user: { id: "u1", email: "a@b.com" },
  };

  const packageFiling = {
    llcName: "Acme LLC",
    llcEin: "12-3456789",
    llcAddress: "123 Main St",
    llcCity: "Miami",
    llcState: "FL",
    llcZip: "33101",
    llcCountry: "USA",
    llcCountryBusiness: "United States",
    llcDateIncorporated: new Date("2026-01-01T00:00:00.000Z"),
    llcBusinessActivity: "Investment holding",
    llcBusinessCode: "523900",
    ownerName: "Owner One",
    ownerAddress: "1 Queen Road, Hong Kong",
    ownerCountryCitizenship: "Hong Kong",
    ownerCountryTaxResidence: "Hong Kong",
    ownerCountryBusiness: "Hong Kong",
    ownerFtin: "HK123",
    ownerItin: null,
    ownerReferenceId: "OWNER1",
    taxYears: [2026],
    isDiirsp: false,
    isFinalReturn: false,
    dissolvedAt: null,
    extensionFiled: "no",
    extensionTransmittedAt: null,
    reasonableCauseNarrative: null,
    yearData: [],
  };

  beforeEach(() => {
    db.findUnique.mockReset();
    db.update.mockClear();
    db.createLog.mockClear();
    db.transaction.mockClear();
    pdf.generatePackage.mockClear();
    pdf.runPreflight.mockClear();
    storage.putPdf.mockClear();
  });

  it.each(["SIGNED_UPLOADED", "FAXED", "CONFIRMED"] as const)(
    "throws 409 for %s filings",
    async (status) => {
      db.findUnique.mockResolvedValue({ ...initialFiling, status });

      await expect(
        runFilingAction("filing_1", "regeneratePdf", {}, { adminId: "admin_1" }),
      ).rejects.toMatchObject({
        status: 409,
        code: "already_signed_or_filed",
        message: "This filing has been signed or faxed. Its package cannot be regenerated.",
      });
      expect(pdf.generatePackage).not.toHaveBeenCalled();
      expect(db.update).not.toHaveBeenCalled();
    },
  );

  it("allows PDF_GENERATED regeneration and clears the pre-flight override", async () => {
    db.findUnique
      .mockResolvedValueOnce(initialFiling)
      .mockResolvedValueOnce(packageFiling);

    await expect(
      runFilingAction("filing_1", "regeneratePdf", {}, { adminId: "admin_1" }),
    ).resolves.toMatchObject({ ok: true });

    const data = (db.update.mock.calls.at(-1)?.[0] as { data: Record<string, unknown> }).data;
    expect(data).toMatchObject({
      signedPdfKey: null,
      preflightOverrideBy: null,
      preflightOverrideAt: null,
      preflightOverrideReason: null,
      reviewApprovedAt: null,
      reviewApprovedBy: null,
      status: "PDF_GENERATED",
    });
  });

  it("keeps the original pre-flight-only fallback when the package pointer changes during a re-run", async () => {
    db.findUnique
      .mockResolvedValueOnce({ ...initialFiling, reviewApprovedAt: null, signaturePngKey: null, signedPdfKey: null })
      .mockResolvedValueOnce(packageFiling);
    db.update.mockImplementationOnce(() => {
      throw new Prisma.PrismaClientKnownRequestError("No row matched", { code: "P2025", clientVersion: "test" });
    });
    await expect(runFilingAction("filing_1", "rerunPreflight", {}, { adminId: "admin_1" }))
      .resolves.toMatchObject({ ok: true, ran: true });
    expect(db.update).toHaveBeenCalledTimes(2);
    expect((db.update.mock.calls[0][0] as { where: unknown }).where).toEqual({
      id: "filing_1", generatedPdfKey: initialFiling.generatedPdfKey, reviewApprovedAt: null,
    });
    expect(db.update.mock.calls[1][0]).toMatchObject({ where: { id: "filing_1" }, data: { preflightStatus: "passed" } });
    expect((db.update.mock.calls[1][0] as { data: unknown }).data).not.toHaveProperty("generatedPdfKey");
    expect(db.findUnique).toHaveBeenCalledTimes(2);
  });

  it("names the missing tax year when staff regenerate a package", async () => {
    db.findUnique.mockResolvedValueOnce(initialFiling).mockResolvedValueOnce({ ...packageFiling, taxYears: [] });
    await expect(runFilingAction("filing_1", "regeneratePdf", {}, { adminId: "admin_1" })).rejects.toMatchObject({
      code: "missing_required_fields",
      message: "Complete the following fields before generating the package: tax year.",
    });
    expect(pdf.generatePackage).not.toHaveBeenCalled();
  });
});

describe("approveForSignature", () => {
  const filing = {
    id: "filing_1",
    status: "PDF_GENERATED",
    llcName: "Acme LLC",
    ownerName: "Owner One",
    taxYears: [2026],
    generatedPdfKey: "unsigned.pdf",
    preflightStatus: "passed",
    preflightCheckedAt: new Date("2026-09-22T11:00:00.000Z"),
    preflightPdfKey: "unsigned.pdf",
    preflightOverrideBy: null,
    preflightOverrideReason: null,
    reviewApprovedAt: null,
    reviewApprovedBy: null,
    user: { id: "u1", email: "owner@example.test" },
  };

  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-09-22T12:00:00.000Z"));
    db.findUnique.mockReset();
    db.update.mockClear();
    db.updateMany.mockClear();
    db.createLog.mockClear();
    db.findFirstLog.mockResolvedValue(null);
    email.sendReadyToSignEmail.mockClear();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("records review approval, logs it, and emails the customer", async () => {
    db.findUnique.mockResolvedValue(filing);

    await expect(
      runFilingAction("filing_1", "approveForSignature", { expectedPdfKey: "unsigned.pdf" }, { adminId: "admin_1" }),
    ).resolves.toMatchObject({ ok: true, emailSent: true });

    expect(db.updateMany).toHaveBeenCalledWith({
      where: { id: "filing_1", generatedPdfKey: "unsigned.pdf" },
      data: {
        reviewApprovedAt: new Date("2026-09-22T12:00:00.000Z"),
        reviewApprovedBy: "admin_1",
        reviewApprovedPdfKey: "unsigned.pdf",
      },
    });
    expect(db.createLog).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({
        filingId: "filing_1",
        adminId: "admin_1",
        field: "reviewApproval",
      }),
    }));
    expect(email.sendReadyToSignEmail).toHaveBeenCalledWith(expect.objectContaining({
      email: "owner@example.test",
      filingId: "filing_1",
      portalLink: "https://example.test/magic",
    }));
  });

  it("sends the ready-to-sign email under a white-label partner's brand", async () => {
    db.findUnique.mockResolvedValue(filing);
    brand.brandForFiling.mockResolvedValueOnce({ name: "ExitGuru", replyTo: "team@exitguru.test" });

    await expect(
      runFilingAction("filing_1", "approveForSignature", { expectedPdfKey: "unsigned.pdf" }, { adminId: "admin_1" }),
    ).resolves.toMatchObject({ ok: true, emailSent: true });

    expect(email.sendReadyToSignEmail).toHaveBeenCalledWith(expect.objectContaining({
      filingId: "filing_1",
      brand: { name: "ExitGuru", replyTo: "team@exitguru.test" },
    }));
  });

  it("lets the shared admin login approve, attributed to its sign-in email", async () => {
    db.findUnique.mockResolvedValue(filing);

    await expect(
      runFilingAction("filing_1", "approveForSignature", { expectedPdfKey: "unsigned.pdf" }, { adminId: null, approver: "admin@example.test" }),
    ).resolves.toMatchObject({ ok: true });

    expect(db.updateMany).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({ reviewApprovedBy: "admin@example.test" }),
    }));
  });

  it("still refuses when the admin cannot be identified at all", async () => {
    db.findUnique.mockResolvedValue(filing);

    await expect(
      runFilingAction("filing_1", "approveForSignature", { expectedPdfKey: "unsigned.pdf" }, { adminId: null }),
    ).rejects.toMatchObject({ status: 403 });
  });

  it("allows approval when failed pre-flight has an override", async () => {
    db.findUnique.mockResolvedValue({
      ...filing,
      preflightStatus: "failed",
      preflightFailures: [{ id: "A26", message: "Synthetic non-A32 failure" }],
      preflightOverrideBy: "admin_override",
      preflightOverrideReason: "Reviewed by the accountant.",
    });

    await expect(
      runFilingAction("filing_1", "approveForSignature", { expectedPdfKey: "unsigned.pdf" }, { adminId: "admin_1" }),
    ).resolves.toMatchObject({ ok: true });
  });

  it("reports approval success with email failure details when the ready-to-sign email fails", async () => {
    db.findUnique.mockResolvedValue(filing);
    email.sendReadyToSignEmail.mockRejectedValueOnce(new Error("SMTP unavailable"));

    await expect(
      runFilingAction("filing_1", "approveForSignature", { expectedPdfKey: "unsigned.pdf" }, { adminId: "admin_1" }),
    ).resolves.toMatchObject({
      ok: true,
      emailSent: false,
      emailError: "SMTP unavailable",
    });

    expect(db.updateMany).toHaveBeenCalledWith(expect.objectContaining({
      data: {
        reviewApprovedAt: new Date("2026-09-22T12:00:00.000Z"),
        reviewApprovedBy: "admin_1",
        reviewApprovedPdfKey: "unsigned.pdf",
      },
    }));
  });

  it("rejects approval when pre-flight failed without an override", async () => {
    db.findUnique.mockResolvedValue({
      ...filing,
      preflightStatus: "failed",
      preflightOverrideBy: null,
    });

    await expect(
      runFilingAction("filing_1", "approveForSignature", { expectedPdfKey: "unsigned.pdf" }, { adminId: "admin_1" }),
    ).rejects.toMatchObject({ status: 409, code: "preflight_not_approved" });
    expect(db.update).not.toHaveBeenCalled();
    expect(email.sendReadyToSignEmail).not.toHaveBeenCalled();
  });

  // Formed 2022, first Form 5472 for 2024: generators before 2.5.4 left line 1j blank.
  const oldLine1j = {
    ...filing,
    taxYears: [2024],
    // A cause for the late year, so the A32 rule does not decide these cases.
    yearData: [{ taxYear: 2024, rcsAdminNarrative: "I learned of the requirement in 2026." }],
    llcDateIncorporated: new Date("2022-03-10T00:00:00.000Z"),
    priorForm5472Filed: "no",
    generatorVersion: "2.5.3",
  };
  const release = (row: Record<string, unknown>) => {
    db.findUnique.mockResolvedValue(row);
    return runFilingAction("filing_1", "approveForSignature", { expectedPdfKey: row.generatedPdfKey }, { adminId: "admin_1" });
  };

  it("holds an unreleased pre-2.5.4 package whose line 1j is on the wrong year", async () => {
    for (const generatorVersion of ["2.5.3", null]) {
      await expect(release({ ...oldLine1j, generatorVersion })).rejects.toMatchObject({
        status: 409, code: "line_1j_outdated", message: expect.stringContaining("Regenerate the package: line 1j"),
      });
    }
    expect(db.updateMany).not.toHaveBeenCalled();
  });

  it.each([
    ["built by 2.5.4", { generatorVersion: "2.5.4" }],
    ["built by a later version", { generatorVersion: "2.5.10" }],
    ["starting in the formation year", { llcDateIncorporated: new Date("2024-03-10T00:00:00.000Z") }],
    ["with a Yes answer", { priorForm5472Filed: "yes" }],
    ["with no answer", { priorForm5472Filed: null }],
    ["that is a reviewed upload", { generatedPdfKey: "filing_1_reviewed_1.pdf" }],
    ["already released", { reviewApprovedAt: new Date("2026-09-21T00:00:00.000Z") }],
    ["already signed", { signaturePngKey: "client.png" }],
  ])("does not apply the line 1j hold to a package %s", async (_case, change) => {
    await expect(release({ ...oldLine1j, ...change })).resolves.toMatchObject({ ok: true });
  });

  it.each(["SIGNED_UPLOADED", "FAXED", "CONFIRMED"] as const)(
    "rejects %s filings",
    async (status) => {
      db.findUnique.mockResolvedValue({ ...filing, status });

      await expect(
        runFilingAction("filing_1", "approveForSignature", { expectedPdfKey: "unsigned.pdf" }, { adminId: "admin_1" }),
      ).rejects.toMatchObject({ status: 409, code: "already_signed_or_filed" });
      expect(db.update).not.toHaveBeenCalled();
    },
  );
});

describe("sendSignReminder", () => {
  const released = {
    id: "filing_1",
    status: "PDF_GENERATED",
    llcName: "Acme LLC",
    ownerName: "Owner One",
    taxYears: [2025],
    reviewApprovedAt: new Date("2026-11-01T00:00:00Z"),
    signaturePngKey: null,
    signedPdfKey: null,
    user: { id: "u1", email: "owner@example.test" },
  };
  beforeEach(() => {
    db.findUnique.mockReset();
    db.createLog.mockClear();
    email.sendReadyToSignEmail.mockClear();
  });

  it("re-sends the check-and-sign email as a reminder and logs it", async () => {
    db.findUnique.mockResolvedValue(released);
    await expect(runFilingAction("filing_1", "sendSignReminder", {}, { adminId: "admin_1" })).resolves.toMatchObject({
      ok: true,
      to: "owner@example.test",
    });
    expect(email.sendReadyToSignEmail).toHaveBeenCalledWith(
      expect.objectContaining({ email: "owner@example.test", filingId: "filing_1", reminder: true }),
    );
    expect(db.createLog).toHaveBeenCalled();
  });

  it.each([
    ["not released", { reviewApprovedAt: null }, "not_released"],
    ["already signed", { signaturePngKey: "sig.png" }, "already_signed"],
    ["already faxed", { status: "FAXED" }, "already_signed"],
  ])("refuses when %s", async (_label, patch, code) => {
    db.findUnique.mockResolvedValue({ ...released, ...patch });
    await expect(runFilingAction("filing_1", "sendSignReminder", {}, { adminId: "admin_1" })).rejects.toMatchObject({ code });
    expect(email.sendReadyToSignEmail).not.toHaveBeenCalled();
  });
});

describe("uploadReviewedPdf — hands the package to the client", () => {
  const pdfBase64 = Buffer.concat([Buffer.from("%PDF-1.7\n"), Buffer.alloc(400, 32)]).toString("base64");
  const filing = {
    id: "filing_1",
    status: "PDF_GENERATED",
    llcName: "Acme LLC",
    ownerName: "Owner One",
    taxYears: [2026],
    generatedPdfKey: "unsigned.pdf",
    signedPdfKey: null,
    signaturePngKey: null as string | null,
    preflightStatus: "passed",
    preflightCheckedAt: new Date("2026-01-01T00:00:00.000Z") as Date | null,
    preflightOverrideBy: null,
    reviewApprovedAt: null,
    reviewApprovedBy: null,
    faxJobId: null as string | null,
    faxStatus: null as string | null,
    faxedAt: null as Date | null,
    user: { id: "u1", email: "owner@example.test" } as { id: string; email: string } | null,
  };

  beforeEach(() => {
    db.findUnique.mockReset();
    db.update.mockClear();
    db.updateMany.mockClear();
    db.updateMany.mockResolvedValue({ count: 1 });
    db.createLog.mockClear();
    storage.put.mockClear();
    email.sendReadyToSignEmail.mockClear();
    brand.brandForFiling.mockClear();
  });

  it("stores the PDF, marks it sent for review, and emails the client to check and sign", async () => {
    db.findUnique.mockResolvedValue(filing);
    brand.brandForFiling.mockResolvedValueOnce({ name: "Demo Partner" });

    await expect(
      runFilingAction("filing_1", "uploadReviewedPdf", { pdfBase64 }, { adminId: "admin_1" }),
    ).resolves.toMatchObject({ ok: true, emailSent: true, emailTo: "owner@example.test" });

    expect(storage.put).toHaveBeenCalled();
    expect(db.updateMany).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({ status: "PDF_GENERATED", signaturePngKey: null, reviewApprovedBy: "admin_1" }),
    }));
    expect(email.sendReadyToSignEmail).toHaveBeenCalledWith(expect.objectContaining({
      email: "owner@example.test",
      filingId: "filing_1",
      brand: { name: "Demo Partner" },
      resign: false,
    }));
  });

  it("sets aside an earlier signature and asks the client to sign the new version", async () => {
    db.findUnique.mockResolvedValue({ ...filing, status: "SIGNATURE_PENDING", signaturePngKey: "filing_1_signature.png" });

    await expect(
      runFilingAction("filing_1", "uploadReviewedPdf", { pdfBase64 }, { adminId: "admin_1" }),
    ).resolves.toMatchObject({ ok: true, emailSent: true });

    expect(db.updateMany).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({ status: "PDF_GENERATED", signaturePngKey: null }),
    }));
    expect(email.sendReadyToSignEmail).toHaveBeenCalledWith(expect.objectContaining({ resign: true }));
  });

  it("uploads quietly when the admin unticks 'Email the client', still setting aside the old signature", async () => {
    db.findUnique.mockResolvedValue({ ...filing, status: "SIGNATURE_PENDING", signaturePngKey: "filing_1_signature.png" });

    await expect(
      runFilingAction("filing_1", "uploadReviewedPdf", { pdfBase64, notifyClient: false }, { adminId: "admin_1" }),
    ).resolves.toMatchObject({ ok: true, emailSent: false, emailSkipped: true });

    expect(storage.put).toHaveBeenCalled();
    expect(db.updateMany).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({ status: "PDF_GENERATED", signaturePngKey: null, signedPdfKey: null }),
    }));
    expect((db.createLog.mock.calls[0][0] as { data: { afterJson: unknown } }).data.afterJson).toMatchObject({ clientEmailed: false, signaturePngKey: null });
    expect(email.sendReadyToSignEmail).not.toHaveBeenCalled();
    expect(brand.brandForFiling).not.toHaveBeenCalled();
  });

  it("replaces a signed but never-faxed package; the client must sign again (old signature not reused)", async () => {
    db.findUnique.mockResolvedValue({
      ...filing,
      status: "SIGNED_UPLOADED",
      signaturePngKey: "filing_1_signature.png",
      signedPdfKey: "filing_1_signed.pdf",
    });

    await expect(
      runFilingAction("filing_1", "uploadReviewedPdf", { pdfBase64, notifyClient: false }, { adminId: "admin_1" }),
    ).resolves.toMatchObject({ ok: true, emailSkipped: true });

    expect(db.updateMany).toHaveBeenCalledWith(expect.objectContaining({
      where: { id: "filing_1", status: "SIGNED_UPLOADED", faxJobId: null, faxStatus: null, faxedAt: null },
      data: expect.objectContaining({ status: "PDF_GENERATED", signedPdfKey: null, signaturePngKey: null, signedAt: null }),
    }));
    // The set-aside signed PDF stays on record in the change log.
    expect((db.createLog.mock.calls[0][0] as { data: { beforeJson: unknown } }).data.beforeJson).toMatchObject({
      signedPdfKey: "filing_1_signed.pdf",
      signaturePngKey: "filing_1_signature.png",
    });
  });

  it.each([
    ["FAXED", {}],
    ["CONFIRMED", {}],
    ["SIGNED_UPLOADED", { faxStatus: "retrying_0" }],
    ["SIGNED_UPLOADED", { faxJobId: "fax_123" }],
    ["SIGNED_UPLOADED", { faxedAt: new Date("2026-10-01T00:00:00Z") }],
  ])("refuses to replace a package that has touched the fax path (%s %o)", async (status, fax) => {
    db.findUnique.mockResolvedValue({ ...filing, status, signedPdfKey: "s.pdf", ...fax });
    await expect(
      runFilingAction("filing_1", "uploadReviewedPdf", { pdfBase64 }, { adminId: "admin_1" }),
    ).rejects.toMatchObject({ status: 409, code: "already_faxed" });
    expect(storage.put).not.toHaveBeenCalled();
    expect(db.updateMany).not.toHaveBeenCalled();
  });

  it("refuses when a fax starts while the upload is in progress", async () => {
    db.findUnique.mockResolvedValue({ ...filing, status: "SIGNED_UPLOADED", signedPdfKey: "s.pdf" });
    db.updateMany.mockResolvedValueOnce({ count: 0 });
    await expect(
      runFilingAction("filing_1", "uploadReviewedPdf", { pdfBase64 }, { adminId: "admin_1" }),
    ).rejects.toMatchObject({ status: 409, code: "filing_state_changed" });
    expect(email.sendReadyToSignEmail).not.toHaveBeenCalled();
    expect(db.createLog).not.toHaveBeenCalled();
  });

  it("rolls back the replacement when the change-log entry can't be written", async () => {
    db.findUnique.mockResolvedValue({ ...filing, status: "SIGNED_UPLOADED", signedPdfKey: "s.pdf" });
    db.createLog.mockImplementationOnce(() => {
      throw new Error("log table down");
    });
    await expect(
      runFilingAction("filing_1", "uploadReviewedPdf", { pdfBase64 }, { adminId: "admin_1" }),
    ).rejects.toThrow("log table down");
    // Both writes ran inside the one transaction, so Postgres undoes the update.
    expect(db.transaction).toHaveBeenCalledWith(expect.any(Function));
    expect(email.sendReadyToSignEmail).not.toHaveBeenCalled();
  });

  it("reports when the client could not be emailed", async () => {
    db.findUnique.mockResolvedValue({ ...filing, user: null });
    await expect(
      runFilingAction("filing_1", "uploadReviewedPdf", { pdfBase64 }, { adminId: "admin_1" }),
    ).resolves.toMatchObject({ ok: true, emailSent: false });
    expect(email.sendReadyToSignEmail).not.toHaveBeenCalled();

    db.findUnique.mockResolvedValue(filing);
    email.sendReadyToSignEmail.mockRejectedValueOnce(new Error("SMTP unavailable"));
    await expect(
      runFilingAction("filing_1", "uploadReviewedPdf", { pdfBase64 }, { adminId: "admin_1" }),
    ).resolves.toMatchObject({ ok: true, emailSent: false, emailError: "SMTP unavailable" });
  });
});

describe("updateYearField", () => {
  const filing = {
    id: "filing_1",
    status: "PDF_GENERATED",
    llcName: "Acme LLC",
    taxYears: [2025, 2026],
    user: { id: "u1", email: "a@b.com" },
  };

  beforeEach(() => {
    db.findUnique.mockReset();
    db.yearFindUnique.mockReset();
    db.update.mockClear();
    db.yearUpdate.mockClear();
    db.createLog.mockClear();
    db.transaction.mockClear();
  });

  it("writes rcsWhyMissed for the correct filing year and logs the change", async () => {
    db.findUnique.mockResolvedValue(filing);
    db.yearFindUnique.mockResolvedValue({
      id: "year_2025",
      rcsWhyMissed: "Old reason",
      rcsWhenLearned: null,
      rcsNoIrsNoticeConfirmed: null,
      nonCashTransfers: null,
      ownerPaidCosts: null,
      zeroConfirmations: null,
    });

    await expect(
      runFilingAction(
        "filing_1",
        "updateYearField",
        { taxYear: 2025, field: "rcsWhyMissed", value: "New reason", reason: "customer correction" },
        { adminId: "admin_1" },
      ),
    ).resolves.toMatchObject({ ok: true });

    expect(db.yearUpdate).toHaveBeenCalledWith({
      where: { filingId_taxYear: { filingId: "filing_1", taxYear: 2025 } },
      data: { rcsWhyMissed: "New reason" },
      select: { id: true },
    });
    expect(db.createLog).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({
        filingId: "filing_1",
        adminId: "admin_1",
        field: "year:2025:rcsWhyMissed",
        beforeJson: "Old reason",
        afterJson: "New reason",
        reason: "customer correction",
      }),
    }));
  });

  it.each(["SIGNED_UPLOADED", "FAXED", "CONFIRMED"] as const)(
    "refuses %s filings",
    async (status) => {
      db.findUnique.mockResolvedValue({ ...filing, status });

      await expect(
        runFilingAction(
          "filing_1",
          "updateYearField",
          { taxYear: 2025, field: "rcsWhyMissed", value: "New reason" },
          { adminId: "admin_1" },
        ),
      ).rejects.toMatchObject({ status: 409, code: "already_signed_or_filed" });
      expect(db.yearUpdate).not.toHaveBeenCalled();
      expect(db.createLog).not.toHaveBeenCalled();
    },
  );

  it("P0-3: choosing verbatim records who chose it and pre-fills from the customer's raw text", async () => {
    db.findUnique.mockResolvedValue({ ...filing, reasonableCauseNarrative: "Order-level message" });
    db.yearFindUnique.mockResolvedValue({
      id: "year_2025",
      rcsWhyMissed: "Normalised sentence.",
      rcsWhyMissedRaw: "Line one.\n\nLine two.",
      rcsSource: "ADMIN_NARRATIVE",
      rcsVerbatimText: null,
    });
    await runFilingAction(
      "filing_1",
      "updateYearField",
      { taxYear: 2025, field: "rcsSource", value: "CUSTOMER_VERBATIM" },
      { adminId: "admin_1", approver: "admin_1" },
    );
    const data = (db.yearUpdate.mock.calls[0][0] as { data: Record<string, unknown> }).data;
    expect(data).toMatchObject({
      rcsSource: "CUSTOMER_VERBATIM",
      rcsVerbatimChosenBy: "admin_1",
      rcsVerbatimText: "Line one.\n\nLine two.",
    });
    expect(data.rcsVerbatimChosenAt).toBeInstanceOf(Date);
    const fields = db.createLog.mock.calls.map((c) => (c[0] as { data: { field: string } }).data.field);
    expect(fields).toEqual(expect.arrayContaining(["year:2025:rcsSource", "year:2025:rcsVerbatimText"]));
    // Both are package-data changes (pre-flight goes stale; the PR 1 data-edit rule applies).
    expect(fields.every((f) => !f.startsWith("year:") || isPackageDataChangeField(f))).toBe(true);
  });

  it("P0-3: verbatim text keeps line breaks and non-WinAnsi characters (A37 judges them, not the save)", async () => {
    db.findUnique.mockResolvedValue(filing);
    db.yearFindUnique.mockResolvedValue({ id: "year_2025", rcsVerbatimText: null });
    await runFilingAction(
      "filing_1",
      "updateYearField",
      { taxYear: 2025, field: "rcsVerbatimText", value: "Café line.\r\nฉัน" },
      { adminId: "admin_1" },
    );
    expect(db.yearUpdate).toHaveBeenCalledWith(expect.objectContaining({ data: { rcsVerbatimText: "Café line.\nฉัน" } }));
    await expect(
      runFilingAction("filing_1", "updateYearField", { taxYear: 2025, field: "rcsSource", value: "BOTH" }, { adminId: "admin_1" }),
    ).rejects.toMatchObject({ status: 400 });
  });

  it("saves a complete staff Part V line item and clears 'no transactions'", async () => {
    db.findUnique.mockResolvedValue(filing);
    db.yearFindUnique.mockResolvedValue({ id: "year_2025", reportableTransactions: [], noReportableTransactions: true });
    await runFilingAction(
      "filing_1",
      "updateYearField",
      {
        taxYear: 2025,
        field: "reportableTransactions",
        value: JSON.stringify([{ date: "2025-01-10", description: "Mailroom", amountInput: "25", category: "other" }]),
      },
      { adminId: "admin_1" },
    );
    const data = (db.yearUpdate.mock.calls[0][0] as { data: Record<string, unknown> }).data;
    expect(data.reportableTransactions).toEqual([{ id: expect.any(String), date: "2025-01-10", description: "Mailroom", amountCents: 2500, amountInput: "25", category: "other" }]);
    expect(data.noReportableTransactions).toBe(false);
    const fields = db.createLog.mock.calls.map((c) => (c[0] as { data: { field: string } }).data.field);
    expect(fields).toContain("year:2025:reportableTransactions");
  });

  it("saves an undated loan balance, but still wants a date for money lent", async () => {
    db.findUnique.mockResolvedValue(filing);
    db.yearFindUnique.mockResolvedValue({ id: "year_2025", reportableTransactions: [] });
    const save = (category: string) => runFilingAction("filing_1", "updateYearField", {
      taxYear: 2025, field: "reportableTransactions",
      value: JSON.stringify([{ date: "", description: "None", amountInput: "0", category }]),
    }, { adminId: "admin_1" });
    await save("loan_from_owner_opening");
    const data = (db.yearUpdate.mock.calls[0][0] as { data: { reportableTransactions: unknown[] } }).data;
    expect(data.reportableTransactions).toMatchObject([{ category: "loan_from_owner_opening", amountCents: 0 }]);
    await expect(save("loan_from_owner")).rejects.toThrow("reportableTransactions has an invalid date");
  });

  it("records staff's lines 42a/42b choice inside zeroConfirmations, and keeps it when that JSON is edited", async () => {
    db.findUnique.mockResolvedValue(filing);
    db.yearFindUnique.mockResolvedValue({ id: "year_2025", zeroConfirmations: { distributions: true, loanSafeHaven: "in_range" } });
    const save = async (field: string, value: unknown) => {
      db.yearUpdate.mockClear();
      await runFilingAction("filing_1", "updateYearField", { taxYear: 2025, field, value }, { adminId: "admin_1" });
      return JSON.parse(JSON.stringify((db.yearUpdate.mock.calls[0][0] as { data: unknown }).data));
    };
    expect(await save("loanSafeHaven", "outside_range")).toEqual({ zeroConfirmations: { distributions: true, loanSafeHaven: "outside_range" } });
    expect(db.createLog.mock.calls.at(-1)![0]).toMatchObject({ data: { field: "year:2025:loanSafeHaven", beforeJson: "in_range", afterJson: "outside_range" } });
    expect(await save("loanSafeHaven", "")).toEqual({ zeroConfirmations: { distributions: true } });
    expect(await save("zeroConfirmations", { contributions: true })).toEqual({ zeroConfirmations: { contributions: true, loanSafeHaven: "in_range" } });
    await expect(save("loanSafeHaven", "yes")).rejects.toThrow("loanSafeHaven must be one of");
  });

  it("checks new and changed Part V fields, while keeping an invalid legacy amount verbatim", async () => {
    db.findUnique.mockResolvedValue(filing);
    const legacy = {
      date: "", description: "", category: "contribution", amountCents: null,
      amountInput: "x".repeat(80), originalAmountInput: "y".repeat(80),
    };
    const existing = { ...legacy, id: "legacy:2025:reportableTransactions:0" };
    const complete = { date: "2025-01-10", description: "Shares", category: "contribution", amountCents: 100 };
    db.yearFindUnique.mockResolvedValue({ id: "year_2025", reportableTransactions: [legacy] });
    const save = (value: unknown[]) => runFilingAction("filing_1", "updateYearField", {
      taxYear: 2025, field: "reportableTransactions", value,
    }, { adminId: "admin_1" });
    await expect(save([existing, { ...complete, amountInput: "1e2" }])).rejects.toMatchObject({ status: 400 });
    await expect(save([{ ...existing, amountInput: "1e2" }])).rejects.toMatchObject({ status: 400 });
    await expect(save([{ ...existing, description: "Shares" }])).resolves.toMatchObject({
      savedYearRows: [{ ...existing, description: "Shares" }],
    });
    expect(db.yearUpdate).toHaveBeenCalledOnce();
  });

  it.each(["reportableTransactions", "nonCashTransfers"])("rejects a staff row ID containing NUL in %s", async (field) => {
    db.findUnique.mockResolvedValue(filing);
    db.yearFindUnique.mockResolvedValue({ id: "year_2025" });
    await expect(runFilingAction("filing_1", "updateYearField", {
      taxYear: 2025, field, value: [{ id: "row\0id" }],
    }, { adminId: "admin_1" })).rejects.toMatchObject({ status: 400 });
    expect(db.yearUpdate).not.toHaveBeenCalled();
  });

  it("saves staff edits alongside shortened non-cash drafts and clears only the flags for edited text", async () => {
    db.findUnique.mockResolvedValue(filing);
    const complete = {
      id: "complete",
      date: "2025-01-10", direction: "in", description: "Shares", valuationMethod: "Market quote",
      fairMarketValueCents: 100, alsoInPartV: false,
    };
    const shortened = {
      ...complete, id: "shortened", description: "股".repeat(333), valuationMethod: "V".repeat(1000),
      fairMarketValueCents: null, fairMarketValueInput: "9".repeat(64),
      textTruncated: true, textTruncatedFields: ["description", "valuationMethod"], fairMarketValueTruncated: true,
    };
    db.yearFindUnique.mockResolvedValue({ id: "year_2025", nonCashTransfers: [shortened, complete] });
    const save = (rows: unknown) => runFilingAction("filing_1", "updateYearField", {
      taxYear: 2025, field: "nonCashTransfers", value: JSON.stringify(rows),
    }, { adminId: "admin_1" });
    const saved = () => (db.yearUpdate.mock.lastCall?.[0] as { data: { nonCashTransfers: unknown } }).data.nonCashTransfers;
    const editedOther = { ...complete, description: "Equipment" };
    await expect(save([shortened, editedOther])).resolves.toMatchObject({ ok: true });
    expect(saved()).toEqual([shortened, editedOther]);

    const inserted = { ...complete, id: "inserted", valuationMethod: shortened.valuationMethod };
    await expect(save([inserted, shortened, complete])).resolves.toMatchObject({ ok: true });
    expect(saved()).toEqual([inserted, shortened, complete]);

    await expect(save([{ ...shortened, description: `${shortened.description} `, textTruncated: false }, complete]))
      .resolves.toMatchObject({ ok: true });
    expect(saved()).toEqual([shortened, complete]);

    const editedDescription = { ...shortened, description: "Company stock" };
    await expect(save([editedDescription, complete])).resolves.toMatchObject({ ok: true });
    expect(saved()).toEqual([
      { ...editedDescription, textTruncatedFields: ["valuationMethod"] }, complete,
    ]);

    const corrected = { ...editedDescription, valuationMethod: "Broker statement", fairMarketValueCents: 500, fairMarketValueInput: "" };
    await expect(save([corrected, complete])).resolves.toMatchObject({ ok: true });
    expect(saved()).toEqual([
      { ...complete, id: shortened.id, description: "Company stock", valuationMethod: "Broker statement", fairMarketValueCents: 500, fairMarketValueInput: "" },
      complete,
    ]);

    const legacy = { ...complete, description: shortened.description, textTruncated: true };
    db.yearFindUnique.mockResolvedValue({ id: "year_2025", nonCashTransfers: [legacy] });
    await expect(save([{ ...legacy, date: "2025-01-11", textTruncated: undefined }])).resolves.toMatchObject({ ok: true });
    expect(saved()).toEqual([{ ...legacy, date: "2025-01-11" }]);
    await expect(save([{ ...legacy, valuationMethod: "Broker statement" }])).resolves.toMatchObject({ ok: true });
    expect(saved()).toEqual([{ ...complete, description: legacy.description, valuationMethod: "Broker statement" }]);
  });

  it("keeps Part V amount flags on unrelated staff edits and clears a flag when its input changes", async () => {
    db.findUnique.mockResolvedValue(filing);
    const shortened = {
      id: "shortened", date: "2025-01-10", description: "Equipment", category: "contribution", amountCents: null,
      amountInput: "1".repeat(64), amountInputTruncated: true,
      originalAmountInput: "2".repeat(64), originalAmountInputTruncated: true,
    };
    const complete = { id: "complete", date: "2025-01-10", description: "Shares", category: "contribution", amountCents: 100 };
    db.yearFindUnique.mockResolvedValue({ id: "year_2025", reportableTransactions: [shortened, complete] });
    const save = (rows: unknown) => runFilingAction("filing_1", "updateYearField", {
      taxYear: 2025, field: "reportableTransactions", value: JSON.stringify(rows),
    }, { adminId: "admin_1" });
    const saved = () => (db.yearUpdate.mock.lastCall?.[0] as { data: { reportableTransactions: unknown[] } }).data.reportableTransactions;
    const editedOther = { ...complete, description: "Company stock" };
    await expect(save([shortened, editedOther])).resolves.toMatchObject({ ok: true });
    expect(saved()).toEqual([shortened, editedOther]);

    const editedAmount = { ...shortened, amountInput: "5", amountCents: 500 };
    await expect(save([editedAmount, complete])).resolves.toMatchObject({ ok: true });
    expect(saved()[0]).toMatchObject({ amountCents: 500, amountInput: "5", originalAmountInputTruncated: true });
    expect(saved()[0]).not.toHaveProperty("amountInputTruncated");

    db.yearFindUnique.mockResolvedValue({ id: "year_2025", reportableTransactions: [complete, shortened] });
    const moved = { ...shortened, date: "2025-01-11" };
    await expect(save([{ ...moved, amountInputTruncated: undefined, originalAmountInputTruncated: undefined }]))
      .resolves.toMatchObject({ ok: true });
    expect(saved()).toEqual([moved]);
  });

  it("lets staff edit the description of a legacy Part V row with missing amount and date keys", async () => {
    db.findUnique.mockResolvedValue(filing);
    const legacy = { description: "Old description", category: "contribution" };
    db.yearFindUnique.mockResolvedValue({ id: "year_2025", reportableTransactions: [legacy] });
    await expect(runFilingAction("filing_1", "updateYearField", {
      taxYear: 2025, field: "reportableTransactions",
      value: [{ ...legacy, id: "legacy:2025:reportableTransactions:0", description: "New description", amountCents: null, date: "" }],
    }, { adminId: "admin_1" })).resolves.toMatchObject({ ok: true, savedYearRows: [{
      id: "legacy:2025:reportableTransactions:0", description: "New description", amountCents: null, date: "",
    }] });
  });

  it("lets staff fix one field on an incomplete transfer and checks the same blanks on a new row", async () => {
    db.findUnique.mockResolvedValue(filing);
    const incomplete = { date: "", direction: "in", description: "", valuationMethod: null, fairMarketValueCents: null };
    const id = "legacy:2025:nonCashTransfers:0";
    db.yearFindUnique.mockResolvedValue({ id: "year_2025", nonCashTransfers: [incomplete] });
    const save = (value: unknown[]) => runFilingAction("filing_1", "updateYearField", {
      taxYear: 2025, field: "nonCashTransfers", value,
    }, { adminId: "admin_1" });
    const edited = { ...incomplete, id, description: "Shares", valuationMethod: "   " };
    await expect(save([edited])).resolves.toMatchObject({ ok: true, savedYearRows: [edited] });
    await expect(save([{ ...edited, id: "new-copy" }, edited])).rejects.toMatchObject({ status: 400 });
    expect(db.yearUpdate).toHaveBeenCalledOnce();
  });

  it("clips both edited staff amount inputs to 64 characters before saving", async () => {
    db.findUnique.mockResolvedValue(filing);
    const prefix = "42".padEnd(64);
    const shortened = {
      id: "shortened", amountInput: prefix, originalAmountInput: prefix,
      amountCents: null, amountInputTruncated: true, originalAmountInputTruncated: true,
    };
    db.yearFindUnique.mockResolvedValue({ id: "year_2025", reportableTransactions: [shortened] });
    const value = [{ ...shortened, amountInput: prefix + "9", originalAmountInput: prefix + "8" }];
    const result = await runFilingAction("filing_1", "updateYearField", { taxYear: 2025, field: "reportableTransactions", value }, { adminId: "admin_1" });
    expect(result).toMatchObject({ savedYearRows: [shortened] });
  });

  it("P0-4: Convert to line items moves legacy owner-paid costs in one write, logged", async () => {
    db.findUnique.mockResolvedValue(filing);
    db.yearFindUnique.mockResolvedValue({
      id: "year_2025",
      reportableTransactions: [{ date: "2025-01-10", description: "Capital", amountCents: 1_000_00, category: "contribution" }],
      ownerPaidCosts: [
        { category: "registered_agent", date: "2025-02-01", amountCents: 49_00 },
        { category: "initial_bank_funding", date: "2025-02-02", amountCents: 500_00 },
      ],
      noReportableTransactions: false,
    });
    await expect(
      runFilingAction("filing_1", "convertOwnerPaidCosts", { taxYear: 2025 }, { adminId: "admin_1" }),
    ).resolves.toMatchObject({ ok: true, converted: 2 });
    // (This year already has a contribution row, so no bare total row is added.)
    const data = (db.yearUpdate.mock.calls[0][0] as { data: Record<string, unknown> }).data;
    expect(data.ownerPaidCosts).toEqual([]);
    expect(data.reportableTransactions).toEqual([
      { id: "legacy:2025:reportableTransactions:0", date: "2025-01-10", description: "Capital", amountCents: 1_000_00, category: "contribution" },
      expect.objectContaining({ date: "2025-02-01", description: "Registered agent fee", amountCents: 49_00, paidVia: "OWNER_PAID_PERSONALLY" }),
      expect.objectContaining({ date: "2025-02-02", description: "Initial bank funding", amountCents: 500_00, paidVia: "TRANSFER" }),
    ]);
    const fields = db.createLog.mock.calls.map((c) => (c[0] as { data: { field: string } }).data.field);
    expect(fields).toEqual(expect.arrayContaining(["year:2025:reportableTransactions", "year:2025:ownerPaidCosts"]));
    // A bare $1,000 total with no rows is kept as a row of its own (Part V total unchanged).
    db.yearUpdate.mockClear();
    db.yearFindUnique.mockResolvedValue({
      id: "year_2025",
      reportableTransactions: [],
      contributions: 1000,
      ownerPaidCosts: [{ category: "registered_agent", date: "2025-02-01", amountCents: 49_00 }],
      noReportableTransactions: false,
    });
    await runFilingAction("filing_1", "convertOwnerPaidCosts", { taxYear: 2025 }, { adminId: "admin_1" });
    const kept = (db.yearUpdate.mock.calls[0][0] as { data: { reportableTransactions: Array<{ amountCents: number; description: string; date: string }> } }).data.reportableTransactions;
    expect(kept.map((r) => [r.description, r.amountCents, r.date])).toEqual([
      ["Capital contributions during the tax year (total)", 1_000_00, "2025-12-31"],
      ["Registered agent fee", 49_00, "2025-02-01"],
    ]);
    db.yearUpdate.mockClear();
    db.yearFindUnique.mockResolvedValue({ id: "year_2025", reportableTransactions: [], ownerPaidCosts: [], noReportableTransactions: false });
    await expect(runFilingAction("filing_1", "convertOwnerPaidCosts", { taxYear: 2025 }, { adminId: "admin_1" })).rejects.toMatchObject({
      code: "nothing_to_convert",
    });
    expect(db.yearUpdate).not.toHaveBeenCalled();
  });

  it("rejects an invalid ownerPaidCosts JSON shape with no write", async () => {
    db.findUnique.mockResolvedValue(filing);

    await expect(
      runFilingAction(
        "filing_1",
        "updateYearField",
        {
          taxYear: 2025,
          field: "ownerPaidCosts",
          value: JSON.stringify([{ category: "invalid", date: "2025-01-01", amountCents: 100 }]),
        },
        { adminId: "admin_1" },
      ),
    ).rejects.toMatchObject({ status: 400, code: "invalid_value" });
    expect(db.yearUpdate).not.toHaveBeenCalled();
    expect(db.createLog).not.toHaveBeenCalled();
  });
});

describe("filingToPackageInput per-year reasonable cause", () => {
  it("passes edited rcsWhyMissed through to the package input year record", () => {
    const input = filingToPackageInput({
      llcName: "Acme LLC",
      llcEin: "12-3456789",
      llcAddress: "123 Main St",
      llcCity: "Miami",
      llcState: "FL",
      llcZip: "33101",
      llcCountry: "USA",
      llcCountryBusiness: "United States",
      llcMemberCount: 1,
      llcAddressIsRegisteredAgentOnly: false,
      priorForm5472Filed: "yes",
      hasUsSourceIncome: false,
      usTaxWithheld: false,
      llcDateIncorporated: new Date("2024-01-01T00:00:00.000Z"),
      llcBusinessActivity: "Investment holding",
      llcBusinessCode: "523900",
      ownerName: "Owner One",
      ownerAddress: "1 Queen Road, Hong Kong",
      ownerHasFtin: true,
      ownerNoPostalCode: false,
      ownerCountryCitizenship: "Hong Kong",
      ownerCountryTaxResidence: "Hong Kong",
      ownerCountryBusiness: "Hong Kong",
      ownerFtin: "HK123",
      ownerItin: null,
      ownerReferenceId: "OWNER1",
      taxYears: [2025],
      isDiirsp: true,
      isFinalReturn: false,
      dissolvedAt: null,
      extensionFiled: "no",
      extensionTransmittedAt: null,
      reasonableCauseNarrative: null,
      yearData: [{
        taxYear: 2025,
        totalAssetsYearEnd: 1000,
        contributions: 0,
        distributions: 0,
        otherTransactionsNote: null,
        reportableTransactions: [],
        nonCashTransfers: [],
        rcsWhyMissed: "The owner relied on an incorrect filing calendar.",
        rcsWhenLearned: null,
        rcsNoIrsNoticeConfirmed: null,
      }],
    });

    expect(input.yearData[0]).toMatchObject({
      taxYear: 2025,
      rcsWhyMissed: "The owner relied on an incorrect filing calendar.",
    });
  });
});

describe("resendOrderConfirmation", () => {
  const initialFiling = {
    id: "filing_1",
    status: "PDF_GENERATED",
    tier: "standard",
    amountPaid: 19900,
    llcName: "Acme LLC",
    taxYears: [2026],
    ownerName: "Owner One",
    faxService: true,
    isFinalReturn: false,
    dissolvedAt: null,
    extensionFiled: "no",
    extensionTransmittedAt: null,
    preflightOverrideBy: "admin_old",
    preflightOverrideAt: new Date("2026-09-20T00:00:00.000Z"),
    preflightOverrideReason: "Prior override reason.",
    reviewApprovedAt: new Date("2026-09-21T00:00:00.000Z"),
    reviewApprovedBy: "admin_old",
    user: { id: "u1", email: "owner@example.test" },
  };

  const packageFiling = {
    llcName: "Acme LLC",
    llcEin: "12-3456789",
    llcAddress: "123 Main St",
    llcCity: "Miami",
    llcState: "FL",
    llcZip: "33101",
    llcCountry: "USA",
    llcCountryBusiness: "United States",
    llcDateIncorporated: new Date("2026-01-01T00:00:00.000Z"),
    llcBusinessActivity: "Investment holding",
    llcBusinessCode: "523900",
    ownerName: "Owner One",
    ownerAddress: "1 Queen Road, Hong Kong",
    ownerCountryCitizenship: "Hong Kong",
    ownerCountryTaxResidence: "Hong Kong",
    ownerCountryBusiness: "Hong Kong",
    ownerFtin: "HK123",
    ownerItin: null,
    ownerReferenceId: "OWNER1",
    taxYears: [2026],
    isDiirsp: false,
    isFinalReturn: false,
    dissolvedAt: null,
    extensionFiled: "no",
    extensionTransmittedAt: null,
    reasonableCauseNarrative: null,
    yearData: [],
  };

  beforeEach(() => {
    db.findUnique.mockReset();
    db.update.mockClear();
    db.createLog.mockClear();
    db.transaction.mockClear();
    email.sendOrderConfirmationEmail.mockClear();
    email.sendMagicLinkEmail.mockClear();
    pdf.generatePackage.mockClear();
    pdf.runPreflight.mockClear();
    storage.putPdf.mockClear();
  });

  it("asks staff to correct the partner address when either confirmation resend is held", async () => {
    const actualEmail = await vi.importActual<typeof import("@/lib/email")>("@/lib/email");
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    vi.stubEnv("EMAIL_PREVIEW_DIR", undefined);
    db.queryRaw.mockResolvedValueOnce([{
      id: "filing_1", userId: "u1", partnerId: "partner1",
      savedEmail: initialFiling.user.email, partnerEmail: "bad..partner@example.com",
    }]).mockResolvedValueOnce([{
      id: "filing_1", userId: "u1", partnerId: "partner1",
      savedEmail: initialFiling.user.email, partnerEmail: "bad..partner@example.com",
    }]);
    db.findUnique.mockResolvedValue({
      ...initialFiling, status: "CONFIRMED", faxConfirmationKey: "receipt.pdf",
    });
    email.sendOrderConfirmationEmail.mockImplementationOnce(actualEmail.sendOrderConfirmationEmail);
    email.sendFaxDeliveredEmail.mockImplementationOnce(actualEmail.sendFaxDeliveredEmail);

    try {
      for (const action of ["resendOrderConfirmation", "resendFaxConfirmation"] as const) {
        await expect(runFilingAction("filing_1", action, {}, { adminId: "admin_1" })).rejects.toMatchObject({
          status: 409,
          code: "partner_email_invalid",
          message: "Correct the partner's email address before resending.",
        });
      }
      expect(fetchMock).not.toHaveBeenCalled();
      expect(db.createLog).not.toHaveBeenCalled();
    } finally {
      vi.unstubAllGlobals();
      vi.unstubAllEnvs();
    }
  });

  it("never rebuilds a package that has been reviewed (sent to the client) or signed", async () => {
    db.findUnique.mockResolvedValueOnce(initialFiling); // reviewApprovedAt set

    await expect(
      runFilingAction("filing_1", "resendOrderConfirmation", {}, { adminId: "admin_1" }),
    ).resolves.toMatchObject({ ok: true, pdfAttached: false });

    expect(pdf.generatePackage).not.toHaveBeenCalled();
    expect(storage.putPdf).not.toHaveBeenCalled();
    expect(email.sendOrderConfirmationEmail).toHaveBeenCalledWith(expect.objectContaining({ staffResendUserId: "u1" }));
  });

  it("tags a staff magic-link resend with the recipient user ID", async () => {
    db.findUnique.mockResolvedValueOnce(initialFiling);
    await expect(runFilingAction("filing_1", "resendMagicLink", {}, { adminId: "admin_1" })).resolves.toEqual({ ok: true });
    expect(email.sendMagicLinkEmail).toHaveBeenCalledWith(
      "owner@example.test", expect.any(String), "Acme LLC", undefined, "filing_1", undefined, { staffResendUserId: "u1" },
    );
  });

  it.each(["resendOrderConfirmation", "resendMagicLink"] as const)("rejects malformed saved addresses for %s", async (action) => {
    db.findUnique.mockResolvedValueOnce({ ...initialFiling, user: { id: "u1", email: "bad..saved@example.test" } });
    await expect(runFilingAction("filing_1", action, {}, { adminId: "admin_1" })).rejects.toMatchObject({
      status: 400,
      code: "invalid_customer_email",
      message: "Correct the customer's email address before resending.",
    });
    expect(email.sendOrderConfirmationEmail).not.toHaveBeenCalled();
    expect(email.sendMagicLinkEmail).not.toHaveBeenCalled();
    expect(pdf.generatePackage).not.toHaveBeenCalled();
  });

  it("reports the missing tax year when resending a confirmation without a package", async () => {
    db.findUnique
      .mockResolvedValueOnce({ ...initialFiling, reviewApprovedAt: null, taxYears: [] })
      .mockResolvedValueOnce({ ...packageFiling, taxYears: [] });
    await expect(runFilingAction("filing_1", "resendOrderConfirmation", {}, { adminId: "admin_1" }))
      .resolves.toMatchObject({ ok: true, pdfAttached: false, missingPackageFields: ["tax year"] });
    expect(pdf.generatePackage).not.toHaveBeenCalled();
    expect(email.sendOrderConfirmationEmail).toHaveBeenCalledOnce();
  });

  it("logs the regeneration error name and package code without its message", async () => {
    db.findUnique.mockResolvedValueOnce({ ...initialFiling, reviewApprovedAt: null }).mockResolvedValueOnce(packageFiling);
    const error = new PackageDataError("PDF_UNSUPPORTED_TAX_YEAR", "private filing details");
    pdf.generatePackage.mockRejectedValueOnce(error);
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      await expect(runFilingAction("filing_1", "resendOrderConfirmation", {}, { adminId: "admin_1" }))
        .resolves.toMatchObject({ ok: true, pdfAttached: false });
      expect(log).toHaveBeenCalledExactlyOnceWith("[admin resendOrderConfirmation] regenerate failed", {
        filingId: "filing_1", errorName: error.name, code: error.code,
      });
    } finally {
      log.mockRestore();
    }
  });

  it("regenerates the attached PDF and clears the pre-flight override", async () => {
    db.findUnique
      .mockResolvedValueOnce({ ...initialFiling, reviewApprovedAt: null, reviewApprovedBy: null })
      .mockResolvedValueOnce(packageFiling);

    await expect(
      runFilingAction("filing_1", "resendOrderConfirmation", {}, { adminId: "admin_1" }),
    ).resolves.toMatchObject({ ok: true, pdfAttached: true });

    const data = (db.update.mock.calls.at(-1)?.[0] as { data: Record<string, unknown> }).data;
    expect(data).toMatchObject({
      preflightOverrideBy: null,
      preflightOverrideAt: null,
      preflightOverrideReason: null,
      reviewApprovedAt: null,
      reviewApprovedBy: null,
      preflightStatus: "passed",
    });
    expect(email.sendOrderConfirmationEmail).toHaveBeenCalledWith(expect.objectContaining({
      requiresReasonableCause: false,
      extensionUnclear: false,
    }));
  });

  it.each([
    { llcEin: null },
    { llcZip: null },
    { llcCountry: "Hong Kong", llcState: "Hong Kong", llcZip: null },
  ])("uses staff regeneration eligibility when resending with %j", async (fields) => {
    db.findUnique
      .mockResolvedValueOnce({ ...initialFiling, reviewApprovedAt: null })
      .mockResolvedValueOnce({ ...packageFiling, ...fields });

    await expect(runFilingAction("filing_1", "resendOrderConfirmation", {}, { adminId: "admin_1" }))
      .resolves.toMatchObject({ ok: true, pdfAttached: true });
    expect(storage.putPdf).toHaveBeenCalledOnce();
  });

  it("refuses a post-signature inherited SSN owner correction and still suppresses attachments", async () => {
    const stored = {
      ...initialFiling, ...packageFiling, ownerSsnCiphertext: "encrypted", ownerSsnLast4: "6789",
      ownerSsnSubmittedAt: new Date("2026-09-20"), ownerSsnSubmittedBy: "client",
      prepaidAt: new Date("2026-12-17"), status: "SIGNED_UPLOADED", prepaidSourceFilingId: "source1",
      prepaidPaymentRef: "pi_extra", stripePaymentId: "pi_extra",
      generatedPdfKey: "generated.pdf", reviewApprovedPdfKey: "generated.pdf", signedPdfKey: "signed.pdf",
    };
    db.findUnique.mockResolvedValue(stored);
    await expect(runFilingAction("filing_1", "updateField", { field: "ownerName", value: "New Owner" }, { adminId: "admin_1" }))
      .rejects.toMatchObject({ status: 409, code: "inherited_ssn" });
    expect(db.createLog).not.toHaveBeenCalled();
    await expect(runFilingAction("filing_1", "resendOrderConfirmation", {}, { adminId: "admin_1" }))
      .resolves.toMatchObject({ pdfAttached: false });
    expect(email.sendOrderConfirmationEmail).toHaveBeenCalledWith(expect.objectContaining({ pdfBytes: null, signatures: [] }));
  });

  it("never attaches a package that carries the owner's SSN (SSN capture S3)", async () => {
    db.findUnique
      .mockResolvedValueOnce({ ...initialFiling, reviewApprovedAt: null, reviewApprovedBy: null, ownerSsnLast4: "6789" })
      .mockResolvedValueOnce(packageFiling);

    await expect(
      runFilingAction("filing_1", "resendOrderConfirmation", {}, { adminId: "admin_1" }),
    ).resolves.toMatchObject({ ok: true, pdfAttached: false, signatureCount: 0 });

    expect(storage.putPdf).toHaveBeenCalled(); // still regenerated for the portal
    expect(email.sendOrderConfirmationEmail).toHaveBeenCalledWith(expect.objectContaining({ pdfBytes: null, signatures: [] }));
  });

  it("also drops the attachment when the SSN arrived after the first read (package row carries it)", async () => {
    db.findUnique
      .mockResolvedValueOnce({ ...initialFiling, reviewApprovedAt: null, reviewApprovedBy: null, ownerSsnLast4: null })
      .mockResolvedValueOnce({ ...packageFiling, ownerSsnCiphertext: "v1:placeholder:placeholder:placeholder" });

    await expect(
      runFilingAction("filing_1", "resendOrderConfirmation", {}, { adminId: "admin_1" }),
    ).resolves.toMatchObject({ ok: true, pdfAttached: false });
    expect(email.sendOrderConfirmationEmail).toHaveBeenCalledWith(expect.objectContaining({ pdfBytes: null, signatures: [] }));
  });
});

describe("retryFax pre-flight gate", () => {
  const filing = {
    id: "filing_1",
    status: "SIGNED_UPLOADED",
    llcName: "Acme LLC",
    taxYears: [2026],
    isFinalReturn: false,
    dissolvedAt: null,
    extensionFiled: "no",
    extensionTransmittedAt: null,
    reasonableCauseNarrative: null,
    signedPdfKey: "signed.pdf",
    faxedPdfKey: null,
    faxJobId: null,
    faxStatus: null,
    preflightStatus: "passed",
    preflightOverrideBy: null,
    user: { id: "u1", email: "a@b.com" },
  };

  beforeEach(() => {
    db.findUnique.mockReset();
    db.update.mockClear();
    db.createLog.mockClear();
    db.transaction.mockClear();
    fax.submitFax.mockClear();
    storage.get.mockClear();
    storage.putPdf.mockClear();
    storage.publicUrl.mockClear();
  });

  it.each([
    [true, null, null, true],
    [false, null, null, false],
    [undefined, null, null, false],
    ["true", null, null, false],
    [true, "1234", null, false],
    [true, null, "synthetic-ciphertext", false],
  ])("fax copy request %s with SSN markers %s/%s stores %s and audits it", async (requested, last4, ciphertext, expected) => {
    db.findUnique.mockResolvedValue({ ...filing, ownerSsnLast4: last4, ownerSsnCiphertext: ciphertext });
    await runFilingAction("filing_1", "retryFax", { sendCopyToClient: requested }, { adminId: "admin_1" });
    expect(db.update).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ faxCopyToClient: expected }) }));
    expect(db.createLog).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({
      field: "fax", afterJson: expect.objectContaining({ faxCopyToClient: expected }),
    }) }));
  });

  it("late year with no admin cause: refuses a generated package, faxes a staff-reviewed upload", async () => {
    const late = { ...filing, taxYears: [2023], yearData: [{ taxYear: 2023, rcsAdminNarrative: null }] };
    db.findUnique.mockResolvedValue({ ...late, reviewApprovedPdfKey: "filing_1_unsigned_1.pdf" });
    await expect(runFilingAction("filing_1", "retryFax", {}, { adminId: "admin_1" })).rejects.toMatchObject({
      status: 409,
      code: "rcs_missing_for_late_filing",
    });
    expect(fax.submitFax).not.toHaveBeenCalled();

    db.findUnique.mockResolvedValue({ ...late, reviewApprovedPdfKey: "filing_1_reviewed_1.pdf" });
    await runFilingAction("filing_1", "retryFax", {}, { adminId: "admin_1" });
    expect(fax.submitFax).toHaveBeenCalled();
  });

  it("throws 409 and does not call submitFax when failed pre-flight has no override", async () => {
    db.findUnique.mockResolvedValue({
      ...filing,
      preflightStatus: "failed",
      preflightOverrideBy: null,
    });

    await expect(
      runFilingAction("filing_1", "retryFax", {}, { adminId: "admin_1" }),
    ).rejects.toMatchObject({ status: 409, code: "preflight_failed" });
    expect(fax.submitFax).not.toHaveBeenCalled();
  });

  describe("SSN hold (SSN capture)", () => {
    const held = {
      ...filing,
      reviewApprovedAt: new Date("2026-10-10T00:00:00Z"),
      // Staff placed the client's signature on the (older) reviewed PDF: this
      // later signedAt does NOT make the package newer than the SSN.
      signedAt: new Date("2026-10-13T00:00:00Z"),
      ownerSsnSubmittedAt: new Date("2026-10-12T00:00:00Z"),
    };
    const REASON = "Checked page 6: 4b(1) shows the SSN";

    beforeEach(() => {
      db.findManyLog.mockReset();
      db.findManyLog.mockResolvedValue([]);
    });

    it("holds the fax; the web route's blanket force + reason never bypass it", async () => {
      db.findUnique.mockResolvedValue(held);
      await expect(
        runFilingAction("filing_1", "retryFax", {}, { adminId: "admin_1", force: true, reason: "legacy admin override" }),
      ).rejects.toMatchObject({ status: 409, code: "ssn_newer_than_package" });
      expect(fax.submitFax).not.toHaveBeenCalled();
    });

    it("does not hold a package uploaded as signed by staff after the SSN (uploadSignedPdf)", async () => {
      db.findUnique.mockResolvedValue(held);
      db.findManyLog.mockResolvedValue([
        { changedAt: new Date("2026-10-14T00:00:00Z"), afterJson: { signedPdfKey: "filing_1_signed.pdf", status: "SIGNED_UPLOADED", bytes: 1234 } },
      ]);
      await runFilingAction("filing_1", "retryFax", {}, { adminId: "admin_1" });
      expect(fax.submitFax).toHaveBeenCalled();
    });

    it("needs a written reason with the confirmation", async () => {
      db.findUnique.mockResolvedValue(held);
      await expect(
        runFilingAction("filing_1", "retryFax", { ssnOnPackageConfirmed: true, ssnOnPackageReason: "ok it is" }, { adminId: "admin_1" }),
      ).rejects.toMatchObject({ status: 400, code: "ssn_override_reason_required" });
      await expect(
        runFilingAction("filing_1", "retryFax", { ssnOnPackageConfirmed: "true", ssnOnPackageReason: REASON }, { adminId: "admin_1" }),
      ).rejects.toMatchObject({ status: 409, code: "ssn_newer_than_package" });
      expect(fax.submitFax).not.toHaveBeenCalled();
    });

    it("refuses an unattributable override", async () => {
      db.findUnique.mockResolvedValue(held);
      await expect(
        runFilingAction("filing_1", "retryFax", { ssnOnPackageConfirmed: true, ssnOnPackageReason: REASON }, { adminId: null }),
      ).rejects.toMatchObject({ status: 403, code: "identity_required" });
      expect(fax.submitFax).not.toHaveBeenCalled();
    });

    it("faxes with an attributed, change-logged override written BEFORE the fax is submitted", async () => {
      db.findUnique.mockResolvedValue(held);
      const order: string[] = [];
      db.createLog.mockImplementation((args: unknown) => {
        order.push(`log:${(args as { data: { field: string } }).data.field}`);
        return { op: "log.create", args };
      });
      fax.submitFax.mockImplementation(async () => {
        order.push("submitFax");
        return { id: "fax_job_1", status: "queued" };
      });
      await runFilingAction(
        "filing_1",
        "retryFax",
        { ssnOnPackageConfirmed: true, ssnOnPackageReason: REASON },
        { adminId: "admin_1", approver: "admin_1" },
      );
      expect(order.indexOf("log:faxSsnOverride")).toBeGreaterThanOrEqual(0);
      expect(order.indexOf("log:faxSsnOverride")).toBeLessThan(order.indexOf("submitFax"));
      const overrideLog = db.createLog.mock.calls
        .map((c) => (c[0] as { data: Record<string, unknown> }).data)
        .find((d) => d.field === "faxSsnOverride")!;
      expect(overrideLog).toMatchObject({
        adminId: "admin_1",
        afterJson: { overridden: "ssn_newer_than_package", by: "admin_1", reason: REASON },
      });
      const faxLog = db.createLog.mock.calls
        .map((c) => (c[0] as { data: Record<string, unknown> }).data)
        .find((d) => d.field === "fax")!;
      expect(faxLog.afterJson).toMatchObject({ ssnOverride: { by: "admin_1", reason: REASON } });
      db.createLog.mockImplementation((args: unknown) => ({ op: "log.create", args }));
      fax.submitFax.mockImplementation(async () => ({ id: "fax_job_1", status: "queued" }));
    });
  });

  it("faxes when the SSN was on file before the package was reviewed", async () => {
    db.findUnique.mockResolvedValue({
      ...filing,
      ownerSsnSubmittedAt: new Date("2026-10-09T00:00:00Z"),
      reviewApprovedAt: new Date("2026-10-10T00:00:00Z"),
      signedAt: new Date("2026-10-11T00:00:00Z"),
    });
    await runFilingAction("filing_1", "retryFax", {}, { adminId: "admin_1" });
    expect(fax.submitFax).toHaveBeenCalled();
  });

  it("confirms a reviewed and signed inherited SSN without making the package stale or holding the fax", async () => {
    const current = {
      ...filing, prepaidPaymentRef: "pi_extra", stripePaymentId: "pi_extra", prepaidSourceFilingId: "source1",
      prepaidAt: new Date("2026-10-09T00:00:00Z"), ownerSsnCiphertext: "encrypted", ownerSsnLast4: "5678",
      ownerSsnSubmittedAt: new Date("2026-10-08T00:00:00Z"), ownerSsnSubmittedBy: "client",
      ownerSsnConfirmedAt: null, ownerSsnConfirmedBy: null,
      reviewApprovedAt: new Date("2026-10-10T00:00:00Z"), signedAt: new Date("2026-10-11T00:00:00Z"),
    };
    db.findUnique.mockResolvedValue(current);
    db.updateMany.mockImplementationOnce(async (arg) => {
      Object.assign(current, (arg as { data: unknown }).data);
      return { count: 1 };
    });
    await runFilingAction(filing.id, "confirmInheritedSsn", { reason: "Verified with client" }, { adminId: "admin_1" });
    expect(current).toMatchObject({
      ownerSsnConfirmedAt: expect.any(Date), ownerSsnConfirmedBy: "admin_1",
      ownerSsnSubmittedAt: new Date("2026-10-08T00:00:00Z"), ownerSsnSubmittedBy: "client",
    });
    const log = (db.createLog.mock.calls[0][0] as { data: { field: string } }).data;
    expect(log.field).toBe("ownerSsnConfirmedAt");
    expect(isPackageDataChangeField(log.field)).toBe(false);
    expect(PACKAGE_DATA_CHANGE_WHERE.OR).toContainEqual({ field: { in: expect.not.arrayContaining([log.field]) } });
    expect(ownerSsnNewerThanPackage(current)).toBe(false);
    await expect(runFilingAction(filing.id, "retryFax", {}, { adminId: "admin_1" })).resolves.toMatchObject({ ok: true });
    expect(fax.submitFax).toHaveBeenCalledTimes(1);
  });

  it("calls submitFax when failed pre-flight has an override", async () => {
    db.findUnique.mockResolvedValue({
      ...filing,
      preflightStatus: "failed",
      preflightOverrideBy: "admin_1",
    });

    await runFilingAction("filing_1", "retryFax", {}, { adminId: "admin_1" });

    expect(fax.submitFax).toHaveBeenCalledWith({
      mediaUrl: "https://example.test/faxed.pdf",
      to: "+18558877737",
    });
  });

  it("calls submitFax when pre-flight passed without an override", async () => {
    db.findUnique.mockResolvedValue({
      ...filing,
      preflightStatus: "passed",
      preflightOverrideBy: null,
    });

    await runFilingAction("filing_1", "retryFax", {}, { adminId: "admin_1" });

    expect(fax.submitFax).toHaveBeenCalled();
  });
});

describe("refaxDecision — when may retryFax send?", () => {
  const NOW = new Date("2026-09-30T12:00:00.000Z");
  const minsAgo = (m: number) => new Date(NOW.getTime() - m * 60_000);

  it.each([
    ["first send: signed, no fax job yet", { status: "SIGNED_UPLOADED", faxJobId: null, faxStatus: null }],
    ["retry after a confirmed failure", { status: "FAILED", faxJobId: "fax_1", faxStatus: "failed:busy" }],
    ["retry after a confirmed failure without a reason", { status: "FAILED", faxJobId: "fax_1", faxStatus: "failed" }],
  ])("allowed without a reason — %s", (_label, filing) => {
    expect(refaxDecision(filing, NOW)).toEqual({ kind: "allowed" });
  });

  it.each([
    ["FAXED, queued", { status: "FAXED", faxJobId: "fax_1", faxStatus: "queued" }, "fax_in_flight"],
    ["FAXED, sending.started", { status: "FAXED", faxJobId: "fax_1", faxStatus: "sending.started" }, "fax_in_flight"],
    ["FAXED, media.processed", { status: "FAXED", faxJobId: "fax_1", faxStatus: "media.processed" }, "fax_in_flight"],
    ["FAXED, automatic retry_2 awaiting its outcome", { status: "FAXED", faxJobId: "fax_2", faxStatus: "retry_2" }, "fax_in_flight"],
    ["CONFIRMED (delivered)", { status: "CONFIRMED", faxJobId: "fax_1", faxStatus: "delivered" }, "delivered"],
    ["delivered, status overridden to FAILED by hand", { status: "FAILED", faxJobId: "fax_1", faxStatus: "delivered" }, "delivered"],
    ["FAILED by hand while Telnyx is still sending", { status: "FAILED", faxJobId: "fax_1", faxStatus: "sending" }, "outcome_unknown"],
    ["rolled back to SIGNED_UPLOADED with a job still queued", { status: "SIGNED_UPLOADED", faxJobId: "fax_1", faxStatus: "queued" }, "outcome_unknown"],
  ])("needs force + reason — %s", (_label, filing, state) => {
    expect(refaxDecision(filing, NOW)).toMatchObject({ kind: "needs_override", state });
  });

  it("refuses outright while an automatic retry claim is fresh, and says when it clears", () => {
    const decision = refaxDecision(
      { status: "FAXED", faxJobId: "fax_1", faxStatus: "retrying_2", updatedAt: minsAgo(5) },
      NOW,
    );
    expect(decision.kind).toBe("refused");
    expect(decision).toMatchObject({ message: expect.stringContaining("refused even with a reason") });
    expect(decision).toMatchObject({ message: expect.stringContaining("2026-09-30 12:10 UTC") });
  });

  it("treats a claim with no timestamp as fresh (fail closed)", () => {
    expect(
      refaxDecision({ status: "SIGNED_UPLOADED", faxJobId: null, faxStatus: MANUAL_FAX_CLAIM }, NOW).kind,
    ).toBe("refused");
  });

  it("a claim 15+ minutes old is stale: allowed only with force + reason, with a check-Telnyx warning", () => {
    for (const age of [15, 90]) {
      const decision = refaxDecision(
        { status: "FAXED", faxJobId: "fax_1", faxStatus: "retrying_1", updatedAt: minsAgo(age) },
        NOW,
      );
      expect(decision).toMatchObject({ kind: "needs_override", state: "retry_claim_stale" });
      expect(decision).toMatchObject({ message: expect.stringContaining("Check Telnyx") });
    }
    expect(
      refaxDecision({ status: "FAXED", faxJobId: "fax_1", faxStatus: "retrying_1", updatedAt: minsAgo(14.9) }, NOW).kind,
    ).toBe("refused");
  });
});

describe("retryFax re-fax guard (server side)", () => {
  const NOW = new Date("2026-09-30T12:00:00.000Z");
  const REASON = "IRS letter CP-1 asked for a second copy";
  const base = {
    id: "filing_1",
    status: "SIGNED_UPLOADED",
    llcName: "Acme LLC",
    taxYears: [2026],
    isFinalReturn: false,
    dissolvedAt: null,
    extensionFiled: "no",
    extensionTransmittedAt: null,
    reasonableCauseNarrative: null,
    signedPdfKey: "signed.pdf",
    faxedPdfKey: null as string | null,
    faxJobId: null as string | null,
    faxStatus: null as string | null,
    preflightStatus: "passed",
    preflightOverrideBy: null,
    updatedAt: new Date("2026-09-29T10:00:00.000Z"),
    user: { id: "u1", email: "a@b.com" },
  };
  const delivered = { ...base, status: "CONFIRMED", faxJobId: "fax_old", faxStatus: "delivered", faxedPdfKey: "filing_1_faxed.pdf" };
  const inFlight = { ...base, status: "FAXED", faxJobId: "fax_old", faxStatus: "queued", faxedPdfKey: "filing_1_faxed.pdf" };
  const admin = { adminId: "admin_1", approver: "admin_1" };

  function given(filing: Partial<typeof base>) {
    db.findUnique.mockResolvedValue({ ...base, ...filing });
  }
  const logs = () =>
    db.createLog.mock.calls.map(([arg]) => (arg as { data: Record<string, unknown> }).data);
  const claimCalls = () =>
    db.updateMany.mock.calls.map(([arg]) => arg as { where: Record<string, unknown>; data: Record<string, unknown> });
  function expectNothingSent() {
    expect(fax.submitFax).not.toHaveBeenCalled();
    expect(storage.putPdf).not.toHaveBeenCalled();
    expect(db.update).not.toHaveBeenCalled();
  }

  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
    db.findUnique.mockReset();
    db.update.mockClear();
    db.updateMany.mockReset();
    db.updateMany.mockResolvedValue({ count: 1 });
    db.createLog.mockReset();
    db.createLog.mockImplementation((args: unknown) => ({ op: "log.create", args }));
    fax.submitFax.mockReset();
    fax.submitFax.mockResolvedValue({ id: "fax_new", status: "queued" });
    storage.get.mockClear();
    storage.putPdf.mockClear();
    storage.publicUrl.mockClear();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("first send from SIGNED_UPLOADED needs no reason: claims, faxes, records FAXED", async () => {
    given({});
    await expect(runFilingAction("filing_1", "retryFax", {}, admin)).resolves.toEqual({ ok: true, faxJobId: "fax_new" });

    expect(claimCalls()).toEqual([
      {
        where: { id: "filing_1", status: "SIGNED_UPLOADED", faxJobId: null, faxStatus: null },
        data: { faxStatus: MANUAL_FAX_CLAIM },
      },
    ]);
    expect(fax.submitFax).toHaveBeenCalledTimes(1);
    expect(db.update).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({ faxJobId: "fax_new", faxStatus: "queued", status: "FAXED" }),
    }));
    // No override → no override audit row; just the usual fax log line.
    expect(logs().map((l) => l.field)).toEqual(["fax"]);
  });

  it("retry after a FAILED fax needs no reason", async () => {
    given({ status: "FAILED", faxJobId: "fax_old", faxStatus: "failed:busy", faxedPdfKey: "filing_1_faxed.pdf" });
    await runFilingAction("filing_1", "retryFax", {}, admin);
    expect(fax.submitFax).toHaveBeenCalledTimes(1);
  });

  it("refuses a CONFIRMED filing without force (409 refax_reason_required) and sends nothing", async () => {
    given(delivered);
    await expect(runFilingAction("filing_1", "retryFax", {}, admin)).rejects.toMatchObject({
      status: 409,
      code: "refax_reason_required",
      message: expect.stringContaining("already delivered to the IRS"),
    });
    expectNothingSent();
    expect(db.updateMany).not.toHaveBeenCalled();
  });

  it("refuses FAXED (in flight) with force but a reason under 10 non-space characters", async () => {
    given(inFlight);
    await expect(
      runFilingAction("filing_1", "retryFax", {}, { ...admin, refax: { force: true, reason: "a b c d e f g h i      " } }),
    ).rejects.toMatchObject({ status: 400, code: "refax_reason_required" });
    await expect(
      runFilingAction("filing_1", "retryFax", {}, { ...admin, refax: { force: false, reason: REASON } }),
    ).rejects.toMatchObject({ status: 409, code: "refax_reason_required" });
    expectNothingSent();
  });

  it("with force + reason, records reason and admin in FilingChangeLog BEFORE the fax leaves", async () => {
    given(inFlight);
    await runFilingAction("filing_1", "retryFax", {}, {
      adminId: null,
      approver: "ops@example.test",
      refax: { force: true, reason: `  ${REASON}  ` },
    });

    const [override, faxLog] = logs();
    expect(override).toMatchObject({
      field: "faxRefaxOverride",
      adminId: null,
      source: "admin",
      reason: REASON,
      afterJson: { overridden: "fax_in_flight", by: "ops@example.test", reason: REASON },
      beforeJson: { status: "FAXED", faxJobId: "fax_old", faxStatus: "queued" },
    });
    expect(faxLog).toMatchObject({
      field: "fax",
      reason: REASON,
      afterJson: expect.objectContaining({ faxJobId: "fax_new", refaxOverride: expect.objectContaining({ by: "ops@example.test" }) }),
    });
    expect(db.createLog.mock.invocationCallOrder[0]).toBeLessThan(fax.submitFax.mock.invocationCallOrder[0]);
  });

  it("the web route's blanket force/reason never counts as a re-fax confirmation", async () => {
    given(delivered);
    await expect(
      runFilingAction("filing_1", "retryFax", {}, {
        ...admin,
        force: true,
        reason: "legacy admin override",
        refax: { force: false, reason: null },
      }),
    ).rejects.toMatchObject({ status: 409, code: "refax_reason_required" });
    expectNothingSent();
  });

  it("without ctx.refax (v1 API), the per-request force + reason is the confirmation", async () => {
    given(delivered);
    await runFilingAction("filing_1", "retryFax", {}, { adminId: "admin_1", force: true, reason: REASON });
    expect(fax.submitFax).toHaveBeenCalledTimes(1);
    expect(logs()[0]).toMatchObject({ field: "faxRefaxOverride", adminId: "admin_1", reason: REASON });
  });

  it("refuses a forced re-send it cannot attribute to an admin", async () => {
    given(inFlight);
    await expect(
      runFilingAction("filing_1", "retryFax", {}, { adminId: null, refax: { force: true, reason: REASON } }),
    ).rejects.toMatchObject({ status: 403, code: "identity_required" });
    expectNothingSent();
  });

  it("refuses even with force + reason while an automatic retry claim is fresh", async () => {
    given({ ...inFlight, faxStatus: "retrying_2", updatedAt: new Date(NOW.getTime() - 5 * 60_000) });
    await expect(
      runFilingAction("filing_1", "retryFax", {}, { ...admin, refax: { force: true, reason: REASON } }),
    ).rejects.toMatchObject({
      status: 409,
      code: "fax_submission_in_progress",
      message: expect.stringContaining("12:10 UTC"),
    });
    expectNothingSent();
    expect(db.updateMany).not.toHaveBeenCalled();
  });

  it("a stale claim (15+ min) needs force + reason, then sends", async () => {
    given({ ...inFlight, faxStatus: "retrying_2", updatedAt: new Date(NOW.getTime() - 20 * 60_000) });
    await expect(runFilingAction("filing_1", "retryFax", {}, admin)).rejects.toMatchObject({
      status: 409,
      code: "refax_reason_required",
      message: expect.stringContaining("never recorded its result"),
    });
    expectNothingSent();

    await runFilingAction("filing_1", "retryFax", {}, { ...admin, refax: { force: true, reason: REASON } });
    expect(fax.submitFax).toHaveBeenCalledTimes(1);
    expect(claimCalls()[0].where).toMatchObject({ faxStatus: "retrying_2", faxJobId: "fax_old" });
  });

  it("loses the claim race (double click / second admin): 409 fax_state_changed, nothing sent", async () => {
    given({});
    db.updateMany.mockResolvedValueOnce({ count: 0 });
    await expect(runFilingAction("filing_1", "retryFax", {}, admin)).rejects.toMatchObject({
      status: 409,
      code: "fax_state_changed",
    });
    expectNothingSent();
  });

  it("releases the claim when Telnyx rejects the submission (nothing was sent)", async () => {
    given({ status: "FAILED", faxJobId: "fax_old", faxStatus: "failed:busy" });
    fax.submitFax.mockRejectedValueOnce(new fax.TelnyxSubmitRejectedError(422, "bad media"));
    await expect(runFilingAction("filing_1", "retryFax", {}, admin)).rejects.toMatchObject({
      status: 502,
      code: "fax_submit_rejected",
    });
    expect(claimCalls()[1]).toEqual({
      where: { id: "filing_1", faxJobId: "fax_old", faxStatus: MANUAL_FAX_CLAIM },
      data: { faxStatus: "failed:busy" },
    });
    expect(db.update).not.toHaveBeenCalled();
  });

  it("keeps the claim after an ambiguous submit error, so nothing re-sends blindly", async () => {
    given({});
    fax.submitFax.mockRejectedValueOnce(new Error("socket hang up"));
    await expect(runFilingAction("filing_1", "retryFax", {}, admin)).rejects.toMatchObject({
      status: 502,
      code: "fax_submit_ambiguous",
      message: expect.stringContaining("Check Telnyx"),
    });
    expect(db.updateMany).toHaveBeenCalledTimes(1); // the claim; no release
    expect(db.update).not.toHaveBeenCalled();
  });

  it("sends nothing (and releases the claim) when the override audit row cannot be written", async () => {
    given(delivered);
    db.createLog.mockImplementationOnce(() => {
      throw new Error("db down");
    });
    await expect(
      runFilingAction("filing_1", "retryFax", {}, { ...admin, refax: { force: true, reason: REASON } }),
    ).rejects.toMatchObject({ status: 500, code: "audit_log_failed" });
    expectNothingSent();
    expect(claimCalls()[1]).toMatchObject({ data: { faxStatus: "delivered" } });
  });
});

describe("approvePreflightOverride", () => {
  const filing = {
    id: "filing_1",
    status: "PDF_GENERATED",
    llcName: "Acme LLC",
    taxYears: [2026],
    preflightStatus: "failed",
    preflightOverrideBy: null,
    preflightOverrideAt: null,
    preflightOverrideReason: null,
    user: { id: "u1", email: "a@b.com" },
  };

  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-09-22T12:00:00.000Z"));
    db.findUnique.mockReset();
    db.update.mockClear();
    db.createLog.mockClear();
    db.transaction.mockClear();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("throws when pre-flight has not failed", async () => {
    db.findUnique.mockResolvedValue({ ...filing, preflightStatus: "passed" });

    await expect(
      runFilingAction("filing_1", "approvePreflightOverride", {}, { adminId: "admin_1" }),
    ).rejects.toMatchObject({ status: 409, code: "preflight_not_failed" });
    expect(db.update).not.toHaveBeenCalled();
  });

  it("records admin approval and logs the change", async () => {
    db.findUnique.mockResolvedValue(filing);
    const reason = "Confirmed with the customer by phone, package is accurate.";

    await runFilingAction("filing_1", "approvePreflightOverride", { reason }, { adminId: "admin_1" });

    const data = (db.update.mock.calls.at(-1)?.[0] as { data: Record<string, unknown> }).data;
    expect(data.preflightOverrideBy).toBe("admin_1");
    expect(data.preflightOverrideAt).toBeInstanceOf(Date);
    expect(data.preflightOverrideReason).toBe(reason);
    expect(db.createLog).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({
        filingId: "filing_1",
        adminId: "admin_1",
        field: "preflightOverride",
        beforeJson: expect.objectContaining({
          preflightOverrideReason: null,
        }),
        afterJson: expect.objectContaining({
          preflightOverrideReason: reason,
        }),
        reason,
      }),
    }));
  });

  it.each([{}, { reason: "too short" }])("rejects missing or short override reason: %o", async (body) => {
    db.findUnique.mockResolvedValue(filing);

    await expect(
      runFilingAction("filing_1", "approvePreflightOverride", body, { adminId: "admin_1" }),
    ).rejects.toMatchObject({ status: 400, code: "reason_required" });
    expect(db.update).not.toHaveBeenCalled();
  });
});

describe("resendFaxConfirmation", () => {
  const confirmedFiling = {
    id: "filing_fax",
    status: "CONFIRMED",
    llcName: "Acme LLC",
    ownerName: "Owner One",
    taxYears: [2025],
    isFinalReturn: false,
    dissolvedAt: null,
    faxJobId: "fax-uuid-1",
    faxStatus: "delivered",
    faxConfirmationKey: "filing_fax_fax_receipt.pdf",
    // Faxed: the client copy may be attached (release gate allows release OR fax).
    faxedAt: new Date("2026-09-20T10:00:00.000Z"),
    user: { id: "u1", email: "owner@example.test" },
  };
  const receipt = new Uint8Array([37, 80, 68, 70, 45]);
  const telnyxRecord = {
    data: {
      id: "fax-uuid-1",
      status: "delivered",
      page_count: 7,
      call_duration_secs: 95,
      from: "+15550001111",
      to: "+18558877737",
      created_at: "2026-09-20T10:00:00.000Z",
      updated_at: "2026-09-20T10:03:00.000Z",
    },
  };

  beforeEach(() => {
    db.findUnique.mockReset();
    db.createLog.mockClear();
    storage.get.mockReset();
    storage.get.mockResolvedValue(receipt);
    email.sendFaxDeliveredEmail.mockReset();
    email.sendFaxDeliveredEmail.mockResolvedValue({ id: "resend_1" });
    brand.brandForFiling.mockClear();
    process.env.TELNYX_API_KEY = "test-telnyx-key";
  });

  afterEach(() => {
    delete process.env.TELNYX_API_KEY;
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  it.each([
    [true, null, null, true],
    [false, null, null, false],
    [undefined, null, null, false],
    [true, "1234", null, false],
    [true, null, "synthetic-ciphertext", false],
  ])("resend copy request %s with SSN markers %s/%s attaches %s", async (requested, last4, ciphertext, attached) => {
    db.findUnique.mockResolvedValue({ ...confirmedFiling, faxedPdfKey: "snapshot.pdf", signedPdfKey: "newer.pdf", ownerSsnLast4: last4, ownerSsnCiphertext: ciphertext });
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify(telnyxRecord), { status: 200 })));
    await runFilingAction("filing_fax", "resendFaxConfirmation", { sendCopyToClient: requested }, { adminId: "admin_1" });
    expect(email.sendFaxDeliveredEmail).toHaveBeenCalledWith(expect.objectContaining({ signedPdfBytes: attached ? receipt : undefined }));
    if (attached) expect(storage.get).toHaveBeenCalledWith("snapshot.pdf");
    expect(storage.get).not.toHaveBeenCalledWith("newer.pdf");
  });

  it("re-sends the delivered email to the customer on file with the stored receipt attached, and logs it", async () => {
    db.findUnique.mockResolvedValue(confirmedFiling);
    const fetchMock = vi.fn(async () => new Response(JSON.stringify(telnyxRecord), { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);

    await expect(
      runFilingAction("filing_fax", "resendFaxConfirmation", { to: "attacker@example.test" }, { adminId: "admin_1" }),
    ).resolves.toEqual({ ok: true, to: "owner@example.test", receiptAttached: true, proofIncluded: true });

    expect(storage.get).toHaveBeenCalledWith("filing_fax_fax_receipt.pdf");
    expect(fetchMock).toHaveBeenCalledWith(
      "https://api.telnyx.com/v2/faxes/fax-uuid-1",
      expect.objectContaining({ headers: expect.objectContaining({ Authorization: "Bearer test-telnyx-key" }) }),
    );
    expect(email.sendFaxDeliveredEmail).toHaveBeenCalledTimes(1);
    // Recipient comes from the filing, never from the request payload.
    expect(email.sendFaxDeliveredEmail).toHaveBeenCalledWith(expect.objectContaining({
      email: "owner@example.test",
      receiptPdfBytes: receipt,
      attachReceipt: true,
      filingId: "filing_fax",
      logKind: "fax_delivered_resend",
      portalLink: "https://example.test/magic",
      proof: expect.objectContaining({ faxId: "fax-uuid-1", pageCount: 7, deliveredAt: "2026-09-20T10:03:00.000Z" }),
    }));
    expect(db.createLog).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({
        filingId: "filing_fax",
        adminId: "admin_1",
        source: "admin",
        field: "email",
        afterJson: expect.objectContaining({ action: "resendFaxConfirmation", to: "owner@example.test" }),
      }),
    }));
  });

  it("still sends (receipt attached, no proof table) when Telnyx cannot be reached", async () => {
    db.findUnique.mockResolvedValue(confirmedFiling);
    vi.stubGlobal("fetch", vi.fn(async () => { throw new Error("network down"); }));

    await expect(
      runFilingAction("filing_fax", "resendFaxConfirmation", {}, { adminId: "admin_1" }),
    ).resolves.toMatchObject({ ok: true, proofIncluded: false });
    expect(email.sendFaxDeliveredEmail).toHaveBeenCalledWith(expect.objectContaining({
      attachReceipt: true,
      receiptPdfBytes: receipt,
      proof: undefined,
    }));
  });

  it("rejects a changed saved email at delivery without sending the fax receipt or client copy", async () => {
    db.findUnique.mockResolvedValue({ ...confirmedFiling, faxedPdfKey: "snapshot.pdf" });
    db.queryRaw.mockReset().mockResolvedValueOnce([{
      id: confirmedFiling.id, userId: confirmedFiling.user.id, partnerId: null, savedEmail: "edited@example.test",
    }]);
    const actual = await vi.importActual<typeof import("@/lib/email")>("@/lib/email");
    email.sendFaxDeliveredEmail.mockImplementationOnce(actual.sendFaxDeliveredEmail);
    vi.stubEnv("EMAIL_PREVIEW_DIR", undefined);
    vi.stubEnv("RESEND_API_KEY", "re_test");
    const fetchMock = vi.fn(async () => new Response(JSON.stringify(telnyxRecord), { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);

    await expect(
      runFilingAction("filing_fax", "resendFaxConfirmation", { sendCopyToClient: true }, { adminId: "admin_1" }),
    ).rejects.toMatchObject({
      status: 409, code: "recipient_changed", message: "The customer's email changed. Reload the order before resending.",
    });

    expect(storage.get).toHaveBeenCalledWith("snapshot.pdf");
    expect(storage.get).toHaveBeenCalledWith(confirmedFiling.faxConfirmationKey);
    expect(db.queryRaw).toHaveBeenCalledOnce();
    expect(fetchMock).toHaveBeenCalledExactlyOnceWith("https://api.telnyx.com/v2/faxes/fax-uuid-1", expect.anything());
    expect(db.createLog).not.toHaveBeenCalled();
  });

  it("sends without an attachment when the filing is CONFIRMED with a fax job but no receipt PDF", async () => {
    db.findUnique.mockResolvedValue({ ...confirmedFiling, faxConfirmationKey: null });
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify(telnyxRecord), { status: 200 })));

    await expect(
      runFilingAction("filing_fax", "resendFaxConfirmation", {}, { adminId: "admin_1" }),
    ).resolves.toEqual({ ok: true, to: "owner@example.test", receiptAttached: false, proofIncluded: true });
    expect(storage.get).not.toHaveBeenCalled();
    expect(email.sendFaxDeliveredEmail).toHaveBeenCalledWith(expect.objectContaining({
      email: "owner@example.test",
      receiptPdfBytes: undefined,
      attachReceipt: false,
      logKind: "fax_delivered_resend",
    }));
    expect(db.createLog).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({ afterJson: expect.objectContaining({ receiptAttached: false }) }),
    }));
  });

  it("is not available when delivery is unconfirmed (no receipt, not CONFIRMED) — nothing is sent or logged", async () => {
    db.findUnique.mockResolvedValue({ ...confirmedFiling, status: "FAXED", faxConfirmationKey: null });
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);

    await expect(
      runFilingAction("filing_fax", "resendFaxConfirmation", {}, { adminId: "admin_1" }),
    ).rejects.toMatchObject({ status: 409, code: "no_fax_receipt" });
    expect(storage.get).not.toHaveBeenCalled();
    expect(fetchMock).not.toHaveBeenCalled();
    expect(email.sendFaxDeliveredEmail).not.toHaveBeenCalled();
    expect(db.createLog).not.toHaveBeenCalled();
  });

  it("refuses when the filing has no customer email", async () => {
    db.findUnique.mockResolvedValue({ ...confirmedFiling, user: null });

    await expect(
      runFilingAction("filing_fax", "resendFaxConfirmation", {}, { adminId: "admin_1" }),
    ).rejects.toMatchObject({ status: 400, code: "no_customer_email" });
    expect(email.sendFaxDeliveredEmail).not.toHaveBeenCalled();
  });

  it("surfaces an email failure as a 502 with the reason and writes no success log", async () => {
    db.findUnique.mockResolvedValue(confirmedFiling);
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify(telnyxRecord), { status: 200 })));
    email.sendFaxDeliveredEmail.mockRejectedValue(new Error("Resend send failed: 422 invalid"));

    await expect(
      runFilingAction("filing_fax", "resendFaxConfirmation", {}, { adminId: "admin_1" }),
    ).rejects.toMatchObject({ status: 502, code: "email_failed" });
    expect(db.createLog).not.toHaveBeenCalled();
  });
});

describe("canResendFaxConfirmation", () => {
  it.each([
    [{ faxConfirmationKey: "r.pdf", status: "CONFIRMED", faxJobId: "fax-1" }, true],
    [{ faxConfirmationKey: "r.pdf", status: "FAXED", faxJobId: "fax-1" }, true],
    [{ faxConfirmationKey: null, status: "CONFIRMED", faxJobId: "fax-1" }, true],
    [{ faxConfirmationKey: null, status: "CONFIRMED", faxJobId: null }, false],
    [{ faxConfirmationKey: null, status: "FAXED", faxJobId: "fax-1" }, false],
  ] as const)("%o → %s", (filing, expected) => {
    expect(canResendFaxConfirmation(filing)).toBe(expected);
  });
});

describe("admin PDF text guard", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    db.findUnique.mockResolvedValue({ id: "filing_1", status: "PDF_GENERATED", taxYears: [2023] });
    db.yearFindUnique.mockResolvedValue({ id: "year_1" });
  });
  it.each(["llcName", "ownerName", "llcCountry", "reasonableCauseNarrative"])("rejects unencodable %s before writing", async (field) => {
    await expect(runFilingAction("filing_1", "updateField", { field, value: "王小明" }, { adminId: "admin_1" }))
      .rejects.toThrow("Use English letters only — as spelled in the Latin (English) letters on your passport or company documents.");
    expect(db.update).not.toHaveBeenCalled();
  });
  it.each([
    ["rcsWhyMissed", "王小明"],
    ["rcsWhenLearned", "王小明"],
    ["nonCashTransfers", [{ date: "2023-01-01", direction: "in", description: "王小明", fairMarketValueCents: 100, valuationMethod: "Market", alsoInPartV: false }]],
    ["ownerPaidCosts", [{ date: "2023-01-01", category: "other", amountCents: 100, note: "王小明" }]],
  ])("rejects unencodable yearly %s before writing", async (field, value) => {
    await expect(runFilingAction("filing_1", "updateYearField", { taxYear: 2023, field, value }, { adminId: "admin_1" }))
      .rejects.toThrow("Use English letters only — as spelled in the Latin (English) letters on your passport or company documents.");
    expect(db.yearUpdate).not.toHaveBeenCalled();
  });
});

// ─── Pre-flight workflow (spec items 1, 7, 8, 12; decisions D10, D11) ─────────
describe("pre-flight workflow", () => {
  const PACKAGE_FILING = {
    llcName: "Example Catchup Holdings LLC",
    llcEin: "12-3456789",
    llcAddress: "30 N Example St Ste 100",
    llcCity: "Sheridan",
    llcState: "WY",
    llcZip: "82801",
    llcCountry: "USA",
    llcCountryBusiness: "Hong Kong",
    llcDateIncorporated: new Date("2024-11-02T00:00:00.000Z"),
    llcBusinessActivity: "Software / SaaS / app development",
    llcBusinessCode: "541512",
    ownerName: "Alex Example",
    ownerAddress: "88 Queen Road Central, Suite 1200, Central, Hong Kong",
    ownerCountryCitizenship: "Hong Kong",
    ownerCountryTaxResidence: "Hong Kong",
    ownerCountryBusiness: "Hong Kong",
    ownerFtin: "HK1234567",
    ownerItin: null,
    ownerReferenceId: "ALEXEXAMPLE2024",
    taxYears: [2024, 2025],
    isDiirsp: true,
    isFinalReturn: false,
    dissolvedAt: null,
    extensionFiled: "not_sure",
    extensionTransmittedAt: null,
    reasonableCauseNarrative: null,
    yearData: [],
  };
  const A32_2024 = { id: "A32", message: "RCS narrative not written for tax year 2024." };
  const A32_2025 = { id: "A32", message: "RCS narrative not written for tax year 2025." };
  const STALE_CHECK = new Date("2026-10-10T12:14:00.000Z");
  const filingRow = {
    id: "filing_1",
    status: "PDF_GENERATED",
    llcName: "Example Catchup Holdings LLC",
    ownerName: "Alex Example",
    taxYears: [2024, 2025],
    generatedPdfKey: "filing_1_unsigned.pdf",
    signedPdfKey: null as string | null,
    signaturePngKey: null as string | null,
    preflightStatus: "failed" as string | null,
    preflightFailures: [A32_2024, A32_2025] as unknown,
    preflightWarnings: [] as unknown,
    preflightCheckedAt: STALE_CHECK as Date | null,
    preflightOverrideBy: null as string | null,
    preflightOverrideAt: null as Date | null,
    preflightOverrideReason: null as string | null,
    reviewApprovedAt: null as Date | null,
    reviewApprovedBy: null as string | null,
    faxJobId: null as string | null,
    faxStatus: null as string | null,
    faxedAt: null as Date | null,
    user: { id: "u1", email: "owner@example.test" } as { id: string; email: string } | null,
  };
  const pdfBase64 = Buffer.concat([Buffer.from("%PDF-1.7\n"), Buffer.alloc(400, 32)]).toString("base64");

  // The `data` of every filing.update call, in order.
  const updates = () => db.update.mock.calls.map((call) => (call[0] as { data: Record<string, unknown> }).data);
  const logs = () =>
    db.createLog.mock.calls.map((call) => (call[0] as { data: Record<string, unknown> }).data);

  beforeEach(() => {
    vi.clearAllMocks();
    db.findUnique.mockReset();
    db.findFirstLog.mockReset();
    db.findFirstLog.mockResolvedValue(null);
    db.yearFindUnique.mockReset();
    db.updateMany.mockResolvedValue({ count: 1 });
    pdf.runPreflight.mockResolvedValue({ ok: true, failures: [], warnings: [] });
  });

  function givenFiling(overrides: Partial<typeof filingRow> = {}) {
    db.findUnique.mockImplementation(async (args: { select?: Record<string, unknown> }) =>
      // filingSelect asks for `status`; the package select does not.
      args?.select && "status" in args.select ? { ...filingRow, ...overrides } : PACKAGE_FILING,
    );
  }

  // Release gate (Codex P1): for an unreleased, unsigned GENERATED package the
  // re-run keeps the bytes it checked as the current PDF (new versioned key),
  // so release can require preflightPdfKey === generatedPdfKey.
  it("Re-run pre-flight rebuilds the package, stores the checked bytes as the current PDF, and stores fresh findings + timestamp", async () => {
    givenFiling();
    pdf.runPreflight.mockResolvedValueOnce({
      ok: false,
      failures: [A32_2025],
      warnings: [{ id: "W36", message: "Tax year 2025: Extension unclear." }],
    });

    const result = await runFilingAction("filing_1", "rerunPreflight", {}, { adminId: "admin_1" });

    expect(result).toMatchObject({ ok: true, ran: true, status: "failed", failures: [A32_2025], overrideCleared: false });
    expect(pdf.generatePackage).toHaveBeenCalledOnce();
    const key = (storage.putPdf.mock.calls[0] as unknown[])[0] as string;
    expect(key).toMatch(/^filing_1_unsigned_\d+\.pdf$/);
    expect(storage.put).not.toHaveBeenCalled();
    const data = updates().at(-1)!;
    expect(data).toMatchObject({
      preflightStatus: "failed",
      preflightFailures: [A32_2025],
      preflightWarnings: [{ id: "W36", message: "Tax year 2025: Extension unclear." }],
      generatedPdfKey: key,
      preflightPdfKey: key,
    });
    expect((data.preflightCheckedAt as Date).getTime()).toBeGreaterThan(STALE_CHECK.getTime());
    expect(data).not.toHaveProperty("reviewApprovedAt");
    expect(logs()).toEqual([
      expect.objectContaining({
        field: "preflight",
        adminId: "admin_1",
        afterJson: expect.objectContaining({ action: "rerunPreflight", trigger: "manual", preflightStatus: "failed", failureIds: ["A32"] }),
      }),
    ]);
  });

  it("keeps a saved draft warning as W48 on a staff rerun and checks blank EIN and ZIP", async () => {
    const { generatePackage } = await vi.importActual<typeof import("@/lib/pdf/generatePackage")>("@/lib/pdf/generatePackage");
    const { runPreflight } = await vi.importActual<typeof import("@/lib/pdf/preflight")>("@/lib/pdf/preflight");
    db.findUnique.mockImplementation(async ({ select }: { select: Record<string, unknown> }) => {
      if (select.status) return filingRow;
      return {
        ...PACKAGE_FILING,
        llcEin: null,
        llcZip: null,
        ...(select.validationIssuesJson ? {
          validationIssuesJson: {
            customerDraft: { eligibilityAnswers: { isForeignOwnedSmllc: "not_sure", isMultiMember: false, hasEin: true } },
          },
        } : {}),
      };
    });
    vi.mocked(mockedGeneratePackage).mockImplementationOnce((input) =>
      generatePackage(input, new Date("2026-03-31")));
    pdf.runPreflight.mockImplementationOnce((...args: unknown[]) =>
      runPreflight(...args as Parameters<typeof runPreflight>));

    const warning = { id: "W48", message: "Confirm that this filing is for a foreign-owned U.S. single-member LLC." };
    const result = await runFilingAction("filing_1", "rerunPreflight", {}, { adminId: "admin_1" });
    expect(result).toMatchObject({
      ran: true, status: "failed", warnings: expect.arrayContaining([warning]),
      failures: expect.arrayContaining([expect.objectContaining({ id: "A53" }), expect.objectContaining({ id: "A54" })]),
    });
    expect(updates().at(-1)).toMatchObject({ preflightWarnings: expect.arrayContaining([warning]) });
  }, 20_000);

  it("keeps W48 when staff delete the first transfer and edit the surviving transfer's date", async () => {
    const { generatePackage } = await vi.importActual<typeof import("@/lib/pdf/generatePackage")>("@/lib/pdf/generatePackage");
    const { runPreflight } = await vi.importActual<typeof import("@/lib/pdf/preflight")>("@/lib/pdf/preflight");
    const first = {
      date: "2025-01-10", direction: "in", description: "Shares", valuationMethod: "Market quote",
      fairMarketValueCents: 100, alsoInPartV: false,
      textTruncated: true, textTruncatedFields: ["valuationMethod"],
    };
    const second = { ...first, description: "股".repeat(333), textTruncated: true, textTruncatedFields: ["description"] };
    const id = "legacy:2025:nonCashTransfers:1";
    const year = { id: "year_2025", taxYear: 2025, totalAssetsYearEnd: 0, contributions: 0, distributions: 0 };
    db.yearFindUnique.mockResolvedValue({ ...year, nonCashTransfers: [first, second] });
    db.findUnique.mockImplementation(async ({ select }: { select: Record<string, unknown> }) => {
      if (select.status) return filingRow;
      const saved = db.yearUpdate.mock.lastCall?.[0] as { data: { nonCashTransfers: unknown } } | undefined;
      return { ...PACKAGE_FILING, yearData: [{ ...year, nonCashTransfers: saved?.data.nonCashTransfers }] };
    });
    vi.mocked(mockedGeneratePackage).mockImplementationOnce((input) => generatePackage(input, new Date("2026-03-31")));
    pdf.runPreflight.mockImplementationOnce((...args: unknown[]) => runPreflight(...args as Parameters<typeof runPreflight>));

    const result = await runFilingAction("filing_1", "updateYearField", {
      taxYear: 2025, field: "nonCashTransfers", value: JSON.stringify([{
        ...second, id, date: "2025-01-11", textTruncated: undefined, textTruncatedFields: undefined,
      }]),
    }, { adminId: "admin_1" });
    expect(db.yearUpdate).toHaveBeenCalledWith(expect.objectContaining({
      data: { nonCashTransfers: [{ ...second, id, date: "2025-01-11" }] },
    }));
    expect(result).toMatchObject({ preflight: { warnings: expect.arrayContaining([
      { id: "W48", message: "Tax year 2025, non-cash transfer row 1: Transfer text was shortened." },
    ]) } });
  }, 20_000);

  it("keeps Part V amount flags and W48 on their IDs when other rows have the same trimmed amount or are blank", async () => {
    const { generatePackage } = await vi.importActual<typeof import("@/lib/pdf/generatePackage")>("@/lib/pdf/generatePackage");
    const { runPreflight } = await vi.importActual<typeof import("@/lib/pdf/preflight")>("@/lib/pdf/preflight");
    const base = { date: "2025-01-10", description: "Equipment", category: "contribution" };
    const missing = { ...base, id: "flagged-blank", amountCents: null, amountInputTruncated: true };
    const clipped = {
      ...base, id: "flagged-20", amountCents: null, amountInput: "20 ", amountInputTruncated: true,
      originalAmountInput: "100".padEnd(64), originalAmountInputTruncated: true, currency: "EUR",
    };
    const valid = { ...base, id: "valid-20", amountInput: "20", amountCents: 2000 };
    const blankRows = [undefined, null, "", "  "].map((amountInput, index) => ({
      ...base, id: `valid-blank-${index}`, amountCents: 200, amountInput,
    }));
    const year = { id: "year_2025", taxYear: 2025, totalAssetsYearEnd: 0, contributions: 0, distributions: 0 };
    db.yearFindUnique.mockResolvedValue({ ...year, reportableTransactions: [missing, clipped, valid, ...blankRows] });
    db.findUnique.mockImplementation(async ({ select }: { select: Record<string, unknown> }) => {
      if (select.status) return filingRow;
      const saved = db.yearUpdate.mock.lastCall?.[0] as { data: { reportableTransactions: unknown } } | undefined;
      return { ...PACKAGE_FILING, yearData: [{ ...year, reportableTransactions: saved?.data.reportableTransactions }] };
    });
    vi.mocked(mockedGeneratePackage).mockImplementationOnce((input) => generatePackage(input, new Date("2026-03-31")));
    pdf.runPreflight.mockImplementationOnce((...args: unknown[]) => runPreflight(...args as Parameters<typeof runPreflight>));

    const edited = { ...clipped, amountInput: "20", originalAmountInput: clipped.originalAmountInput.slice(0, -1) };
    const result = await runFilingAction("filing_1", "updateYearField", {
      taxYear: 2025, field: "reportableTransactions",
      value: JSON.stringify([{ ...valid, description: "Shares" }, ...blankRows, missing, edited]),
    }, { adminId: "admin_1" });
    const { reportableTransactions } = (db.yearUpdate.mock.lastCall?.[0] as { data: { reportableTransactions: unknown[] } }).data;
    expect(reportableTransactions[0]).toEqual({ ...valid, description: "Shares" });
    expect(reportableTransactions.at(-2)).toEqual(missing);
    expect(reportableTransactions.at(-1)).toEqual(edited);
    for (const saved of reportableTransactions.slice(1, -2)) {
      expect(saved).toMatchObject({ amountCents: 200 });
      expect(saved).not.toHaveProperty("amountInputTruncated");
    }
    expect(result).toMatchObject({ preflight: { warnings: expect.arrayContaining([
      { id: "W48", message: "Tax year 2025: A transaction amount was shortened. Confirm the amount in USD." },
    ]) } });
  }, 20_000);

  it("refuses to re-run for an unpaid draft or a filing missing package fields", async () => {
    givenFiling({ status: "DRAFT" });
    await expect(runFilingAction("filing_1", "rerunPreflight", {}, { adminId: "admin_1" })).rejects.toMatchObject({
      status: 409,
      code: "not_paid",
    });

    db.findUnique.mockImplementation(async (args: { select?: Record<string, unknown> }) =>
      args?.select && "status" in args.select ? filingRow : { ...PACKAGE_FILING, llcName: null },
    );
    await expect(runFilingAction("filing_1", "rerunPreflight", {}, { adminId: "admin_1" })).rejects.toMatchObject({
      status: 400,
      code: "missing_required_fields",
    });
    expect(db.update).not.toHaveBeenCalled();
  });

  it("editing a field re-runs pre-flight automatically: timestamp and findings update, both changes are logged", async () => {
    givenFiling();
    db.yearFindUnique.mockResolvedValue({ id: "y2024", rcsAdminNarrative: null, noReportableTransactions: false });
    pdf.runPreflight.mockResolvedValueOnce({ ok: false, failures: [A32_2025], warnings: [] });

    const result = await runFilingAction(
      "filing_1",
      "updateYearField",
      { taxYear: 2024, field: "rcsAdminNarrative", value: "I relied on my formation service and did not know of the requirement." },
      { adminId: "admin_1" },
    );

    expect(result).toMatchObject({ ok: true, preflight: { ran: true, status: "failed", failures: [A32_2025] } });
    expect(db.yearUpdate).toHaveBeenCalledWith(expect.objectContaining({
      data: { rcsAdminNarrative: "I relied on my formation service and did not know of the requirement." },
    }));
    expect(updates().at(-1)).toMatchObject({ preflightStatus: "failed", preflightFailures: [A32_2025] });
    expect(logs().map((row) => row.field)).toEqual(["year:2024:rcsAdminNarrative", "preflight"]);
    expect(logs()[1].afterJson).toMatchObject({ trigger: "updateYearField:2024:rcsAdminNarrative" });
  });

  it("the admin RCS narrative keeps its paragraph breaks (blank line = new paragraph)", async () => {
    givenFiling();
    db.yearFindUnique.mockResolvedValue({ id: "y2024", rcsAdminNarrative: null, noReportableTransactions: false });
    const result = await runFilingAction(
      "filing_1",
      "updateYearField",
      { taxYear: 2024, field: "rcsAdminNarrative", value: "First paragraph.\r\n\r\nSecond paragraph." },
      { adminId: "admin_1" },
    );
    expect(result).toMatchObject({ ok: true });
    expect(db.yearUpdate).toHaveBeenCalledWith(expect.objectContaining({
      data: { rcsAdminNarrative: "First paragraph.\n\nSecond paragraph." },
    }));
  });

  it("a non-encodable character in the narrative is still rejected", async () => {
    givenFiling();
    db.yearFindUnique.mockResolvedValue({ id: "y2024", rcsAdminNarrative: null, noReportableTransactions: false });
    await expect(runFilingAction(
      "filing_1",
      "updateYearField",
      { taxYear: 2024, field: "rcsAdminNarrative", value: "Line one.\n\n\u4e2d\u6587" },
      { adminId: "admin_1" },
    )).rejects.toMatchObject({ status: 400, code: "invalid_value" });
  });

  it("the structured owner street is editable (it is what Form 5472 line 4a prints)", async () => {
    givenFiling();
    const result = await runFilingAction(
      "filing_1",
      "updateField",
      { field: "ownerAddressStreet", value: "88 Example Drive, Unit 1905" },
      { adminId: "admin_1" },
    );
    expect(result).toMatchObject({ ok: true });
    expect(logs().map((row) => row.field)).toContain("ownerAddressStreet");
  });

  it("updateField also re-runs pre-flight after the change-logged save", async () => {
    givenFiling();
    const result = await runFilingAction("filing_1", "updateField", { field: "ownerFtin", value: "HK7654321" }, { adminId: "admin_1" });
    expect(result).toMatchObject({ ok: true, preflight: { ran: true, status: "passed" } });
    expect(updates().at(-1)).toMatchObject({ preflightStatus: "passed", preflightFailures: [] });
  });

  it("a failed automatic re-run never fails the save it follows", async () => {
    givenFiling();
    db.yearFindUnique.mockResolvedValue({ id: "y2024", rcsLearnedOn: null });
    pdf.generatePackage.mockRejectedValueOnce(new Error("template missing"));
    const result = await runFilingAction(
      "filing_1",
      "updateYearField",
      { taxYear: 2024, field: "rcsLearnedOn", value: "2026-09-20" },
      { adminId: "admin_1" },
    );
    expect(result).toMatchObject({ ok: true, preflight: { ran: false, reason: "generation_failed" } });
    expect(db.yearUpdate).toHaveBeenCalledWith(expect.objectContaining({
      data: { rcsLearnedOn: new Date("2026-09-20T00:00:00.000Z") },
    }));
    expect(logs()[0]).toMatchObject({ field: "year:2024:rcsLearnedOn", afterJson: "2026-09-20" });
  });

  it("keeps a recorded override when the re-run's failures are ones it approved", async () => {
    givenFiling({
      preflightFailures: [A32_2024],
      preflightOverrideBy: "admin_2",
      preflightOverrideAt: new Date("2026-10-11T00:00:00.000Z"),
      preflightOverrideReason: "Narrative is being written by the accountant today.",
    });
    db.findFirstLog.mockResolvedValue({ afterJson: { approvedFailures: [A32_2024, A32_2025] } });
    pdf.runPreflight.mockResolvedValueOnce({ ok: false, failures: [A32_2025], warnings: [] });

    const result = await runFilingAction("filing_1", "rerunPreflight", {}, { adminId: "admin_1" });

    expect(result).toMatchObject({ overrideCleared: false });
    expect(updates().at(-1)).not.toHaveProperty("preflightOverrideBy");
    expect(logs().map((row) => row.field)).toEqual(["preflight"]);
    expect(logs()[0].afterJson).toMatchObject({ overrideKept: true });
  });

  it("clears the override (change-logged) when the re-run finds a failure it did not approve", async () => {
    givenFiling({
      preflightFailures: [A32_2024],
      preflightOverrideBy: "admin_2",
      preflightOverrideAt: new Date("2026-10-11T00:00:00.000Z"),
      preflightOverrideReason: "Narrative is being written by the accountant today.",
    });
    db.findFirstLog.mockResolvedValue({ afterJson: { approvedFailures: [A32_2024] } });
    const a26 = { id: "A26", message: 'Tax year 2024 → RCS narrative (admin): "I had no transactions."' };
    pdf.runPreflight.mockResolvedValueOnce({ ok: false, failures: [A32_2024, a26], warnings: [] });

    const result = await runFilingAction("filing_1", "rerunPreflight", {}, { adminId: "admin_1" });

    expect(result).toMatchObject({ overrideCleared: true });
    expect(updates().at(-1)).toMatchObject({
      preflightStatus: "failed",
      preflightOverrideBy: null,
      preflightOverrideAt: null,
      preflightOverrideReason: null,
    });
    expect(logs().map((row) => row.field)).toEqual(["preflight", "preflightOverride"]);
    expect(logs()[1]).toMatchObject({
      beforeJson: expect.objectContaining({ preflightOverrideBy: "admin_2" }),
      afterJson: expect.objectContaining({ cleared: true, notApprovedFailures: [a26] }),
    });
  });

  it("records an override only with a reason, logged with the admin, the time and the failures it approves", async () => {
    givenFiling();
    await expect(
      runFilingAction("filing_1", "approvePreflightOverride", { reason: "ok" }, { adminId: "admin_1" }),
    ).rejects.toMatchObject({ status: 400, code: "reason_required" });

    await runFilingAction(
      "filing_1",
      "approvePreflightOverride",
      { reason: "Accountant reviewed the narrative by phone with the client." },
      { adminId: "admin_1", approver: "admin_1" },
    );
    expect(updates().at(-1)).toMatchObject({
      preflightOverrideBy: "admin_1",
      preflightOverrideReason: "Accountant reviewed the narrative by phone with the client.",
    });
    expect(logs().at(-1)).toMatchObject({
      field: "preflightOverride",
      adminId: "admin_1",
      reason: "Accountant reviewed the narrative by phone with the client.",
      afterJson: expect.objectContaining({
        preflightOverrideBy: "admin_1",
        preflightOverrideAt: expect.any(String),
        approvedFailures: [A32_2024, A32_2025],
      }),
    });
  });

  it("blocks the reviewed-PDF upload while pre-flight failed with no override, and says why", async () => {
    givenFiling();
    const err = await runFilingAction("filing_1", "uploadReviewedPdf", { pdfBase64 }, { adminId: "admin_1" }).catch(
      (e: unknown) => e,
    );
    expect(err).toBeInstanceOf(FilingActionError);
    expect(err).toMatchObject({ status: 409, code: "preflight_failed" });
    const message = (err as FilingActionError).message;
    expect(message).toContain("Pre-flight failed (checked 2026-10-10 12:14 UTC)");
    expect(message).toContain("Failing checks: A32");
    expect(message).toContain("Approve despite pre-flight failures");
    expect(message).toContain("not the uploaded PDF");
    expect(storage.put).not.toHaveBeenCalled();
  });

  it("accepts the reviewed-PDF upload for an A32 failure once an override is recorded (statement is in the PDF)", async () => {
    givenFiling({ preflightOverrideBy: "admin_2", preflightOverrideAt: new Date(), preflightOverrideReason: "Reviewed and approved." });
    await expect(
      runFilingAction("filing_1", "uploadReviewedPdf", { pdfBase64, notifyClient: false }, { adminId: "admin_1" }),
    ).resolves.toMatchObject({ ok: true, emailSkipped: true });
    expect(storage.put).toHaveBeenCalled();
  });

  it("accepts the reviewed-PDF upload once an override is recorded for a non-A32 failure", async () => {
    givenFiling({
      taxYears: [2026],
      preflightFailures: [{ id: "A26", message: "Synthetic finding" }],
      preflightOverrideBy: "admin_2",
      preflightOverrideAt: new Date(),
      preflightOverrideReason: "Reviewed and approved.",
    });
    await expect(
      runFilingAction("filing_1", "uploadReviewedPdf", { pdfBase64, notifyClient: false }, { adminId: "admin_1" }),
    ).resolves.toMatchObject({ ok: true });
    expect(storage.put).toHaveBeenCalled();
    expect(db.updateMany).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({ reviewApprovedPdfKey: expect.stringMatching(/^filing_1_reviewed_\d+\.pdf$/) }),
    }));
  });

  it("Regenerate while a reviewed PDF is current writes a draft only and keeps the client version", async () => {
    givenFiling({
      status: "SIGNATURE_PENDING",
      generatedPdfKey: "filing_1_reviewed_1760000000000.pdf",
      signaturePngKey: "filing_1_signature.png",
      reviewApprovedAt: new Date("2026-10-13T00:00:00.000Z"),
      reviewApprovedBy: "admin_2",
      preflightStatus: "passed",
      preflightFailures: [],
    });

    const result = await runFilingAction("filing_1", "regeneratePdf", {}, { adminId: "admin_1" });

    const draftKey = expect.stringMatching(/^filing_1_unsigned_\d+\.pdf$/);
    expect(result).toMatchObject({ ok: true, draftOnly: true, draftKey, preflightStatus: "passed" });
    expect(storage.putPdf).toHaveBeenCalledWith(draftKey, expect.any(Uint8Array));
    for (const data of updates()) {
      for (const key of ["generatedPdfKey", "reviewApprovedAt", "reviewApprovedBy", "signaturePngKey", "signedPdfKey", "status"]) {
        expect(data).not.toHaveProperty(key);
      }
    }
    expect(updates().at(-1)).toMatchObject({ preflightStatus: "passed" });
    expect(logs().map((row) => row.field)).toEqual(["preflight", "pdf"]);
    expect(logs()[1].afterJson).toMatchObject({
      draftOnly: true,
      draftKey,
      generatedPdfKey: "filing_1_reviewed_1760000000000.pdf",
    });
  });

  it("an admin owner-paid cost entry clears the customer's 'no reportable transactions' flag, change-logged", async () => {
    givenFiling();
    db.yearFindUnique.mockResolvedValue({ id: "y2024", ownerPaidCosts: null, noReportableTransactions: true });
    const costs = [{ category: "registered_agent", date: "2024-11-02", amountCents: 4900 }];

    const result = await runFilingAction(
      "filing_1",
      "updateYearField",
      { taxYear: 2024, field: "ownerPaidCosts", value: costs, reason: "Client confirmed the agent fee" },
      { adminId: "admin_1" },
    );

    expect(result).toMatchObject({ ok: true, derived: { noReportableTransactions: false } });
    expect(db.yearUpdate).toHaveBeenCalledWith(expect.objectContaining({
      data: { ownerPaidCosts: costs, noReportableTransactions: false },
    }));
    expect(logs().slice(0, 2)).toEqual([
      expect.objectContaining({ field: "year:2024:ownerPaidCosts", afterJson: costs }),
      expect.objectContaining({
        field: "year:2024:noReportableTransactions",
        beforeJson: true,
        afterJson: false,
        reason: expect.stringContaining("Client confirmed the agent fee — derived from ownerPaidCosts edit"),
      }),
    ]);
  });

  it("validates the new admin fields: paid preparer settings, learned-on date, small-corporation toggle", async () => {
    givenFiling();
    await expect(
      runFilingAction("filing_1", "updateField", { field: "paidPreparerMode", value: "cpa_firm" }, { adminId: "admin_1" }),
    ).rejects.toMatchObject({ status: 400, code: "invalid_value" });
    await expect(
      runFilingAction("filing_1", "updateField", { field: "irsMayDiscussWithPreparer", value: "maybe" }, { adminId: "admin_1" }),
    ).rejects.toMatchObject({ status: 400, code: "invalid_value" });

    await runFilingAction("filing_1", "updateField", { field: "paidPreparerMode", value: "house" }, { adminId: "admin_1" });
    expect(db.update.mock.calls[0][0]).toMatchObject({ data: { paidPreparerMode: "house" } });
    db.update.mockClear();
    await runFilingAction("filing_1", "updateField", { field: "irsMayDiscussWithPreparer", value: "" }, { adminId: "admin_1" });
    expect(db.update.mock.calls[0][0]).toMatchObject({ data: { irsMayDiscussWithPreparer: null } });

    db.yearFindUnique.mockResolvedValue({ id: "y2025" });
    await expect(
      runFilingAction("filing_1", "updateYearField", { taxYear: 2025, field: "rcsLearnedOn", value: "2026-02-31" }, { adminId: "admin_1" }),
    ).rejects.toMatchObject({ status: 400, code: "invalid_value" });
    await runFilingAction("filing_1", "updateYearField", { taxYear: 2025, field: "rcsSmallCorpParagraph", value: "false" }, { adminId: "admin_1" });
    expect(db.yearUpdate).toHaveBeenLastCalledWith(expect.objectContaining({ data: { rcsSmallCorpParagraph: false } }));
    await runFilingAction("filing_1", "updateYearField", { taxYear: 2025, field: "rcsSmallCorpParagraph", value: "" }, { adminId: "admin_1" });
    expect(db.yearUpdate).toHaveBeenLastCalledWith(expect.objectContaining({ data: { rcsSmallCorpParagraph: null } }));
  });

  it("classifies change-log rows: data edits make pre-flight stale, runs/overrides/PDFs do not", () => {
    for (const field of ["ownerFtin", "isDiirsp", "extensionProofKey", "paidPreparerMode", "year:2024:rcsAdminNarrative"]) {
      expect(isPackageDataChangeField(field)).toBe(true);
    }
    for (const field of ["preflight", "preflightOverride", "pdf", "email", "reviewApproval", "status"]) {
      expect(isPackageDataChangeField(field)).toBe(false);
    }
    expect(isReviewedPdfKey("f_reviewed_123.pdf")).toBe(true);
    expect(isReviewedPdfKey("f_unsigned.pdf")).toBe(false);
    expect(isReviewedPdfKey(null)).toBe(false);
  });
});

describe("release gate (PR 1)", () => {
  const NOW = new Date("2026-10-31T12:00:00.000Z");
  const pdfBase64 = Buffer.concat([Buffer.from("%PDF-1.7\n"), Buffer.alloc(400, 32)]).toString("base64");
  const base = {
    id: "filing_1",
    status: "PDF_GENERATED",
    llcName: "Synthetic Release LLC",
    llcEin: "12-3456789",
    llcAddress: "1 Example St",
    llcCity: "Sheridan",
    llcState: "WY",
    llcZip: "82801",
    llcCountry: "USA",
    llcCountryBusiness: "Hong Kong",
    llcDateIncorporated: new Date("2024-11-02T00:00:00.000Z"),
    llcBusinessActivity: "Software",
    llcBusinessCode: "541512",
    ownerName: "Alex Example",
    ownerAddress: "88 Example Road, Hong Kong",
    ownerCountryCitizenship: "Hong Kong",
    ownerCountryTaxResidence: "Hong Kong",
    ownerCountryBusiness: "Hong Kong",
    ownerFtin: "HK1234567",
    ownerItin: null,
    ownerReferenceId: null,
    taxYears: [2026],
    isDiirsp: false,
    isFinalReturn: false,
    dissolvedAt: null,
    extensionFiled: null as string | null,
    extensionTransmittedAt: null as Date | null,
    reasonableCauseNarrative: null,
    generatedPdfKey: "filing_1_unsigned_100.pdf",
    signedPdfKey: null as string | null,
    signaturePngKey: null as string | null,
    preflightStatus: "passed" as string | null,
    preflightFailures: [] as unknown,
    preflightCheckedAt: new Date("2026-10-31T11:00:00.000Z") as Date | null,
    preflightPdfKey: "filing_1_unsigned_100.pdf" as string | null,
    preflightOverrideBy: null as string | null,
    preflightOverrideReason: null as string | null,
    reviewApprovedAt: null as Date | null,
    reviewApprovedBy: null as string | null,
    reviewApprovedPdfKey: null as string | null,
    faxJobId: null,
    faxStatus: null,
    faxedAt: null,
    yearData: [] as Array<Record<string, unknown>>,
    user: { id: "u1", email: "owner@example.test" },
  };
  const approve = (payload: Record<string, unknown> = { expectedPdfKey: "filing_1_unsigned_100.pdf" }) =>
    runFilingAction("filing_1", "approveForSignature", payload, { adminId: "admin_1" });
  const updates = () => db.update.mock.calls.map((call) => (call[0] as { data: Record<string, unknown> }).data);

  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
    vi.clearAllMocks();
    db.findUnique.mockReset();
    db.findFirstLog.mockReset();
    db.findFirstLog.mockResolvedValue(null);
    db.updateMany.mockResolvedValue({ count: 1 });
    db.yearFindUnique.mockReset();
    pdf.runPreflight.mockResolvedValue({ ok: true, failures: [], warnings: [] });
  });
  afterEach(() => vi.useRealTimers());

  const given = (overrides: Partial<typeof base> = {}) => db.findUnique.mockResolvedValue({ ...base, ...overrides });

  it("P0-3: a late year with CUSTOMER_VERBATIM text satisfies the cause; verbatim without text never does", async () => {
    const late = { taxYears: [2024], generatedPdfKey: "filing_1_unsigned_100.pdf" };
    given({
      ...late,
      yearData: [{ taxYear: 2024, rcsAdminNarrative: null, rcsSource: "CUSTOMER_VERBATIM", rcsVerbatimText: "My own words." }],
    });
    await expect(approve()).resolves.toMatchObject({ ok: true });
    given({
      ...late,
      yearData: [{ taxYear: 2024, rcsAdminNarrative: "Admin text", rcsSource: "CUSTOMER_VERBATIM", rcsVerbatimText: "  " }],
    });
    await expect(approve()).rejects.toMatchObject({ code: "rcs_missing_for_late_filing" });
  });

  it("releases the exact key the admin reviewed", async () => {
    given();
    await expect(approve()).resolves.toMatchObject({ ok: true });
    expect(db.updateMany).toHaveBeenCalledWith({
      where: { id: "filing_1", generatedPdfKey: "filing_1_unsigned_100.pdf" },
      data: expect.objectContaining({ reviewApprovedPdfKey: "filing_1_unsigned_100.pdf" }),
    });
  });

  it("answers 409 when the reviewed key is no longer the current package", async () => {
    given({ generatedPdfKey: "filing_1_unsigned_200.pdf" });
    await expect(approve()).rejects.toMatchObject({ status: 409, code: "stale_pdf_key" });
    expect(db.updateMany).not.toHaveBeenCalled();
    expect(email.sendReadyToSignEmail).not.toHaveBeenCalled();
  });

  it("answers 409 when a new package lands between the read and the write", async () => {
    given();
    db.updateMany.mockResolvedValueOnce({ count: 0 });
    await expect(approve()).rejects.toMatchObject({ status: 409, code: "stale_pdf_key" });
    expect(email.sendReadyToSignEmail).not.toHaveBeenCalled();
  });

  it("requires the reviewed key", async () => {
    given();
    await expect(approve({})).rejects.toMatchObject({ status: 400, code: "expected_pdf_key_required" });
  });

  it("refuses when pre-flight never ran", async () => {
    given({ preflightStatus: null, preflightCheckedAt: null });
    await expect(approve()).rejects.toMatchObject({ status: 409, code: "preflight_not_run" });
  });

  it("refuses when the data changed after pre-flight ran (not run on the current data)", async () => {
    given();
    db.findFirstLog.mockResolvedValueOnce({ changedAt: new Date("2026-10-31T11:30:00.000Z") });
    await expect(approve()).rejects.toMatchObject({ status: 409, code: "preflight_stale" });
  });

  it("refuses an A32 failure even with an override and a reason", async () => {
    given({
      preflightStatus: "failed",
      preflightFailures: [{ id: "A32", message: "RCS narrative not written for tax year 2024." }],
      preflightOverrideBy: "admin_2",
      preflightOverrideReason: "Accountant reviewed it.",
    });
    await expect(approve()).rejects.toMatchObject({ status: 409, code: "rcs_missing_for_late_filing" });
    expect(db.updateMany).not.toHaveBeenCalled();
  });

  it("refuses a late year without an admin narrative even when the stored pre-flight passed (fax-gate rule)", async () => {
    given({ taxYears: [2023], yearData: [{ taxYear: 2023, rcsAdminNarrative: null }] });
    await expect(approve()).rejects.toMatchObject({ status: 409, code: "rcs_missing_for_late_filing" });
  });

  it("allows another failure with an override that records a reason", async () => {
    given({
      preflightStatus: "failed",
      preflightFailures: [{ id: "A26", message: "Synthetic finding" }],
      preflightOverrideBy: "admin_2",
      preflightOverrideReason: "Accountant reviewed it.",
    });
    await expect(approve()).resolves.toMatchObject({ ok: true });
  });

  it("refuses the reviewed-PDF upload when pre-flight never ran", async () => {
    given({ preflightStatus: null, preflightCheckedAt: null });
    await expect(
      runFilingAction("filing_1", "uploadReviewedPdf", { pdfBase64 }, { adminId: "admin_1" }),
    ).rejects.toMatchObject({ status: 409, code: "preflight_not_run" });
    expect(storage.put).not.toHaveBeenCalled();
  });

  it("regeneration writes a new versioned key and clears the release", async () => {
    given({
      reviewApprovedAt: new Date("2026-10-30T00:00:00.000Z"),
      reviewApprovedBy: "admin_2",
      reviewApprovedPdfKey: "filing_1_unsigned_100.pdf",
    });
    await expect(runFilingAction("filing_1", "regeneratePdf", {}, { adminId: "admin_1" })).resolves.toMatchObject({ ok: true });
    const key = (storage.putPdf.mock.calls[0] as unknown[])[0] as string;
    expect(key).toMatch(/^filing_1_unsigned_\d+\.pdf$/);
    expect(key).not.toBe("filing_1_unsigned_100.pdf");
    expect(updates().at(-1)).toMatchObject({
      generatedPdfKey: key,
      reviewApprovedAt: null,
      reviewApprovedBy: null,
      reviewApprovedPdfKey: null,
    });
  });

  describe("data edits after release", () => {
    const editYear = () =>
      runFilingAction(
        "filing_1",
        "updateYearField",
        { taxYear: 2026, field: "rcsWhyMissed", value: "Corrected text", reason: "client correction" },
        { adminId: "admin_1" },
      );
    beforeEach(() => {
      db.yearFindUnique.mockResolvedValue({ id: "y2026", rcsWhyMissed: "Old text" });
    });

    it("generated PDF released, not signed: regenerates, clears the release, says re-release needed", async () => {
      given({
        reviewApprovedAt: new Date("2026-10-30T00:00:00.000Z"),
        reviewApprovedBy: "admin_2",
        reviewApprovedPdfKey: "filing_1_unsigned_100.pdf",
      });
      const result = await editYear();
      expect(result).toMatchObject({ ok: true, releaseCleared: true, releaseWarning: expect.stringContaining("Re-release needed") });
      expect(updates()[0]).toEqual({ reviewApprovedAt: null, reviewApprovedBy: null, reviewApprovedPdfKey: null });
      const key = (storage.putPdf.mock.calls[0] as unknown[])[0] as string;
      expect(key).toMatch(/^filing_1_unsigned_\d+\.pdf$/);
      expect(updates().at(-1)).toMatchObject({ generatedPdfKey: key, reviewApprovedPdfKey: null, status: "PDF_GENERATED" });
    });

    it("client already signed: warning only, nothing regenerated, release kept", async () => {
      given({
        status: "SIGNATURE_PENDING",
        signaturePngKey: "filing_1_signature_1.png",
        reviewApprovedAt: new Date("2026-10-30T00:00:00.000Z"),
        reviewApprovedPdfKey: "filing_1_unsigned_100.pdf",
      });
      const result = await editYear();
      expect(result).toMatchObject({ ok: true, releaseWarning: "Data changed after signing — regenerate deliberately." });
      expect(result).not.toHaveProperty("releaseCleared", true);
      expect(storage.putPdf).not.toHaveBeenCalled();
      for (const data of updates()) expect(data).not.toHaveProperty("reviewApprovedAt");
    });

    it("reviewed upload released: approval kept, with a warning", async () => {
      given({
        generatedPdfKey: "filing_1_reviewed_100.pdf",
        reviewApprovedAt: new Date("2026-10-30T00:00:00.000Z"),
        reviewApprovedPdfKey: "filing_1_reviewed_100.pdf",
      });
      const result = await editYear();
      expect(result).toMatchObject({ ok: true, releaseWarning: expect.stringContaining("after reviewed upload") });
      expect(storage.putPdf).not.toHaveBeenCalled();
      for (const data of updates()) expect(data).not.toHaveProperty("reviewApprovedAt");
    });

    it("not released: re-runs pre-flight and keeps the checked bytes as the current PDF, no warning", async () => {
      given();
      const result = await editYear();
      expect(result).toMatchObject({ ok: true });
      expect(result).not.toHaveProperty("releaseWarning", expect.anything());
      const key = (storage.putPdf.mock.calls[0] as unknown[])[0] as string;
      expect(key).toMatch(/^filing_1_unsigned_\d+\.pdf$/);
      expect(db.update).toHaveBeenCalledWith(expect.objectContaining({
        where: { id: "filing_1", generatedPdfKey: "filing_1_unsigned_100.pdf", reviewApprovedAt: null },
        data: expect.objectContaining({ generatedPdfKey: key, preflightPdfKey: key, preflightStatus: "passed" }),
      }));
    });
  });

  describe("pre-flight must have checked the bytes being released (Codex P1)", () => {
    const late = {
      taxYears: [2024],
      generatedPdfKey: "filing_1_unsigned_100.pdf",
      preflightPdfKey: "filing_1_unsigned_100.pdf",
      preflightStatus: "failed",
      preflightFailures: [{ id: "A32", message: "RCS narrative not written for tax year 2024." }],
      yearData: [{ taxYear: 2024, rcsAdminNarrative: null }],
    };

    it("staff add the narrative: the re-run stores new bytes and points generatedPdfKey at them", async () => {
      given(late);
      db.yearFindUnique.mockResolvedValue({ id: "y2024", rcsAdminNarrative: null });
      await runFilingAction(
        "filing_1",
        "updateYearField",
        { taxYear: 2024, field: "rcsAdminNarrative", value: "I formed the LLC and did not know.", reason: "narrative" },
        { adminId: "admin_1" },
      );
      const key = (storage.putPdf.mock.calls[0] as unknown[])[0] as string;
      expect(key).not.toBe("filing_1_unsigned_100.pdf");
      expect(db.update).toHaveBeenCalledWith(expect.objectContaining({
        data: expect.objectContaining({ generatedPdfKey: key, preflightPdfKey: key, preflightStatus: "passed" }),
      }));
    });

    it("refuses to release the stale PDF that pre-flight did not pass on", async () => {
      // The stored pre-flight passed (on newer bytes) but the current key is the old PDF.
      given({
        ...late,
        preflightStatus: "passed",
        preflightFailures: [],
        preflightPdfKey: "filing_1_unsigned_200.pdf",
        yearData: [{ taxYear: 2024, rcsAdminNarrative: "I formed the LLC and did not know." }],
      });
      await expect(approve()).rejects.toMatchObject({ status: 409, code: "preflight_other_pdf" });
      expect(db.updateMany).not.toHaveBeenCalled();
    });

    it("releases the regenerated PDF that pre-flight passed on", async () => {
      given({
        ...late,
        generatedPdfKey: "filing_1_unsigned_200.pdf",
        preflightPdfKey: "filing_1_unsigned_200.pdf",
        preflightStatus: "passed",
        preflightFailures: [],
        yearData: [{ taxYear: 2024, rcsAdminNarrative: "I formed the LLC and did not know." }],
      });
      await expect(approve({ expectedPdfKey: "filing_1_unsigned_200.pdf" })).resolves.toMatchObject({ ok: true });
      expect(db.updateMany).toHaveBeenCalledWith(expect.objectContaining({
        data: expect.objectContaining({ reviewApprovedPdfKey: "filing_1_unsigned_200.pdf" }),
      }));
    });
  });
});
