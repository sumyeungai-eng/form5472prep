import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const db = vi.hoisted(() => ({ findFirst: vi.fn(), updateMany: vi.fn() }));
vi.mock("@/lib/prisma", () => ({ prisma: { partner: db } }));

import { accentCss } from "./accent";
import { domainProof, hostServesPartner, logoExtension, normalizePortalDomain, portalDomainConnected, refreshPortalDomain } from "./branding";

beforeEach(() => db.findFirst.mockReset());
afterEach(() => vi.unstubAllGlobals());

describe("normalizePortalDomain", () => {
  it("accepts a partner's own address however it is pasted", () => {
    expect(normalizePortalDomain(" https://Sign.Firm.com/ ")).toBe("sign.firm.com");
    expect(normalizePortalDomain("portal.my-firm.co.uk")).toBe("portal.my-firm.co.uk");
  });
  it.each([
    "firm.com", "www.firm.com", "sign.com", "sign.firm.com/path", "sign.firm.com:8080", "sign.firm.com@evil.test",
    "sign.form5472prep.com", "sign.x.vercel.app", "sign.a.localhost", "sign.10.0.0.1", "sign.-bad.com", "sign..com", "",
  ])("refuses %s", (v) => expect(normalizePortalDomain(v)).toBeNull());
});

describe("hostServesPartner", () => {
  it("asks for the filing's own partner at this host, with and without the port", async () => {
    db.findFirst.mockResolvedValue(null);
    expect(await hostServesPartner("Sign.Firm.com:443", "p1")).toBe(false);
    expect(db.findFirst.mock.calls[0][0].where).toEqual({
      id: "p1", portalDomain: { in: ["sign.firm.com:443", "sign.firm.com"] },
    });
    db.findFirst.mockResolvedValue({ id: "p1" });
    expect(await hostServesPartner("sign.firm.com", "p1")).toBe(true);
  });
  it("never opens a filing that has no partner", async () => {
    expect(await hostServesPartner("sign.firm.com", null)).toBe(false);
    expect(db.findFirst).not.toHaveBeenCalled();
  });
});

describe("logoExtension", () => {
  const bytes = (s: string) => Uint8Array.from(s, (c) => c.charCodeAt(0));
  it("goes by content", () => {
    expect(logoExtension(bytes("\x89PNG\r\n"))).toBe("png");
    expect(logoExtension(bytes("\xff\xd8\xff\xe0"))).toBe("jpg");
    expect(logoExtension(bytes("RIFF1234WEBPVP8 "))).toBe("webp");
    expect(logoExtension(bytes("<svg onload=alert(1)>"))).toBeNull();
    expect(logoExtension(new Uint8Array())).toBeNull();
  });
});

describe("portalDomainConnected", () => {
  const answer = (body: string, status = 200) => vi.stubGlobal("fetch", vi.fn(async () => new Response(body, { status })));
  it("needs this app's own proof for that exact host", async () => {
    answer(domainProof("sign.firm.com"));
    expect(await portalDomainConnected("sign.firm.com")).toBe(true);
    expect(await portalDomainConnected("sign.other.com")).toBe(false);
    answer("<html>parked</html>");
    expect(await portalDomainConnected("sign.firm.com")).toBe(false);
  });
  it("reads a proof that arrives in pieces, and gives up on an endless page", async () => {
    const stream = (next: (i: number) => string | null) => {
      let i = 0;
      return new ReadableStream({
        pull(c) {
          const s = next(i++);
          if (s === null) c.close();
          else c.enqueue(new TextEncoder().encode(s));
        },
      });
    };
    const proof = domainProof("sign.firm.com");
    vi.stubGlobal("fetch", vi.fn(async () => new Response(stream((i) => [proof.slice(0, 32), proof.slice(32), null][i]))));
    expect(await portalDomainConnected("sign.firm.com")).toBe(true);
    vi.stubGlobal("fetch", vi.fn(async () => new Response(stream(() => "x".repeat(50)))));
    expect(await portalDomainConnected("sign.firm.com")).toBe(false);
  });
  it("is false when the address does not resolve", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => { throw new Error("ENOTFOUND"); }));
    expect(await portalDomainConnected("sign.firm.com")).toBe(false);
  });
});

describe("refreshPortalDomain", () => {
  const partner = { id: "p1", portalDomain: "sign.firm.com", portalDomainVerifiedAt: new Date() };
  const recorded = () => db.updateMany.mock.lastCall![0];

  it("stops using a connected address only after two failed tries", async () => {
    const fetch = vi.fn().mockResolvedValue(new Response("parked"));
    vi.stubGlobal("fetch", fetch);
    expect(await refreshPortalDomain(partner)).toBe(false);
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(recorded()).toEqual({ where: { id: "p1", portalDomain: "sign.firm.com" }, data: { portalDomainVerifiedAt: null } });

    fetch.mockReset().mockRejectedValueOnce(new Error("slow")).mockResolvedValueOnce(new Response(domainProof("sign.firm.com")));
    expect(await refreshPortalDomain(partner)).toBe(true);
    expect(recorded().data.portalDomainVerifiedAt).toBeInstanceOf(Date);
  });
});

describe("accentCss", () => {
  it("keeps a dark colour and darkens a light one", () => {
    expect(accentCss("#1e3a8a")).toContain("--accent:30 58 138;");
    expect(accentCss("#ffff00")).not.toContain("--accent:255 255 0;");
    expect(accentCss("#ffffff")).toMatch(/--accent:\d+ \d+ \d+;/);
  });
  it("ignores anything that is not a hex colour", () => {
    expect(accentCss(null)).toBeNull();
    expect(accentCss("red}</style><script>")).toBeNull();
  });
});
