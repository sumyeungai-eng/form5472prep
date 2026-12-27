import { FilingStatus, Prisma } from "@prisma/client";
import { z } from "zod";
import { fail, ok, withAdminAuth } from "@/lib/admin/api";
import { prisma } from "@/lib/prisma";
import { orderByIds, reviewQueueIds } from "@/lib/admin/reviewQueue";
import { v1QueueFields } from "@/lib/admin/v1Queue";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const querySchema = z.object({
  status: z.enum(FilingStatus).optional(),
  q: z.string().trim().optional(),
  // hidden=1 = the web archive view: ONLY the rows the default list hides
  // (admin-hidden or superseded). Anything else = the default list.
  hidden: z.string().optional(),
  // queue=1: the web review queue (/admin/filings?queue=1) — awaiting-review
  // orders, most urgent first, max 100, one page (nextCursor always null).
  queue: z.string().optional(),
  cursor: z.string().trim().min(1).optional(),
  limit: z.coerce
    .number()
    .int()
    .default(25)
    .transform((value) => Math.min(100, Math.max(1, value))),
});

const cursorSchema = z
  .object({
    updatedAt: z.iso.datetime(),
    id: z.string().min(1),
  })
  .strict();

type FilingCursor = z.infer<typeof cursorSchema>;

function encodeCursor(cursor: FilingCursor): string {
  return Buffer.from(JSON.stringify(cursor), "utf8").toString("base64url");
}

function decodeCursor(cursor: string): FilingCursor | null {
  try {
    const decoded: unknown = JSON.parse(
      Buffer.from(cursor, "base64url").toString("utf8"),
    );
    const parsed = cursorSchema.safeParse(decoded);
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

const ROW_SELECT = {
  id: true,
  llcName: true,
  status: true,
  taxYears: true,
  amountPaid: true,
  updatedAt: true,
  tier: true,
  paidAt: true,
  reviewApprovedAt: true,
  inReview: true,
  user: { select: { email: true } },
} satisfies Prisma.FilingSelect;

type Row = Prisma.FilingGetPayload<{ select: typeof ROW_SELECT }>;

function toItem(row: Row) {
  return {
    id: row.id,
    llcName: row.llcName,
    status: row.status,
    taxYears: row.taxYears,
    amountPaid: row.amountPaid,
    updatedAt: row.updatedAt.toISOString(),
    customerEmail: row.user?.email ?? null,
    tier: row.tier,
    paidAt: row.paidAt?.toISOString() ?? null,
    reviewApprovedAt: row.reviewApprovedAt?.toISOString() ?? null,
    inReview: row.inReview === true,
  };
}

export const GET = withAdminAuth(async (req) => {
  const url = new URL(req.url);
  const parsed = querySchema.safeParse({
    status: url.searchParams.get("status") ?? undefined,
    q: url.searchParams.get("q") ?? undefined,
    hidden: url.searchParams.get("hidden") ?? undefined,
    queue: url.searchParams.get("queue") ?? undefined,
    cursor: url.searchParams.get("cursor") ?? undefined,
    limit: url.searchParams.get("limit") ?? undefined,
  });
  if (!parsed.success) {
    return fail(
      400,
      "invalid_request",
      "Invalid filings query parameters",
    );
  }

  const cursor = parsed.data.cursor
    ? decodeCursor(parsed.data.cursor)
    : null;
  if (parsed.data.cursor && !cursor) {
    return fail(400, "invalid_request", "Invalid filings cursor");
  }

  if (parsed.data.queue === "1") {
    if (parsed.data.cursor) {
      return fail(400, "invalid_request", "The review queue is a single page; cursor is not supported");
    }
    // Same SQL (order, scope, 100-row cap, status/q filters before the LIMIT)
    // as the web queue in src/app/admin/filings/page.tsx.
    const ids = await reviewQueueIds(prisma, {
      q: parsed.data.q || undefined,
      status: parsed.data.status,
    });
    const queueRows = ids.length === 0
      ? []
      : await prisma.filing.findMany({
          where: { AND: [{ adminHidden: false, supersededAt: null }, { id: { in: ids } }] },
          select: {
            ...ROW_SELECT,
            signedAt: true,
            signedPdfKey: true,
            faxJobId: true,
            faxStatus: true,
          },
        });
    const now = new Date();
    const items = orderByIds(queueRows, ids).map((row) => ({
      ...toItem(row),
      ...v1QueueFields(row, now),
    }));
    return ok({ items, nextCursor: null });
  }

  const filters: Prisma.FilingWhereInput[] = [{ testStatus: null }];
  // Same default exclusion as the web list (src/app/admin/filings/page.tsx).
  // hidden=1 mirrors the web archive `where` exactly.
  filters.push(
    parsed.data.hidden === "1"
      ? { OR: [{ adminHidden: true }, { supersededAt: { not: null } }] }
      : { adminHidden: false, supersededAt: null },
  );
  if (parsed.data.status) filters.push({ status: parsed.data.status });
  if (parsed.data.q) {
    filters.push({
      OR: [
        { llcName: { contains: parsed.data.q, mode: "insensitive" } },
        {
          user: {
            is: {
              email: { contains: parsed.data.q, mode: "insensitive" },
            },
          },
        },
      ],
    });
  }
  if (cursor) {
    const cursorDate = new Date(cursor.updatedAt);
    filters.push({
      OR: [
        { updatedAt: { lt: cursorDate } },
        { updatedAt: cursorDate, id: { lt: cursor.id } },
      ],
    });
  }

  const rows = await prisma.filing.findMany({
    where: filters.length > 0 ? { AND: filters } : undefined,
    select: ROW_SELECT,
    orderBy: [{ updatedAt: "desc" }, { id: "desc" }],
    take: parsed.data.limit + 1,
  });

  const hasNextPage = rows.length > parsed.data.limit;
  const pageRows = hasNextPage ? rows.slice(0, parsed.data.limit) : rows;
  const lastRow = pageRows.at(-1);
  const nextCursor =
    hasNextPage && lastRow
      ? encodeCursor({
          updatedAt: lastRow.updatedAt.toISOString(),
          id: lastRow.id,
        })
      : null;

  const items = pageRows.map(toItem);

  return ok({ items, nextCursor });
});
