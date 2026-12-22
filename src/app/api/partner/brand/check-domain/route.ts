import { NextResponse } from "next/server";
import { getCurrentPartner } from "@/lib/partner/auth";
import { refreshPortalDomain } from "@/lib/partner/branding";

export const runtime = "nodejs";

// "Check connection". The partner-domains cron repeats it every hour.
export async function POST() {
  const partner = await getCurrentPartner();
  if (!partner) return NextResponse.json({ error: "Sign in again" }, { status: 401 });
  if (!partner.portalDomain) return NextResponse.json({ error: "Save a web address first" }, { status: 400 });

  const connected = await refreshPortalDomain({ ...partner, portalDomain: partner.portalDomain });
  return NextResponse.json({ connected });
}
