import { NextResponse } from "next/server";
import { getCurrentPartner } from "@/lib/partner/auth";
import { prisma } from "@/lib/prisma";

export const runtime = "nodejs";

// Revoking is final. The row stays so past calls can still be traced.
export async function DELETE(_: Request, { params }: { params: { id: string } }) {
  const partner = await getCurrentPartner();
  if (!partner) return NextResponse.json({ error: "Sign in again" }, { status: 401 });
  const { count } = await prisma.partnerApiKey.updateMany({
    where: { id: params.id, partnerId: partner.id, revokedAt: null },
    data: { revokedAt: new Date() },
  });
  return count ? NextResponse.json({ ok: true }) : NextResponse.json({ error: "Not found" }, { status: 404 });
}
