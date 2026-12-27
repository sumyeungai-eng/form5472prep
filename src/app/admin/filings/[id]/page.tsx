import Link from "next/link";
import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { Mail, ExternalLink } from "lucide-react";
import { displayStaffIdentity, isAdmin } from "@/lib/admin/auth";
import { signingConcerns } from "@/lib/partner/attestation";
import { isExtraYearPrepayment, prepaidLabel } from "@/lib/preorder";
import { prisma } from "@/lib/prisma";
import { formatAttribution, hasAttribution } from "@/lib/attribution";
import { formatUsd } from "@/lib/utils";
import { publicUrl } from "@/lib/storage";
import {
  effectiveDueDateUtc,
  filingDueDateUtc,
  formatDueDate,
  isYearDelinquent,
  isYearDelinquentForPackage,
} from "@/lib/schemas";
import {
  canReleaseToClient,
  canResendFaxConfirmation,
  extensionReviewFlags,
  isReviewedPdfKey,
  PACKAGE_DATA_CHANGE_WHERE,
  preflightBlockedMessage,
} from "@/lib/admin/filingActions";
import { housePreparerConfigStatus } from "@/config/housePreparer";
import { isValidPbaCode } from "@/lib/irsCodes";
import { StatusBadge } from "../StatusBadge";
import { AdminPageHeader } from "../../_components/AdminPageHeader";
import { AdminActions, ClearInheritedSsnButton, ConfirmInheritedSsnButton, RerunPreflightButton } from "./AdminActions";
import { EditFieldsCard } from "./EditFieldsCard";
import { hasInheritedSsn } from "@/lib/extraPayment/prefillDraft";
import { OwnerSsnCard } from "./OwnerSsnCard";
import { isPiiCryptoConfigured } from "@/lib/crypto/pii";
import { maskSsn } from "@/lib/crypto/ssn";
import { latestSignedPdfUploadAt, ownerSsnNewerThanPackage, ssnEntryState } from "@/lib/ownerSsn";
import { MessagesPanel } from "@/components/MessagesPanel";
import { LinkedFaxes } from "@/components/admin/LinkedFaxes";
import { YearBreakdown } from "./YearBreakdown";
import { EmailLogTable } from "./EmailLogTable";
import { LinkedReturns } from "./LinkedReturns";
import { questionsForEmail } from "@/lib/admin/websiteQuestions";
import { hydrateYearRowIds } from "@/lib/yearJsonRows";

export const dynamic = "force-dynamic";

export async function generateMetadata({ params }: { params: { id: string } }): Promise<Metadata> {
  const filing = await prisma.filing.findUnique({
    where: { id: params.id },
    select: { llcName: true },
  });
  const name = filing?.llcName || "Filing";
  return { title: `${name} · Filings · Admin` };
}

