import { beforeEach, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({ filing: vi.fn(), partner: vi.fn(), consume: vi.fn() }));
vi.mock("@/lib/prisma", () => ({ prisma: { filing: { findUnique: m.filing }, partner: { findFirst: m.partner } } }));
vi.mock("@/lib/filingInvite", async (original) => ({
  ...(await original<typeof import("@/lib/filingInvite")>()),
  consumeFilingInvite: m.consume,
}));

import { GET } from "./route";

const open = async (host: string) => {
  const res = await GET(new Request(`https://${host}/invite/tok`, { headers: { host } }), { params: { token: "tok" } });
  return { location: res.headers.get("location"), cookie: res.headers.get("set-cookie") };
};
const own = { portalDomain: "sign.acme.com", portalDomainVerifiedAt: new Date() };

beforeEach(() => {
  m.consume.mockReset().mockResolvedValue({ filingId: "f1", scope: "sign" });
  m.filing.mockReset().mockResolvedValue({ inviteExpiresAt: new Date(Date.now() + 1e6), partnerId: "p1", partner: own });
  // Only p1 at sign.acme.com exists.
  m.partner.mockReset().mockImplementation(async ({ where }) =>
    where.id === "p1" && where.portalDomain.in.includes("sign.acme.com") ? { id: "p1" } : null);
});

it("opens the partner's filing on the partner's own address", async () => {
  const res = await open("sign.acme.com");
  expect(res.location).toBe("https://sign.acme.com/filings/f1/sign");
  expect(res.cookie).toContain("fs_invite=");
});

it("refuses it on another partner's address, without a cookie", async () => {
  expect(await open("sign.other.com")).toEqual({ location: "https://sign.other.com/portal/expired", cookie: null });
});

it("refuses a retail filing on a partner's address", async () => {
  m.filing.mockResolvedValue({ inviteExpiresAt: new Date(Date.now() + 1e6), partnerId: null, partner: null });
  expect(await open("sign.acme.com")).toEqual({ location: "https://sign.acme.com/portal/expired", cookie: null });
});

it("moves a main-site link to the verified address, and leaves it here until then", async () => {
  expect((await open("www.form5472prep.com")).location).toBe("https://sign.acme.com/invite/tok");
  m.filing.mockResolvedValue({
    inviteExpiresAt: new Date(Date.now() + 1e6), partnerId: "p1", partner: { ...own, portalDomainVerifiedAt: null },
  });
  expect((await open("www.form5472prep.com")).location).toBe("https://www.form5472prep.com/filings/f1/sign");
});
