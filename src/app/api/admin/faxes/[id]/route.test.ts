import { beforeEach, describe, expect, it, vi } from "vitest";

// The cookie route now calls the shared applyFaxAction (src/lib/admin/faxInbox.ts);
// its responses must stay exactly what the web FaxActions component expects.

const state = vi.hoisted(() => ({ admin: true }));
const db = vi.hoisted(() => ({
  findUnique: vi.fn(),
  update: vi.fn(async () => ({})),
  filingFindUnique: vi.fn(async () => null),
}));

vi.mock("@/lib/admin/auth", () => ({ isAdmin: vi.fn(async () => state.admin) }));
vi.mock("@/lib/storage", () => ({ del: vi.fn() }));
vi.mock("@/lib/prisma", () => ({
  prisma: {
    receivedFax: { findUnique: db.findUnique, update: db.update },
    filing: { findUnique: db.filingFindUnique },
    einApplication: { findUnique: vi.fn(async () => null) },
    itinApplication: { findUnique: vi.fn(async () => null) },
  },
}));

import { PATCH } from "./route";

const params = { params: { id: "fx_1" } };
const patch = async (body: unknown) => {
  const res = await PATCH(
    new Request("http://localhost/api/admin/faxes/fx_1", { method: "PATCH", body: typeof body === "string" ? body : JSON.stringify(body) }),
    params,
  );
  return { status: res.status, body: await res.json() };
};

beforeEach(() => {
  vi.clearAllMocks();
  state.admin = true;
  db.findUnique.mockResolvedValue({ id: "fx_1" });
});

describe("PATCH /api/admin/faxes/[id] (cookie)", () => {
  it("keeps its exact responses", async () => {
    expect(await patch({ action: "read" })).toEqual({ status: 200, body: { ok: true } });
    expect(await patch("nope")).toEqual({ status: 400, body: { error: "invalid action" } });
    expect(await patch({ action: "note", note: "x".repeat(1001) })).toEqual({ status: 400, body: { error: "note too long" } });
    expect(await patch({ action: "link", target: { type: "filing", id: "f" } })).toEqual({ status: 404, body: { error: "record not found" } });
    db.findUnique.mockResolvedValue(null);
    expect(await patch({ action: "read" })).toEqual({ status: 404, body: { error: "not found" } });
    state.admin = false;
    expect(await patch({ action: "read" })).toEqual({ status: 401, body: { error: "unauthorized" } });
  });
});
