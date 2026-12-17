import { NextResponse } from "next/server";
import { cookies } from "next/headers";
import { FilingStatus, type Filing, type Prisma } from "@prisma/client";
import { claimAccountFilings, toClientFiling, getOrCreateSessionId, getCurrentUser } from "@/lib/session";
import { prisma } from "@/lib/prisma";
import { isTier, totalPriceCents } from "@/lib/pricing";
import {
  findLatestPaidOwnerReferenceId,
  findOrCreateDraftFiling,
  ownerNamesMatchForReferenceId,
} from "@/lib/findOrCreateDraft";
import { ATTR_COOKIE, parseAttributionCookie } from "@/lib/attribution";

// Statuses that mean "this customer actually filed before" — we only copy
// data forward from real submitted filings, not other abandoned drafts.
const PAID_STATUSES: FilingStatus[] = [
  FilingStatus.PAID,
  FilingStatus.PDF_GENERATED,
  FilingStatus.SIGNATURE_PENDING,
  FilingStatus.SIGNED_UPLOADED,
  FilingStatus.FAXED,
  FilingStatus.CONFIRMED,
  FilingStatus.FAILED,
];

export async function POST(req: Request) {
  const sessionId = getOrCreateSessionId();
  const user = await getCurrentUser();

  // Optional body params from the /file funnel: tier pre-selection + source tag.
  const body = await req.json().catch(() => ({}));
  const requestedTier = typeof body?.tier === "string" && isTier(body.tier) ? body.tier : undefined;
  const marketingConsent = body?.marketingConsent === true;
  const requestedOwnerName =
    typeof body?.ownerName === "string" && body.ownerName.trim()
      ? body.ownerName.trim()
      : null;
  // /start sends a slug from ?src=. Ignore malformed values so they cannot
  // become the draft's first-touch source.
  const rawSource = typeof body?.funnelSource === "string" ? body.funnelSource.toLowerCase() : "";
  const funnelSource = /^[a-z0-9_-]{1,80}$/.test(rawSource) ? rawSource : null;

  // First-touch traffic attribution, captured into an httpOnly cookie by the
  // middleware on the visitor's first page view. Read-only here and never
  // fatal: a malformed cookie parses to all-nulls rather than throwing.
  const attribution = parseAttributionCookie(cookies().get(ATTR_COOKIE)?.value);

  // For returning customers, copy LLC + owner details from their most recent
  // paid filing so they don't re-type EIN, address, owner FTIN, etc. Year-
  // specific fields (taxYears, amounts) and submission state stay empty.
  let prefill: Partial<Filing> = {};
  if (user) {
    const previous = await prisma.filing.findFirst({
      where: { userId: user.id, status: { in: PAID_STATUSES } },
      orderBy: { updatedAt: "desc" },
    });
    if (previous) {
      const shouldPrefillOwnerIdentity =
        !requestedOwnerName || ownerNamesMatchForReferenceId(requestedOwnerName, previous.ownerName);
      const ownerReferenceId = shouldPrefillOwnerIdentity
        ? await findLatestPaidOwnerReferenceId(
            user.id,
            requestedOwnerName ?? previous.ownerName,
            {
              ownerFtin: previous.ownerFtin,
              ownerAddress: previous.ownerAddress,
              ownerAddressStreet: previous.ownerAddressStreet,
              ownerAddressPostal: previous.ownerAddressPostal,
            },
          )
        : null;
      prefill = {
        llcName: previous.llcName,
        llcEin: previous.llcEin,
        llcAddress: previous.llcAddress,
        llcCity: previous.llcCity,
        llcState: previous.llcState,
        llcFormationState: previous.llcFormationState,
        llcZip: previous.llcZip,
        llcCountry: previous.llcCountry,
        llcDateIncorporated: previous.llcDateIncorporated,
        llcBusinessActivity: previous.llcBusinessActivity,
        llcBusinessCode: previous.llcBusinessCode,
        ownerName: requestedOwnerName ?? previous.ownerName,
        ...(shouldPrefillOwnerIdentity
          ? {
              ownerAddress: previous.ownerAddress,
              ownerAddressStreet: previous.ownerAddressStreet,
              ownerAddressCity: previous.ownerAddressCity,
              ownerAddressState: previous.ownerAddressState,
              ownerAddressPostal: previous.ownerAddressPostal,
              ownerAddressCountry: previous.ownerAddressCountry,
              ownerCountryCitizenship: previous.ownerCountryCitizenship,
              ownerCountryTaxResidence: previous.ownerCountryTaxResidence,
              ownerCountryBusiness: previous.ownerCountryBusiness,
              ownerFtin: previous.ownerFtin,
              ownerItin: previous.ownerItin,
              ownerReferenceId,
            }
          : {}),
      };
    }
  }

  // Reuse an existing untouched DRAFT if the user/session already has one.
  // This is the only thing standing between repeat /start submissions or
  // back-and-forth navigation and a dashboard full of empty "Unnamed filing"
  // rows. If the user has prefill data from a previous paid filing, we still
  // reuse the empty row but write the prefill onto it.
  const { filing, reused } = await findOrCreateDraftFiling({
    sessionId,
    userId: user?.id ?? null,
    tier: requestedTier,
    funnelSource,
    marketingConsent,
    attribution,
    prefill: Object.keys(prefill).length > 0 ? prefill : undefined,
  });

  if (reused) {
    const userId = user?.id;
    // Match the ownership and invite conditions in findOrCreateDraftFiling.
    const sessionScope = userId ? { sessionId, OR: [{ userId: null }, { userId }] } : { sessionId };
    const draftWhere: Prisma.FilingWhereInput = {
      id: filing.id,
      status: FilingStatus.DRAFT,
      prepaidPaymentRef: null,
      taxYears: { isEmpty: true },
      partnerId: null,
      AND: [
        { OR: [{ inviteExpiresAt: null }, { inviteExpiresAt: { lte: new Date() } }] },
        userId
          ? { OR: [{ userId, OR: [{ sessionId: null }, { sessionId }] }, sessionScope] }
          : sessionScope,
      ],
    };
    const updateDraft = async (
      field: string,
      data: Prisma.FilingUpdateManyMutationInput,
      guard: Prisma.FilingWhereInput = {},
    ) => {
      try {
        await prisma.filing.updateMany({ where: { AND: [draftWhere, guard] }, data });
      } catch {
        console.warn("Optional reused filing draft update failed", { filingId: filing.id, field });
      }
    };

    const updates: Promise<void>[] = [];
    if (requestedTier) {
      updates.push(updateDraft("tier", {
        tier: requestedTier,
        amountPaid: totalPriceCents(requestedTier, 0),
      }));
    }
    if (funnelSource && !filing.funnelSource) {
      // Keep the first source even when starts overlap.
      updates.push(updateDraft("funnelSource", { funnelSource }, {
        OR: [{ funnelSource: null }, { funnelSource: "" }],
      }));
    }
    // A concurrent edit must not be overwritten by prefill from another filing.
    const emptyFields = (Object.keys(prefill) as (keyof Filing)[]).filter(
      (field) => prefill[field] != null && (filing[field] === null || filing[field] === ""),
    );
    if (emptyFields.length > 0) {
      updates.push(updateDraft(
        "prefill",
        Object.fromEntries(emptyFields.map((field) => [field, prefill[field]])),
        Object.fromEntries(emptyFields.map((field) => [field, filing[field]])),
      ));
    }
    // Consent is monotonic on the filing.
    if (marketingConsent && !filing.marketingConsent) {
      updates.push(updateDraft("marketingConsent", { marketingConsent: true }));
    }
    await Promise.all(updates);
  }

  return NextResponse.json({
    id: filing.id,
    prefilled: Object.keys(prefill).length > 0,
    reused,
  });
}

// Only useful for signed-in users — lists all filings tied to their email.
// Anonymous browsers don't get a list (they only know about the filing in their cookie).
export async function GET() {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json([]);
  const filings = await prisma.filing.findMany({
    where: await claimAccountFilings(user.id),
    orderBy: { updatedAt: "desc" },
    include: { yearData: true },
  });
  return NextResponse.json(filings.map(toClientFiling));
}
