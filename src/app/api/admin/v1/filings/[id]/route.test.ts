import { describe, expect, it, vi } from "vitest";

// Admin v1 (iOS) filing detail: the owner's SSN is only ever masked here
// (SSN capture spec S3). The ciphertext is never selected, so even a mocked
// row that carries it cannot reach the response.

const db = vi.hoisted(() => ({
  findUnique: vi.fn(async (args: { select: Record<string, unknown> }) => {
    const row: Record<string, unknown> = {
      id: "filing_1",
      status: "PDF_GENERATED",
      tier: "single_year",
      amountPaid: 14900,
      llcDateIncorporated: null,
      llcState: "DE",
      llcFormationState: "WY",
      ownerItin: null,
      ownerSsnCiphertext: "v1:aaaa:bbbb:cccc",
      ownerSsnLast4: "6789",
      ownerSsnSubmittedAt: new Date("2026-10-15T12:00:00.000Z"),
      ownerSsnSubmittedBy: "client",
      ownerSsnRequestedAt: null,
      taxYears: [2025],
      generatedPdfKey: "filing_1_unsigned_100.pdf",
      faxConfirmationKey: "filing_1_fax_receipt.pdf",
      faxedAt: null,
      signedAt: null,
      validationCheckedAt: null,
      createdAt: new Date("2026-10-01T00:00:00.000Z"),
      updatedAt: new Date("2026-10-15T00:00:00.000Z"),
      user: null,
      yearData: [],
    };
    // Honour the select like Prisma does.
    const out: Record<string, unknown> = {};
    for (const key of Object.keys(args.select)) out[key] = row[key] ?? null;
    out.yearData = [];
    return out;
  }),
}));

vi.mock("@/lib/admin/auth", () => ({
  getAdminPrincipal: vi.fn(async () => ({ adminId: "admin_1", email: "a@x.test", via: "bearer" })),
}));
vi.mock("@/lib/prisma", () => ({
  prisma: {
    filing: { findUnique: db.findUnique },
    message: { findMany: vi.fn(async () => []) },
    filingChangeLog: { findMany: vi.fn(async () => []) },
  },
}));

import { GET } from "./route";

describe("GET /api/admin/v1/filings/[id] — SSN is masked only", () => {
  it("never selects the ciphertext and returns the masked number + timestamps", async () => {
    const res = await GET(new Request("http://localhost/api/admin/v1/filings/filing_1"), { params: { id: "filing_1" } });
    expect(res.status).toBe(200);
    const select = db.findUnique.mock.calls[0][0].select;
    expect(select).not.toHaveProperty("ownerSsnCiphertext");
    expect(select).not.toHaveProperty("ownerSsnSubmittedBy");
    const json = await res.json();
    expect(json.data.filing).toMatchObject({
      ownerSsnMasked: "•••-••-6789",
      ownerSsnSubmittedAt: "2026-10-15T12:00:00.000Z",
      ownerSsnRequestedAt: null,
    });
    expect(JSON.stringify(json)).not.toContain("v1:aaaa");
    expect(JSON.stringify(json)).not.toContain("ownerSsnCiphertext");
  });
});

describe("GET /api/admin/v1/filings/[id] — state of formation (generator 2.4.0)", () => {
  it("selects llcFormationState and returns it next to the mailing state", async () => {
    db.findUnique.mockClear();
    const res = await GET(new Request("http://localhost/api/admin/v1/filings/filing_1"), { params: { id: "filing_1" } });
    expect(db.findUnique.mock.calls[0][0].select).toHaveProperty("llcFormationState", true);
    expect((await res.json()).data.filing).toMatchObject({ llcState: "DE", llcFormationState: "WY" });
  });
});

describe("GET /api/admin/v1/filings/[id] — release gate", () => {
  it("returns the current reviewable key so approveForSignature can send it back as expectedPdfKey", async () => {
    const res = await GET(new Request("http://localhost/api/admin/v1/filings/filing_1"), { params: { id: "filing_1" } });
    const json = await res.json();
    expect(json.data.filing).toMatchObject({ hasGeneratedPdf: true, generatedPdfKey: "filing_1_unsigned_100.pdf" });
  });
});

