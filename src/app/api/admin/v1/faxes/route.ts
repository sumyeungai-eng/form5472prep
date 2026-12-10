import type { Prisma } from "@prisma/client";
import { fail, ok, withAdminAuth } from "@/lib/admin/api";
import { FAX_LINK_INCLUDE, faxViewWhere, isFaxView, v1FaxRow } from "@/lib/admin/faxInbox";
import { decodeV1Cursor, parseV1Limit, v1Page } from "@/lib/admin/v1Cursor";
import { prisma } from "@/lib/prisma";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// Bearer twin of the /admin/faxes list; newest received first.
export const GET = withAdminAuth(async (req) => {
  const url = new URL(req.url);
  const filter = url.searchParams.get("filter") ?? "unread";
  if (!isFaxView(filter)) return fail(400, "invalid_request", "filter must be unread, all or archived");
  const limit = parseV1Limit(url.searchParams.get("limit"));
  if (limit === null) return fail(400, "invalid_request", "limit must be an integer");
  const cursorRaw = url.searchParams.get("cursor");
  const cursor = cursorRaw ? decodeV1Cursor(cursorRaw) : null;
  if (cursorRaw && !cursor) return fail(400, "invalid_request", "Invalid faxes cursor");

  const and: Prisma.ReceivedFaxWhereInput[] = [faxViewWhere(filter)];
  if (cursor) {
    and.push({ OR: [{ receivedAt: { lt: cursor.at } }, { receivedAt: cursor.at, id: { lt: cursor.id } }] });
  }

  const rows = await prisma.receivedFax.findMany({
    where: { AND: and },
    orderBy: [{ receivedAt: "desc" }, { id: "desc" }],
    take: limit + 1,
    include: FAX_LINK_INCLUDE,
  });
  const { page, nextCursor } = v1Page(rows, limit, (r) => r.receivedAt);
  return ok({ items: page.map(v1FaxRow), nextCursor }, { headers: { "Cache-Control": "no-store" } });
});
