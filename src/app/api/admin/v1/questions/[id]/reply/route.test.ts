import { beforeEach, describe, expect, it, vi } from "vitest";

// The v1 question reply emails a member of the public: it needs a personal
// admin identity and an idempotency key, and a replayed key never re-sends.

const state = vi.hoisted(() => ({
  principal: { adminId: "admin_1", email: "staff@x.test", via: "bearer" } as null | Record<string, unknown>,
  records: new Map<string, { id: string; scope: string; key: string; resultJson: unknown; expiresAt: Date }>(),
  question: null as null | Record<string, unknown>,
  txFails: false,
}));
const email = vi.hoisted(() => ({ sendWebsiteQuestionReplyEmail: vi.fn() }));
const db = vi.hoisted(() => ({
  findUnique: vi.fn(),
  update: vi.fn((args: unknown) => ({ op: "update", args })),
  createReply: vi.fn((args: unknown) => ({ op: "create", args })),
  transaction: vi.fn(),
}));

vi.mock("@/lib/admin/auth", () => ({ getAdminPrincipal: vi.fn(async () => state.principal) }));
vi.mock("@/lib/email", () => email);
vi.mock("@/lib/prisma", () => {
  const k = (scope: string, key: string) => `${scope}::${key}`;
  return {
    prisma: {
      websiteQuestion: { findUnique: db.findUnique, update: db.update },
      websiteQuestionReply: { create: db.createReply },
      $transaction: db.transaction,
      idempotencyRecord: {
        create: vi.fn(async ({ data }: { data: { key: string; scope: string; expiresAt: Date } }) => {
          if (state.records.has(k(data.scope, data.key))) throw Object.assign(new Error("dupe"), { code: "P2002" });
          const row = { id: `r${state.records.size + 1}`, scope: data.scope, key: data.key, resultJson: null, expiresAt: data.expiresAt };
          state.records.set(k(data.scope, data.key), row);
          return { id: row.id };
        }),
        findUnique: vi.fn(async ({ where }: { where: { scope_key: { scope: string; key: string } } }) =>
          state.records.get(k(where.scope_key.scope, where.scope_key.key)) ?? null),
        deleteMany: vi.fn(async ({ where }: { where: { id: string } }) => {
          state.records.forEach((row, key) => { if (row.id === where.id) state.records.delete(key); });
          return { count: 1 };
        }),
        update: vi.fn(async ({ where, data }: { where: { id: string }; data: { resultJson: unknown } }) => {
          state.records.forEach((row) => { if (row.id === where.id) row.resultJson = data.resultJson; });
          return {};
        }),
      },
    },
  };
});

import { POST } from "./route";

const question = {
  id: "q_1",
  email: "visitor@example.test",
  name: "Ana Lopez",
  message: "Do I need to file?",
  createdAt: new Date("2026-10-01T10:00:00Z"),
  readAt: null,
};

function post(body: unknown, headers: Record<string, string> = {}) {
  return POST(
    new Request("http://localhost/api/admin/v1/questions/q_1/reply", {
      method: "POST",
      headers: { "Content-Type": "application/json", authorization: "Bearer t", ...headers },
      body: JSON.stringify(body),
    }),
    { params: { id: "q_1" } },
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  state.principal = { adminId: "admin_1", email: "staff@x.test", via: "bearer" };
  state.records.clear();
  db.findUnique.mockResolvedValue(question);
  email.sendWebsiteQuestionReplyEmail.mockResolvedValue({ id: "re_1" });
  db.transaction.mockImplementation(async () => [
    { id: "rep_1", createdAt: new Date("2026-12-10T00:00:00Z"), body: "Yes.", fromVisitor: false, source: "admin", sentBy: "staff@x.test" },
    {},
  ]);
});

