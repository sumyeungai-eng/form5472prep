import { beforeEach, describe, expect, it, vi } from "vitest";
import { hasInheritedSsn, normalizeLlcName, prefillDraftFromExtraPayment, type ExtraPaymentPayload } from "./prefillDraft";

const db = vi.hoisted(() => ({
  filing: { findUnique: vi.fn(), findMany: vi.fn(), create: vi.fn() },
  user: { findUnique: vi.fn() },
  filingChangeLog: { create: vi.fn() },
  outboxTask: { updateMany: vi.fn() },
  $transaction: vi.fn(),
}));
vi.mock("@/lib/prisma", () => ({ prisma: db }));

const payload = {
  paymentRef: "pi_extra", sessionId: "cs_extra", customerEmail: "buyer@example.com",
  llcName: "acme llc", taxYear: 2025, amountCents: 9900, livemode: true,
};
const now = new Date("2026-12-17T12:00:00Z");
const leasedTask = {
  id: "task1", kind: "extra_payment.prefill_draft", dedupeKey: "cs_extra:extra_payment.prefill_draft",
  paymentRef: "pi_extra", filingId: null, applicationType: null, applicationId: null,
  status: "LEASED" as const, leaseToken: "lease-1", leaseExpiresAt: new Date(now.getTime() + 60_000),
  attempts: 1, runAfter: now, createdAt: now, updatedAt: now, lastErrorCode: null, result: null, payload: {},
};
const prefill = (input: ExtraPaymentPayload) => prefillDraftFromExtraPayment(input, leasedTask, () => now);
const source = {
  id: "paid1", userId: "u1", partnerId: null, status: "PAID", tier: "express", faxService: false,
  llcName: "Acme, L.L.C.", llcEin: "12-3456789", ownerName: "Owner",
  ownerSsnCiphertext: "encrypted", ownerSsnLast4: "6789",
  ownerSsnSubmittedAt: new Date("2025-01-01"), ownerSsnSubmittedBy: "client",
  stripePaymentId: "pi_old", taxYears: [2024], generatedPdfKey: "private.pdf", isFinalReturn: true,
};

beforeEach(() => {
  vi.resetAllMocks();
  db.$transaction.mockImplementation((work) => work(db));
  db.filing.findUnique.mockResolvedValue(null);
  db.outboxTask.updateMany.mockResolvedValue({ count: 1 });
  db.user.findUnique.mockResolvedValue({ id: "u1" });
  db.filing.findMany.mockImplementation(async ({ where }) => where.OR ? [] : [source, { ...source, id: "older" }]);
  db.filing.create.mockResolvedValue({ id: "new" });
});

