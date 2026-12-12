import { NextResponse } from "next/server";
import { withCronAuth } from "@/lib/cronAuth";
import { runCampaign } from "@/lib/reminders";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 300;

// Triggered by Vercel Cron after the original filing deadline.
export const GET = withCronAuth("april-reminder", async (issues) => {
  const result = await runCampaign({ campaign: "april" });
  issues.errors += result.errors.length;
  return NextResponse.json(result);
});