describe("GET /api/admin/v1/filings/[id] — additive keys (v1 server task S5)", () => {
  const base = {
    id: "filing_2", status: "PDF_GENERATED", tier: "single_year", amountPaid: 14900,
    llcDateIncorporated: null, taxYears: [2025], createdAt: new Date("2026-10-01T00:00:00.000Z"),
    updatedAt: new Date("2026-10-15T00:00:00.000Z"), user: null, yearData: [],
  };
  const respond = (extra: Record<string, unknown>) =>
    db.findUnique.mockImplementationOnce(async (args: { select: Record<string, unknown> }) => {
      const row: Record<string, unknown> = { ...base, ...extra };
      const out: Record<string, unknown> = {};
      for (const key of Object.keys(args.select)) out[key] = row[key] ?? null;
      out.yearData = [];
      return out;
    });
  const load = async () =>
    (await (await GET(new Request("http://localhost/api/admin/v1/filings/filing_2"), { params: { id: "filing_2" } })).json()).data.filing;

  it("reports release/review state, pdfAccess app, and the persisted pre-flight", async () => {
    respond({
      reviewApprovedAt: new Date("2026-11-01T10:00:00.000Z"),
      inReview: true,
      ownerSsnLast4: null,
      preflightStatus: "failed",
      preflightCheckedAt: new Date("2026-11-01T09:00:00.000Z"),
      preflightOverrideAt: new Date("2026-11-01T09:30:00.000Z"),
      preflightOverrideReason: "checked by hand",
      preflightFailures: [{ id: "A38", message: "Part V amount missing" }, "junk", { id: "A1" }],
      preflightWarnings: [{ id: "W46", message: "No state of formation" }],
    });
    const filing = await load();
    expect(filing).toMatchObject({
      reviewApprovedAt: "2026-11-01T10:00:00.000Z",
      inReview: true,
      released: true,
      pdfAccess: "app",
      preflight: {
        status: "failed",
        checkedAt: "2026-11-01T09:00:00.000Z",
        overriddenAt: "2026-11-01T09:30:00.000Z",
        overrideReason: "checked by hand",
        failures: [
          { code: "A38", severity: "failure", message: "Part V amount missing" },
          { code: "W46", severity: "warning", message: "No state of formation" },
        ],
      },
    });
  });

  it("pdfAccess is web_only exactly when an owner SSN is on file (same predicate as the pdf route)", async () => {
    respond({ ownerSsnLast4: "6789", reviewApprovedAt: null, inReview: false });
    const filing = await load();
    expect(filing).toMatchObject({ pdfAccess: "web_only", released: false, inReview: false, reviewApprovedAt: null, preflight: null });
  });

  it("never 500s on bad stored pre-flight JSON", async () => {
    respond({ preflightStatus: "passed", preflightCheckedAt: new Date("2026-11-01T09:00:00.000Z"), preflightFailures: "{not json", preflightWarnings: { a: 1 } });
    const res = await GET(new Request("http://localhost/api/admin/v1/filings/filing_2"), { params: { id: "filing_2" } });
    expect(res.status).toBe(200);
    expect((await res.json()).data.filing.preflight).toEqual({
      status: "passed", checkedAt: "2026-11-01T09:00:00.000Z", overriddenAt: null, overrideReason: null, failures: [],
    });
  });
});

describe("GET /api/admin/v1/filings/[id] — fax receipt", () => {
  it("reports hasFaxReceipt from faxConfirmationKey without exposing the key", async () => {
    const res = await GET(new Request("http://localhost/api/admin/v1/filings/filing_1"), { params: { id: "filing_1" } });
    const json = await res.json();
    expect(json.data.filing.hasFaxReceipt).toBe(true);
    expect(JSON.stringify(json)).not.toContain("fax_receipt.pdf");
  });
});
