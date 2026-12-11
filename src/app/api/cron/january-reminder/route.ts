import { NextResponse } from "next/server";
import { withCronAuth } from "@/lib/cronAuth";
import { runCampaign } from "@/lib/reminders";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 300; // 5 min — enough for hundreds of sends

// Triggered by Vercel Cron once a year on 12 January (second week of January, see vercel.json).
// Vercel Cron requests include `Authorization: Bearer <CRON_SECRET>` when
// CRON_SECRET is set in the project env — verify it.
export const GET = withCronAuth("january-reminder", async (issues) => {
  const result = await runCampaign({ campaign: "january" });
  issues.errors += result.errors.length;
  return NextResponse.json(result);
});
