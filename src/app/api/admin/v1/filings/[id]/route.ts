import { fail, ok, withAdminAuth } from "@/lib/admin/api";
import { prisma } from "@/lib/prisma";
import { maskSsn } from "@/lib/crypto/ssn";
import { pdfIsWebAdminOnly, persistedPreflight } from "@/lib/admin/v1Filing";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const GET = withAdminAuth(async (_req, { params }) => {
  const id = params.id;

  const [filing, messageRows, changeLogRows] = await Promise.all([
    prisma.filing.findUnique({
      where: { id, testStatus: null },
      select: {
        id: true,
        status: true,
        tier: true,
        amountPaid: true,
        llcName: true,
        llcEin: true,
        llcAddress: true,
        llcCity: true,
        llcState: true,
        llcFormationState: true,
        llcZip: true,
        llcCountry: true,
        llcDateIncorporated: true,
        llcBusinessActivity: true,
        llcBusinessCode: true,
        ownerName: true,
        ownerAddress: true,
        ownerCountryCitizenship: true,
        ownerCountryTaxResidence: true,
        ownerCountryBusiness: true,
        ownerFtin: true,
        ownerItin: true,
        // SSN capture: masked state only. The ciphertext is never selected and
        // the plaintext never reaches this API (spec S3; Reveal is web-only).
        ownerSsnLast4: true,
        ownerSsnSubmittedAt: true,
        ownerSsnRequestedAt: true,
        ownerReferenceId: true,
        taxYears: true,
        isDiirsp: true,
        reasonableCauseNarrative: true,
        generatedPdfKey: true,
        signedPdfKey: true,
        faxedPdfKey: true,
        faxConfirmationKey: true,
        signaturePngKey: true,
        faxService: true,
        faxStatus: true,
        faxedAt: true,
        signedAt: true,
        validationStatus: true,
        validationCheckedAt: true,
        createdAt: true,
        updatedAt: true,
        partnerId: true,
        reviewApprovedAt: true,
        inReview: true,
        preflightStatus: true,
        preflightFailures: true,
        preflightWarnings: true,
        preflightCheckedAt: true,
        preflightOverrideAt: true,
        preflightOverrideReason: true,
        user: { select: { id: true, email: true } },
        yearData: {
          select: {
            id: true,
            taxYear: true,
            totalAssetsYearEnd: true,
            contributions: true,
            distributions: true,
            reportableTransactions: true,
            otherTransactionsNote: true,
          },
        },
      },
    }),
    prisma.message.findMany({
      where: { filingId: id },
      select: {
        id: true,
        fromAdmin: true,
        body: true,
        readAt: true,
        createdAt: true,
      },
      orderBy: { createdAt: "asc" },
    }),
    prisma.filingChangeLog.findMany({
      where: { filingId: id },
      select: {
        id: true,
        adminId: true,
        source: true,
        field: true,
        beforeJson: true,
        afterJson: true,
        reason: true,
        changedAt: true,
      },
      orderBy: { changedAt: "desc" },
      take: 25,
    }),
  ]);

  if (!filing) {
    return fail(404, "not_found", "Filing not found");
  }

  const mappedFiling = {
    id: filing.id,
    status: filing.status,
    tier: filing.tier,
    amountPaid: filing.amountPaid,
    llcName: filing.llcName,
    llcEin: filing.llcEin,
    llcAddress: filing.llcAddress,
    llcCity: filing.llcCity,
    llcState: filing.llcState,
    llcFormationState: filing.llcFormationState,
    llcZip: filing.llcZip,
    llcCountry: filing.llcCountry,
    llcDateIncorporated: filing.llcDateIncorporated?.toISOString() ?? null,
    llcBusinessActivity: filing.llcBusinessActivity,
    llcBusinessCode: filing.llcBusinessCode,
    ownerName: filing.ownerName,
    ownerAddress: filing.ownerAddress,
    ownerCountryCitizenship: filing.ownerCountryCitizenship,
    ownerCountryTaxResidence: filing.ownerCountryTaxResidence,
    ownerCountryBusiness: filing.ownerCountryBusiness,
    ownerFtin: filing.ownerFtin,
    ownerItin: filing.ownerItin,
    ownerSsnMasked: maskSsn(filing.ownerSsnLast4) || null,
    ownerSsnSubmittedAt: filing.ownerSsnSubmittedAt?.toISOString() ?? null,
    ownerSsnRequestedAt: filing.ownerSsnRequestedAt?.toISOString() ?? null,
    ownerReferenceId: filing.ownerReferenceId,
    taxYears: filing.taxYears,
    isDiirsp: filing.isDiirsp,
    reasonableCauseNarrative: filing.reasonableCauseNarrative,
    hasGeneratedPdf: !!filing.generatedPdfKey,
    // Release gate: send this back as payload.expectedPdfKey with
    // approveForSignature (stale -> 409, missing -> 400).
    generatedPdfKey: filing.generatedPdfKey,
    hasSignedPdf: !!filing.signedPdfKey,
    hasFaxedPdf: !!filing.faxedPdfKey,
    // IRS fax transmission receipt on file (GET .../pdf?kind=receipt).
    hasFaxReceipt: !!filing.faxConfirmationKey,
    hasCustomerSignature: !!filing.signaturePngKey,
    faxService: filing.faxService,
    faxStatus: filing.faxStatus,
    faxedAt: filing.faxedAt?.toISOString() ?? null,
    signedAt: filing.signedAt?.toISOString() ?? null,
    validationStatus: filing.validationStatus,
    validationCheckedAt: filing.validationCheckedAt?.toISOString() ?? null,
    createdAt: filing.createdAt.toISOString(),
    updatedAt: filing.updatedAt.toISOString(),
    partnerId: filing.partnerId,
    user: filing.user
      ? { id: filing.user.id, email: filing.user.email }
      : null,
    yearData: filing.yearData.map((year) => ({
      id: year.id,
      taxYear: year.taxYear,
      totalAssetsYearEnd: year.totalAssetsYearEnd.toString(),
      contributions: year.contributions.toString(),
      distributions: year.distributions.toString(),
      reportableTransactions: year.reportableTransactions,
      otherTransactionsNote: year.otherTransactionsNote,
    })),
    // Additive (v1 server task S5).
    reviewApprovedAt: filing.reviewApprovedAt?.toISOString() ?? null,
    inReview: filing.inReview === true,
    // "Released to the client" = review approved (same as filingActions).
    released: !!filing.reviewApprovedAt,
    pdfAccess: pdfIsWebAdminOnly(filing) ? ("web_only" as const) : ("app" as const),
    preflight: persistedPreflight(filing),
  };

  const messages = messageRows.map((message) => ({
    id: message.id,
    fromAdmin: message.fromAdmin,
    body: message.body,
    readAt: message.readAt?.toISOString() ?? null,
    createdAt: message.createdAt.toISOString(),
  }));

  const changeLog = changeLogRows.map((change) => ({
    id: change.id,
    adminId: change.adminId,
    source: change.source,
    field: change.field,
    beforeJson: change.beforeJson,
    afterJson: change.afterJson,
    reason: change.reason,
    changedAt: change.changedAt.toISOString(),
  }));

  return ok({ filing: mappedFiling, messages, changeLog });
});
