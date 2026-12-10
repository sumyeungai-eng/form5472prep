import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({ principal: null as null | Record<string, unknown> }));
const counters = vi.hoisted(() => ({
  filingsInReview: 1,
  unfinishedDrafts: 2,
  applicationsAwaiting: 3,
  unreadMessages: 4,
  unreadFaxes: 5,
  openQuestions: 6,
}));

vi.mock("@/lib/admin/auth", () => ({ getAdminPrincipal: vi.fn(async () => state.principal) }));
vi.mock("@/lib/admin/counters", () => ({ getAdminCounters: vi.fn(async () => counters) }));

import { getAdminCounters } from "@/lib/admin/counters";
import { GET } from "./route";

const get = () =>
  GET(new Request("http://localhost/api/admin/v1/counters", { headers: { authorization: "Bearer t" } }), { params: {} });

beforeEach(() => vi.clearAllMocks());

describe("GET /api/admin/v1/counters", () => {
  it("401s without an admin principal and computes nothing", async () => {
    state.principal = null;
    const res = await get();
    expect(res.status).toBe(401);
    expect((await res.json()).error.code).toBe("unauthorized");
    expect(getAdminCounters).not.toHaveBeenCalled();
  });

  it("returns the web counters (same keys) in the ok envelope for a bearer principal", async () => {
    state.principal = { adminId: "admin_1", email: "a@x.test", via: "bearer" };
    const res = await get();
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(await res.json()).toEqual({ data: counters });
  });
});
