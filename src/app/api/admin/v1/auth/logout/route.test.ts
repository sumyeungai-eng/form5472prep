import crypto from "node:crypto";
import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  principal: null as null | { adminId: string | null; email: string | null; via: string },
}));
const db = vi.hoisted(() => ({
  findUnique: vi.fn(),
  update: vi.fn(async (_args: { where: unknown; data: Record<string, unknown> }) => ({})),
  updateMany: vi.fn(async (_args: unknown) => ({ count: 2 })),
}));

vi.mock("@/lib/admin/auth", () => ({
  getAdminPrincipal: vi.fn(async () => state.principal),
}));
vi.mock("@/lib/prisma", () => ({
  prisma: { adminDeviceToken: { findUnique: db.findUnique, update: db.update, updateMany: db.updateMany } },
}));

import { POST } from "./route";

const hash = (t: string) => crypto.createHash("sha256").update(t).digest("hex");
const req = (auth?: string) =>
  new Request("http://localhost/api/admin/v1/auth/logout", {
    method: "POST",
    headers: auth ? { authorization: auth } : {},
  });

beforeEach(() => {
  vi.clearAllMocks();
  state.principal = { adminId: "admin_1", email: "a@x.test", via: "bearer" };
  db.findUnique.mockResolvedValue({ id: "dev_1", apnsToken: "ab".repeat(32) });
});

describe("POST /api/admin/v1/auth/logout", () => {
  it("returns 401 without a bearer token", async () => {
    const res = await POST(req());
    expect(res.status).toBe(401);
    expect((await res.json()).error.code).toBe("unauthorized");
    expect(db.update).not.toHaveBeenCalled();
  });

  it("returns 401 for a cookie principal even if a header is present", async () => {
    state.principal = { adminId: "admin_1", email: "a@x.test", via: "cookie" };
    expect((await POST(req("Bearer raw-token"))).status).toBe(401);
    state.principal = null;
    expect((await POST(req("Bearer raw-token"))).status).toBe(401);
    expect(db.update).not.toHaveBeenCalled();
  });

  it("revokes the presenting token and nulls the APNs token on every row sharing it", async () => {
    const res = await POST(req("Bearer raw-token"));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ data: { revoked: true } });
    expect(db.findUnique.mock.calls[0][0]).toMatchObject({ where: { tokenHash: hash("raw-token") } });
    const upd = db.update.mock.calls[0][0];
    expect(upd.where).toEqual({ id: "dev_1" });
    expect(upd.data.revokedAt).toBeInstanceOf(Date);
    expect(upd.data.apnsToken).toBeNull();
    expect(db.updateMany).toHaveBeenCalledWith({
      where: { apnsToken: "ab".repeat(32) },
      data: { apnsToken: null, apnsEnvironment: null, apnsUpdatedAt: null },
    });
  });

  it("skips the shared-token sweep when the row has no APNs token", async () => {
    db.findUnique.mockResolvedValue({ id: "dev_1", apnsToken: null });
    expect((await POST(req("Bearer raw-token"))).status).toBe(200);
    expect(db.update).toHaveBeenCalledTimes(1);
    expect(db.updateMany).not.toHaveBeenCalled();
  });
});
