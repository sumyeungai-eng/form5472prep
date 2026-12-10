import type { Prisma } from "@prisma/client";
import { fail, ok, withAdminAuth } from "@/lib/admin/api";
import { decodeV1Cursor, parseV1Limit, v1Page } from "@/lib/admin/v1Cursor";
import { isQuestionView, orderSummaryByEmail, QUESTION_VIEWS } from "@/lib/admin/websiteQuestions";
import { questionPreview, v1QuestionState } from "@/lib/admin/websiteQuestionActions";
import { prisma } from "@/lib/prisma";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// Bearer twin of the /admin/questions list. filter = the web tabs
// (open = "To answer", answered, archived, all); newest first.
export const GET = withAdminAuth(async (req) => {
  const url = new URL(req.url);
  const filterRaw = url.searchParams.get("filter") ?? "open";
  if (!isQuestionView(filterRaw)) {
    return fail(400, "invalid_request", "filter must be open, answered, archived or all");
  }
  const limit = parseV1Limit(url.searchParams.get("limit"));
  if (limit === null) return fail(400, "invalid_request", "limit must be an integer");
  const cursorRaw = url.searchParams.get("cursor");
  const cursor = cursorRaw ? decodeV1Cursor(cursorRaw) : null;
  if (cursorRaw && !cursor) return fail(400, "invalid_request", "Invalid questions cursor");

  const and: Prisma.WebsiteQuestionWhereInput[] = [QUESTION_VIEWS[filterRaw].where];
  if (cursor) {
    and.push({ OR: [{ createdAt: { lt: cursor.at } }, { createdAt: cursor.at, id: { lt: cursor.id } }] });
  }

  const rows = await prisma.websiteQuestion.findMany({
    where: { AND: and },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    take: limit + 1,
    include: { _count: { select: { replies: { where: { fromVisitor: false } } } } },
  });
  const { page, nextCursor } = v1Page(rows, limit, (r) => r.createdAt);
  const orders = await orderSummaryByEmail(page.map((q) => q.email));

  const items = page.map((q) => {
    const order = orders.get(q.email.toLowerCase());
    return {
      id: q.id,
      createdAt: q.createdAt.toISOString(),
      name: q.name ?? null,
      email: q.email,
      topic: q.topic ?? null,
      preview: questionPreview(q.message),
      ...v1QuestionState(q),
      staffReplyCount: q._count.replies,
      paidOrders: order?.paidOrders ?? 0,
      draftOrders: order?.drafts ?? 0,
    };
  });

  return ok({ items, nextCursor }, { headers: { "Cache-Control": "no-store" } });
});
