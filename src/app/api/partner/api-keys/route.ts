import { NextResponse } from "next/server";
import { hashApiKey, newApiKey } from "@/lib/partner/api";
import { getCurrentPartner } from "@/lib/partner/auth";
import { prisma } from "@/lib/prisma";

export const runtime = "nodejs";

const MAX_KEYS = 5;

// Creates a key. The key itself is in this response only; we keep a hash.
export async function POST(req: Request) {
  const partner = await getCurrentPartner();
  if (!partner) return NextResponse.json({ error: "Sign in again" }, { status: 401 });
  const { name, test } = await req.json().catch(() => ({}));
  const label = typeof name === "string" ? name.trim() : "";
  if (!label || label.length > 60) return NextResponse.json({ error: "Name the key, in up to 60 characters" }, { status: 400 });
  if (await prisma.partnerApiKey.count({ where: { partnerId: partner.id, revokedAt: null } }) >= MAX_KEYS) {
    return NextResponse.json({ error: `You can have ${MAX_KEYS} keys at a time. Revoke one first.` }, { status: 409 });
  }
  const key = newApiKey(test === true);
  await prisma.partnerApiKey.create({
    data: { partnerId: partner.id, name: label, hash: hashApiKey(key), last4: key.slice(-4), test: test === true },
  });
  return NextResponse.json({ key }, { headers: { "Cache-Control": "no-store" } });
}
