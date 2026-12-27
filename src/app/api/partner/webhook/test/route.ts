import { NextResponse } from "next/server";
import { getCurrentPartner } from "@/lib/partner/auth";
import { LAST_TRY, sendNotice } from "@/lib/partner/webhook";
import { prisma } from "@/lib/prisma";
import { rateLimit } from "@/lib/rateLimit";

export const runtime = "nodejs";

// Sends a made-up notice now and says how the partner's server answered.
export async function POST() {
  const partner = await getCurrentPartner();
  if (!partner) return NextResponse.json({ error: "Sign in again" }, { status: 401 });
  if (!partner.webhookUrl) return NextResponse.json({ error: "Save an address first" }, { status: 409 });
  const limit = await rateLimit("partner-notice-test", partner.id, 20, 3600);
  if (!limit.ok) return NextResponse.json({ error: "Too many tests. Please wait an hour." }, { status: 429 });

  await prisma.partnerNotice.deleteMany({ where: { partnerId: partner.id, filingId: null } });
  // Booked as the last try, so a failed test is not repeated for a day.
  const { id } = await prisma.partnerNotice.create({
    data: { partnerId: partner.id, status: "ready_to_sign", attempts: LAST_TRY, nextAttemptAt: new Date() },
  });
  await sendNotice(id);
  const notice = await prisma.partnerNotice.findUnique({ where: { id }, select: { deliveredAt: true, lastResult: true } });
  return NextResponse.json({ delivered: !!notice?.deliveredAt, result: notice?.lastResult ?? "Not sent" });
}
