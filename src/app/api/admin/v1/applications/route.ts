import { EinStatus, ItinStatus } from "@prisma/client";
import { z } from "zod";
import { fail, ok, withAdminAuth } from "@/lib/admin/api";
import { isExtensionStatus } from "@/lib/form7004";
import { prisma } from "@/lib/prisma";
import {
  einRow,
  einRowSelect,
  extensionRow,
  extensionRowSelect,
  itinRow,
  itinRowSelect,
} from "./rows";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const querySchema = z.object({
  type: z.enum(["ein", "itin", "extension"]),
  status: z.string().trim().min(1).optional(),
  q: z.string().trim().max(200).optional(),
  cursor: z.string().trim().min(1).optional(),
  limit: z.coerce
    .number()
    .int()
    .default(25)
    .transform((value) => Math.min(100, Math.max(1, value))),
});

export const GET = withAdminAuth(async (req) => {
  const url = new URL(req.url);
  const parsed = querySchema.safeParse({
    type: url.searchParams.get("type") ?? undefined,
    status: url.searchParams.get("status") ?? undefined,
    q: url.searchParams.get("q") ?? undefined,
    cursor: url.searchParams.get("cursor") ?? undefined,
    limit: url.searchParams.get("limit") ?? undefined,
  });
  if (!parsed.success) {
    return fail(
      400,
      "invalid_request",
      "type must be ein, itin or extension and all query parameters must be valid",
    );
  }

  if (parsed.data.type === "ein") {
    const status = parsed.data.status
      ? z.enum(EinStatus).safeParse(parsed.data.status)
      : null;
    if (status && !status.success) {
      return fail(400, "invalid_request", "Invalid EIN application status");
    }

    const rows = await prisma.einApplication.findMany({
      where: {
        AND: [
          ...(status?.success ? [{ status: status.data }] : []),
          ...(parsed.data.q
            ? [{
                OR: [
                  { fullName: { contains: parsed.data.q, mode: "insensitive" as const } },
                  { email: { contains: parsed.data.q, mode: "insensitive" as const } },
                  { llcName: { contains: parsed.data.q, mode: "insensitive" as const } },
                ],
              }]
            : []),
        ],
      },
      select: einRowSelect,
      orderBy: { id: "desc" },
      cursor: parsed.data.cursor ? { id: parsed.data.cursor } : undefined,
      skip: parsed.data.cursor ? 1 : undefined,
      take: parsed.data.limit + 1,
    });

    const hasNextPage = rows.length > parsed.data.limit;
    const pageRows = hasNextPage ? rows.slice(0, parsed.data.limit) : rows;
    const nextCursor = hasNextPage ? pageRows.at(-1)?.id ?? null : null;
    const items = pageRows.map(einRow);

    return ok({ items, nextCursor });
  }

  if (parsed.data.type === "extension") {
    // Form 7004 orders (ExtensionApplication, reuses EinStatus). Same search
    // fields as the web list in src/app/admin/applications/page.tsx.
    if (parsed.data.status && !isExtensionStatus(parsed.data.status)) {
      return fail(400, "invalid_request", "Invalid extension order status");
    }
    const extStatus = parsed.data.status && isExtensionStatus(parsed.data.status)
      ? parsed.data.status
      : null;

    const rows = await prisma.extensionApplication.findMany({
      where: {
        AND: [
          ...(extStatus ? [{ status: extStatus }] : []),
          ...(parsed.data.q
            ? [{
                OR: [
                  { fullName: { contains: parsed.data.q, mode: "insensitive" as const } },
                  { email: { contains: parsed.data.q, mode: "insensitive" as const } },
                  { llcName: { contains: parsed.data.q, mode: "insensitive" as const } },
                  { ein: { contains: parsed.data.q, mode: "insensitive" as const } },
                ],
              }]
            : []),
        ],
      },
      select: extensionRowSelect,
      orderBy: { id: "desc" },
      cursor: parsed.data.cursor ? { id: parsed.data.cursor } : undefined,
      skip: parsed.data.cursor ? 1 : undefined,
      take: parsed.data.limit + 1,
    });

    const hasNextPage = rows.length > parsed.data.limit;
    const pageRows = hasNextPage ? rows.slice(0, parsed.data.limit) : rows;
    const nextCursor = hasNextPage ? pageRows.at(-1)?.id ?? null : null;
    return ok({ items: pageRows.map(extensionRow), nextCursor });
  }

  const status = parsed.data.status
    ? z.enum(ItinStatus).safeParse(parsed.data.status)
    : null;
  if (status && !status.success) {
    return fail(400, "invalid_request", "Invalid ITIN application status");
  }

  const rows = await prisma.itinApplication.findMany({
    where: {
      AND: [
        ...(status?.success ? [{ status: status.data }] : []),
        ...(parsed.data.q
          ? [{
              OR: [
                { fullName: { contains: parsed.data.q, mode: "insensitive" as const } },
                { email: { contains: parsed.data.q, mode: "insensitive" as const } },
              ],
            }]
          : []),
      ],
    },
    select: itinRowSelect,
    orderBy: { id: "desc" },
    cursor: parsed.data.cursor ? { id: parsed.data.cursor } : undefined,
    skip: parsed.data.cursor ? 1 : undefined,
    take: parsed.data.limit + 1,
  });

  const hasNextPage = rows.length > parsed.data.limit;
  const pageRows = hasNextPage ? rows.slice(0, parsed.data.limit) : rows;
  const nextCursor = hasNextPage ? pageRows.at(-1)?.id ?? null : null;
  const items = pageRows.map(itinRow);

  return ok({ items, nextCursor });
});
