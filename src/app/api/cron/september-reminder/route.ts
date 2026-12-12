import { NextResponse } from "next/server";
import { withCronAuth } from "@/lib/cronAuth";
import { runCampaign } from "@/lib/reminders";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 300;

// Triggered by Vercel Cron before the extended filing deadline.
export const GET = withCronAuth("september-reminder", async (issues) => {
  const result = await runCampaign({ campaign: "september" });
  issues.errors += result.errors.length;
  return NextResponse.json(result);
});
