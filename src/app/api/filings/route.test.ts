import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const session = vi.hoisted(() => ({
  getOrCreateSessionId: vi.fn(),
  getCurrentUser: vi.fn(),
}));

const db = vi.hoisted(() => ({
  findFirst: vi.fn(),
  updateMany: vi.fn(),
}));

const draft = vi.hoisted(() => ({
  findLatestPaidOwnerReferenceId: vi.fn(),
  findOrCreateDraftFiling: vi.fn(),
  ownerNamesMatchForReferenceId: vi.fn((a: string | null | undefined, b: string | null | undefined) =>
    (a ?? "").trim().replace(/\s+/g, " ").toLowerCase() ===
    (b ?? "").trim().replace(/\s+/g, " ").toLowerCase(),
  ),
}));

vi.mock("next/headers", () => ({
  cookies: () => ({ get: vi.fn(() => undefined) }),
}));
vi.mock("@/lib/session", () => session);
vi.mock("@/lib/prisma", () => ({
  prisma: {
    filing: { findFirst: db.findFirst, updateMany: db.updateMany },
  },
}));
vi.mock("@/lib/findOrCreateDraft", () => draft);
vi.mock("@/lib/attribution", () => ({
  ATTR_COOKIE: "attr",
  parseAttributionCookie: vi.fn(() => null),
}));

import { POST } from "./route";
import { totalPriceCents } from "@/lib/pricing";

