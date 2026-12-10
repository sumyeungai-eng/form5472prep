import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  principal: { adminId: "admin_1", email: "a@x.test", via: "bearer" } as null | Record<string, unknown>,
}));
const db = vi.hoisted(() => ({
  findUnique: vi.fn(),
  update: vi.fn(async () => ({})),
  findMany: vi.fn(async () => []),
  userFindFirst: vi.fn(async () => null),
}));

vi.mock("@/lib/admin/auth", () => ({ getAdminPrincipal: vi.fn(async () => state.principal) }));
vi.mock("@/lib/prisma", () => ({
  prisma: {
    websiteQuestion: { findUnique: db.findUnique, update: db.update, findMany: db.findMany },
    user: { findFirst: db.userFindFirst },
  },
}));

import { GET, PATCH } from "./route";

const question = {
  id: "q_1",
  createdAt: new Date("2026-10-01T10:00:00Z"),
  name: "Ana",
  email: "v@x.test",
  message: "Do I need to file?",
  topic: "Form 5472",
  pageUrl: null,
  readAt: null,
  repliedAt: null,
  archivedAt: null,
  replies: [
    { id: "r1", createdAt: new Date("2026-10-02T00:00:00Z"), body: "Yes", fromVisitor: false, source: "admin", sentBy: "s@x.test" },
  ],
};

const params = { params: { id: "q_1" } };
const patch = (body: unknown) =>
  PATCH(new Request("http://localhost/api/admin/v1/questions/q_1", { method: "PATCH", body: JSON.stringify(body) }), params);

beforeEach(() => {
  vi.clearAllMocks();
  state.principal = { adminId: "admin_1", email: "a@x.test", via: "bearer" };
  db.findUnique.mockResolvedValue(question);
});

describe("/api/admin/v1/questions/[id]", () => {
  it("401s on GET and PATCH without an admin principal", async () => {
    state.principal = null;
    expect((await GET(new Request("http://localhost/x"), params)).status).toBe(401);
    expect((await patch({ action: "read" })).status).toBe(401);
    expect(db.update).not.toHaveBeenCalled();
  });

  it("GET returns the thread and does not mark the question read", async () => {
    const json = await (await GET(new Request("http://localhost/x"), params)).json();
    expect(json.data.question).toMatchObject({
      id: "q_1",
      message: "Do I need to file?",
      unread: true,
      answered: false,
      archived: false,
      pageUrl: null,
      hasAccount: false,
      orders: [],
      earlierQuestions: [],
      replies: [{ id: "r1", createdAt: "2026-10-02T00:00:00.000Z", body: "Yes", fromVisitor: false, source: "admin", sentBy: "s@x.test" }],
    });
    expect(db.update).not.toHaveBeenCalled();
  });

  it("GET 404s for an unknown question", async () => {
    db.findUnique.mockResolvedValue(null);
    const res = await GET(new Request("http://localhost/x"), params);
    expect(res.status).toBe(404);
    expect((await res.json()).error.code).toBe("not_found");
  });

  it.each([
    ["read", "readAt"],
    ["answered", "repliedAt"],
    ["archive", "archivedAt"],
  ])("PATCH %s sets %s", async (action, field) => {
    expect((await patch({ action })).status).toBe(200);
    const data = (db.update.mock.calls[0] as unknown as [{ data: Record<string, unknown> }])[0].data;
    expect(data[field]).toBeInstanceOf(Date);
  });

  it.each([
    ["unread", "readAt"],
    ["unanswered", "repliedAt"],
    ["unarchive", "archivedAt"],
  ])("PATCH %s clears %s", async (action, field) => {
    await patch({ action });
    expect((db.update.mock.calls[0] as unknown as [{ data: unknown }])[0].data).toEqual({ [field]: null });
  });

  it("PATCH rejects unknown actions (incl. prototype keys) and 404s unknown ids", async () => {
    for (const action of ["delete", "toString", 5, undefined]) {
      const res = await patch({ action });
      expect(res.status).toBe(400);
      expect((await res.json()).error.code).toBe("invalid_action");
    }
    expect(db.update).not.toHaveBeenCalled();
    db.findUnique.mockResolvedValue(null);
    expect((await patch({ action: "read" })).status).toBe(404);
  });
});
