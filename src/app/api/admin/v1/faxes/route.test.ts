import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  principal: { adminId: "admin_1", email: "a@x.test", via: "bearer" } as null | Record<string, unknown>,
}));
const db = vi.hoisted(() => ({ findMany: vi.fn() }));

vi.mock("@/lib/admin/auth", () => ({ getAdminPrincipal: vi.fn(async () => state.principal) }));
vi.mock("@/lib/prisma", () => ({ prisma: { receivedFax: { findMany: db.findMany } } }));

import { GET } from "./route";

const fax = (id: string, extra: Record<string, unknown> = {}) => ({
  id,
  createdAt: new Date("2026-12-01T00:00:00Z"),
  telnyxFaxId: `tx_${id}`,
  fromNumber: "+15551234567",
  toNumber: "+15557654321",
  pageCount: 2,
  receivedAt: new Date("2026-12-01T00:00:00Z"),
  pdfKey: "fax.pdf",
  pdfBytes: 100,
  downloadError: null,
  readAt: null,
  archivedAt: null,
  note: null,
  filing: null,
  einApplication: null,
  itinApplication: null,
  ...extra,
});

const get = (qs = "") => GET(new Request(`http://localhost/api/admin/v1/faxes${qs}`), { params: {} });

beforeEach(() => {
  vi.clearAllMocks();
  state.principal = { adminId: "admin_1", email: "a@x.test", via: "bearer" };
  db.findMany.mockResolvedValue([fax("f2"), fax("f1")]);
});

describe("GET /api/admin/v1/faxes", () => {
  it("401s without an admin principal", async () => {
    state.principal = null;
    expect((await get()).status).toBe(401);
    expect(db.findMany).not.toHaveBeenCalled();
  });

  it.each([
    ["", { readAt: null, archivedAt: null }],
    ["?filter=unread", { readAt: null, archivedAt: null }],
    ["?filter=all", {}],
    ["?filter=archived", { archivedAt: { not: null } }],
  ])("%s uses the web tab's where", async (qs, where) => {
    await get(qs);
    expect(db.findMany.mock.calls[0][0].where.AND[0]).toEqual(where);
    expect(db.findMany.mock.calls[0][0].orderBy).toEqual([{ receivedAt: "desc" }, { id: "desc" }]);
  });

  it("rejects an unknown filter", async () => {
    expect((await (await get("?filter=spam")).json()).error.code).toBe("invalid_request");
  });

  it("returns rows with link summary, pdfAccess and a cursor", async () => {
    db.findMany.mockResolvedValue([
      fax("f2", {
        filing: { id: "fil_1", llcName: "Acme LLC", status: "FAXED", ownerSsnLast4: "6789", user: { email: "c@x.test" } },
      }),
      fax("f1"),
    ]);
    const json = await (await get("?limit=1")).json();
    expect(json.data.items).toEqual([
      {
        id: "f2",
        receivedAt: "2026-12-01T00:00:00.000Z",
        fromNumber: "+15551234567",
        fromDisplay: "+1 (555) 123-4567",
        toNumber: "+15557654321",
        pageCount: 2,
        unread: true,
        archived: false,
        readAt: null,
        archivedAt: null,
        note: null,
        hasPdf: true,
        downloadFailed: false,
        pdfAccess: "web_only",
        link: { type: "filing", id: "fil_1", label: "Acme LLC", sublabel: "Form 5472 - c@x.test - FAXED" },
      },
    ]);
    expect(JSON.stringify(json)).not.toContain("6789");
    expect(typeof json.data.nextCursor).toBe("string");
  });

  it("pdfAccess: EIN link with a responsible-party TIN is web_only; empty-TIN EIN, ITIN and unlinked are app", async () => {
    const ein = (tin: string | null) => ({
      einApplication: { id: "e1", fullName: "A", llcName: "A LLC", email: "a@x.test", status: "RECEIVED", responsiblePartyTin: tin },
    });
    db.findMany.mockResolvedValue([
      fax("a", ein("123456789")),
      fax("b", ein("")),
      fax("c", { itinApplication: { id: "i1", fullName: "A", email: "a@x.test", status: "RECEIVED" } }),
      fax("d"),
    ]);
    const json = await (await get("?limit=10")).json();
    expect(json.data.items.map((r: { pdfAccess: string }) => r.pdfAccess)).toEqual(["web_only", "app", "app", "app"]);
    expect(JSON.stringify(json)).not.toContain("123456789");
  });
});
