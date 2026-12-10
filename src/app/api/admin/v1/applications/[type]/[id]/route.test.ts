import { beforeEach, describe, expect, it, vi } from "vitest";

// iOS build 7 decodes the PATCH response as a full list row, so PATCH must
// return the same shape as GET /api/admin/v1/applications rows.

const db = vi.hoisted(() => {
  const created = new Date("2026-10-01T00:00:00.000Z");
  const updated = new Date("2026-12-01T00:00:00.000Z");
  const ein = {
    id: "ein_1", createdAt: created, updatedAt: updated, fullName: "Ann Owner", email: "ann@x.test",
    llcName: "Ann LLC", status: "COMPLETED", ein: "12-3456789", phone: null, llcState: "WY", adminNotes: "ok",
    passportNumber: "SECRET",
  };
  const itin = {
    id: "itin_1", createdAt: created, updatedAt: updated, fullName: "Bo", email: "bo@x.test", phone: "+1",
    itinReason: "b", status: "IN_REVIEW", itin: null, adminNotes: null,
  };
  const ext = {
    id: "ext_1", createdAt: created, updatedAt: updated, fullName: "", email: "cy@x.test", llcName: null,
    status: "PROCESSING", ein: null, phone: null, llcState: null, adminNotes: "note", taxYear: 2026, paidAt: updated,
  };
  const pick = (row: Record<string, unknown>, select: Record<string, unknown>) =>
    Object.fromEntries(Object.keys(select).map((k) => [k, row[k] ?? null]));
  return {
    ein, itin, ext,
    einUpdate: vi.fn(async (args: { data?: unknown; select: Record<string, unknown> }) => pick(ein, args.select)),
    einFind: vi.fn(async (args: { select: Record<string, unknown> }) => [pick(ein, args.select)]),
    itinUpdate: vi.fn(async (args: { data?: unknown; select: Record<string, unknown> }) => pick(itin, args.select)),
    itinFind: vi.fn(async (args: { select: Record<string, unknown> }) => [pick(itin, args.select)]),
    extUpdate: vi.fn(async (args: { data?: unknown; select: Record<string, unknown> }) => pick(ext, args.select)),
    extFind: vi.fn(async (args: { select: Record<string, unknown> }) => [pick(ext, args.select)]),
  };
});

vi.mock("@/lib/admin/auth", () => ({
  getAdminPrincipal: vi.fn(async () => ({ adminId: "admin_1", email: "a@x.test", via: "bearer" })),
}));
vi.mock("@/lib/prisma", () => ({
  prisma: {
    einApplication: { update: db.einUpdate, findMany: db.einFind },
    itinApplication: { update: db.itinUpdate, findMany: db.itinFind },
    extensionApplication: { update: db.extUpdate, findMany: db.extFind },
  },
}));

import { PATCH } from "./route";
import { GET } from "../../route";

function patch(type: string, id: string, body: unknown) {
  return PATCH(
    new Request(`http://localhost/api/admin/v1/applications/${type}/${id}`, {
      method: "PATCH",
      body: JSON.stringify(body),
    }),
    { params: { type, id } },
  );
}

async function listRow(type: string) {
  const res = await GET(new Request(`http://localhost/api/admin/v1/applications?type=${type}`), { params: {} });
  expect(res.status).toBe(200);
  const json = await res.json();
  return json.data.items[0];
}

beforeEach(() => vi.clearAllMocks());

describe("PATCH /api/admin/v1/applications/[type]/[id] — row shape", () => {
  it("returns the EIN list row (superset of the old keys) incl. adminNotes", async () => {
    const res = await patch("ein", "ein_1", { status: "COMPLETED", adminNotes: "ok" });
    expect(res.status).toBe(200);
    const row = (await res.json()).data;
    expect(row).toEqual(await listRow("ein"));
    expect(row).toMatchObject({
      id: "ein_1", status: "COMPLETED", adminNotes: "ok", ein: "12-3456789",
      createdAt: "2026-10-01T00:00:00.000Z", updatedAt: "2026-12-01T00:00:00.000Z",
      fullName: "Ann Owner", email: "ann@x.test", llcName: "Ann LLC",
    });
    expect(JSON.stringify(row)).not.toContain("SECRET");
  });

  it("returns the ITIN list row incl. adminNotes", async () => {
    const res = await patch("itin", "itin_1", { adminNotes: "" });
    const row = (await res.json()).data;
    expect(row).toEqual(await listRow("itin"));
    expect(row).toMatchObject({ id: "itin_1", adminNotes: null, itin: null, itinReason: "b" });
  });

  it("accepts extension orders: status + adminNotes, non-null name/email/dates", async () => {
    const res = await patch("extension", "ext_1", { status: "PROCESSING", adminNotes: "  note  " });
    expect(res.status).toBe(200);
    expect(db.extUpdate.mock.calls[0][0].data).toEqual({ status: "PROCESSING", adminNotes: "note" });
    const row = (await res.json()).data;
    expect(row).toEqual(await listRow("extension"));
    expect(row).toMatchObject({
      id: "ext_1", status: "PROCESSING", fullName: "cy@x.test", email: "cy@x.test", llcName: "",
      createdAt: "2026-10-01T00:00:00.000Z", updatedAt: "2026-12-01T00:00:00.000Z", taxYear: 2026,
      paidAt: "2026-12-01T00:00:00.000Z", adminNotes: "note",
    });
  });

  it("rejects printed fields and non-extension statuses on an extension order", async () => {
    expect((await patch("extension", "ext_1", { ein: "1" })).status).toBe(400);
    expect((await patch("extension", "ext_1", { status: "RECEIVED" })).status).toBe(400);
    expect(db.extUpdate).not.toHaveBeenCalled();
  });

  it("still rejects an unknown type", async () => {
    expect((await patch("w7", "x", {})).status).toBe(400);
  });
});

describe("GET /api/admin/v1/applications — rows", () => {
  it("every row type carries adminNotes and non-null string keys", async () => {
    for (const type of ["ein", "itin", "extension"]) {
      const row = await listRow(type);
      expect(row).toHaveProperty("adminNotes");
      for (const key of ["createdAt", "updatedAt", "fullName", "email"]) {
        expect(typeof row[key]).toBe("string");
      }
    }
  });
});
