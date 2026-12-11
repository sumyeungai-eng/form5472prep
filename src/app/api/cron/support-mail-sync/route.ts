import { NextResponse } from "next/server";
import { withCronAuth } from "@/lib/cronAuth";
import { runSupportMailSyncIfNewMail } from "@/lib/supportMail/run";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 120;

// Every 10 minutes (vercel.json): if the support@ mailbox has new mail, read
// the last few days and attach email answers / customer follow-ups to
// /admin/questions. A quiet mailbox is checked over IMAP only, without waking
// the scale-to-zero database. Opening the Questions pages also triggers a check.
export const GET = withCronAuth("support-mail-sync", async (issues) => {
  const result = await runSupportMailSyncIfNewMail();
  const failed = result.configured && !result.ok;
  if (failed) issues.errors++;
  return NextResponse.json(result, { status: failed ? 500 : 200 });
});
