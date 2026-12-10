import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  principal: { adminId: "admin_1", email: "a@x.test", via: "bearer" } as null | Record<string, unknown>,
}));
const db = vi.hoisted(() => ({
  findUnique: vi.fn(),
  update: vi.fn(async () => ({})),
  filingFindUnique: vi.fn(async () => ({ id: "fil_1" })),
  einFindUnique: vi.fn(async () => null),
  itinFindUnique: vi.fn(async () => null),
}));

vi.mock("@/lib/admin/auth", () => ({ getAdminPrincipal: vi.fn(async () => state.principal) }));
vi.mock("@/lib/prisma", () => ({
  prisma: {
    receivedFax: { findUnique: db.findUnique, update: db.update },
    filing: { findUnique: db.filingFindUnique },
    einApplication: { findUnique: db.einFindUnique },
    itinApplication: { findUnique: db.itinFindUnique },
  },
}));

import { GET, PATCH } from "./route";

const fax = {
  id: "fx_1",
  createdAt: new Date("2026-12-01T00:00:00Z"),
  telnyxFaxId: "tx_1",
  fromNumber: null,
  toNumber: null,
  pageCount: null,
  receivedAt: new Date("2026-12-01T00:00:00Z"),
  pdfKey: null,
  pdfBytes: null,
  downloadError: "timeout",
  readAt: null,
  archivedAt: null,
  note: null,
  filing: null,
  einApplication: null,
  itinApplication: null,
};

const params = { params: { id: "fx_1" } };
const patch = (body: unknown) =>
  PATCH(new Request("http://localhost/api/admin/v1/faxes/fx_1", { method: "PATCH", body: typeof body === "string" ? body : JSON.stringify(body) }), params);
const update = () => (db.update.mock.calls[0] as unknown as [{ data: Record<string, unknown> }])[0].data;

beforeEach(() => {
  vi.clearAllMocks();
  state.principal = { adminId: "admin_1", email: "a@x.test", via: "bearer" };
  db.findUnique.mockResolvedValue(fax);
});

describe("/api/admin/v1/faxes/[id]", () => {
  it("401s without an admin principal", async () => {
    state.principal = null;
    expect((await GET(new Request("http://localhost/x"), params)).status).toBe(401);
    expect((await patch({ action: "read" })).status).toBe(401);
    expect(db.update).not.toHaveBeenCalled();
  });

  it("GET returns the detail with every key present and does not mark it read", async () => {
    const json = await (await GET(new Request("http://localhost/x"), params)).json();
    expect(json.data.fax).toEqual({
      id: "fx_1",
      receivedAt: "2026-12-01T00:00:00.000Z",
      fromNumber: null,
      fromDisplay: "Unknown sender",
      toNumber: null,
      pageCount: null,
      unread: true,
      archived: false,
      readAt: null,
      archivedAt: null,
      note: null,
      hasPdf: false,
      downloadFailed: true,
      pdfAccess: "none",
      link: null,
      telnyxFaxId: "tx_1",
      downloadError: "timeout",
      pdfBytes: null,
      createdAt: "2026-12-01T00:00:00.000Z",
    });
    expect(db.update).not.toHaveBeenCalled();
  });

  it("404s for an unknown fax", async () => {
    db.findUnique.mockResolvedValue(null);
    expect((await (await GET(new Request("http://localhost/x"), params)).json()).error.code).toBe("not_found");
    expect((await (await patch({ action: "read" })).json()).error.code).toBe("not_found");
  });

  it("read / unread / archive / unarchive", async () => {
    await patch({ action: "read" });
    expect(update().readAt).toBeInstanceOf(Date);
    db.update.mockClear();
    await patch({ action: "unarchive" });
    expect(update()).toEqual({ archivedAt: null });
  });

  it("note: trimmed, empty clears, over 1000 chars refused", async () => {
    await patch({ action: "note", note: "  call back  " });
    expect(update()).toEqual({ note: "call back" });
    db.update.mockClear();
    await patch({ action: "note", note: "   " });
    expect(update()).toEqual({ note: null });
    db.update.mockClear();
    const res = await patch({ action: "note", note: "x".repeat(1001) });
    expect(res.status).toBe(400);
    expect((await res.json()).error.code).toBe("note_too_long");
    expect((await (await patch({ action: "note", note: 5 })).json()).error.code).toBe("invalid_action");
    expect(db.update).not.toHaveBeenCalled();
  });

  it("link / unlink with the web's target validation", async () => {
    await patch({ action: "link", target: { type: "filing", id: "fil_1" } });
    expect(update()).toEqual({ filingId: "fil_1", einApplicationId: null, itinApplicationId: null });
    db.update.mockClear();
    await patch({ action: "link", target: null });
    expect(update()).toEqual({ filingId: null, einApplicationId: null, itinApplicationId: null });
    db.update.mockClear();
    const missing = await patch({ action: "link", target: { type: "ein", id: "ein_x" } });
    expect(missing.status).toBe(404);
    expect((await missing.json()).error.code).toBe("link_target_not_found");
    for (const target of [{ type: "bogus", id: "x" }, { type: "filing", id: "  " }, "fil_1", undefined]) {
      const res = await patch({ action: "link", target });
      expect(res.status).toBe(400);
      expect((await res.json()).error.code).toBe("invalid_action");
    }
    expect(db.update).not.toHaveBeenCalled();
  });

  it("refuses link/unlink while the PDF is web-only (SSN filing or EIN TIN); other actions stay allowed", async () => {
    for (const locked of [
      { filing: { id: "fil_1", llcName: "A", status: "FAXED", ownerSsnLast4: "6789", user: null } },
      { einApplication: { id: "e1", fullName: "A", llcName: "A", email: "a@x.test", status: "RECEIVED", responsiblePartyTin: "123456789" } },
    ]) {
      db.findUnique.mockResolvedValue({ ...fax, ...locked });
      db.update.mockClear();
      for (const target of [null, { type: "filing", id: "fil_2" }]) {
        const res = await patch({ action: "link", target });
        expect(res.status).toBe(403);
        expect((await res.json()).error.code).toBe("web_admin_only");
      }
      expect(db.update).not.toHaveBeenCalled();
      expect((await patch({ action: "archive" })).status).toBe(200);
      expect((await patch({ action: "note", note: "x" })).status).toBe(200);
      expect(db.update).toHaveBeenCalledTimes(2);
    }
  });

  it("allows relinking an ITIN-linked or unlinked fax", async () => {
    db.findUnique.mockResolvedValue({ ...fax, itinApplication: { id: "i1", fullName: "A", email: "a@x.test", status: "RECEIVED" } });
    expect((await patch({ action: "link", target: null })).status).toBe(200);
  });

  it("rejects malformed bodies and unknown actions; DELETE is not exposed", async () => {
    expect((await (await patch("not json")).json()).error.code).toBe("invalid_action");
    expect((await (await patch({ action: "delete" })).json()).error.code).toBe("invalid_action");
    expect(await import("./route")).not.toHaveProperty("DELETE");
  });
});
