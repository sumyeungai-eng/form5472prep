import crypto from "node:crypto";
import { prisma } from "@/lib/prisma";
import { PARTNER_HOST_PREFIXES } from "@/config/partner-hosts.mjs";
import { partnerDisplayName } from "@/lib/partner/displayName";
import { hostOrigin, isNeutralPortalHost } from "@/lib/partner/portalHost";

// What a partner's client sees on the intake and signing pages. The partner
// edits it on /partner/branding.
export type ClientBrand = {
  name: string;
  logoUrl: string | null;
  accentColor: string | null;
  email: string | null;
  phone: string | null;
};

export const clientBrandSelect = {
  id: true, name: true, company: true, brandName: true, brandReplyTo: true,
  logoKey: true, accentColor: true, contactPhone: true,
} as const;

export function clientBrand(p: {
  id: string; name: string; company: string | null; brandName: string | null; brandReplyTo: string | null;
  logoKey: string | null; accentColor: string | null; contactPhone: string | null;
}): ClientBrand {
  return {
    name: partnerDisplayName(p),
    logoUrl: logoUrl(p.id, p.logoKey),
    accentColor: p.accentColor,
    email: p.brandReplyTo,
    phone: p.contactPhone,
  };
}

// The key ends in a content hash, so a new logo gets a new URL.
export function logoUrl(partnerId: string, logoKey: string | null): string | null {
  return logoKey ? `/api/portal/logo/${partnerId}?v=${logoKey.split("/").pop()?.split(".")[0]}` : null;
}

export const LOGO_MAX_BYTES = 500 * 1024;
export const LOGO_TYPES = { png: "image/png", jpg: "image/jpeg", webp: "image/webp" } as const;

// By content, not by name or claimed type. No SVG: it can carry script.
export function logoExtension(b: Uint8Array): keyof typeof LOGO_TYPES | null {
  const ascii = (from: number, to: number) => Buffer.from(b.slice(from, to)).toString("latin1");
  if (b[0] === 0x89 && ascii(1, 4) === "PNG") return "png";
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return "jpg";
  if (ascii(0, 4) === "RIFF" && ascii(8, 12) === "WEBP") return "webp";
  return null;
}

// Accepts what people paste (https://Sign.Firm.com/). Returns null when it
// can't be a partner address.
export function normalizePortalDomain(raw: string): string | null {
  const host = raw.trim().toLowerCase().replace(/^https?:\/\//, "").replace(/\/+$/, "");
  const label = "[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?";
  const ok = new RegExp(`^(?:${PARTNER_HOST_PREFIXES.join("|")})(?:\\.${label})+\\.[a-z][a-z0-9-]*[a-z0-9]$`).test(host);
  if (!ok || host.length > 253) return null;
  if (/(^|\.)(form5472prep\.com|vercel\.app|localhost)$/.test(host) || isNeutralPortalHost(host)) return null;
  return host;
}

// An address opens only its own partner's filings; the neutral domain opens
// any partner's.
export async function hostServesPartner(host: string, partnerId: string | null): Promise<boolean> {
  if (!partnerId) return false;
  if (isNeutralPortalHost(host)) return true;
  const h = host.toLowerCase();
  const owner = await prisma.partner.findFirst({
    where: { id: partnerId, portalDomain: { in: [h, h.split(":")[0]] } },
    select: { id: true },
  });
  return !!owner;
}

// Served by /portal/check. Only this app can produce it, so reading it back
// over https proves the address reaches us with a working certificate.
export function domainProof(host: string): string {
  const secret = process.env.SESSION_SECRET || "dev-only-session-secret-please-override-in-production-with-openssl-rand";
  return crypto.createHmac("sha256", secret).update(`partner-domain:${host.toLowerCase()}`).digest("hex");
}

// https only, certificate checked, no redirects, and the caller learns only
// yes or no, so a partner cannot use this to read anything else.
export async function portalDomainConnected(domain: string): Promise<boolean> {
  try {
    const res = await fetch(`${hostOrigin(domain)}/portal/check`, {
      redirect: "manual", cache: "no-store", signal: AbortSignal.timeout(8000),
    });
    const proof = domainProof(domain);
    // Stop once there is more than the proof; never buffer whatever else is there.
    const reader = res.body?.getReader();
    let body = "";
    while (reader && body.length <= proof.length) {
      const { done, value } = await reader.read();
      if (done) break;
      body += Buffer.from(value).toString("latin1");
    }
    void reader?.cancel().catch(() => {});
    return res.status === 200 && body === proof;
  } catch {
    return false;
  }
}

// Checks the address and records the result. Links use it only while the last
// check passed: a lapsed or repointed domain must not keep receiving them.
export async function refreshPortalDomain(partner: { id: string; portalDomain: string; portalDomainVerifiedAt: Date | null }) {
  // A second try before dropping a working address over one slow response.
  const connected = (await portalDomainConnected(partner.portalDomain)) ||
    (partner.portalDomainVerifiedAt !== null && (await portalDomainConnected(partner.portalDomain)));
  // Matching the domain too: it may have been changed while we were checking.
  await prisma.partner.updateMany({
    where: { id: partner.id, portalDomain: partner.portalDomain },
    data: { portalDomainVerifiedAt: connected ? new Date() : null },
  });
  return connected;
}
