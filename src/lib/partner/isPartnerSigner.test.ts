import { beforeEach, describe, expect, it, vi } from "vitest";

const jar = vi.hoisted(() => new Map<string, string>());
vi.mock("next/headers", () => ({
  cookies: () => ({ get: (name: string) => (jar.has(name) ? { value: jar.get(name) } : undefined), set: vi.fn() }),
}));
const db = vi.hoisted(() => ({ filing: vi.fn(), user: vi.fn() }));
vi.mock("@/lib/prisma", () => ({ prisma: { filing: { findUnique: db.filing }, user: { findUnique: db.user } } }));
const auth = vi.hoisted(() => ({ getCurrentPartner: vi.fn() }));
vi.mock("@/lib/partner/auth", () => auth);

import { isPartnerSigner, makeUserToken } from "@/lib/session";

describe("isPartnerSigner", () => {
  beforeEach(() => {
    jar.clear();
    auth.getCurrentPartner.mockReset().mockResolvedValue(null);
    db.filing.mockReset().mockResolvedValue({ partnerId: "p1", partner: { email: "Desk@acme.test" } });
    db.user.mockReset();
  });

  it("is the partner with a portal session, but not another partner", async () => {
    auth.getCurrentPartner.mockResolvedValue({ id: "p1", name: "Acme", company: null });
    expect(await isPartnerSigner("f1")).toBe(true);
    auth.getCurrentPartner.mockResolvedValue({ id: "p2", name: "Other", company: null });
    expect(await isPartnerSigner("f1")).toBe(false);
  });

  it("is an account on the partner's email, but not the client's", async () => {
    jar.set("fs_user", makeUserToken("u1"));
    db.user.mockResolvedValue({ id: "u1", email: "desk@acme.test" });
    expect(await isPartnerSigner("f1")).toBe(true);
    db.user.mockResolvedValue({ id: "u1", email: "client@client.test" });
    expect(await isPartnerSigner("f1")).toBe(false);
  });

  it("is never true for a filing without a partner, or a client with only an invite", async () => {
    expect(await isPartnerSigner("f1")).toBe(false);
    jar.set("fs_user", makeUserToken("u1"));
    db.user.mockResolvedValue({ id: "u1", email: "desk@acme.test" });
    db.filing.mockResolvedValue({ partnerId: null, partner: null });
    expect(await isPartnerSigner("f1")).toBe(false);
  });
});
