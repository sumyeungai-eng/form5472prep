import { fail, ok, withAdminAuth } from "@/lib/admin/api";
import { applyFaxAction, FAX_LINK_INCLUDE, v1FaxDetail } from "@/lib/admin/faxInbox";
import { prisma } from "@/lib/prisma";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const NO_STORE = { headers: { "Cache-Control": "no-store" } };

const ERROR_CODES = {
  "not found": "not_found",
  "invalid action": "invalid_action",
  "note too long": "note_too_long",
  "record not found": "link_target_not_found",
  "web admin only": "web_admin_only",
} as const;

async function loadFax(id: string) {
  return prisma.receivedFax.findUnique({ where: { id }, include: FAX_LINK_INCLUDE });
}

// Unlike the web detail page, viewing does not mark the fax read;
// send PATCH { action: "read" } for that.
export const GET = withAdminAuth(async (_req, { params }) => {
  const fax = await loadFax(params.id);
  if (!fax) return fail(404, "not_found", "Fax not found");
  return ok({ fax: v1FaxDetail(fax) }, NO_STORE);
});

// Same actions and validation as the web PATCH /api/admin/faxes/[id].
export const PATCH = withAdminAuth(async (req, { params }) => {
  const result = await applyFaxAction(params.id, () => req.json(), { refuseLinkWhenWebOnly: true });
  if (!result.ok) {
    const message =
      result.error === "note too long"
        ? "Note is longer than 1000 characters"
        : result.error === "web admin only"
          ? "This fax's PDF is restricted to the admin website because of its link. Change the link in the web admin."
          : result.error;
    return fail(result.status, ERROR_CODES[result.error], message);
  }
  const fax = await loadFax(params.id);
  if (!fax) return fail(404, "not_found", "Fax not found");
  return ok({ fax: v1FaxDetail(fax) }, NO_STORE);
});
