import { describe, expect, it, vi } from "vitest";

// The v1 (iOS) API never serves a package that prints the owner's SSN
// (SSN capture spec S3); other packages are served as before.

const db = vi.hoisted(() => ({ row: null as null | Record<string, unknown> }));
const storage = vi.hoisted(() => ({ getPdf: vi.fn(async () => new Uint8Array([37, 80, 68, 70])) }));

vi.mock("@/lib/admin/auth", () => ({
  getAdminPrincipal: vi.fn(async () => ({ adminId: "admin_1", email: "a@x.test", via: "bearer" })),
}));
vi.mock("@/lib/prisma", () => ({ prisma: { filing: { findUnique: vi.fn(async () => db.row) } } }));
vi.mock("@/lib/storage", () => ({ getPdf: storage.getPdf }));

import { GET } from "./route";

const get = () => GET(new Request("http://localhost/api/admin/v1/filings/filing_1/pdf?kind=generated"), { params: { id: "filing_1" } });

describe("GET /api/admin/v1/filings/[id]/pdf", () => {
  it("refuses a package for an owner with an SSN on file", async () => {
    db.row = { generatedPdfKey: "k.pdf", signedPdfKey: null, faxedPdfKey: null, ownerSsnLast4: "6789" };
    const res = await get();
    expect(res.status).toBe(403);
    expect((await res.json()).error.code).toBe("web_admin_only");
    expect(storage.getPdf).not.toHaveBeenCalled();
  });

  it("serves the package when no SSN is on file", async () => {
    db.row = { generatedPdfKey: "k.pdf", signedPdfKey: null, faxedPdfKey: null, ownerSsnLast4: null };
    const res = await get();
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("application/pdf");
  });

  it("serves kind=receipt from faxConfirmationKey with no-store", async () => {
    storage.getPdf.mockClear();
    db.row = { generatedPdfKey: "k.pdf", signedPdfKey: null, faxedPdfKey: null, faxConfirmationKey: "filing_1_fax_receipt.pdf", ownerSsnLast4: null };
    const res = await GET(new Request("http://localhost/api/admin/v1/filings/filing_1/pdf?kind=receipt"), { params: { id: "filing_1" } });
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(res.headers.get("content-disposition")).toBe('inline; filename="filing_1-receipt.pdf"');
    expect(storage.getPdf).toHaveBeenCalledWith("filing_1_fax_receipt.pdf");
  });

  it("applies the SSN rule to the receipt and 404s when none is on file", async () => {
    storage.getPdf.mockClear();
    const receipt = () => GET(new Request("http://localhost/api/admin/v1/filings/filing_1/pdf?kind=receipt"), { params: { id: "filing_1" } });
    db.row = { generatedPdfKey: null, signedPdfKey: null, faxedPdfKey: null, faxConfirmationKey: "r.pdf", ownerSsnLast4: "6789" };
    expect((await (await receipt()).json()).error.code).toBe("web_admin_only");
    db.row = { generatedPdfKey: null, signedPdfKey: null, faxedPdfKey: null, faxConfirmationKey: null, ownerSsnLast4: null };
    expect((await (await receipt()).json()).error.code).toBe("pdf_not_found");
    expect(storage.getPdf).not.toHaveBeenCalled();
  });

  it("401s without an admin principal and rejects unknown kinds", async () => {
    const { getAdminPrincipal } = await import("@/lib/admin/auth");
    vi.mocked(getAdminPrincipal).mockResolvedValueOnce(null);
    expect((await get()).status).toBe(401);
    const bad = await GET(new Request("http://localhost/api/admin/v1/filings/filing_1/pdf?kind=bogus"), { params: { id: "filing_1" } });
    expect(bad.status).toBe(400);
  });
});
