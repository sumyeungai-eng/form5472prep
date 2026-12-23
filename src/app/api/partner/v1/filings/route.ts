import { Prisma } from "@prisma/client";
import { NextResponse } from "next/server";
import { PATCH as saveDraft } from "@/app/api/filings/[id]/route";
import { apiFiling, ApiProblem, callRoute, clientEmailFrom, findApiFilings, ownFiling, partnerApi, readDraftFields } from "@/lib/partner/api";
import { prisma } from "@/lib/prisma";
import { DEFAULT_TIER, partnerTotalPriceCents } from "@/lib/pricing";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const PAGE_MAX = 100;
const STILL_SAVING_MS = 5 * 60 * 1000; // no request runs this long

// Oldest change first, so a caller can poll: read to the end, then come back
// with the last updatedAt. The cursor holds the position itself, not a row id,
// because a filing that changes while paging moves to the end of the list.
export const GET = partnerApi("GET /filings", async ({ req, partner }) => {
  const query = new URL(req.url).searchParams;
  const limit = Number(query.get("limit") ?? 50);
  if (!Number.isInteger(limit) || limit < 1 || limit > PAGE_MAX) throw new ApiProblem(400, `Use a limit from 1 to ${PAGE_MAX}.`, "limit");

  const where: Prisma.FilingWhereInput = { partnerId: partner.id };
  const cursor = query.get("cursor");
  const since = query.get("updatedSince");
  if (cursor) {
    const [ms, id] = Buffer.from(cursor, "base64url").toString().split("_");
    const at = new Date(Number(ms || NaN));
    if (Number.isNaN(at.getTime()) || !id) throw new ApiProblem(400, "Use the nextCursor from the page before.", "cursor");
    where.OR = [{ updatedAt: { gt: at } }, { updatedAt: at, id: { gt: id } }];
  } else if (since) {
    const at = new Date(since);
    if (Number.isNaN(at.getTime())) throw new ApiProblem(400, "Use a date like 2027-01-31T09:00:00Z.", "updatedSince");
    where.updatedAt = { gte: at };
  }

  const rows = await findApiFilings({ where, orderBy: [{ updatedAt: "asc" }, { id: "asc" }], take: limit + 1 });
  const page = rows.slice(0, limit);
  const last = page[page.length - 1];
  return {
    data: page.map(apiFiling),
    nextCursor: rows.length > limit ? Buffer.from(`${last.updatedAt.getTime()}_${last.id}`).toString("base64url") : null,
  };
});

export const POST = partnerApi("POST /filings", async (ctx) => {
  const { req, partner } = ctx;
  const { clientEmail, fields } = await readDraftFields(req);
  const email = clientEmailFrom(clientEmail, partner);
  const idempotencyKey = req.headers.get("idempotency-key")?.trim() || null;
  if (idempotencyKey && idempotencyKey.length > 200) throw new ApiProblem(400, "Keep the Idempotency-Key under 200 characters.");

  let id: string;
  try {
    ({ id } = await prisma.filing.create({
      data: {
        partnerId: partner.id,
        status: "DRAFT",
        tier: DEFAULT_TIER,
        amountPaid: partnerTotalPriceCents(DEFAULT_TIER, 0),
        taxYears: [],
        funnelSource: "partner",
        partnerIdempotencyKey: idempotencyKey,
      },
      select: { id: true },
    }));
  } catch (err) {
    if (!idempotencyKey || !(err instanceof Prisma.PrismaClientKnownRequestError) || err.code !== "P2002") throw err;
    const [existing] = await findApiFilings({ where: { partnerId: partner.id, partnerIdempotencyKey: idempotencyKey }, take: 1 });
    // The save attaches the client with the details, so no client means the first
    // request is still saving, or was cut off: then this one finishes the job.
    if (existing?.user) return apiFiling(existing);
    if (!existing || Date.now() - existing.createdAt.getTime() < STILL_SAVING_MS) {
      throw new ApiProblem(409, "The first request with this Idempotency-Key is still being saved. Try again in a moment.");
    }
    id = existing.id;
  }

  let warnings: unknown;
  try {
    ({ warnings } = await (await callRoute(ctx, id, "PATCH", saveDraft, { ...fields, email })).json());
  } catch (err) {
    // Leave no empty draft behind. A saved one has its client, and stays.
    await prisma.filing.deleteMany({ where: { id, partnerId: partner.id, status: "DRAFT", userId: null } });
    throw err;
  }
  const filing = await ownFiling({ ...ctx, params: { id } });
  return NextResponse.json({ ...apiFiling(filing), warnings }, { status: 201, headers: { "Cache-Control": "no-store" } });
});
