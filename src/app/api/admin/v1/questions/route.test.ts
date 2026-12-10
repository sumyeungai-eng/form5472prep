import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  principal: { adminId: "admin_1", email: "a@x.test", via: "bearer" } as null | Record<string, unknown>,
}));
const db = vi.hoisted(() => ({ findMany: vi.fn(), filingFindMany: vi.fn(async () => []) }));

vi.mock("@/lib/admin/auth", () => ({ getAdminPrincipal: vi.fn(async () => state.principal) }));
vi.mock("@/lib/prisma", () => ({
  prisma: { websiteQuestion: { findMany: db.findMany }, filing: { findMany: db.filingFindMany } },
}));

import { GET } from "./route";

const row = (id: string, createdAt: string, extra: Record<string, unknown> = {}) => ({
  id,
  createdAt: new Date(createdAt),
  name: null,
  email: "v@x.test",
  message: "Hello\n\nthere",
  topic: null,
  pageUrl: null,
  readAt: null,
  repliedAt: null,
  archivedAt: null,
  _count: { replies: 0 },
  ...extra,
});

const get = (qs = "") => GET(new Request(`http://localhost/api/admin/v1/questions${qs}`), { params: {} });

beforeEach(() => {
  vi.clearAllMocks();
  state.principal = { adminId: "admin_1", email: "a@x.test", via: "bearer" };
  db.findMany.mockResolvedValue([row("q2", "2026-12-02T00:00:00Z"), row("q1", "2026-12-01T00:00:00Z")]);
});

describe("GET /api/admin/v1/questions", () => {
  it("401s without an admin principal", async () => {
    state.principal = null;
    expect((await get()).status).toBe(401);
    expect(db.findMany).not.toHaveBeenCalled();
  });

  it("defaults to the web 'To answer' tab, newest first", async () => {
    await get();
    const args = db.findMany.mock.calls[0][0];
    expect(args.where.AND[0]).toEqual({ repliedAt: null, archivedAt: null });
    expect(args.orderBy).toEqual([{ createdAt: "desc" }, { id: "desc" }]);
  });

  it.each([
    ["answered", { repliedAt: { not: null }, archivedAt: null }],
    ["archived", { archivedAt: { not: null } }],
    ["all", {}],
  ])("filter=%s uses the web tab's where", async (filter, where) => {
    await get(`?filter=${filter}`);
    expect(db.findMany.mock.calls[0][0].where.AND[0]).toEqual(where);
  });

  it("rejects an unknown filter or a bad cursor", async () => {
    expect((await (await get("?filter=spam")).json()).error.code).toBe("invalid_request");
    expect((await get("?cursor=nope")).status).toBe(400);
  });

  it("returns rows with every key present and a working cursor", async () => {
    const json = await (await get("?limit=1")).json();
    expect(json.data.items).toEqual([
      {
        id: "q2",
        createdAt: "2026-12-02T00:00:00.000Z",
        name: null,
        email: "v@x.test",
        topic: null,
        preview: "Hello there",
        unread: true,
        answered: false,
        archived: false,
        readAt: null,
        repliedAt: null,
        archivedAt: null,
        staffReplyCount: 0,
        paidOrders: 0,
        draftOrders: 0,
      },
    ]);
    expect(typeof json.data.nextCursor).toBe("string");
    await get(`?cursor=${json.data.nextCursor}`);
    expect(db.findMany.mock.calls[1][0].where.AND[1]).toEqual({
      OR: [
        { createdAt: { lt: new Date("2026-12-02T00:00:00.000Z") } },
        { createdAt: new Date("2026-12-02T00:00:00.000Z"), id: { lt: "q2" } },
      ],
    });
  });
});
