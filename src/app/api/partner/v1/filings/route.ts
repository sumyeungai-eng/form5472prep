import { Prisma } from "@prisma/client";
import { NextResponse } from "next/server";
import { PATCH as saveDraft } from "@/app/api/filings/[id]/route";
import {
  apiFiling, ApiProblem, callRoute, clientEmailFrom, findApiFilings, idempotencyKeyOf, ownFiling, partnerApi, readDraftFields, readPage, visibleTo,
} from "@/lib/partner/api";
import { prisma } from "@/lib/prisma";
import { DEFAULT_TIER, partnerTotalPriceCents } from "@/lib/pricing";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const STILL_SAVING_MS = 5 * 60 * 1000; // no request runs this long

// Oldest change first, so a caller can poll: read to the end, then come back
// with the last updatedAt. The cursor holds the position itself, not a row id,
// because a filing that changes while paging moves to the end of the list.
export const GET = partnerApi("GET /filings", async (ctx) => {
  const { where, args, answer } = readPage(ctx.req);
  return answer(await findApiFilings({ where: { ...visibleTo(ctx), ...where }, ...args }), apiFiling);
});

export const POST = partnerApi("POST /filings", async (ctx) => {
  const { req, partner, test } = ctx;
  const { clientEmail, fields } = await readDraftFields(req);
  const email = clientEmailFrom(clientEmail, ctx);
  const sentKey = idempotencyKeyOf(req);
  // The same key may be used once in test mode and once for real. A key we were sent never starts with a space.
  const idempotencyKey = test && sentKey ? ` test:${sentKey}` : sentKey;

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
        // Test filings stay out of the partner's and our own lists.
        ...(test ? { testStatus: "draft", partnerHidden: true, adminHidden: true } : {}),
      },
      select: { id: true },
    }));
  } catch (err) {
    if (!idempotencyKey || !(err instanceof Prisma.PrismaClientKnownRequestError) || err.code !== "P2002") throw err;
    const [existing] = await findApiFilings({ where: { ...visibleTo(ctx), partnerIdempotencyKey: idempotencyKey }, take: 1 });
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
