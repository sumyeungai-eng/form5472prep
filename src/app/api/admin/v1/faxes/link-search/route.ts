import { ok, withAdminAuth } from "@/lib/admin/api";
import { faxLinkSearch } from "@/lib/admin/faxInbox";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// Same search as the web /api/admin/faxes/link-search (results [] when q is
// shorter than 2 or longer than 100 characters).
export const GET = withAdminAuth(async (req) => {
  const results = await faxLinkSearch(new URL(req.url).searchParams.get("q"));
  return ok({ results }, { headers: { "Cache-Control": "no-store" } });
});
