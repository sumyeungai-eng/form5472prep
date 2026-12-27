import { NextResponse } from "next/server";
import { extensionDetails } from "@/lib/extensionDetails";
import { getCurrentPartner } from "@/lib/partner/auth";
import { createExtension } from "@/lib/partner/extensions";

export const runtime = "nodejs";

// A Form 7004 order from the dashboard. It is paid at /api/applications/extension/checkout.
export async function POST(req: Request) {
  const partner = await getCurrentPartner();
  if (!partner) return NextResponse.json({ error: "Sign in again" }, { status: 401 });
  const body: unknown = await req.json().catch(() => null);
  if (!body || typeof body !== "object") return NextResponse.json({ error: "Invalid request" }, { status: 400 });
  const { app } = await createExtension(partner, extensionDetails(body as Record<string, unknown>), null);
  return NextResponse.json({ id: app.id });
}
