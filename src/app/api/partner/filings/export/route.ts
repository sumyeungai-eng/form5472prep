import { NextResponse } from "next/server";
import { visibleTo } from "@/lib/partner/api";
import { getCurrentPartner } from "@/lib/partner/auth";
import { filingsCsv } from "@/lib/partner/csv";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  const partner = await getCurrentPartner();
  if (!partner) return NextResponse.json({ error: "Sign in again" }, { status: 401 });
  return filingsCsv(visibleTo({ partner, test: false }));
}
