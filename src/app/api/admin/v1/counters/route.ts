import { ok, withAdminAuth } from "@/lib/admin/api";
import { getAdminCounters } from "@/lib/admin/counters";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// Bearer-capable twin of the cookie-only /api/admin/counters (sidebar badges):
// same module, same key names, inside the standard { data } envelope.
export const GET = withAdminAuth(async () =>
  ok(await getAdminCounters(), { headers: { "Cache-Control": "no-store" } }),
);