export default async function AdminFilingDetailPage({ params }: { params: { id: string } }) {
  if (!(await isAdmin())) redirect("/admin/login");

  const filing = await prisma.filing.findUnique({
    where: { id: params.id },
    include: {
      user: true,
      partner: { select: { id: true, name: true, email: true } },
      yearData: {
        orderBy: { taxYear: "asc" },
        include: { bankStatements: { orderBy: { uploadedAt: "asc" } } },
      },
    },
  });
  if (!filing || filing.testStatus) notFound();
  const attestation = filing.partnerId && filing.inviteCreatedAt
    ? await prisma.partnerAttestation.findFirst({
        // The promise behind the latest link, which is the only one that works.
        where: { filingId: filing.id, linkCreatedAt: filing.inviteCreatedAt },
      })
    : null;
  const unsubmittedPrepaid = filing.status === "DRAFT" && filing.prepaidPaymentRef != null && filing.stripePaymentId == null;

  // Website questions this customer sent before/after ordering (same email).
  const websiteQuestions = filing.user?.email ? await questionsForEmail(filing.user.email, 10) : [];

  const preflightOverrideAdmin = filing.preflightOverrideBy
    ? await prisma.admin.findUnique({
        where: { id: filing.preflightOverrideBy },
        select: { email: true },
      })
    : null;
  const reviewApprovedAdmin = filing.reviewApprovedBy
    ? await prisma.admin.findUnique({
        where: { id: filing.reviewApprovedBy },
        select: { email: true },
      })
    : null;

  // Stale pre-flight (spec item 1): the newest change-logged edit to the data
  // the package is built from, compared with when pre-flight last ran.
  // Filing.updatedAt is not used: fax polls, emails and review flags touch it.
  const latestDataChange = await prisma.filingChangeLog
    .findFirst({
      where: { filingId: filing.id, ...PACKAGE_DATA_CHANGE_WHERE },
      orderBy: { changedAt: "desc" },
      select: { changedAt: true, field: true },
    })
    .catch((err: unknown) => {
      console.error("[admin filing] change-log query failed", err);
      return null;
    });
  const preflightStale =
    !!filing.preflightCheckedAt &&
    !!latestDataChange &&
    latestDataChange.changedAt.getTime() > filing.preflightCheckedAt.getTime();

  // Release gate: the same server predicate approveForSignature runs, so the
  // button is disabled with the server's reason. "Re-release needed" = the
  // latest review-approval change cleared a release.
  const releaseCheck = filing.generatedPdfKey
    ? await canReleaseToClient(filing).catch((err: unknown) => {
        console.error("[admin filing] release check failed", err);
        return { ok: false as const, code: "check_failed", message: "Could not check whether this package can be released. Reload the page." };
      })
    : { ok: false as const, code: "generated_package_required", message: "No generated package yet." };
  const lastApprovalChange = await prisma.filingChangeLog
    .findFirst({
      where: { filingId: filing.id, field: "reviewApproval" },
      orderBy: { changedAt: "desc" },
      select: { afterJson: true },
    })
    .catch(() => null);
  const reReleaseNeeded =
    !filing.reviewApprovedAt &&
    (lastApprovalChange?.afterJson as { reviewApprovedAt?: unknown } | null | undefined)?.reviewApprovedAt === null;

  // SSN capture: the SSN was saved after the package being faxed was built
  // (same rule as the retryFax hold).
  const ssnFaxHold =
    !!filing.ownerSsnSubmittedAt &&
    ownerSsnNewerThanPackage(filing, await latestSignedPdfUploadAt(filing.id));

  // Returns on the same order: the original plus any linked extra returns.
  const linkedRootId = filing.linkedToFilingId ?? filing.id;
  const linkedFilings = await prisma.filing.findMany({
    where: { OR: [{ id: linkedRootId }, { linkedToFilingId: linkedRootId }] },
    select: { id: true, taxYears: true, status: true, createdAt: true },
    orderBy: { createdAt: "asc" },
  });
  const linkedRows = linkedFilings.map((r) => ({
    id: r.id,
    taxYears: r.taxYears,
    status: r.status,
    isOriginal: r.id === linkedRootId,
    isCurrent: r.id === filing.id,
  }));

  // Resolve public URLs for any uploaded files.
  const generatedPdfUrl = filing.generatedPdfKey ? await publicUrl(filing.generatedPdfKey) : null;
  const signedPdfUrl = filing.signedPdfKey ? await publicUrl(filing.signedPdfKey) : null;
  const faxedPdfUrl = filing.faxedPdfKey ? await publicUrl(filing.faxedPdfKey) : null;
  // The IRS fax transmission receipt — the customer's proof of filing under
  // IRC § 6038A. Written by the Telnyx webhook, with the fax-status-poll cron
  // as a backstop. Support needs it to answer "did it actually land?" without
  // asking the customer to forward their own copy.
  const faxReceiptUrl = filing.faxConfirmationKey
    ? await publicUrl(filing.faxConfirmationKey)
    : null;
  // Optional customer-uploaded state dissolution certificate — final returns
  // only, and never required. Used to sanity-check the effective dissolution
  // date against dissolvedAt.
  const dissolutionCertUrl = filing.dissolutionCertKey
    ? await publicUrl(filing.dissolutionCertKey)
    : null;
  // Optional customer-uploaded copy of the Form 7004 / its transmission
  // receipt. The extension is a customer-ASSERTED fact that suppresses the
  // whole late-filing path, so the reviewer wants to be able to look at the
  // proof before the package goes out.
  const extensionProofUrl = filing.extensionProofKey
    ? await publicUrl(filing.extensionProofKey)
    : null;
  // Every email we handed to Resend for this filing (EmailLog), newest first.
  // Null = the query failed; the card says so instead of breaking the page.
  const emailLogs = await prisma.emailLog
    .findMany({
      where: { filingId: filing.id },
      orderBy: { createdAt: "desc" },
      take: 50,
    })
    .catch((err: unknown) => {
      console.error("[admin filing] EmailLog query failed", err);
      return null;
    });
  const customerDocuments = await prisma.filingDocument.findMany({
    where: { filingId: filing.id },
    orderBy: { createdAt: "asc" },
  });
  // Everything the customer uploaded for review — must match what
  // /api/admin/filings/[id]/download-all puts in the ZIP.
  const clientAttachmentCount = await prisma.message.count({
    where: { filingId: filing.id, fromAdmin: false, attachmentKey: { not: null } },
  });
  const customerUploadCount =
    customerDocuments.filter((doc) => doc.uploadedBy === "customer").length +
    filing.yearData.reduce((sum, year) => sum + year.bankStatements.length, 0) +
    clientAttachmentCount +
    (filing.extensionProofKey ? 1 : 0) +
    (filing.dissolutionCertKey ? 1 : 0);
  const customerDocumentRows = await Promise.all(
    customerDocuments.map(async (doc) => ({
      ...doc,
      url: await publicUrl(doc.fileKey),
    })),
  );
  const yearDataWithStatementUrls = await Promise.all(
    filing.yearData.map(async (year) => ({
      ...year,
      bankStatements: await Promise.all(
        year.bankStatements.map(async (stmt) => ({
          ...stmt,
          url: await publicUrl(stmt.fileKey),
        })),
      ),
    })),
  );

  // ── Filing deadline ──
  // A Form 7004 covers ONE year, so everything here describes the LATEST tax
  // year in the order; a final return shortens that year, hence dissolvedAt is
  // only passed when isFinalReturn is set (same rule generatePackage uses).
  const maxTaxYear = filing.taxYears.length > 0 ? Math.max(...filing.taxYears) : null;
  const dissolvedForDeadline = filing.isFinalReturn ? filing.dissolvedAt : null;
  const originalDueText =
    maxTaxYear == null ? null : formatDueDate(filingDueDateUtc(maxTaxYear, dissolvedForDeadline));
  const effectiveDueText =
    maxTaxYear == null
      ? null
      : formatDueDate(
          effectiveDueDateUtc(maxTaxYear, dissolvedForDeadline, {
            filed: filing.extensionFiled,
            transmittedAt: filing.extensionTransmittedAt,
          }),
        );
  // Show the extension rows only once the customer has actually told us
  // something — a filing sold before the question existed shows the original
  // due date and nothing else.
  const hasExtensionFacts =
    filing.extensionFiled != null ||
    filing.extensionTransmittedAt != null ||
    filing.extensionMethod != null ||
    filing.extensionDestination != null ||
    filing.extensionProofKey != null;
  const reviewFlags = extensionReviewFlags(filing);
  // Late years as the PACKAGE sees them (generator 2.3.0, D2): a "not sure"
  // Form 7004 counts as no extension there, while customer screens (and the
  // stored isDiirsp flag) keep treating that year as undetermined. Shown so
  // this page never contradicts the package it is about to send.
  const extensionFacts = { filed: filing.extensionFiled, transmittedAt: filing.extensionTransmittedAt };
  const packageYears = [...filing.taxYears]
    .sort((a, b) => a - b)
    .map((taxYear) => {
      const facts = taxYear === maxTaxYear ? extensionFacts : null;
      const late = isYearDelinquentForPackage(taxYear, dissolvedForDeadline, facts);
      return { taxYear, late, unconfirmed: late && !isYearDelinquent(taxYear, dissolvedForDeadline, facts) };
    });
  const packageLateYears = packageYears.filter((y) => y.late);
  const packageLateText =
    packageLateYears.length === 0
      ? "None — every year is timely"
      : packageLateYears
          .map((y) => (y.unconfirmed ? `${y.taxYear} (late per package — extension not confirmed)` : String(y.taxYear)))
          .join(", ");
  const diirspContradiction = !filing.isDiirsp && packageLateYears.length > 0;
  const businessCodeTaxYear = maxTaxYear ?? new Date().getFullYear() - 1;
  const businessCodeWarning =
    filing.llcBusinessCode != null &&
    filing.llcBusinessCode.trim().length > 0 &&
    !isValidPbaCode(filing.llcBusinessCode, businessCodeTaxYear);

  // First-touch traffic attribution (captured in middleware, stamped on the
  // draft at creation). Filings created before this shipped have all-null
  // columns, so formatAttribution() renders an explicit "unknown" instead.
  const attribution = {
    source: filing.attrSource,
    medium: filing.attrMedium,
    campaign: filing.attrCampaign,
    referrer: filing.attrReferrer,
    landing: filing.attrLanding,
  };
  const attributionKnown = hasAttribution(attribution);

  return (
    <div className="max-w-5xl mx-auto px-6 py-10">
      <AdminPageHeader
        title={filing.llcName || "(no LLC name)"}
        breadcrumb={[
          { label: "Filings", href: "/admin/filings" },
          { label: filing.llcName || "(no LLC name)", href: `/admin/filings/${filing.id}` },
        ]}
        actions={
          <div className="flex flex-col items-end gap-2 shrink-0">
            <StatusBadge status={filing.status} />
            <div className="text-right">
              <div className="text-xs text-slate-500">Amount paid</div>
              <div className="text-lg font-semibold tabular-nums">
                {unsubmittedPrepaid ? `${prepaidLabel(filing)} ${formatUsd(filing.prepaidAmountCents ?? 0)} (unsubmitted)` : formatUsd(filing.amountPaid)}
              </div>
            </div>
          </div>
        }
      />

      <div className="mb-6">
        <p className="text-sm text-slate-500">
          Filing <code className="text-slate-700">{filing.id}</code>
        </p>
        {filing.user && (
          <p className="text-sm text-slate-700 mt-2 flex items-center gap-1.5">
            <Mail className="h-3.5 w-3.5 text-slate-400" />
            <a href={`mailto:${filing.user.email}`} className="hover:text-accent">
              {filing.user.email}
            </a>
          </p>
        )}
      </div>

      <PreflightPanel
        filingId={filing.id}
        stale={preflightStale}
        latestDataChange={latestDataChange}
        status={filing.preflightStatus}
        failures={filing.preflightFailures}
        warnings={filing.preflightWarnings}
        checkedAt={filing.preflightCheckedAt}
        generatorVersion={filing.generatorVersion}
        generatorCommit={filing.generatorCommit}
        overrideReason={filing.preflightOverrideReason}
        overrideByEmail={preflightOverrideAdmin?.email ?? null}
        overrideById={filing.preflightOverrideBy}
        overrideAt={filing.preflightOverrideAt}
      />

      {(linkedRows.length > 1 || filing.status !== "DRAFT") && (
        <LinkedReturns filingId={filing.id} rows={linkedRows} canAdd={filing.status !== "DRAFT" && !filing.supersededAt} />
      )}

      {/* Quick actions */}
      <div className="bg-white border border-slate-200 rounded-lg p-6 mb-6">
        <h2 className="text-sm font-semibold text-slate-900 mb-3">Actions</h2>
        <AdminActions
          filingId={filing.id}
          currentStatus={filing.status}
          unsubmittedPrepaid={unsubmittedPrepaid}
          expectedPrepaidRef={filing.prepaidPaymentRef}
          userEmail={filing.user?.email ?? null}
          hasFaxService={filing.faxService}
          hasSignedPdf={!!filing.signedPdfKey}
          hasGeneratedPdf={!!filing.generatedPdfKey}
          hasCustomerSignature={!!filing.signaturePngKey}
          hasFaxedPdf={!!filing.faxedPdfKey}
          hasFaxReceipt={!!filing.faxConfirmationKey}
          canResendFaxConfirmation={canResendFaxConfirmation(filing)}
          preflightStatus={filing.preflightStatus}
          preflightOverrideBy={filing.preflightOverrideBy}
          preflightBlockedReason={
            filing.preflightStatus === "failed" && !filing.preflightOverrideBy ? preflightBlockedMessage(filing) : null
          }
          hasReviewedPdf={isReviewedPdfKey(filing.generatedPdfKey)}
          currentPdfKey={filing.generatedPdfKey}
          releaseBlockedReason={releaseCheck.ok ? null : releaseCheck.message}
          reReleaseNeeded={reReleaseNeeded}
          reviewApprovedAt={filing.reviewApprovedAt ? filing.reviewApprovedAt.toISOString().replace("T", " ").slice(0, 16) + " UTC" : null}
          reviewApprovedBy={reviewApprovedAdmin?.email ?? displayStaffIdentity(filing.reviewApprovedBy)}
          faxedAt={filing.faxedAt ? filing.faxedAt.toISOString().replace("T", " ").slice(0, 16) + " UTC" : null}
          ssnFaxHold={ssnFaxHold}
          hasOwnerSsn={!!(filing.ownerSsnLast4 || filing.ownerSsnCiphertext)}
        />
      </div>

      {/* Field editor — apply customer-reported corrections without making
          them go back through the wizard. Each save is logged to
          FilingChangeLog and a regenerate-PDF nudge is shown above. */}
      <div className="bg-white border border-slate-200 rounded-lg p-6 mb-6">
        <h2 className="text-sm font-semibold text-slate-900 mb-3">Edit filing fields</h2>
        <EditFieldsCard
          filingId={filing.id}
          initial={{
            llcName: filing.llcName,
            llcEin: filing.llcEin,
            llcAddress: filing.llcAddress,
            llcCity: filing.llcCity,
            llcState: filing.llcState,
            llcFormationState: filing.llcFormationState,
            llcZip: filing.llcZip,
            llcCountry: filing.llcCountry,
            llcCountryBusiness: filing.llcCountryBusiness,
            llcMemberCount: filing.llcMemberCount == null ? null : String(filing.llcMemberCount),
            ownerHasFtin: nullableBooleanString(filing.ownerHasFtin),
            ownerNoPostalCode: nullableBooleanString(filing.ownerNoPostalCode),
            llcAddressIsRegisteredAgentOnly: nullableBooleanString(filing.llcAddressIsRegisteredAgentOnly),
            llcBusinessActivity: filing.llcBusinessActivity,
            llcBusinessCode: filing.llcBusinessCode,
            ownerName: filing.ownerName,
            ownerAddress: filing.ownerAddress,
            ownerAddressStreet: filing.ownerAddressStreet,
            ownerAddressCity: filing.ownerAddressCity,
            ownerAddressState: filing.ownerAddressState,
            ownerAddressPostal: filing.ownerAddressPostal,
            ownerAddressCountry: filing.ownerAddressCountry,
            ownerCountryCitizenship: filing.ownerCountryCitizenship,
            ownerCountryTaxResidence: filing.ownerCountryTaxResidence,
            ownerCountryBusiness: filing.ownerCountryBusiness,
            ownerFtin: filing.ownerFtin,
            ownerItin: filing.ownerItin,
            ownerReferenceId: filing.ownerReferenceId,
            priorForm5472Filed: filing.priorForm5472Filed,
            hasUsSourceIncome: nullableBooleanString(filing.hasUsSourceIncome),
            usTaxWithheld: nullableBooleanString(filing.usTaxWithheld),
            reasonableCauseNarrative: filing.reasonableCauseNarrative,
            // Form 7004 remediation fields — seeded so the editor shows the
            // stored answer and clearing a value registers as dirty.
            extensionFiled: filing.extensionFiled,
            extensionTransmittedAt: filing.extensionTransmittedAt
              ? filing.extensionTransmittedAt.toISOString().slice(0, 10)
              : null,
            extensionMethod: filing.extensionMethod,
            extensionDestination: filing.extensionDestination,
            // Generator 2.3.0 paid preparer block (staff-only).
            paidPreparerMode: filing.paidPreparerMode === "house" ? "house" : null,
            irsMayDiscussWithPreparer: filing.irsMayDiscussWithPreparer,
          }}
          years={filing.yearData.map((year) => ({
            taxYear: year.taxYear,
            rcsWhyMissed: year.rcsWhyMissed,
            rcsWhyMissedRaw: year.rcsWhyMissedRaw,
            rcsSource: year.rcsSource,
            rcsVerbatimText: year.rcsVerbatimText,
            rcsWhenLearned: year.rcsWhenLearned,
            rcsNoIrsNoticeConfirmed: year.rcsNoIrsNoticeConfirmed,
            rcsAdminNarrative: year.rcsAdminNarrative,
            rcsLearnedOn: year.rcsLearnedOn ? year.rcsLearnedOn.toISOString().slice(0, 10) : null,
            rcsSmallCorpParagraph: year.rcsSmallCorpParagraph,
            packageLate: packageYears.some((y) => y.taxYear === year.taxYear && y.late),
            ...hydrateYearRowIds(year),
            ownerPaidCosts: year.ownerPaidCosts,
            zeroConfirmations: year.zeroConfirmations,
          }))}
          housePreparerConfig={housePreparerConfigStatus()}
        />
      </div>

      {/* Owner's U.S. SSN (lines 4b(1)/8b(1)). Masked here; the number only
          reaches the browser through the change-logged Reveal action. */}
      <div id="ssn" className="bg-white border border-slate-200 rounded-lg p-6 mb-6">
        <h2 className="text-sm font-semibold text-slate-900 mb-3">U.S. SSN (Form 5472 lines 4b(1) / 8b(1))</h2>
        <OwnerSsnCard
          filingId={filing.id}
          last4={filing.ownerSsnLast4}
          submittedAt={filing.ownerSsnSubmittedAt?.toISOString() ?? null}
          submittedBy={filing.ownerSsnSubmittedBy ? (filing.ownerSsnSubmittedBy === "client" || filing.ownerSsnSubmittedBy === "partner" ? filing.ownerSsnSubmittedBy : "admin") : null}
          requestedAt={filing.ownerSsnRequestedAt?.toISOString() ?? null}
          configured={isPiiCryptoConfigured()}
          entryState={ssnEntryState(filing.status)}
          customerEmail={filing.user?.email ?? null}
          addedAfterPackage={ssnFaxHold}
        />
        {filing.status === "DRAFT" && !filing.generatedPdfKey && !filing.reviewApprovedPdfKey && !filing.signedPdfKey && !filing.faxedPdfKey && hasInheritedSsn(filing) && <ClearInheritedSsnButton filingId={filing.id} />}
        {filing.status !== "DRAFT" && hasInheritedSsn(filing) && <ConfirmInheritedSsnButton filingId={filing.id} />}
      </div>

      {/* AI compliance check + change log UI removed when the AI plumbing
          was retired. The DB columns (validationStatus, aiHandoff,
          aiTurnsUsed, FilingChangeLog table) are left orphan rather than
          migrated away — they're harmless and a future audit may want to
          read historical records that referenced them. */}

      {/* Customer ↔ admin messages */}
      <div className="mb-6">
        <MessagesPanel apiBase={`/api/filings/${filing.id}/messages`} isAdmin={true} />
      </div>
      <LinkedFaxes where={{ filingId: filing.id }} />

      {/* Two-column details */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
        {/* LLC */}
        <DetailCard title="LLC details">
          <Field label="Name" value={filing.llcName} />
          <Field label="EIN" value={filing.llcEin} mono />
          <Field
            label="Address"
            value={[
              filing.llcAddress,
              [filing.llcCity, filing.llcState, filing.llcZip].filter(Boolean).join(", "),
              filing.llcCountry,
            ].filter(Boolean).join("\n")}
          />
          <Field label="Date incorporated" value={filing.llcDateIncorporated?.toISOString().split("T")[0] ?? null} />
          <Field label="State of formation" value={filing.llcFormationState} />
          <Field label="Business activity" value={filing.llcBusinessActivity} />
          <Field label="Business code" value={filing.llcBusinessCode} mono />
          {businessCodeWarning && (
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-0.5 sm:gap-3 text-sm">
              <dt className="sr-only">Business code warning</dt>
              <dd className="sm:col-start-2 sm:col-span-2">
                <span className="inline-flex rounded-full border border-amber-200 bg-amber-50 px-2 py-0.5 text-[11px] font-medium text-amber-800">
                  Activity code {filing.llcBusinessCode} is not on the IRS Form 1120 list for {businessCodeTaxYear}. Ask the customer to pick one from the list.
                </span>
              </dd>
            </div>
          )}
        </DetailCard>

        {/* Foreign owner */}
        <DetailCard title="Foreign owner">
          <Field label="Name" value={filing.ownerName} />
          <Field label="Address" value={filing.ownerAddress} />
          <Field label="Citizenship" value={filing.ownerCountryCitizenship} />
          <Field label="Tax residence" value={filing.ownerCountryTaxResidence} />
          <Field label="Country of business" value={filing.ownerCountryBusiness} />
          <Field label="FTIN" value={filing.ownerFtin} mono />
          <Field label="ITIN" value={filing.ownerItin} mono />
          <Field
            label="SSN"
            value={filing.ownerSsnLast4 ? `${maskSsn(filing.ownerSsnLast4)} (prints on 4b(1)/8b(1) instead of the ITIN)` : "Not on file"}
            mono
          />
          <Field label="Reference ID" value={filing.ownerReferenceId} mono />
        </DetailCard>

        {/* Filing scope */}
        <DetailCard title="Filing scope">
          <Field label="Tier" value={filing.tier} />
          <Field label="Tax year(s)" value={filing.taxYears.join(", ") || null} />
          <Field
            label="Fax delivery"
            value={filing.faxService ? "We fax it (paid)" : "Customer self-faxes (DIY — no action needed from us)"}
          />
          <Field
            label="Late filing"
            value={
              filing.isDiirsp
                ? "Yes"
                : diirspContradiction
                  ? "No on customer screens — but the package treats the year(s) below as late"
                  : "No (current year)"
            }
          />
          {maxTaxYear != null && <Field label="Late years (package)" value={packageLateText} />}
          {filing.reasonableCauseNarrative?.trim() && (
            <Field label="Customer's reasonable-cause message (never printed)" value={filing.reasonableCauseNarrative} multiline />
          )}
          {/* Final-return block. The dissolution certificate is OPTIONAL —
              when it's missing the row prompts the preparer to confirm the
              effective date with the customer instead of blocking anything. */}
          {filing.isFinalReturn && (
            <>
              <Field label="Final return" value="Yes — final Form 5472 (LLC dissolved)" />
              <Field
                label="Dissolution date"
                value={filing.dissolvedAt?.toISOString().split("T")[0] ?? null}
              />
              <CertRow url={dissolutionCertUrl} />
            </>
          )}

          {/* Filing deadline. Original date first — the one the calendar
              gives — then, only when the customer told us about a Form 7004,
              what they said and the date that actually governs. The amber
              chips are INTERNAL review prompts: they never reach the customer
              and never change the package. */}
          {maxTaxYear != null && (
            <div className="pt-3 mt-1 border-t border-slate-100 space-y-2">
              <Field label={`Original due (${maxTaxYear})`} value={originalDueText} />
              {hasExtensionFacts ? (
                <>
                  <Field label="Form 7004 filed" value={EXTENSION_ANSWER_LABEL[filing.extensionFiled ?? ""] ?? filing.extensionFiled} />
                  <Field
                    label="7004 transmitted"
                    value={filing.extensionTransmittedAt?.toISOString().split("T")[0] ?? null}
                  />
                  <Field label="7004 method" value={EXTENSION_METHOD_LABEL[filing.extensionMethod ?? ""] ?? filing.extensionMethod} />
                  <Field label="7004 sent to" value={EXTENSION_DESTINATION_LABEL[filing.extensionDestination ?? ""] ?? filing.extensionDestination} />
                  <Field label="Effective due date" value={effectiveDueText} />
                  <ExtensionProofRow url={extensionProofUrl} />
                </>
              ) : (
                <Field label="Form 7004" value="Not asked — no extension on record" muted />
              )}
              {reviewFlags.length > 0 && (
                <div className="flex flex-col gap-1 pt-1">
                  {reviewFlags.map((f) => (
                    <span
                      key={f.code}
                      className="w-fit text-[11px] font-medium rounded-full px-2 py-0.5 bg-amber-50 text-amber-800 border border-amber-200"
                    >
                      {f.detail}
                    </span>
                  ))}
                </div>
              )}
            </div>
          )}
        </DetailCard>

        {/* Payment + fax */}
        <DetailCard title="Payment & fax">
          <Field label="Stripe session" value={filing.stripeSessionId} mono />
          <Field label="Stripe payment intent" value={filing.stripePaymentId} mono />
          {filing.prepaidPaymentRef && (
            <Field label={isExtraYearPrepayment(filing) ? "Prepaid ($99 page)" : "Pre-order (checkout)"} value={`${filing.prepaidPaymentRef} · Tax year ${filing.prepaidTaxYear ?? "unknown"}`} mono />
          )}
          <Field label="Fax job ID" value={filing.faxJobId} mono />
          <Field label="Fax status" value={filing.faxStatus} />
        </DetailCard>

        {/* Where this customer came from. attrSource & co. are FIRST-TOUCH:
            the channel of the visitor's first ever page view, not the last
            one before checkout — that's the number that tells us which ad
            spend actually produced the order. funnelSource is a different
            axis (which landing page they entered through). */}
        <div className="md:col-span-2">
          <DetailCard title="Traffic source">
            <Field
              label="Channel"
              value={formatAttribution(attribution)}
              muted={!attributionKnown}
            />
            <Field label="Landing page" value={filing.attrLanding} mono />
            <Field label="Referring site" value={filing.attrReferrer} />
            <Field label="Landing funnel (?src=)" value={filing.funnelSource} mono />
            {filing.partnerId && filing.partner ? (
              <PartnerField name={filing.partner.name} email={filing.partner.email} />
            ) : null}
            {attestation && filing.partner ? (
              <Field
                label="Sign link promise"
                value={[
                  `Partner confirmed only the client will sign (${attestation.createdAt.toISOString().slice(0, 16).replace("T", " ")} UTC, text ${attestation.version}). Link made for ${attestation.clientEmail}.`,
                  ...signingConcerns(filing, attestation, filing.partner.email).map((concern) => `Check: ${concern}`),
                ].join(" ")}
              />
            ) : null}
          </DetailCard>
        </div>

        {/* Files — span both columns */}
        <div className="md:col-span-2">
          <DetailCard title="Files">
            <FileRow
              label={
                isReviewedPdfKey(filing.generatedPdfKey)
                  ? "Current client version (reviewed upload — the client signs this)"
                  : "Generated PDF (unsigned — the client signs this once reviewed)"
              }
              url={generatedPdfUrl}
            />
            <FileRow label="Signed PDF (current)" url={signedPdfUrl} />
            <FileRow
              label={filing.faxedAt ? `Faxed PDF snapshot (sent ${filing.faxedAt.toISOString().slice(0, 16).replace("T", " ")} UTC)` : "Faxed PDF snapshot"}
              url={faxedPdfUrl}
            />
            {/* Proof of filing. Absent after a fax has gone out is a real
                signal — it means Telnyx never reported completion — so the
                empty state says that rather than the generic "Not uploaded". */}
            <FileRow
              label="IRS fax transmission receipt (proof of filing)"
              url={faxReceiptUrl}
              emptyLabel={
                filing.faxedAt
                  ? "No receipt yet — transmission not confirmed"
                  : "Not faxed yet"
              }
            />
          </DetailCard>
        </div>

        {websiteQuestions.length > 0 ? (
          <div className="md:col-span-2 bg-white border border-slate-200 rounded-lg p-5">
            <h2 className="text-sm font-semibold text-slate-900 mb-3">Website questions from this customer</h2>
            <ul className="divide-y divide-slate-100">
              {websiteQuestions.map((q) => (
                <li key={q.id} className="py-2 first:pt-0 last:pb-0">
                  <Link href={`/admin/questions/${q.id}`} className="block text-sm text-slate-800 hover:text-accent">
                    <span className="line-clamp-2">{q.message}</span>
                  </Link>
                  <div className="mt-0.5 text-xs text-slate-500">
                    {q.createdAt.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" })}
                    {" · "}
                    {q.repliedAt ? "Answered" : "Needs reply"}
                  </div>
                </li>
              ))}
            </ul>
          </div>
        ) : null}

        {/* Own wrapper (same look as DetailCard): a <table> doesn't belong in DetailCard's <dl>. */}
        <div className="md:col-span-2 bg-white border border-slate-200 rounded-lg p-5">
          <h2 className="text-sm font-semibold text-slate-900 mb-3">Emails</h2>
          <EmailLogTable rows={emailLogs} />
        </div>

        <div className="md:col-span-2">
          <DetailCard title="Customer documents">
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-3">
              <p className="text-xs text-slate-500">
                {customerUploadCount === 0
                  ? "The customer hasn't uploaded any files yet."
                  : `${customerUploadCount} file${customerUploadCount === 1 ? "" : "s"} uploaded by the customer (documents, bank statements, message attachments, extension proof, dissolution certificate).`}
              </p>
              {customerUploadCount > 0 ? (
                <a
                  href={`/api/admin/filings/${filing.id}/download-all`}
                  download
                  className="inline-flex items-center rounded-md bg-slate-900 px-3 py-1.5 text-sm font-medium text-white hover:bg-slate-800"
                >
                  Download all customer uploads (ZIP) ↓
                </a>
              ) : (
                <span className="inline-flex cursor-not-allowed items-center rounded-md border border-slate-200 bg-slate-50 px-3 py-1.5 text-sm text-slate-400">
                  Download all (nothing uploaded)
                </span>
              )}
            </div>
            {customerDocumentRows.length === 0 ? (
              <p className="text-sm text-slate-400">None uploaded.</p>
            ) : (
              customerDocumentRows.map((doc) => (
                <DocumentFileRow
                  key={doc.id}
                  name={doc.fileName}
                  size={doc.size}
                  createdAt={doc.createdAt}
                  url={doc.url}
                />
              ))
            )}
          </DetailCard>
        </div>

        {/* Year-by-year data */}
        {filing.yearData.length > 0 && (
          <div className="md:col-span-2">
            <DetailCard title="Year-by-year data (as entered by the customer)">
              <div className="divide-y divide-slate-200">
                {yearDataWithStatementUrls.map((y) => (
                  <div key={y.id} className="py-4 first:pt-0 last:pb-0">
                    <YearBreakdown year={y} />
                  </div>
                ))}
              </div>
            </DetailCard>
          </div>
        )}
      </div>

      <p className="mt-8 text-xs text-slate-400 text-center">
        Created {filing.createdAt.toLocaleString()} · Updated {filing.updatedAt.toLocaleString()}
      </p>
    </div>
  );
}

function PreflightPanel({
  filingId,
  stale,
  latestDataChange,
  status,
  failures,
  warnings,
  checkedAt,
  generatorVersion,
  generatorCommit,
  overrideReason,
  overrideByEmail,
  overrideById,
  overrideAt,
}: {
  filingId: string;
  stale: boolean;
  latestDataChange: { changedAt: Date; field: string } | null;
  status: string | null;
  failures: unknown;
  warnings: unknown;
  checkedAt: Date | null;
  generatorVersion: string | null;
  generatorCommit: string | null;
  overrideReason: string | null;
  overrideByEmail: string | null;
  overrideById: string | null;
  overrideAt: Date | null;
}) {
  const failureRows = issueRows(failures);
  const warningRows = issueRows(warnings);
  const isFailed = status === "failed";
  const isPassed = status === "passed";
  const overrideBy = overrideByEmail ?? displayStaffIdentity(overrideById);
  return (
    <div
      className={`border rounded-lg p-5 mb-6 ${
        isFailed
          ? "bg-red-50 border-red-200"
          : isPassed
            ? "bg-emerald-50 border-emerald-200"
            : "bg-slate-50 border-slate-200"
      }`}
    >
      <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
        <div>
          <h2 className={`text-sm font-semibold ${isFailed ? "text-red-900" : isPassed ? "text-emerald-900" : "text-slate-900"}`}>
            {isFailed ? "Pre-flight failed" : isPassed ? "Pre-flight passed" : "Pre-flight not run"}
            {stale && (
              <span className="ml-2 inline-flex rounded-full border border-amber-300 bg-amber-100 px-2 py-0.5 align-middle text-[11px] font-medium text-amber-900">
                Stale
              </span>
            )}
          </h2>
          {checkedAt && (
            <p className="mt-1 text-xs text-slate-500">
              Checked {formatUtcMinute(checkedAt)} UTC
            </p>
          )}
          {stale && latestDataChange && (
            <p className="mt-1 text-xs text-amber-900">
              Order data changed after this check ({latestDataChange.field}, {formatUtcMinute(latestDataChange.changedAt)} UTC).
              Re-run pre-flight to see current findings.
            </p>
          )}
          <p className="mt-1 text-xs text-slate-500">
            Pre-flight checks the order data (the package is rebuilt in memory), not an uploaded PDF. It re-runs after every
            field save and after Regenerate.
          </p>
        </div>
        <div className="flex flex-col gap-2 text-xs text-slate-600 sm:items-end sm:text-right">
          <RerunPreflightButton filingId={filingId} />
          <div>Generator: {generatorVersion ?? "unknown"}</div>
          <div className="font-mono">Commit: {generatorCommit ?? "unknown"}</div>
        </div>
      </div>

      {failureRows.length > 0 && (
        <ul className="mt-4 space-y-1.5 text-sm text-red-900">
          {failureRows.map((issue, index) => (
            <li key={`${issue.id}-${index}`}>
              <span className="font-mono font-semibold">{issue.id}</span>: {issue.message}
            </li>
          ))}
        </ul>
      )}

      {warningRows.length > 0 && (
        <div className="mt-4 border-t border-current/10 pt-3">
          <h3 className="text-xs font-semibold text-amber-900">Warnings</h3>
          <ul className="mt-2 space-y-1.5 text-sm text-amber-900">
            {warningRows.map((issue, index) => (
              <li key={`${issue.id}-${index}`}>
                <span className="font-mono font-semibold">{issue.id}</span>: {issue.message}
              </li>
            ))}
          </ul>
        </div>
      )}

      {overrideBy && (
        <div className="mt-4 border-t border-current/10 pt-3 text-sm text-slate-700">
          <h3 className="text-xs font-semibold text-slate-900">Override recorded</h3>
          <dl className="mt-2 space-y-1">
            <div>
              <dt className="inline font-medium">Approved by: </dt>
              <dd className="inline">{overrideBy}</dd>
            </div>
            {overrideAt && (
              <div>
                <dt className="inline font-medium">Approved at: </dt>
                <dd className="inline">{formatUtcMinute(overrideAt)} UTC</dd>
              </div>
            )}
            <div>
              <dt className="inline font-medium">Reason: </dt>
              <dd className="inline whitespace-pre-wrap">{overrideReason?.trim() || "No reason recorded."}</dd>
            </div>
          </dl>
        </div>
      )}
    </div>
  );
}

function formatUtcMinute(date: Date): string {
  return date.toISOString().slice(0, 16).replace("T", " ");
}

function issueRows(value: unknown): { id: string; message: string }[] {
  if (!Array.isArray(value)) return [];
  return value.filter((item): item is { id: string; message: string } => {
    return (
      !!item &&
      typeof item === "object" &&
      typeof (item as { id?: unknown }).id === "string" &&
      typeof (item as { message?: unknown }).message === "string"
    );
  });
}

function PartnerField({ name, email }: { name: string; email: string }) {
  return (
    <div className="grid grid-cols-1 sm:grid-cols-3 gap-0.5 sm:gap-3 text-sm">
      <dt className="text-slate-500 text-xs uppercase tracking-wider sm:text-sm sm:normal-case sm:tracking-normal">
        Partner
      </dt>
      <dd className="sm:col-span-2 break-words">
        <Link href="/admin/partners" className="text-accent hover:underline">
          {name} ({email})
        </Link>
      </dd>
    </div>
  );
}

function DetailCard({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="bg-white border border-slate-200 rounded-lg p-5">
      <h2 className="text-sm font-semibold text-slate-900 mb-3">{title}</h2>
      <dl className="space-y-2.5">{children}</dl>
    </div>
  );
}

function Field({
  label,
  value,
  mono = false,
  multiline = false,
  // `muted` renders a real value in the placeholder grey — used for the
  // "we don't know" attribution summary, which is text rather than a dash.
  muted = false,
}: {
  label: string;
  value: string | null | undefined;
  mono?: boolean;
  multiline?: boolean;
  muted?: boolean;
}) {
  const display = value && value.trim().length > 0 ? value : null;
  return (
    <div className="grid grid-cols-1 sm:grid-cols-3 gap-0.5 sm:gap-3 text-sm">
      <dt className="text-slate-500 text-xs uppercase tracking-wider sm:text-sm sm:normal-case sm:tracking-normal">{label}</dt>
      <dd className={`sm:col-span-2 ${mono ? "font-mono text-xs" : ""} ${multiline ? "whitespace-pre-line" : ""} ${muted ? "text-slate-400" : "text-slate-900"} break-words`}>
        {display ?? <span className="text-slate-400">—</span>}
      </dd>
    </div>
  );
}

// Wizard-value → human label for the Form 7004 answers. The raw values are
// the shared enums ("not_sure", "certified_mail", "ogden"); reading them off a
// review screen at speed is exactly where a misread happens.
const EXTENSION_ANSWER_LABEL: Record<string, string> = {
  yes: "Yes — extension filed",
  no: "No",
  not_sure: "Not sure",
};
const EXTENSION_METHOD_LABEL: Record<string, string> = {
  fax: "Fax",
  certified_mail: "Certified mail",
  mail: "Regular mail",
  not_sure: "Not sure",
};
const EXTENSION_DESTINATION_LABEL: Record<string, string> = {
  ogden: "Ogden (correct for a foreign-owned DE)",
  standard: "Standard 7004 address",
  not_sure: "Not sure",
};

// Same dt/dd grid as CertRow, for the optional 7004 proof upload.
function ExtensionProofRow({ url }: { url: string | null }) {
  return (
    <div className="grid grid-cols-1 sm:grid-cols-3 gap-0.5 sm:gap-3 text-sm">
      <dt className="text-slate-500 text-xs uppercase tracking-wider sm:text-sm sm:normal-case sm:tracking-normal">
        Extension proof
      </dt>
      <dd className="sm:col-span-2 break-words">
        {url ? (
          <a
            href={url}
            target="_blank"
            rel="noopener noreferrer"
            className="text-accent hover:underline inline-flex items-center gap-1"
          >
            View extension proof <ExternalLink className="h-3 w-3" />
          </a>
        ) : (
          <span className="text-slate-400">
            No proof uploaded — the extension is the customer&apos;s word only.
          </span>
        )}
      </dd>
    </div>
  );
}

// Dissolution-certificate row inside the "Filing scope" card. Uses the same
// dt/dd grid as Field so it lines up, but the value is either a presigned
// link or a muted nudge — Field only renders plain text.
function CertRow({ url }: { url: string | null }) {
  return (
    <div className="grid grid-cols-1 sm:grid-cols-3 gap-0.5 sm:gap-3 text-sm">
      <dt className="text-slate-500 text-xs uppercase tracking-wider sm:text-sm sm:normal-case sm:tracking-normal">
        Dissolution certificate
      </dt>
      <dd className="sm:col-span-2 break-words">
        {url ? (
          <a
            href={url}
            target="_blank"
            rel="noopener noreferrer"
            className="text-accent hover:underline inline-flex items-center gap-1"
          >
            View dissolution certificate <ExternalLink className="h-3 w-3" />
          </a>
        ) : (
          <span className="text-slate-400">
            No certificate uploaded — verify the effective date with the customer.
          </span>
        )}
      </dd>
    </div>
  );
}

function FileRow({
  label,
  url,
  // Some rows want a more informative empty state than "Not uploaded" — e.g.
  // a missing fax receipt on an already-faxed filing means the transmission
  // was never confirmed, which is worth saying out loud.
  emptyLabel = "Not uploaded",
}: {
  label: string;
  url: string | null;
  emptyLabel?: string;
}) {
  return (
    <div className="flex items-center justify-between py-1.5 border-b border-slate-100 last:border-0">
      <span className="text-sm text-slate-700">{label}</span>
      {url ? (
        <a
          href={url}
          target="_blank"
          rel="noopener noreferrer"
          className="text-sm text-accent hover:underline inline-flex items-center gap-1"
        >
          Open <ExternalLink className="h-3 w-3" />
        </a>
      ) : (
        <span className="text-sm text-slate-400">{emptyLabel}</span>
      )}
    </div>
  );
}

function DocumentFileRow({
  name,
  size,
  createdAt,
  url,
}: {
  name: string;
  size: number;
  createdAt: Date;
  url: string;
}) {
  return (
    <div className="flex items-center justify-between gap-3 py-1.5 border-b border-slate-100 last:border-0">
      <span className="min-w-0 text-sm text-slate-700">
        <span className="block truncate">{name}</span>
        <span className="text-xs text-slate-400">
          {formatFileSize(size)} · {createdAt.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" })}
        </span>
      </span>
      <a
        href={url}
        target="_blank"
        rel="noopener noreferrer"
        className="flex-none text-sm text-accent hover:underline inline-flex items-center gap-1"
      >
        View <ExternalLink className="h-3 w-3" />
      </a>
    </div>
  );
}

function formatFileSize(bytes: number): string {
  if (bytes >= 1024 * 1024) return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

function nullableBooleanString(value: boolean | null): string | null {
  if (value === null) return null;
  return value ? "true" : "false";
}
