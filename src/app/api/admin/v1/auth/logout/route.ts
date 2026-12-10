import { getAdminPrincipal } from "@/lib/admin/auth";
import { fail, ok } from "@/lib/admin/api";
import { revokeDeviceSession } from "@/lib/admin/identity";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// iOS sign-out. Bearer sessions only (same check as devices/apns): revokes the
// presenting device token and clears its APNs token on every row sharing it.
export async function POST(req: Request): Promise<Response> {
  try {
    const token = req.headers.get("authorization")?.match(/^Bearer\s+(.+)$/i)?.[1].trim();
    if (!token) return fail(401, "unauthorized", "Admin authentication required");

    const principal = await getAdminPrincipal(req);
    if (!principal || principal.via !== "bearer" || !principal.adminId) {
      return fail(401, "unauthorized", "Admin authentication required");
    }

    await revokeDeviceSession(token);
    return ok({ revoked: true });
  } catch (error) {
    console.error("[admin/v1/auth/logout] sign-out failed", error);
    return fail(500, "internal_error", "Something went wrong");
  }
}