describe("prepaid draft matching", () => {
  it.each(["Acme, L.L.C.", "acme llc", "  ACME l l c ", "Acme Limited Liability Company"])("normalizes %s", (name) => {
    expect(normalizeLlcName(name)).toBe("acme");
  });
  it("normalizes ampersands and collapses whitespace", () => {
    expect(normalizeLlcName("A & B LLC")).toBe("a and b");
  });
  it("copies identity from the most recent return, including encrypted SSN and masked log", async () => {
    await expect(prefill({ ...payload, customerEmail: " Buyer@Example.com " }))
      .resolves.toEqual({ outcome: "created", filingId: "new" });
    expect(db.user.findUnique).toHaveBeenCalledWith({ where: { email: payload.customerEmail }, select: { id: true } });
    expect(db.filing.findMany).toHaveBeenCalledWith({
      where: { userId: "u1", status: { notIn: ["DRAFT", "FAILED"] }, supersededAt: null },
      orderBy: [{ paidAt: { sort: "desc", nulls: "last" } }, { createdAt: "desc" }, { id: "desc" }],
    });
    const data = db.filing.create.mock.calls[0][0].data;
    expect(data).toMatchObject({
      userId: "u1", status: "DRAFT", tier: "standard", faxService: true, llcName: source.llcName,
      llcEin: source.llcEin, ownerName: source.ownerName, ownerSsnCiphertext: "encrypted",
      ownerSsnLast4: "6789", taxYears: [2025], funnelSource: "extra_payment", prepaidPaymentRef: "pi_extra",
      prepaidAmountCents: 9900, prepaidTaxYear: 2025, prepaidLivemode: true, prepaidAt: expect.any(Date), prepaidSourceFilingId: "paid1",
    });
    for (const field of ["partnerId", "stripePaymentId", "generatedPdfKey", "isFinalReturn", "linkedToFilingId"]) {
      expect(data).not.toHaveProperty(field);
    }
    const logs = db.filingChangeLog.create.mock.calls.map(([args]) => args.data);
    expect(logs).toContainEqual(expect.objectContaining({
      source: "system", field: "ownerSsn", afterJson: { ssn: "•••-••-6789", copiedFrom: "paid1" },
      reason: "Pre-filled from paid1 after $99 extra-year payment",
    }));
    expect(JSON.stringify(logs)).not.toContain("encrypted");
  });
  it.each([2026, 2025])("marks the payment log of a %i draft with the year that was not open", async (taxYear) => {
    await prefill({ ...payload, taxYear });
    const log = db.filingChangeLog.create.mock.calls.map(([{ data }]) => data).find(({ field }) => field === "prepaidPaymentRef");
    expect(log.reason).toMatch(/^Pre-filled from paid1 .*\(2026 Form 1120 not out when paid\)$/);
  });
  it("returns an existing draft even after it has progressed", async () => {
    db.filing.findUnique.mockResolvedValue({ id: "new" });
    await expect(prefill(payload)).resolves.toEqual({ outcome: "exists", filingId: "new" });
    expect(db.filing.create).not.toHaveBeenCalled();
  });
  it("handles a concurrent unique-index violation", async () => {
    db.filing.create.mockRejectedValue({ code: "P2002" });
    db.filing.findUnique.mockResolvedValueOnce(null).mockResolvedValueOnce({ id: "new" });
    await expect(prefill(payload)).resolves.toEqual({ outcome: "exists", filingId: "new" });
  });
  it("handles missing checkout email", async () => {
    await expect(prefill({ ...payload, customerEmail: null })).resolves.toEqual({ outcome: "no_email" });
    expect(db.user.findUnique).not.toHaveBeenCalled();
  });
  it("handles no account", async () => {
    db.user.findUnique.mockResolvedValue(null);
    await expect(prefill(payload)).resolves.toEqual({ outcome: "no_account" });
    expect(db.filing.create).not.toHaveBeenCalled();
  });
  it.each([
    ["no_llc_match", [{ ...source, llcName: "Other LLC" }]],
    ["multiple_llcs", [source, { ...source, llcEin: "98-7654321" }]],
    ["partner_order", [{ ...source, partnerId: "p1" }]],
  ])("handles %s without creating a filing", async (outcome, candidates) => {
    db.filing.findMany.mockResolvedValueOnce(candidates);
    await expect(prefill(payload)).resolves.toEqual({ outcome });
    expect(db.filing.create).not.toHaveBeenCalled();
  });
  it("groups EINs with different punctuation as the same LLC", async () => {
    db.filing.findMany.mockResolvedValueOnce([source, { ...source, llcEin: "123456789" }]);
    await expect(prefill(payload)).resolves.toMatchObject({ outcome: "created" });
  });

  it("does not create another return for an already filed year of the matched LLC", async () => {
    db.filing.findMany.mockResolvedValueOnce([source, { ...source, id: "older", taxYears: [2025] }])
      .mockResolvedValueOnce([{ llcName: "Acme Former Name LLC", llcEin: "123456789" }]);
    await expect(prefill(payload)).resolves.toEqual({ outcome: "year_already_filed" });
    expect(db.filing.findMany).toHaveBeenLastCalledWith(expect.objectContaining({
      where: expect.objectContaining({ userId: "u1", OR: expect.arrayContaining([
        expect.objectContaining({ supersededAt: null, taxYears: { has: 2025 } }),
      ]) }),
    }));
    expect(db.filing.create).not.toHaveBeenCalled();
  });

  it("reports an already filed year for a matched partner LLC without creating a draft", async () => {
    db.filing.findMany.mockResolvedValueOnce([{ ...source, partnerId: "p1", taxYears: [2025] }])
      .mockResolvedValueOnce([{ id: source.id, llcName: source.llcName, llcEin: source.llcEin }]);
    await expect(prefill(payload)).resolves.toEqual({ outcome: "year_already_filed" });
    expect(db.filing.create).not.toHaveBeenCalled();
  });

  it("creates a draft when the requested paid year belongs to another LLC", async () => {
    db.filing.findMany.mockResolvedValueOnce([source])
      .mockResolvedValueOnce([{ id: "another", llcName: "Other LLC", llcEin: "98-7654321" }]);
    await expect(prefill(payload)).resolves.toMatchObject({ outcome: "created" });
  });

  it("recognizes the same payment if its draft was submitted during matching", async () => {
    db.filing.findMany.mockResolvedValueOnce([source])
      .mockResolvedValueOnce([{ id: "raced", llcName: source.llcName, llcEin: source.llcEin, prepaidPaymentRef: payload.paymentRef }]);
    await expect(prefill(payload)).resolves.toEqual({ outcome: "exists", filingId: "raced" });
    expect(db.filing.create).not.toHaveBeenCalled();
  });

  it("groups matching filings without EINs by normalized name", async () => {
    db.filing.findMany.mockResolvedValueOnce([{ ...source, llcEin: null }, { ...source, id: "older", llcEin: null }]);
    await expect(prefill(payload)).resolves.toMatchObject({ outcome: "created" });
  });

  it("treats a different payment covering the same year's unsubmitted draft as already filed", async () => {
    db.filing.findMany.mockResolvedValueOnce([source]).mockResolvedValueOnce([{
      id: "other_draft", status: "DRAFT", stripePaymentId: null, llcName: null, llcEin: null, prepaidPaymentRef: "pi_other",
      prepaidSourceFilingId: source.id,
    }]);
    await expect(prefill(payload)).resolves.toEqual({ outcome: "year_already_filed" });
    expect(db.filing.findMany).toHaveBeenLastCalledWith(expect.objectContaining({
      where: expect.objectContaining({ OR: expect.arrayContaining([
        { status: "DRAFT", stripePaymentId: null, prepaidPaymentRef: { not: null }, prepaidTaxYear: 2025 },
      ]) }),
    }));
    expect(db.$transaction).toHaveBeenCalledWith(expect.any(Function), expect.objectContaining({ isolationLevel: "Serializable" }));
    expect(db.filing.create).not.toHaveBeenCalled();
  });

  it.each(["revoked", "no_account"])("an expired worker cannot create after another worker completed the task as %s", async (outcome) => {
    const resumedAt = new Date(now.getTime() + 120_000);
    const completedTask = { ...leasedTask, status: "DONE", leaseToken: null, leaseExpiresAt: null, result: { outcome } };
    db.outboxTask.updateMany.mockImplementation(async ({ where }) => ({
      count: completedTask.status === where.status && completedTask.leaseToken === where.leaseToken ? 1 : 0,
    }));
    await expect(prefillDraftFromExtraPayment(payload, leasedTask, () => resumedAt)).rejects.toMatchObject({ code: "lease_expired" });
    expect(db.outboxTask.updateMany).toHaveBeenCalledWith({
      where: { id: leasedTask.id, status: "LEASED", leaseToken: leasedTask.leaseToken, leaseExpiresAt: { gt: resumedAt } },
      data: { updatedAt: resumedAt },
    });
    expect(db.user.findUnique).not.toHaveBeenCalled();
    expect(db.filing.create).not.toHaveBeenCalled();
  });
});

describe("inherited SSN cutoff", () => {
  const filing = { prepaidSourceFilingId: "source", prepaidAt: now, ownerSsnCiphertext: "encrypted", ownerSsnSubmittedAt: now, ownerSsnConfirmedAt: null };
  it.each([
    [{ prepaidAt: null }, true],
    [{ ownerSsnSubmittedAt: null }, true],
    [{ ownerSsnSubmittedAt: now }, true],
    [{ ownerSsnSubmittedAt: new Date(now.getTime() + 1) }, false],
    [{ ownerSsnConfirmedAt: now }, false],
    [{ prepaidSourceFilingId: null }, false],
    [{ ownerSsnCiphertext: null }, false],
  ] as const)("classifies %j as inherited = %s", (changes, inherited) => {
    expect(hasInheritedSsn({ ...filing, ...changes })).toBe(inherited);
  });
});
