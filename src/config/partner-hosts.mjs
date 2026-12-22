// Which hostnames are partner client portals. Shared by next.config.mjs
// (routing), middleware and browser code, none of which can ask the database.
//
// A partner's own address must start with one of these labels
// (sign.theirfirm.com). That keeps the rule static and means it can never
// match www.form5472prep.com or our form5472prep-*.vercel.app deployments.
export const PARTNER_HOST_PREFIXES = ["sign", "portal", "file", "filing", "forms", "clients", "secure", "tax"];

// The shared neutral domain ("" = none): a host, e.g. "sign.example.com" or
// "portal.localhost:3000".
export const NEUTRAL_PORTAL_HOST = (process.env.NEXT_PUBLIC_PARTNER_PORTAL_HOST || "").trim().toLowerCase();

const neutral = NEUTRAL_PORTAL_HOST.split(":")[0].replace(/\./g, "\\.");

/** Regex source (no anchors) matching every portal hostname, lower case, no port. */
export const PORTAL_HOST_PATTERN =
  `(?:(?:${PARTNER_HOST_PREFIXES.join("|")})(?:\\.[a-z0-9-]+){2,}${neutral ? `|${neutral}` : ""})`;
