import { getTranslations, getFormatter } from "next-intl/server";
import { notFound, redirect } from "next/navigation";
import Link from "next/link";
import { getFilingAccess, getOwnedFiling, getCurrentUser, partnerOwnsFiling } from "@/lib/session";
import { prisma } from "@/lib/prisma";
import { stripe } from "@/lib/stripe";
import { FilingActions } from "@/components/wizard/FilingActions";
import { FiledDocumentsCard } from "@/components/FiledDocumentsCard";
import { FilingStatusBanner } from "@/components/FilingStatusBanner";
import { FilingLocked } from "@/components/FilingLocked";
import { PartnerFilingBar } from "@/components/PartnerFilingBar";
import { MessagesPanel } from "@/components/MessagesPanel";
import { DocumentsUploader } from "@/components/DocumentsUploader";
import { PurchaseConversionPing } from "./PurchaseConversionPing";
import { heldPreorderYear, isExtraYearPrepayment, preorderEmailPromise, preorderFinishNow } from "@/lib/preorder";
import { getTiersForSource } from "@/lib/pricing";
import { formatUsd } from "@/lib/utils";
import { effectiveDueDateUtc } from "@/lib/schemas";
import { TrustpilotWidget } from "@/components/TrustpilotWidget";
import { TRUSTPILOT_TEMPLATES, REVIEW_COLLECTOR_TOKEN } from "@/lib/trustpilot";
import { recordCheckoutPayment } from "@/lib/outbox/record";
import { OwnerSsnBox } from "@/components/OwnerSsnBox";
import { isPiiCryptoConfigured } from "@/lib/crypto/pii";
import { ssnEntryState } from "@/lib/ownerSsn";
import { clientMaySeeSignedPdf, releasedPdfKey } from "@/lib/pdf/packageKeys";
import { FilingReviewSummary } from "@/components/FilingReviewSummary";
import { SendCorrection } from "@/components/SendCorrection";
import { isPaidCheckout } from "@/lib/outbox/tasks";
import { clientFaxStatus, clientFilingStatus } from "@/lib/fax/clientStatus";

// Statuses where the filing is paid but not yet acknowledged as complete —
// the window in which the customer still cares "will this land before my
// deadline?". Unpaid drafts and delivered filings omit the deadline.
const DEADLINE_VISIBLE_STATUSES = new Set([
  "PAID",
  "PDF_GENERATED",
  "SIGNATURE_PENDING",
  "SIGNED_UPLOADED",
  "FAXED",
]);

// Only report recent direct payments to Meta. The filing page can be
// reopened years later, long after an event ID would be deduplicated.
function recentDirectPayment(paidAt: Date | null, partnerId: string | null) {
  if (!paidAt || partnerId) return false;
  const age = Date.now() - paidAt.getTime();
  return age >= 0 && age < 24 * 60 * 60 * 1000;
}

