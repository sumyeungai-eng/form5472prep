import { NextResponse } from "next/server";
import { withCronAuth } from "@/lib/cronAuth";
import { refreshPortalDomain } from "@/lib/partner/branding";
import { prisma } from "@/lib/prisma";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

// Hourly (vercel.json): connects partners' new web addresses and stops using
// ones that no longer reach us, so client links are never sent to them.
export const GET = withCronAuth("partner-domains", async (issues) => {
  const partners = await prisma.partner.findMany({
    where: { active: true, portalDomain: { not: null } },
    select: { id: true, portalDomain: true, portalDomainVerifiedAt: true },
  });
  const results = await Promise.all(partners.map(async (p) => {
    const connected = await refreshPortalDomain({ ...p, portalDomain: p.portalDomain! });
    return { connected, lost: !connected && p.portalDomainVerifiedAt !== null };
  }));
  const lost = results.filter((r) => r.lost).length;
  if (lost) {
    issues.attention += lost;
    issues.safeAlertDetails = [`${lost} partner web address(es) stopped connecting. See /admin/partners.`];
  }
  return NextResponse.json({ checked: results.length, connected: results.filter((r) => r.connected).length, lost });
});
