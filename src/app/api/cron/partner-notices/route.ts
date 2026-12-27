import { NextResponse } from "next/server";
import { withCronAuth } from "@/lib/cronAuth";
import { opsErrorClass } from "@/lib/errorAlert";
import { queueNotices, sendDueNotices } from "@/lib/partner/webhook";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

// Every 5 minutes (vercel.json): tells partners' servers about filings whose status changed.
export const GET = withCronAuth("partner-notices", async (issues) => {
  // Notices already waiting still go out when looking for new ones fails.
  const queued = await queueNotices().catch((err) => {
    issues.errors++;
    issues.errorDetails.push({ errorClass: opsErrorClass(err), message: "Could not look for changed filings" });
    return 0;
  });
  const sent = await sendDueNotices();
  issues.errors += sent.errors;
  if (sent.gaveUp) {
    issues.attention += sent.gaveUp;
    issues.safeAlertDetails = [`${sent.gaveUp} partner status notice(s) not delivered after a day of tries. The partner can send them again from their API page.`];
  }
  return NextResponse.json({ queued, ...sent });
});