export default async function FilingDetailPage({
  params,
  searchParams,
}: {
  params: { id: string };
  searchParams: { paid?: string };
}) {
  const t = await getTranslations();
  const format = await getFormatter();
  const access = await getFilingAccess(params.id);
  if (access.kind === "not_found") notFound();
  if (access.kind === "locked") return <FilingLocked ownerEmail={access.ownerEmail} />;
  const owned = access.filing;
  const user = await getCurrentUser();

  let filing = await prisma.filing.findUnique({
    where: { id: owned.id },
    include: { yearData: true },
  });
  if (!filing) notFound();

  // The return URL is only a hint. Verify the paid session and its binding
  // before running the same payment transaction as the webhook.
  if (searchParams.paid === "1" && filing.status === "DRAFT" && !filing.prepaidPaymentRef && filing.stripeSessionId?.startsWith("cs_")) {
    let processing = false;
    const filingId = filing.id;
    try {
      const session = await stripe().checkout.sessions.retrieve(
        filing.stripeSessionId, {}, { timeout: 8_000, maxNetworkRetries: 0 },
      );
      if (session.metadata?.filingId === filingId && isPaidCheckout(session)) {
        await recordCheckoutPayment({ kind: "filing", session, source: "redirect" });
        filing = await getOwnedFiling(filingId);
        // A paid pre-order stays a draft.
        processing = filing?.status === "DRAFT" && !filing.prepaidPaymentRef;
      } else {
        processing = session.metadata?.filingId === filingId && session.status === "complete";
      }
    } catch {
      console.warn("[filing] Return payment verification or recording interrupted", { filingId });
      processing = true;
    }
    if (!filing) {
      const latestAccess = await getFilingAccess(filingId);
      if (latestAccess.kind === "not_found") notFound();
      return <FilingLocked ownerEmail={latestAccess.kind === "locked" ? latestAccess.ownerEmail : null} />;
    }
    if (processing) {
      return <p role="status" className="rounded-xl border border-slate-200 bg-white p-5">Your payment is being processed. Please check this page again shortly.</p>;
    }
  }

  const year = heldPreorderYear(filing);
  if (searchParams.paid === "1" && filing.status === "DRAFT" && year !== null) {
    return (
      <div className="mx-auto max-w-3xl space-y-4 px-6 py-10">
        {!isExtraYearPrepayment(filing) && (
          <PurchaseConversionPing
            amountCents={filing.prepaidAmountCents ?? 0}
            filingId={filing.id}
            metaEligible={recentDirectPayment(filing.prepaidAt, filing.partnerId)}
          />
        )}
        <h1 className="text-2xl font-semibold">Pre-order paid</h1>
        <p role="status" className="text-slate-700">
          We&apos;ve received your {formatUsd(filing.prepaidAmountCents ?? 0)} payment for tax year {year}
          {filing.llcName ? ` for ${filing.llcName}` : ""}. There is nothing more to pay.
        </p>
        <p className="text-slate-700">{preorderEmailPromise(year)} Then we prepare your return, you sign, and we fax it.</p>
        {filing.isFinalReturn && <p className="text-slate-700">{preorderFinishNow(year, true)}</p>}
        <Link href={`/filings/${filing.id}/edit`} className="inline-block font-medium text-accent underline">
          View or edit your details
        </Link>
      </div>
    );
  }

  // DRAFT filings haven't been paid yet (and the Stripe re-check above didn't
  // promote them) — send the user back to the wizard rather than showing
  // post-payment actions.
  if (filing.status === "DRAFT") {
    redirect(`/filings/${owned.id}/edit`);
  }

  const submittedPreorder = filing.prepaidPaymentRef != null && filing.prepaidPaymentRef === filing.stripePaymentId &&
    !isExtraYearPrepayment(filing);
  const status = clientFilingStatus(filing.status);
  const delivered = clientFaxStatus(filing.status) === "delivered";
  const hasFaxReceipt = delivered && !!filing.faxConfirmationKey;
  const owningPartner = await partnerOwnsFiling(filing.id);
  const unreadTeamMessages = await prisma.message.count({
    where: {
      filingId: filing.id,
      fromAdmin: true,
      readAt: null,
    },
  });

  // Filing deadline for the in-flight window. Latest tax year drives the date;
  // a FINAL return shortens that year, so dissolvedAt is passed only when
  // isFinalReturn is set. A valid Form 7004 pushes the date out six months, so
  // the extension facts are read here as well — showing an extended customer
  // an April 15 deadline they have already lawfully moved is both wrong and
  // alarming. Omitted entirely when there are no tax years.
  const maxTaxYear = filing.taxYears.length > 0 ? Math.max(...filing.taxYears) : null;
  const deadlineText =
    maxTaxYear != null && DEADLINE_VISIBLE_STATUSES.has(status)
      ? format.dateTime(
          effectiveDueDateUtc(maxTaxYear, filing.isFinalReturn ? filing.dissolvedAt : null, {
            filed: filing.extensionFiled,
            transmittedAt: filing.extensionTransmittedAt,
          }),
          { month: "long", day: "numeric", year: "numeric", timeZone: "UTC" },
        )
      : null;

  // Release gate: until staff release the package the client gets the
  // "In review" screen — no PDF link, no sign button.
  const released = !!releasedPdfKey(filing);
  const inReview =
    !released && !filing.signedPdfKey && ["PAID", "PDF_GENERATED", "SIGNATURE_PENDING"].includes(filing.status);

  return (
    <>
      {owningPartner && (
        <PartnerFilingBar
          filingId={filing.id}
          partnerName={owningPartner.name}
          llcName={filing.llcName}
        />
      )}
      <div className="max-w-3xl mx-auto px-6 py-10 space-y-8">
      {/* Google Ads purchase conversion — fire on any paid view (not just the
          ?paid=1 redirect), so a customer who closes the Stripe tab or opens
          the filing from their dashboard still converts. Google dedupes on the
          transaction_id (= filing id). Only reachable when status !== DRAFT. */}
      {/* Never for an extra return added to an existing order: it isn't a
          purchase (paid under the original order), so it must not report one.
          Nor for a submitted pre-order: that purchase was reported when it was paid,
          and Meta forgets an event id after 48 hours. */}
      {(filing.status as string) !== "DRAFT" && !filing.linkedToFilingId && !submittedPreorder && (
        <PurchaseConversionPing
          amountCents={filing.amountPaid}
          filingId={filing.id}
          metaEligible={recentDirectPayment(filing.paidAt, filing.partnerId)}
        />
      )}
      <div>
        {user ? (
          <Link href="/dashboard" className="text-sm text-slate-500 hover:underline">
            {t("portal.filing.myFilings")}
          </Link>
        ) : (
          <Link href="/" className="text-sm text-slate-500 hover:underline">
            {t("portal.filing.home")}
          </Link>
        )}
        <h1 className="text-2xl font-semibold mt-2">{filing.llcName ?? t("portal.filing.filing")}</h1>
        <p className="text-sm text-slate-500">
          {t.has(`domain.tier.${filing.tier}`) ? t(`domain.tier.${filing.tier}`) : getTiersForSource(filing.funnelSource)[filing.tier as "single_year" | "two_year_diirsp" | "multi_year_diirsp"]?.label} · {t("domain.taxYears", { years: filing.taxYears.join(", ") })}
        </p>
      </div>

      <div className="space-y-3">
        <FilingStatusBanner
          filingId={filing.id}
          status={status}
          updatedAt={filing.updatedAt}
          released={released}
        />

        {deadlineText && (
          <p className="rounded-lg border border-slate-200 bg-slate-50 px-4 py-3 text-sm text-slate-600">
            <span className="font-medium text-slate-900">{t("portal.filing.yourFilingDeadline", { date: deadlineText })}</span>{" "}
            {t("portal.filing.weFileWellBeforeThis")}
          </p>
        )}
      </div>

      <FiledDocumentsCard
        filingId={filing.id}
        isFiled={delivered}
        hasFiledForms={delivered && !!filing.faxedAt && !!(filing.faxedPdfKey || filing.signedPdfKey)}
        hasFaxedPdf={delivered && !!filing.faxedPdfKey}
        hasFaxReceipt={hasFaxReceipt && !!filing.faxedAt}
        hasDistinctSignedCopy={delivered && !!filing.faxedAt && !!filing.faxedPdfKey && !!filing.signedPdfKey && filing.faxedPdfKey !== filing.signedPdfKey}
      />

      {inReview ? (
        <>
          <FilingReviewSummary filing={filing} />
          <SendCorrection filingId={filing.id} />
        </>
      ) : (
      <FilingActions
        filing={{
          id: filing.id,
          status,
          hasGeneratedPdf: !!filing.generatedPdfKey,
          released,
          reviewApprovedAt: filing.reviewApprovedAt?.toISOString() ?? null,
          unreadTeamMessages,
          signaturePngKey: filing.signaturePngKey,
          signedPdfKey: clientMaySeeSignedPdf(filing) ? filing.signedPdfKey : null,
          faxJobId: filing.faxJobId,
          faxService: filing.faxService,
          hasFaxReceipt,
        }}
      />
      )}

      {/* Secure SSN box (#ssn — the admin's "Ask client for SSN" email links
          here). Only the last four digits and the date ever reach the page. */}
      <OwnerSsnBox
        filingId={filing.id}
        last4={filing.ownerSsnLast4}
        submittedAt={filing.ownerSsnSubmittedAt?.toISOString() ?? null}
        requested={!!filing.ownerSsnRequestedAt}
        locked={ssnEntryState(filing.status, "customer") === "locked"}
        configured={isPiiCryptoConfigured()}
      />

      <DocumentsUploader
        filingId={filing.id}
        title={t("portal.filing.documents")}
        description={t("portal.filing.uploadAnySupportingDocumentsForOurAccountantBankStatements")}
      />

      {/* Ask for a Trustpilot review at the happiest moment — once the filing
          has actually been delivered to the IRS. Review Collector is the one
          TrustBox that's free on every plan. */}
      {delivered && (
        <div className="rounded-xl border border-slate-200 bg-white p-5 text-center">
          <p className="text-sm font-semibold text-slate-900">{t("portal.filing.filedWithTheIRSNicelyDone")}</p>
          <p className="mx-auto mt-1 max-w-sm text-sm text-slate-600">
            {t("portal.filing.ifWeMadeForm5472PainlessAQuickReview")}
          </p>
          <div className="mt-3 flex justify-center">
            <TrustpilotWidget
              templateId={TRUSTPILOT_TEMPLATES.reviewCollector}
              token={REVIEW_COLLECTOR_TOKEN}
              height="52px"
              width="260px"
            />
          </div>
        </div>
      )}

      {/* In-portal messaging. Visible to any owner of the filing — signed-in
          user OR anonymous session-cookie match. Anonymous owners can still
          post; admin notifications go to the filing's owner email if one
          was captured at /start (i.e. filing.user is non-null), even when
          the current browser doesn't have an active user cookie. */}
      <div id="messages">
        <MessagesPanel apiBase={`/api/filings/${filing.id}/messages`} isAdmin={false} />
      </div>
      </div>
    </>
  );
}
