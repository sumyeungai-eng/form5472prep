import { NextResponse } from "next/server";
import { withCronAuth } from "@/lib/cronAuth";
import { runCampaign } from "@/lib/reminders";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 300;

// Triggered by Vercel Cron in mid-March — second touch before the
// April 15 filing deadline. Uses the same CRON_SECRET guard.
export const GET = withCronAuth("march-reminder", async (issues) => {
  const result = await runCampaign({ campaign: "march" });
  issues.errors += result.errors.length;
  return NextResponse.json(result);
});
