import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  principal: { adminId: "admin_1", email: "a@x.test", via: "bearer" } as null | Record<string, unknown>,
  row: null as null | Record<string, unknown>,
}));
const storage = vi.hoisted(() => ({ get: vi.fn(async () => new Uint8Array([37, 80, 68, 70])) }));

vi.mock("@/lib/admin/auth", () => ({ getAdminPrincipal: vi.fn(async () => state.principal) }));
vi.mock("@/lib/prisma", () => ({ prisma: { receivedFax: { findUnique: vi.fn(async () => state.row) } } }));
vi.mock("@/lib/storage", () => ({ get: storage.get }));

import { GET } from "./route";

const get = () => GET(new Request("http://localhost/api/admin/v1/faxes/fx_1/pdf"), { params: { id: "fx_1" } });

beforeEach(() => {
  vi.clearAllMocks();
  state.principal = { adminId: "admin_1", email: "a@x.test", via: "bearer" };
});

describe("GET /api/admin/v1/faxes/[id]/pdf", () => {
  it("401s without an admin principal", async () => {
    state.principal = null;
    expect((await get()).status).toBe(401);
    expect(storage.get).not.toHaveBeenCalled();
  });

  it("serves the PDF with no-store", async () => {
    state.row = { id: "fx_1", pdfKey: "fax.pdf", filing: null };
    const res = await get();
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("application/pdf");
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(res.headers.get("content-disposition")).toBe('inline; filename="fax-fx_1.pdf"');
  });

  it("refuses a fax linked to an order whose owner has an SSN on file", async () => {
    state.row = { id: "fx_1", pdfKey: "fax.pdf", filing: { ownerSsnLast4: "6789" } };
    const res = await get();
    expect(res.status).toBe(403);
    expect((await res.json()).error.code).toBe("web_admin_only");
    expect(storage.get).not.toHaveBeenCalled();
  });

  it("refuses a fax linked to an EIN application with a responsible-party TIN, allows empty TIN and ITIN", async () => {
    state.row = { id: "fx_1", pdfKey: "fax.pdf", filing: null, einApplication: { responsiblePartyTin: "123456789" } };
    expect((await get()).status).toBe(403);
    state.row = { id: "fx_1", pdfKey: "fax.pdf", filing: null, einApplication: { responsiblePartyTin: "" } };
    expect((await get()).status).toBe(200);
    state.row = { id: "fx_1", pdfKey: "fax.pdf", filing: null, einApplication: null, itinApplication: {} };
    expect((await get()).status).toBe(200);
  });

  it("404s when the fax or its PDF is missing", async () => {
    state.row = null;
    expect((await (await get()).json()).error.code).toBe("not_found");
    state.row = { id: "fx_1", pdfKey: null, filing: { ownerSsnLast4: null } };
    expect((await (await get()).json()).error.code).toBe("pdf_not_found");
  });
});
