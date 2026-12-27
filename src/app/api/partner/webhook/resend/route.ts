import { NextResponse } from "next/server";
import { getCurrentPartner } from "@/lib/partner/auth";
import { prisma } from "@/lib/prisma";

export const runtime = "nodejs";

// Books every undelivered notice again, for example after the partner's server was down. The cron sends them.
export async function POST() {
  const partner = await getCurrentPartner();
  if (!partner) return NextResponse.json({ error: "Sign in again" }, { status: 401 });
  if (!partner.webhookUrl) return NextResponse.json({ error: "Save an address first" }, { status: 409 });
  const { count } = await prisma.partnerNotice.updateMany({
    where: { partnerId: partner.id, filingId: { not: null }, deliveredAt: null },
    data: { attempts: 0, nextAttemptAt: new Date() },
  });
  return NextResponse.json({ booked: count });
}
