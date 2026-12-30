import { beforeEach, describe, expect, it, vi } from "vitest";

// Mirrors the Prisma-mocking pattern used in src/lib/supersedeDrafts.test.ts.
const db = vi.hoisted(() => ({
  filingFindUnique: vi.fn(),
  filingFindFirst: vi.fn(),
  filingUpdateMany: vi.fn(),
  userUpsert: vi.fn(),
}));

vi.mock("@/lib/prisma", () => ({
  prisma: {
    user: { upsert: db.userUpsert },
    filing: {
      findUnique: db.filingFindUnique,
      findFirst: db.filingFindFirst,
      updateMany: db.filingUpdateMany,
    },
  },
}));

// partnerOwnsFiling's only partner-identity dependency is getCurrentPartner
// (which itself wraps cookies() + a separate Prisma model). Mocking that
// module boundary — rather than re-deriving cookies/HMAC verification here —
// keeps this test focused on partnerOwnsFiling's own ownership comparison.
const partnerAuth = vi.hoisted(() => ({
  getCurrentPartner: vi.fn(),
}));

vi.mock("@/lib/partner/auth", () => ({
  getCurrentPartner: partnerAuth.getCurrentPartner,
}));

vi.mock("next/headers", () => ({ cookies: () => ({ get: (name: string) => name === "fs_session" ? { value: "session1" } : undefined }) }));
import { bindFilingToEmail, partnerOwnsFiling } from "./session";

describe("partnerOwnsFiling", () => {
  beforeEach(() => {
    db.filingFindUnique.mockReset();
    partnerAuth.getCurrentPartner.mockReset();
  });

  it("returns the partner when the filing's partnerId matches the signed-in partner", async () => {
    partnerAuth.getCurrentPartner.mockResolvedValue({
      id: "partner_1",
      name: "Acme Advisors",
      company: "Acme LLC",
      active: true,
    });
    db.filingFindUnique.mockResolvedValue({ partnerId: "partner_1" });

    await expect(partnerOwnsFiling("filing_1")).resolves.toEqual({
      id: "partner_1",
      name: "Acme Advisors",
      company: "Acme LLC",
    });
  });

  it("returns null when the filing belongs to a different partner", async () => {
    partnerAuth.getCurrentPartner.mockResolvedValue({
      id: "partner_1",
      name: "Acme Advisors",
      company: null,
      active: true,
    });
    db.filingFindUnique.mockResolvedValue({ partnerId: "partner_2" });

    await expect(partnerOwnsFiling("filing_1")).resolves.toBeNull();
  });

  it("returns null when there is no signed-in partner (no partner cookie) and does not throw", async () => {
    partnerAuth.getCurrentPartner.mockResolvedValue(null);

    await expect(partnerOwnsFiling("filing_1")).resolves.toBeNull();
    // Ownership can't be true without a partner identity — never worth a
    // filing lookup once getCurrentPartner has already said "no partner".
    expect(db.filingFindUnique).not.toHaveBeenCalled();
  });

  it("returns null when the filing itself doesn't exist", async () => {
    partnerAuth.getCurrentPartner.mockResolvedValue({
      id: "partner_1",
      name: "Acme Advisors",
      company: null,
      active: true,
    });
    db.filingFindUnique.mockResolvedValue(null);

    await expect(partnerOwnsFiling("missing_filing")).resolves.toBeNull();
  });
});