describe("POST /api/filings", () => {
  const ownedDraft = {
    id: "filing_1",
    status: "DRAFT",
    prepaidPaymentRef: null,
    taxYears: { isEmpty: true },
    partnerId: null,
    AND: [
      { OR: [{ inviteExpiresAt: null }, { inviteExpiresAt: { lte: expect.any(Date) } }] },
      {
        OR: [
          { userId: "user_1", OR: [{ sessionId: null }, { sessionId: "session_1" }] },
          { sessionId: "session_1", OR: [{ userId: null }, { userId: "user_1" }] },
        ],
      },
    ],
  };

  beforeEach(() => {
    session.getOrCreateSessionId.mockReset().mockReturnValue("session_1");
    session.getCurrentUser.mockReset().mockResolvedValue({ id: "user_1" });
    db.findFirst.mockReset();
    db.updateMany.mockReset().mockResolvedValue({ count: 1 });
    draft.findLatestPaidOwnerReferenceId.mockReset();
    draft.findOrCreateDraftFiling.mockReset().mockResolvedValue({
      filing: { id: "filing_1", marketingConsent: false },
      reused: false,
    });
    draft.ownerNamesMatchForReferenceId.mockClear();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  function start(body: Record<string, unknown>) {
    return POST(new Request("https://example.test/api/filings", {
      method: "POST",
      body: JSON.stringify(body),
    }));
  }

  function reuseDraft(funnelSource: string | null) {
    draft.findOrCreateDraftFiling.mockResolvedValue({
      filing: { id: "filing_1", tier: "standard", funnelSource, marketingConsent: false, llcName: null },
      reused: true,
    });
  }

  it("updates the tier on reuse while keeping the original funnel source", async () => {
    reuseDraft("original-page");

    const res = await start({ tier: "express", funnelSource: "other-page" });

    expect(await res.json()).toMatchObject({ id: "filing_1", reused: true });
    expect(db.updateMany).toHaveBeenCalledExactlyOnceWith({
      where: { AND: [ownedDraft, {}] },
      data: { tier: "express", amountPaid: totalPriceCents("express", 0) },
    });
  });

  it.each([null, ""])("fills an empty funnel source (%j) with a guarded write", async (funnelSource) => {
    reuseDraft(funnelSource);

    const res = await start({ funnelSource: "First-Page" });

    expect(res.status).toBe(200);
    expect(db.updateMany).toHaveBeenCalledExactlyOnceWith({
      where: { AND: [ownedDraft, { OR: [{ funnelSource: null }, { funnelSource: "" }] }] },
      data: { funnelSource: "first-page" },
    });
  });

  it("ignores invalid tier and source values", async () => {
    reuseDraft(null);

    const res = await start({ tier: "premium", funnelSource: "bad/source" });

    expect(res.status).toBe(200);
    expect(db.updateMany).not.toHaveBeenCalled();
    expect(draft.findOrCreateDraftFiling).toHaveBeenCalledWith(expect.objectContaining({
      tier: undefined, funnelSource: null,
    }));
  });

  it("guards every optional write by ownership and returns the reused draft even if they fail", async () => {
    reuseDraft(null);
    db.findFirst.mockResolvedValue({ llcName: "Returning LLC" });
    db.updateMany.mockRejectedValue(new Error("Could not update draft"));
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});

    const res = await start({ tier: "express", funnelSource: "first-page", marketingConsent: true });

    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ id: "filing_1", reused: true });
    expect(db.updateMany).toHaveBeenCalledTimes(4);
    for (const [write] of db.updateMany.mock.calls) {
      expect(write.where).toEqual({ AND: [ownedDraft, expect.any(Object)] });
    }
    expect(db.updateMany).toHaveBeenCalledWith({
      where: { AND: [ownedDraft, { llcName: null }] },
      data: { llcName: "Returning LLC" },
    });
    expect(db.updateMany).toHaveBeenCalledWith({
      where: { AND: [ownedDraft, {}] },
      data: { marketingConsent: true },
    });
    expect(warn).toHaveBeenCalledTimes(4);
  });

  it("scopes anonymous draft writes to the browser session and excludes partner and invited drafts", async () => {
    session.getCurrentUser.mockResolvedValue(null);
    reuseDraft(null);

    const res = await start({ tier: "express" });

    expect(res.status).toBe(200);
    expect(db.updateMany).toHaveBeenCalledExactlyOnceWith({
      where: {
        AND: [{
          ...ownedDraft,
          AND: [ownedDraft.AND[0], { sessionId: "session_1" }],
        }, {}],
      },
      data: { tier: "express", amountPaid: totalPriceCents("express", 0) },
    });
  });

  it("does not prefill owner identity when a requested owner name differs from the previous paid filing", async () => {
    db.findFirst.mockResolvedValue({
      llcName: "Reusable LLC",
      llcEin: "12-3456789",
      llcAddress: "100 Main St",
      llcCity: "Dover",
      llcState: "DE",
      llcZip: "19901",
      llcCountry: "USA",
      llcDateIncorporated: new Date("2025-01-01T00:00:00.000Z"),
      llcBusinessActivity: "Consulting",
      llcBusinessCode: "541600",
      ownerName: "Person A",
      ownerAddress: "Private owner address",
      ownerAddressStreet: "1 Private Road",
      ownerAddressCity: "Hong Kong",
      ownerAddressState: "HK",
      ownerAddressPostal: "12345",
      ownerAddressCountry: "Hong Kong",
      ownerCountryCitizenship: "Hong Kong",
      ownerCountryTaxResidence: "Hong Kong",
      ownerCountryBusiness: "Hong Kong",
      ownerFtin: "HK-A",
      ownerItin: "900-00-0000",
    });

    const res = await POST(new Request("https://example.test/api/filings", {
      method: "POST",
      body: JSON.stringify({ ownerName: "Person B" }),
    }));

    expect(res.status).toBe(200);
    expect(draft.findLatestPaidOwnerReferenceId).not.toHaveBeenCalled();
    const prefill = draft.findOrCreateDraftFiling.mock.calls[0][0].prefill;
    expect(prefill).toMatchObject({
      llcName: "Reusable LLC",
      llcEin: "12-3456789",
      ownerName: "Person B",
    });
    expect(prefill).not.toHaveProperty("ownerFtin");
    expect(prefill).not.toHaveProperty("ownerItin");
    expect(prefill).not.toHaveProperty("ownerAddress");
    expect(prefill).not.toHaveProperty("ownerAddressStreet");
    expect(prefill).not.toHaveProperty("ownerAddressPostal");
    expect(prefill).not.toHaveProperty("ownerCountryCitizenship");
    expect(prefill).not.toHaveProperty("ownerCountryTaxResidence");
    expect(prefill).not.toHaveProperty("ownerCountryBusiness");
    expect(prefill).not.toHaveProperty("ownerReferenceId");
  });
});
