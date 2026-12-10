import { beforeEach, describe, expect, it, vi } from "vitest";

const db = vi.hoisted(() => ({
  findMany: vi.fn(async (_args: { where?: { AND?: unknown[] }; select: Record<string, unknown> }) => [
    {
      id: "f1",
      llcName: "Acme LLC",
      status: "PAID",
      taxYears: [2025],
      amountPaid: 14900,
      updatedAt: new Date("2026-12-01T00:00:00.000Z"),
      tier: "single_year",
      paidAt: new Date("2026-11-30T00:00:00.000Z"),
      reviewApprovedAt: null,
      inReview: true,
      user: { email: "c@x.test" },
    },
  ]),
}));

vi.mock("@/lib/admin/auth", () => ({
  getAdminPrincipal: vi.fn(async () => ({ adminId: "admin_1", email: "a@x.test", via: "bearer" })),
}));
vi.mock("@/lib/prisma", () => ({ prisma: { filing: { findMany: db.findMany } } }));

import { GET } from "./route";

const get = (qs = "") => GET(new Request(`http://localhost/api/admin/v1/filings${qs}`), { params: {} });

beforeEach(() => db.findMany.mockClear());

describe("GET /api/admin/v1/filings", () => {
  it("excludes admin-hidden and superseded rows by default, like the web list", async () => {
    expect((await get()).status).toBe(200);
    const where = db.findMany.mock.calls[0][0].where;
    expect(where?.AND).toContainEqual({ adminHidden: false, supersededAt: null });
  });

  it("hidden=1 includes them (no hidden filter)", async () => {
    await get("?hidden=1");
    const where = db.findMany.mock.calls[0][0].where;
    expect(JSON.stringify(where ?? {})).not.toContain("adminHidden");
    expect(JSON.stringify(where ?? {})).not.toContain("supersededAt");
  });

  it("keeps the hidden filter alongside status/q filters and the compound cursor", async () => {
    const cursor = Buffer.from(JSON.stringify({ updatedAt: "2026-12-01T00:00:00.000Z", id: "f0" })).toString("base64url");
    await get(`?status=PAID&q=acme&cursor=${cursor}`);
    const args = db.findMany.mock.calls[0][0] as { where: { AND: unknown[] }; orderBy?: unknown };
    expect(args.where.AND).toContainEqual({ adminHidden: false, supersededAt: null });
    expect(args.where.AND).toContainEqual({ status: "PAID" });
    expect(args.orderBy).toEqual([{ updatedAt: "desc" }, { id: "desc" }]);
  });

  it("adds tier, paidAt, reviewApprovedAt and inReview to each row (old keys unchanged)", async () => {
    const json = await (await get()).json();
    expect(json.data.items[0]).toEqual({
      id: "f1",
      llcName: "Acme LLC",
      status: "PAID",
      taxYears: [2025],
      amountPaid: 14900,
      updatedAt: "2026-12-01T00:00:00.000Z",
      customerEmail: "c@x.test",
      tier: "single_year",
      paidAt: "2026-11-30T00:00:00.000Z",
      reviewApprovedAt: null,
      inReview: true,
    });
    expect(json.data.nextCursor).toBeNull();
  });
});
