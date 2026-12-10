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
const raw = vi.hoisted(() => ({ queryRaw: vi.fn(async (_sql: unknown) => [] as { id: string }[]) }));
vi.mock("@/lib/prisma", () => ({ prisma: { filing: { findMany: db.findMany }, $queryRaw: raw.queryRaw } }));

import { reviewQueueSql } from "@/lib/admin/reviewQueue";
import { GET } from "./route";

const get = (qs = "") => GET(new Request(`http://localhost/api/admin/v1/filings${qs}`), { params: {} });

beforeEach(() => {
  db.findMany.mockClear();
  raw.queryRaw.mockClear();
});

describe("GET /api/admin/v1/filings", () => {
  it("excludes admin-hidden and superseded rows by default, like the web list", async () => {
    expect((await get()).status).toBe(200);
    const where = db.findMany.mock.calls[0][0].where;
    expect(where?.AND).toContainEqual({ adminHidden: false, supersededAt: null });
  });

  it("hidden=1 returns only the archive, mirroring the web where", async () => {
    await get("?hidden=1");
    const where = db.findMany.mock.calls[0][0].where;
    expect(where?.AND).toContainEqual({ OR: [{ adminHidden: true }, { supersededAt: { not: null } }] });
    expect(where?.AND).not.toContainEqual({ adminHidden: false, supersededAt: null });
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

describe("GET /api/admin/v1/filings?queue=1 (review queue)", () => {
  const queueRow = (id: string, extra: Record<string, unknown>) => ({
    id,
    llcName: `${id} LLC`,
    status: "PAID",
    taxYears: [2025],
    amountPaid: 14900,
    updatedAt: new Date("2026-12-01T00:00:00.000Z"),
    tier: "standard",
    paidAt: new Date("2026-12-01T00:00:00.000Z"),
    reviewApprovedAt: null,
    inReview: false,
    user: { email: `${id}@x.test` },
    signedAt: null,
    signedPdfKey: null,
    faxJobId: null,
    faxStatus: null,
    ...extra,
  });

  it("uses the web queue SQL (with status/q before the LIMIT) and keeps its order", async () => {
    raw.queryRaw.mockResolvedValueOnce([{ id: "f_express" }, { id: "f_old" }]);
    db.findMany.mockResolvedValueOnce([
      queueRow("f_old", { paidAt: new Date("2020-01-01T00:00:00.000Z") }),
      queueRow("f_express", { tier: "express", paidAt: new Date(Date.now() + 3_600_000) }),
    ] as never);
    const res = await get("?queue=1&status=PAID&q=acme");
    expect(res.status).toBe(200);
    const sql = raw.queryRaw.mock.calls[0][0] as { sql: string; values: unknown[] };
    const expected = reviewQueueSql({ q: "acme", status: "PAID" });
    expect(sql.sql).toBe(expected.sql);
    expect(sql.values).toEqual(expected.values);
    const args = db.findMany.mock.calls[0][0] as { where: unknown; select: Record<string, unknown> };
    expect(args.where).toEqual({ AND: [{ adminHidden: false, supersededAt: null }, { id: { in: ["f_express", "f_old"] } }] });

    const json = await res.json();
    expect(json.data.nextCursor).toBeNull();
    expect(json.data.items.map((i: { id: string }) => i.id)).toEqual(["f_express", "f_old"]);
    const [express, old] = json.data.items;
    // Normal row keys are unchanged; the queue adds its own.
    expect(Object.keys(express)).toEqual([
      "id", "llcName", "status", "taxYears", "amountPaid", "updatedAt", "customerEmail", "tier", "paidAt",
      "reviewApprovedAt", "inReview",
      "queueGroup", "dueAt", "dueLabel", "overdue", "showDue", "notReleased", "expressChip",
    ]);
    expect(express.queueGroup).toEqual({
      key: "staff",
      label: "Your turn",
      hint: "review and release, fax a signed package, or fix a failed fax",
    });
    expect(express.expressChip).toBe(true);
    expect(express.overdue).toBe(false);
    expect(express.showDue).toBe(true);
    expect(typeof express.dueAt).toBe("string");
    expect(old.overdue).toBe(true);
    expect(old.dueLabel).toMatch(/^overdue /);
    expect(old.expressChip).toBe(false);
    expect(old.notReleased).toBe(false);
  });

  it("dueAt is null when paidAt is unknown; an empty queue skips the row query", async () => {
    raw.queryRaw.mockResolvedValueOnce([{ id: "f1" }]);
    db.findMany.mockResolvedValueOnce([queueRow("f1", { paidAt: null })] as never);
    const item = (await (await get("?queue=1")).json()).data.items[0];
    expect(item).toMatchObject({ dueAt: null, dueLabel: "—", overdue: false });

    db.findMany.mockClear();
    raw.queryRaw.mockResolvedValueOnce([]);
    expect((await (await get("?queue=1")).json()).data).toEqual({ items: [], nextCursor: null });
    expect(db.findMany).not.toHaveBeenCalled();
  });

  it("refuses a cursor, and the normal list never touches the queue SQL", async () => {
    const cursor = Buffer.from(JSON.stringify({ updatedAt: "2026-12-01T00:00:00.000Z", id: "f0" })).toString("base64url");
    expect((await get(`?queue=1&cursor=${cursor}`)).status).toBe(400);
    await get();
    await get("?queue=0");
    expect(raw.queryRaw).not.toHaveBeenCalled();
    const json = await (await get()).json();
    expect(Object.keys(json.data.items[0])).not.toContain("queueGroup");
  });
});
