import crypto from "node:crypto";
import { NextResponse } from "next/server";
import { getCurrentPartner } from "@/lib/partner/auth";
import { LOGO_MAX_BYTES, LOGO_TYPES, logoExtension, logoUrl } from "@/lib/partner/branding";
import { prisma } from "@/lib/prisma";
import { del, makeKey, put } from "@/lib/storage";

export const runtime = "nodejs";

async function setLogo(partner: { id: string; logoKey: string | null }, logoKey: string | null) {
  await prisma.partner.update({ where: { id: partner.id }, data: { logoKey } });
  if (partner.logoKey && partner.logoKey !== logoKey) {
    await del(partner.logoKey).catch((err) => console.warn("[partner/logo] old logo not deleted", err));
  }
}

export async function POST(req: Request) {
  const partner = await getCurrentPartner();
  if (!partner) return NextResponse.json({ error: "Sign in again" }, { status: 401 });

  const file = (await req.formData().catch(() => null))?.get("logo");
  if (!(file instanceof File) || file.size === 0) return NextResponse.json({ error: "Choose a logo file" }, { status: 400 });
  if (file.size > LOGO_MAX_BYTES) return NextResponse.json({ error: "Keep the logo under 500 KB" }, { status: 400 });
  const bytes = new Uint8Array(await file.arrayBuffer());
  const ext = logoExtension(bytes);
  if (!ext) return NextResponse.json({ error: "Use a PNG, JPG or WebP image" }, { status: 400 });

  const hash = crypto.createHash("sha256").update(bytes).digest("hex").slice(0, 16);
  const key = makeKey(["partner-logos", partner.id, `${hash}.${ext}`]);
  await put(key, bytes, LOGO_TYPES[ext]);
  await setLogo(partner, key);
  return NextResponse.json({ logoUrl: logoUrl(partner.id, key) });
}

export async function DELETE() {
  const partner = await getCurrentPartner();
  if (!partner) return NextResponse.json({ error: "Sign in again" }, { status: 401 });
  await setLogo(partner, null);
  return NextResponse.json({ logoUrl: null });
}
