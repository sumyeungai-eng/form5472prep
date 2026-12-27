import { NextResponse } from "next/server";
import { isPiiCryptoConfigured } from "@/lib/crypto/pii";
import { getCurrentPartner } from "@/lib/partner/auth";
import { cleanWebhookUrl, saveWebhook } from "@/lib/partner/webhook";
import { prisma } from "@/lib/prisma";

export const runtime = "nodejs";

// Saves the address that gets status notices. The signing secret is in this response only.
export async function POST(req: Request) {
  const partner = await getCurrentPartner();
  if (!partner) return NextResponse.json({ error: "Sign in again" }, { status: 401 });
  const { url } = await req.json().catch(() => ({}));
  const address = cleanWebhookUrl(url);
  if (!address) {
    return NextResponse.json({ error: "Enter a full https:// address on your own domain, without a port or password" }, { status: 400 });
  }
  if (!isPiiCryptoConfigured()) {
    return NextResponse.json({ error: "Notices can't be set up right now. Please try again later." }, { status: 503 });
  }
  const secret = await saveWebhook(partner.id, address);
  return NextResponse.json({ secret }, { headers: { "Cache-Control": "no-store" } });
}

export async function DELETE() {
  const partner = await getCurrentPartner();
  if (!partner) return NextResponse.json({ error: "Sign in again" }, { status: 401 });
  await prisma.partner.update({ where: { id: partner.id }, data: { webhookUrl: null, webhookSecret: null } });
  return NextResponse.json({ ok: true });
}
