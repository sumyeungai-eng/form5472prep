import { beforeEach, describe, expect, it, vi } from "vitest";

// Website-question staff push: fixed phrase + our own topic label only; never
// the question text, the visitor's name or email. A hung push cannot hold the
// response past sendAdminPushBestEffort's bound (tested in src/lib/apns.send.test.ts).

const push = vi.hoisted(() => ({ sendAdminPushBestEffort: vi.fn(async (_p: unknown) => {}) }));
vi.mock("@/lib/apns", () => push);
vi.mock("@/lib/email", () => ({ sendWebsiteQuestionAdminEmail: vi.fn(async () => ({ id: "1" })) }));
vi.mock("@/lib/env", () => ({ env: { adminEmail: "support@example.test", appUrl: "https://app.example.test" } }));
const db = vi.hoisted(() => ({ create: vi.fn() }));
vi.mock("@/lib/prisma", () => ({ prisma: { websiteQuestion: { create: db.create } } }));
vi.mock("@/lib/rateLimit", () => ({
  rateLimit: vi.fn(async () => ({ ok: true })),
  clientIp: () => "127.0.0.1",
  tooManyRequests: () => new Response(null, { status: 429 }),
}));

import { POST } from "./route";

const ask = (body: Record<string, unknown>) =>
  POST(new Request("https://example.test/api/ask", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  }));

beforeEach(() => {
  vi.clearAllMocks();
  db.create.mockResolvedValue({ id: "q_1" });
});

describe("POST /api/ask — staff push", () => {
  it("pushes kind website_question with the question id and no visitor text", async () => {
    const res = await ask({ name: "Jane Visitor", email: "jane@visitor.test", message: "My SSN is 123-45-6789 secret", topic: "billing" });
    expect(res.status).toBe(200);
    expect(push.sendAdminPushBestEffort).toHaveBeenCalledTimes(1);
    const sent = push.sendAdminPushBestEffort.mock.calls[0][0] as Record<string, unknown>;
    expect(sent).toMatchObject({ kind: "website_question", questionId: "q_1", body: "Topic: Billing or refund" });
    const text = JSON.stringify(sent);
    for (const leak of ["Jane", "jane@visitor.test", "secret", "6789"]) expect(text).not.toContain(leak);
  });

  it("does not push when the question could not be stored", async () => {
    db.create.mockRejectedValueOnce(new Error("db down"));
    expect((await ask({ email: "jane@visitor.test", message: "hi" })).status).toBe(200);
    expect(push.sendAdminPushBestEffort).not.toHaveBeenCalled();
  });
});