describe("POST /api/admin/v1/questions/[id]/reply", () => {
  it("401s without an admin principal", async () => {
    state.principal = null;
    const res = await post({ body: "Yes." }, { "Idempotency-Key": "k1" });
    expect(res.status).toBe(401);
    expect((await res.json()).error.code).toBe("unauthorized");
    expect(email.sendWebsiteQuestionReplyEmail).not.toHaveBeenCalled();
  });

  it("requires a personal admin identity (legacy password login is refused)", async () => {
    state.principal = { adminId: null, email: null, via: "legacy-password" };
    const res = await post({ body: "Yes." }, { "Idempotency-Key": "k1" });
    expect(res.status).toBe(403);
    expect((await res.json()).error.code).toBe("identity_required");
    expect(email.sendWebsiteQuestionReplyEmail).not.toHaveBeenCalled();
  });

  it("requires an idempotency key and sends nothing without one", async () => {
    const res = await post({ body: "Yes." });
    expect(res.status).toBe(400);
    expect((await res.json()).error.code).toBe("idempotency_key_required");
    expect(email.sendWebsiteQuestionReplyEmail).not.toHaveBeenCalled();
  });

  it("validates the reply like the web form", async () => {
    expect((await (await post({ body: "   " }, { "Idempotency-Key": "k1" })).json()).error.code).toBe("reply_empty");
    expect((await (await post({ body: "x".repeat(10_001) }, { "Idempotency-Key": "k1" })).json()).error.code).toBe("reply_too_long");
    expect(email.sendWebsiteQuestionReplyEmail).not.toHaveBeenCalled();
  });

  it("sends exactly like the web reply, records it, and a replay does not re-send", async () => {
    const first = await post({ body: "  Yes.  " }, { "Idempotency-Key": "k1" });
    expect(first.status).toBe(200);
    const json = await first.json();
    expect(json.data).toMatchObject({
      questionId: "q_1",
      recorded: true,
      replayed: false,
      reply: { id: "rep_1", body: "Yes.", fromVisitor: false, source: "admin", sentBy: "staff@x.test" },
    });
    expect(typeof json.data.repliedAt).toBe("string");
    expect(email.sendWebsiteQuestionReplyEmail).toHaveBeenCalledTimes(1);
    expect(email.sendWebsiteQuestionReplyEmail).toHaveBeenCalledWith({
      to: "visitor@example.test",
      name: "Ana Lopez",
      reply: "Yes.",
      originalMessage: "Do I need to file?",
      askedAt: question.createdAt,
    });
    expect(db.createReply).toHaveBeenCalledWith({
      data: { questionId: "q_1", body: "Yes.", sentBy: "staff@x.test" },
    });

    const replay = await post({ body: "Yes." }, { "Idempotency-Key": "k1" });
    expect(replay.status).toBe(200);
    expect((await replay.json()).data.replayed).toBe(true);
    expect(email.sendWebsiteQuestionReplyEmail).toHaveBeenCalledTimes(1);
    expect(db.transaction).toHaveBeenCalledTimes(1);
  });

  it("accepts the key in the body as idempotencyKey too", async () => {
    expect((await post({ body: "Yes.", idempotencyKey: "kb" })).status).toBe(200);
    expect((await post({ body: "Yes.", idempotencyKey: "kb" })).status).toBe(200);
    expect(email.sendWebsiteQuestionReplyEmail).toHaveBeenCalledTimes(1);
  });

  it("409s while the same key is still in flight", async () => {
    state.records.set("question:q_1:reply::k1", { id: "r9", scope: "question:q_1:reply", key: "k1", resultJson: null, expiresAt: new Date(Date.now() + 60_000) });
    const res = await post({ body: "Yes." }, { "Idempotency-Key": "k1" });
    expect(res.status).toBe(409);
    expect((await res.json()).error.code).toBe("operation_in_progress");
    expect(email.sendWebsiteQuestionReplyEmail).not.toHaveBeenCalled();
  });

  it("a failed email saves nothing and frees the key for a retry", async () => {
    email.sendWebsiteQuestionReplyEmail.mockRejectedValueOnce(new Error("resend down"));
    const res = await post({ body: "Yes." }, { "Idempotency-Key": "k1" });
    expect(res.status).toBe(502);
    expect((await res.json()).error.code).toBe("email_failed");
    expect(db.transaction).not.toHaveBeenCalled();
    expect(state.records.size).toBe(0);
    expect((await post({ body: "Yes." }, { "Idempotency-Key": "k1" })).status).toBe(200);
    expect(email.sendWebsiteQuestionReplyEmail).toHaveBeenCalledTimes(2);
  });

  it("404s for an unknown question without sending", async () => {
    db.findUnique.mockResolvedValue(null);
    const res = await post({ body: "Yes." }, { "Idempotency-Key": "k1" });
    expect(res.status).toBe(404);
    expect((await res.json()).error.code).toBe("not_found");
    expect(email.sendWebsiteQuestionReplyEmail).not.toHaveBeenCalled();
  });

  it("if saving fails after the email went out, it reports recorded:false and never re-sends", async () => {
    db.transaction.mockRejectedValueOnce(new Error("db down"));
    const res = await post({ body: "Yes." }, { "Idempotency-Key": "k1" });
    expect(res.status).toBe(200);
    expect((await res.json()).data).toMatchObject({ recorded: false, reply: null, replayed: false });
    const replay = await post({ body: "Yes." }, { "Idempotency-Key": "k1" });
    expect((await replay.json()).data).toMatchObject({ recorded: false, replayed: true });
    expect(email.sendWebsiteQuestionReplyEmail).toHaveBeenCalledTimes(1);
  });
});
