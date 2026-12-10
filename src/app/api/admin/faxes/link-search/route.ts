import { NextResponse } from "next/server";
import { isAdmin } from "@/lib/admin/auth";
import { faxLinkSearch } from "@/lib/admin/faxInbox";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// Logic shared with /api/admin/v1/faxes/link-search (src/lib/admin/faxInbox.ts).
export async function GET(req: Request) {
  if (!(await isAdmin())) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }

  const results = await faxLinkSearch(new URL(req.url).searchParams.get("q"));
  return NextResponse.json({ results });
}
