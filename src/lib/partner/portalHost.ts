// Domains that serve partner clients' invite, intake and sign pages, so a
// client never sees form5472prep.com: each partner's own address, plus one
// shared neutral domain (NEXT_PUBLIC_PARTNER_PORTAL_HOST; unset = none).
// The host rule lives in src/config/partner-hosts.mjs, shared with next.config.
import { NEUTRAL_PORTAL_HOST, PORTAL_HOST_PATTERN } from "@/config/partner-hosts.mjs";

const PORTAL_HOST_RE = new RegExp(`^${PORTAL_HOST_PATTERN}$`);

const hostnameOf = (host: string) => host.toLowerCase().split(":")[0];

export function isPortalHost(hostOrHostname: string | null | undefined): boolean {
  return !!hostOrHostname && PORTAL_HOST_RE.test(hostnameOf(hostOrHostname));
}

export function isNeutralPortalHost(host: string): boolean {
  return !!NEUTRAL_PORTAL_HOST && hostnameOf(host) === hostnameOf(NEUTRAL_PORTAL_HOST);
}

export function hostOrigin(host: string): string {
  const name = hostnameOf(host);
  return `${name === "localhost" || name.endsWith(".localhost") ? "http" : "https"}://${host.toLowerCase()}`;
}

export function portalOrigin(): string | null {
  return NEUTRAL_PORTAL_HOST ? hostOrigin(NEUTRAL_PORTAL_HOST) : null;
}

// Where this partner's client links open: their own verified address, else the
// neutral domain, else null (the main site).
export function partnerPortalOrigin(
  partner: { portalDomain?: string | null; portalDomainVerifiedAt?: Date | null } | null | undefined,
): string | null {
  return partner?.portalDomain && partner.portalDomainVerifiedAt ? hostOrigin(partner.portalDomain) : portalOrigin();
}

// For client components: true when the page is being viewed on the portal.
export function onPortalHost(): boolean {
  return typeof window !== "undefined" && isPortalHost(window.location.hostname);
}