describe("toClientFiling", () => {
  it("drops the session credential and staff-only identity fields", async () => {
    const { toClientFiling, STAFF_ONLY_FILING_FIELDS } = await import("./session");
    const out = toClientFiling({
      id: "f1",
      sessionId: "s",
      llcName: "Synthetic Test LLC",
      clientReturnUrl: "https://partner.example.test/intake",
      reviewedBy: "a@gmail.com",
      reviewApprovedBy: "a@gmail.com",
      preflightOverrideBy: "a@gmail.com",
      preflightOverrideReason: "internal",
      ownerSsnConfirmedAt: new Date("2026-10-07T00:00:00Z"),
      ownerSsnConfirmedBy: "a@gmail.com",
      reviewApprovedAt: "2026-10-07T00:00:00Z",
    });
    expect(out).toEqual({
      id: "f1",
      llcName: "Synthetic Test LLC",
      clientReturnUrl: "https://partner.example.test/intake",
      reviewApprovedAt: "2026-10-07T00:00:00Z",
    });
    expect(STAFF_ONLY_FILING_FIELDS).toContain("reviewApprovedBy");
  });

  it("drops the generator 2.3.0 staff-only filing and year-row fields (admin RCS narrative never reaches a customer)", async () => {
    const { toClientFiling, STAFF_ONLY_YEAR_FIELDS } = await import("./session");
    const out = toClientFiling({
      id: "f1",
      sessionId: "s",
      paidPreparerMode: "house",
      irsMayDiscussWithPreparer: "yes",
      yearData: [
        {
          taxYear: 2024,
          rcsWhyMissed: "Customer's own words",
          rcsAdminNarrative: "Internal admin narrative",
          rcsLearnedOn: new Date("2026-03-01T00:00:00.000Z"),
          rcsSmallCorpParagraph: true,
          rcsWhyMissedRaw: "Customer's own\nwords",
          rcsVerbatimText: "Staff-edited verbatim",
          rcsVerbatimChosenBy: "staff@example.test",
          rcsVerbatimChosenAt: new Date("2026-11-01T00:00:00.000Z"),
        },
      ],
    });
    expect(out).toEqual({
      id: "f1",
      yearData: [{ taxYear: 2024, rcsWhyMissed: "Customer's own words", rcsWhyMissedRaw: "Customer's own\nwords" }],
    });
    expect(JSON.stringify(out)).not.toContain("Internal admin narrative");
    expect(JSON.stringify(out)).not.toContain("staff@example.test");
    expect(STAFF_ONLY_YEAR_FIELDS).toEqual([
      "rcsAdminNarrative",
      "rcsLearnedOn",
      "rcsSmallCorpParagraph",
      "rcsVerbatimText",
      "rcsVerbatimChosenBy",
      "rcsVerbatimChosenAt",
    ]);
  });

  it("release gate: preflightPdfKey never reaches a client, before or after release", async () => {
    const { toClientFiling } = await import("./session");
    for (const reviewApprovedAt of [null, new Date("2026-10-31T00:00:00Z")]) {
      const out = toClientFiling({
        id: "f1",
        sessionId: "s",
        reviewApprovedAt,
        generatedPdfKey: "f1_unsigned_2.pdf",
        reviewApprovedPdfKey: reviewApprovedAt ? "f1_unsigned_2.pdf" : null,
        preflightPdfKey: "f1_unsigned_2.pdf",
      });
      expect(out).not.toHaveProperty("preflightPdfKey");
      if (!reviewApprovedAt) expect(JSON.stringify(out)).not.toContain("f1_unsigned_2.pdf");
    }
  });

  it("release gate: nulls package keys until staff release, keeps them after", async () => {
    const { toClientFiling } = await import("./session");
    const before = toClientFiling({
      id: "f1",
      sessionId: "s",
      reviewApprovedAt: null,
      generatedPdfKey: "f1_unsigned_1.pdf",
      reviewApprovedPdfKey: null,
    });
    expect(before).toEqual({ id: "f1", reviewApprovedAt: null, generatedPdfKey: null, reviewApprovedPdfKey: null });
    const after = toClientFiling({
      id: "f1",
      sessionId: "s",
      reviewApprovedAt: new Date("2026-10-31T00:00:00Z"),
      generatedPdfKey: "f1_unsigned_1.pdf",
      reviewApprovedPdfKey: "f1_unsigned_1.pdf",
    });
    expect(after).toMatchObject({ generatedPdfKey: "f1_unsigned_1.pdf", reviewApprovedPdfKey: "f1_unsigned_1.pdf" });
  });

  it("release gate: nulls signedPdfKey until the package is released or faxed", async () => {
    const { toClientFiling } = await import("./session");
    const row = { id: "f1", sessionId: "s", signedPdfKey: "f1_signed.pdf", reviewApprovedAt: null, faxedAt: null as Date | null };
    expect(toClientFiling(row).signedPdfKey).toBeNull();
    expect(toClientFiling({ ...row, faxedAt: new Date("2026-10-31T00:00:00Z") }).signedPdfKey).toBe("f1_signed.pdf");
  });

  it("drops pre-flight findings, which quote the admin narrative and customer text", async () => {
    const { toClientFiling } = await import("./session");
    const out = toClientFiling({
      id: "f1",
      sessionId: "s",
      preflightStatus: "failed",
      preflightFailures: [{ id: "A26", message: 'Tax year 2024 → RCS narrative (admin): "Internal admin narrative"' }],
      preflightWarnings: [{ id: "W26b", message: "customer text" }],
    });
    expect(out).toEqual({ id: "f1", preflightStatus: "failed" });
    expect(JSON.stringify(out)).not.toContain("Internal admin narrative");
  });
});

describe("prepaid account binding (bind-email and save-for-later)", () => {
  it.each(["pi_extra", null])("keeps the original recipient for prepaid ref %s (including revoked)", async (prepaidPaymentRef) => {
    partnerAuth.getCurrentPartner.mockResolvedValue(null);
    const user = { id: "u1", email: "original@example.test" };
    db.filingFindFirst.mockResolvedValueOnce({ prepaidPaymentRef, prepaidSourceFilingId: "source1", user });
    await expect(bindFilingToEmail("f1", "other@example.test")).resolves.toEqual(user);
    expect(db.filingFindFirst).toHaveBeenCalledWith({
      where: { id: "f1", OR: [{ sessionId: "session1" }], AND: [{ OR: [
        { prepaidPaymentRef: { not: null } }, { prepaidSourceFilingId: { not: null } },
      ] }] },
      include: { user: true },
    });
    expect(db.userUpsert).not.toHaveBeenCalled();
    expect(db.filingUpdateMany).not.toHaveBeenCalled();
  });
  it("fences a normal email binding against a concurrently established prepayment", async () => {
    db.filingFindFirst.mockResolvedValueOnce(null);
    db.userUpsert.mockResolvedValueOnce({ id: "other" });
    db.filingUpdateMany.mockResolvedValueOnce({ count: 0 });
    await expect(bindFilingToEmail("f1", "other@example.test")).rejects.toThrow("caller no longer holds filing");
    expect(db.filingUpdateMany).toHaveBeenCalledWith({
      where: { id: "f1", OR: [{ sessionId: "session1" }], prepaidPaymentRef: null, prepaidSourceFilingId: null, chargingAt: null },
      data: { userId: "other" },
    });
  });
});
