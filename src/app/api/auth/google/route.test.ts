import { beforeEach, describe, expect, it, vi } from "vitest";
import { POST } from "./route";

const db = vi.hoisted(() => ({ upsert: vi.fn(), findFirst: vi.fn(), count: vi.fn(), createDraft: vi.fn() }));
vi.mock("@/lib/prisma", () => ({ prisma: { user: { upsert: db.upsert }, filing: { findFirst: db.findFirst, count: db.count } } }));
vi.mock("@/lib/session", () => ({ getOrCreateSessionId: () => "s1", setUserCookie: vi.fn() }));
vi.mock("@/lib/findOrCreateDraft", () => ({ findOrCreateDraftFiling: db.createDraft }));
vi.mock("google-auth-library", () => ({
  OAuth2Client: class {
    async verifyIdToken() {
      return { getPayload: () => ({ email: "buyer@example.test" }) };
    }
  },
}));

const post = (intent: string) => POST(new Request("https://example.test/api/auth/google", {
  method: "POST", body: JSON.stringify({ credential: "verified", intent }),
}));

describe("Google sign-in draft lookup", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubEnv("NEXT_PUBLIC_GOOGLE_OAUTH_CLIENT_ID", "test-client");
    db.upsert.mockResolvedValue({ id: "u1" });
    db.count.mockResolvedValue(1);
    db.findFirst.mockImplementation(async ({ where }) => where.prepaidPaymentRef === null ? null : { id: "prepaid" });
  });

  it("excludes prepaid drafts for start intent and sends returning customers to their filings", async () => {
    const res = await post("start");
    expect(await res.json()).toMatchObject({ filingId: null, outcome: "go-to-filings" });
    expect(db.findFirst).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({ status: "DRAFT", prepaidPaymentRef: null }),
      orderBy: { updatedAt: "desc" },
    }));
    expect(db.createDraft).not.toHaveBeenCalled();
  });

  it("retains the existing lookup for signin intent", async () => {
    const res = await post("signin");
    expect(await res.json()).toMatchObject({ filingId: "prepaid" });
    expect(db.findFirst.mock.calls[0][0].where).not.toHaveProperty("prepaidPaymentRef");
  });
});
