import { NextResponse } from "next/server";
import { isAdmin } from "@/lib/admin/auth";
import { isValidReminderTaxYear, runCampaign, type Campaign } from "@/lib/reminders";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 300;

export async function POST(req: Request) {
  if (!(await isAdmin())) return NextResponse.json({ error: "unauthorized" }, { status: 401 });

  const body = await req.json().catch(() => ({}));
  const campaign = body?.campaign as Campaign | undefined;
  const taxYear: unknown = body?.taxYear;
  const dryRun = !!body?.dryRun;

  if (campaign !== "january" && campaign !== "march" && campaign !== "april" && campaign !== "september") {
    return NextResponse.json({ error: "invalid campaign" }, { status: 400 });
  }
  if (taxYear !== undefined && !isValidReminderTaxYear(taxYear)) {
    return NextResponse.json({ error: "invalid taxYear" }, { status: 400 });
  }

  const result = await runCampaign({ campaign, taxYear, dryRun });
  return NextResponse.json(result);
}
