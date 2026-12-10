import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  principal: { adminId: "admin_1", email: "a@x.test", via: "bearer" } as null | Record<string, unknown>,
}));
const db = vi.hoisted(() => ({
  ein: vi.fn(async () => [{ id: "ein_1", email: "e@x.test", fullName: "", llcName: "Acme LLC", status: "IN_REVIEW" }]),
  itin: vi.fn(async () => []),
  filing: vi.fn(async () => [{ id: "fil_1", llcName: null, status: "PAID", user: null }]),
}));

vi.mock("@/lib/admin/auth", () => ({ getAdminPrincipal: vi.fn(async () => state.principal) }));
vi.mock("@/lib/prisma", () => ({
  prisma: {
    einApplication: { findMany: db.ein },
    itinApplication: { findMany: db.itin },
    filing: { findMany: db.filing },
  },
}));

import { GET } from "./route";

const get = (q: string) => GET(new Request(`http://localhost/api/admin/v1/faxes/link-search?q=${encodeURIComponent(q)}`), { params: {} });

beforeEach(() => {
  vi.clearAllMocks();
  state.principal = { adminId: "admin_1", email: "a@x.test", via: "bearer" };
});

describe("GET /api/admin/v1/faxes/link-search", () => {
  it("401s without an admin principal", async () => {
    state.principal = null;
    expect((await get("acme")).status).toBe(401);
  });

  it("returns [] for a too-short query without searching", async () => {
    expect((await (await get(" a ")).json()).data).toEqual({ results: [] });
    expect(db.ein).not.toHaveBeenCalled();
  });

  it("returns the web's result shape", async () => {
    expect((await (await get("acme")).json()).data.results).toEqual([
      { type: "ein", id: "ein_1", label: "Acme LLC", sublabel: "EIN - e@x.test - IN_REVIEW" },
      { type: "filing", id: "fil_1", label: "(untitled filing)", sublabel: "Form 5472 - no account - PAID" },
    ]);
  });
});
