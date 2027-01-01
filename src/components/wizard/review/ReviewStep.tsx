"use client";

import { useWizardText } from "@/components/wizard/useWizardText";
import { useStepSave, type RegisterStepSave } from "@/components/wizard/useStepSave";
import type { wizardIntakeWarnings } from "@/components/wizard/intakeWarnings";

import { useEffect, useState } from "react";
import { checkoutEmailSchema, draftIntakeFrom } from "@/lib/schemas";
import { ArrowLeft, Clock, FileText, Loader2, Lock, Paperclip, Send } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Field, Input } from "@/components/ui/input";
import {
  MULTI_YEAR_ADDON_CENTS,
  PARTNER_DISCOUNT_PER_ITEM_CENTS,
  partnerDiscountCents,
  partnerTotalPriceCents,
  tierInfo,
  totalPriceCents,
  promoDiscountCents,
  resolveTier,
  isTestTier,
  type Tier,
} from "@/lib/pricing";
import { heldPreorderYear, isPreorderOrder, mixedPreorderYear, partnerWaitMessage, preorderEmailPromise, preorderFinishNow, preorderIntro, preorderMixedNotice } from "@/lib/preorder";
import { formatUsd } from "@/lib/utils";
import { DocumentsUploader } from "@/components/DocumentsUploader";
import { FilingDetails } from "./FilingDetails";
import { IncludedFeatures } from "./IncludedFeatures";
import { OrderSummary } from "./OrderSummary";
import { SectionHeading } from "./SectionHeading";
import { TierChooser } from "./TierChooser";
import { sharedTierFeatures } from "./tierFeatures";

// The subset of the wizard's Filing record this step reads. FilingWizard's
// full Filing type is structurally assignable to it.
export type ReviewStepFiling = {
  id: string;
  email: string | null;
  validationIssuesJson?: unknown;
  llcName: string | null;
  llcEin: string | null;
  llcAddress: string | null;
  llcCity: string | null;
  llcState: string | null;
  llcZip: string | null;
  ownerName: string | null;
  ownerFtin: string | null;
  taxYears: number[];
  isDiirsp: boolean;
  extensionFiled: string | null;
  reasonableCauseNarrative: string | null;
  /** Per-year reasonable-cause answers (the RCS step saves these, not the legacy narrative). */
  yearData?: { taxYear: number; rcsWhyMissed?: string | null }[];
  tier: string | null;
  funnelSource: string | null;
  partnerId?: string | null;
  clientReturnUrl?: string | null;
  prepaidPaymentRef?: string | null;
  prepaidTaxYear?: number | null;
  prepaidAmountCents?: number | null;
  isFinalReturn?: boolean;
  dissolvedAt?: Date | string | null;
};

// Layout: the step switches to two columns (details left, sticky order
// summary right) when the STEP itself is at least 44rem wide. That is a
// container query rather than a viewport breakpoint on purpose — on large
// screens the wizard sits beside the 18rem step sidebar, so the viewport says
// little about how much room this step actually has. Below 44rem everything
// stacks, with the summary and Pay button at the end.
//
// Money path: every figure below is computed by the block that follows,
// moved verbatim from FilingWizard.tsx — the same pricing.ts helpers
// /api/checkout runs, so the Pay button quotes what Stripe charges. The
// sub-components only render the numbers they are handed.

export function ReviewStep({
  filing,
  intakeWarnings = [],
  onBack,
  onPay,
  onSelectTier,
  onSaveReady,
  onSaveEmail,
  saving,
  viewer = "retail",
  partnerName,
}: {
  filing: ReviewStepFiling;
  intakeWarnings?: ReturnType<typeof wizardIntakeWarnings>;
  onBack: () => void;
  onPay: (email: string, faxService: boolean) => Promise<void>;
  onSelectTier: (tier: Tier) => Promise<void>;
  onSaveReady?: RegisterStepSave;
  onSaveEmail?: (email: string) => Promise<void>;
  saving: boolean;
  /** Who is looking: a partner's end client never sees prices or a Pay button. */
  viewer?: "retail" | "partner" | "client";
  partnerName?: string | null;
}) {
  const w = useWizardText();
  const isClient = viewer === "client";
  const prepaid = !!filing.prepaidPaymentRef;
  const heldYear = heldPreorderYear(filing);
  const held = heldYear !== null;
  const mixedYear = mixedPreorderYear(filing);
  const preorder = !prepaid && isPreorderOrder(filing);
  const isPartner = viewer === "partner";
  const partnerWait = isPartner ? partnerWaitMessage(filing) : null;
  // Tier is pre-selected upstream (/pricing, /start?tier=) but the customer
  // can still switch it here. This is the last screen before payment and the
  // only place the two turnarounds sit side by side, so it's where the
  // upgrade decision actually gets made — the tiers differ ONLY by speed.
  //
  // Admin $0 test filings are the exception: their tier isn't a product, so
  // they keep it and never see the chooser (offering it would let a test
  // order re-tier itself into a real, chargeable one).
  const isTestFiling = isTestTier(filing.tier);
  const savedTier = resolveTier(filing.tier).tier;
  // Optimistic selection so the cards and the total move the instant a card is
  // clicked instead of after the PATCH round-trip. Reset (below) as soon as
  // the server echoes the new tier back onto `filing`, and rolled back to
  // `savedTier` if the save fails — the price shown must never outrun the
  // price /api/checkout will actually charge.
  const [pendingTier, setPendingTier] = useState<Tier | null>(null);
  const [tierSaving, setTierSaving] = useState(false);
  const selectedTier: Tier = pendingTier ?? savedTier;
  // What the price math runs on: the live selection normally, the raw stored
  // value for a test filing (so tierInfo/totalPriceCents keep returning $0).
  const pricedTierValue: string | null = isTestFiling ? filing.tier : selectedTier;

  // Clear the optimistic override once the PATCH has landed. Comparing against
  // filing.tier (not a success flag) means a save that succeeded server-side
  // but whose response we mishandled still converges on the stored truth.
  useEffect(() => {
    setPendingTier(null);
  }, [filing.tier]);

  async function handleSelectTier(next: Tier) {
    if (next === selectedTier || tierSaving) return;
    setPendingTier(next);
    setTierSaving(true);
    try {
      await onSelectTier(next);
    } catch {
      // The wizard's own error banner already names the failure; just fall
      // back to the tier the server still holds so the Pay button can't quote
      // a plan the customer isn't about to be charged for.
      setPendingTier(null);
    } finally {
      setTierSaving(false);
    }
  }

  const yearCount = filing.taxYears.length || 1;
  const extraYears = Math.max(0, yearCount - 1);
  const partnerPricing = !!filing.partnerId || isPartner;
  const retailTotal = totalPriceCents(pricedTierValue, yearCount);
  const partnerDiscount = partnerPricing && !isTestFiling ? partnerDiscountCents(yearCount) : 0;
  const activeTier = {
    ...tierInfo(pricedTierValue),
    priceCents: partnerPricing
      ? partnerTotalPriceCents(pricedTierValue, 1)
      : tierInfo(pricedTierValue).priceCents,
  };
  const addOnUnitCents = MULTI_YEAR_ADDON_CENTS - (partnerPricing ? PARTNER_DISCOUNT_PER_ITEM_CENTS : 0);
  const addOnCents = isTestFiling ? 0 : extraYears * addOnUnitCents;
  const total = partnerPricing ? partnerTotalPriceCents(pricedTierValue, yearCount) : retailTotal;
  // Partner prices already include the per-year saving. Only a promotion's
  // excess over that saving is shown here, so the discounts never stack.
  const promoDiscount = isTestFiling ? 0 : Math.max(0, promoDiscountCents(filing.funnelSource, retailTotal) - partnerDiscount);
  const dueNow = Math.max(0, total - promoDiscount);
  const [email, setEmail] = useState(() => filing.email ?? draftIntakeFrom(filing.validationIssuesJson).reviewEmail ?? "");
  const [emailError, setEmailError] = useState<string | null>(null);
  const [paying, setPaying] = useState(false);
  const saveEmail = useStepSave(() => email, email, async (value) => {
    if (!isClient && !isPartner && !prepaid) await onSaveEmail?.(value);
  }, onSaveReady);
  const warningMessages = new Set(intakeWarnings.map(({ year, label, message }) => [
    year ? w("{v0} ({v1})", { v0: w(label), v1: year }) : w(label),
    message && w(message),
  ].filter(Boolean).join(" — ")));

  async function handlePay() {
    // Partner and prepaid submissions use the account receipt address, so
    // no email is collected here.
    if (isPartner || prepaid) {
      setPaying(true);
      try {
        await onPay("", true);
      } finally {
        setPaying(false);
      }
      return;
    }
    const trimmed = email.trim();
    setEmailError(checkoutEmailSchema.safeParse(trimmed).success
      ? null
      : w("Enter a valid email address on the payment page for your receipt."));
    setPaying(true);
    try {
      // Allow Stripe to collect an address even if the draft write fails.
      await saveEmail().catch(() => undefined);
      // faxService arg kept for the existing onPay signature; checkout API
      // now ignores it (fax is bundled on every tier).
      await onPay(trimmed, true);
    } finally {
      setPaying(false);
    }
  }

  const [finish, setFinish] = useState<{ status: "idle" | "sending" | "sent"; error: string | null }>({
    status: "idle",
    error: null,
  });
  const who = partnerName?.trim() || w("your provider");
  const returnUrl = /^https:\/\//i.test(filing.clientReturnUrl ?? "") ? filing.clientReturnUrl : null;

  async function handleFinish() {
    setFinish({ status: "sending", error: null });
    try {
      const res = await fetch(`/api/filings/${filing.id}/client-finished`, { method: "POST" });
      if (!res.ok) {
        const body = (await res.json().catch(() => ({}))) as { error?: string };
        setFinish({ status: "idle", error: body.error ?? `Something went wrong (${res.status}). Please try again.` });
        return;
      }
      setFinish({ status: "sent", error: null });
    } catch {
      setFinish({ status: "idle", error: "Something went wrong. Please try again." });
    }
  }

  const checkoutControls = (
    <>
      {isPartner ? (
        <p className="text-sm text-slate-600">
          {w("The receipt goes to your partner account email.")}</p>
      ) : prepaid ? (
        <p className="text-sm text-slate-600">{w("We'll send your receipt to your account email.")}</p>
      ) : (
        <Field
          label={w("Email address")}
          hint={w("We send your filing receipt and an access link to this address.")}
          error={emailError ?? undefined}
        >
          <Input
            type="email"
            value={email}
            disabled={paying}
            onChange={(e) => { setEmail(e.target.value); setEmailError(null); }}
            placeholder="you@example.com"
            autoComplete="email"
            className="h-11 aria-[invalid=true]:border-red-400 aria-[invalid=true]:focus:border-red-500 aria-[invalid=true]:focus:ring-red-500"
          />
        </Field>
      )}
      {partnerWait && (
        <p id="partner-wait" role="status" className="rounded-md bg-amber-50 p-3 text-sm text-amber-900">
          {w(partnerWait)}
        </p>
      )}
      {/* Blocked while a tier switch is in flight: checkout prices off the
          stored filing.tier, so paying mid-PATCH could charge the plan the
          customer just switched away from. */}
      <Button
        type="button"
        size="lg"
        onClick={handlePay}
        disabled={paying || saving || tierSaving || held || !!partnerWait}
        aria-describedby={held ? "preorder-held" : partnerWait ? "partner-wait" : undefined}
        aria-busy={paying}
        className="h-12 w-full text-base shadow-lg shadow-accent/20"
      >
        {paying ? (
          <>
            <Loader2 aria-hidden className="mr-2 h-4 w-4 animate-spin" />
            {prepaid ? w("Submitting…") : w("Redirecting…")}</>
        ) : (
          <>
            <Lock aria-hidden className="mr-2 h-4 w-4" />
            {prepaid ? w("Submit my return") : w("Pay {v0} securely", { v0: formatUsd(dueNow) })}
          </>
        )}
      </Button>
    </>
  );

  return (
    <div className="[container-type:inline-size]">
      <header className="border-b border-slate-200 pb-6">
        <p className="flex items-center gap-2 font-mono text-[11px] font-medium uppercase tracking-[0.15em] text-accent">
          <Lock aria-hidden className="h-3 w-3" />
          {isClient || prepaid ? w("Last step") : w("Last step before payment")}
        </p>
        <h2 className="mt-2 font-serif text-2xl font-semibold tracking-tight text-ink sm:text-3xl">
          {isClient || prepaid ? w("Review") : w("Review & pay")}
        </h2>
        <p className="mt-2 max-w-2xl text-sm leading-relaxed text-slate-600">
          {isClient || prepaid
            ? w("Confirm everything looks right.")
            : preorder ? w(preorderIntro(Math.max(...filing.taxYears), !!filing.isFinalReturn))
            : w("After payment, we prepare one package with a Form 5472 and pro forma 1120 for each selected year. We include a reasonable-cause statement for each missed year without an IRS penalty notice.")}
        </p>
      </header>

      {mixedYear !== null && (
        <p role="status" className="mt-4 rounded-md bg-amber-50 p-4 text-sm text-amber-900">
          {w(preorderMixedNotice(mixedYear, filing))}
        </p>
      )}

      {warningMessages.size > 0 && (
        <aside className="mt-4 rounded-md bg-amber-50 p-4 text-sm text-amber-900" role="status">
          <h3 className="font-medium">{w("Please check these answers")}</h3>
          <ul className="mt-1 list-disc pl-5">
            {Array.from(warningMessages).map((message) => <li key={message}>{message}</li>)}
          </ul>
        </aside>
      )}

      <div
        className={`mt-8 grid grid-cols-1 gap-10 ${
          isClient
            ? ""
            : "[@container(min-width:44rem)]:grid-cols-[minmax(0,1fr)_20rem] [@container(min-width:44rem)]:gap-x-10 [@container(min-width:44rem)]:gap-y-8"
        }`}
      >
        <div className="min-w-0 space-y-10">
          <section aria-labelledby="review-details-title">
            <SectionHeading id="review-details-title" icon={FileText} title={w("Filing details")} />
            <div className="mt-4">
              <FilingDetails filing={filing} />
            </div>
          </section>

          <section aria-labelledby="review-documents-title">
            <SectionHeading
              id="review-documents-title"
              icon={Paperclip}
              title={w("Supporting documents")}
              aside={
                <span className="flex-none rounded-full bg-slate-100 px-2.5 py-0.5 text-xs font-medium text-slate-600">
                  {w("Optional")}</span>
              }
              description={w("Anything that helps us prepare your filing — formation documents, IRS letters, prior filings.")}
            />
            <div className="mt-4">
              <DocumentsUploader filingId={filing.id} />
            </div>
          </section>

          {!isTestFiling && !isClient && !prepaid && (
            <section aria-labelledby="review-turnaround-title">
              <SectionHeading
                id="review-turnaround-title"
                icon={Clock}
                title={w("Choose your turnaround")}
                aside={
                  <span aria-live="polite" className="flex-none text-xs text-slate-500">
                    {tierSaving ? w("Updating…") : ""}
                  </span>
                }
                description={w("Both plans include the same package and accountant review. Choose how soon your package is ready to sign. You can switch until you pay.") + (preorder ? ` ${w("For a pre-order, this time starts when you submit your final figures.")}` : "")}
              />
              <div className="mt-4">
                <TierChooser
                  partnerPricing={partnerPricing}
                  selectedTier={selectedTier}
                  disabled={tierSaving}
                  onSelect={(key) => void handleSelectTier(key)}
                />
              </div>
              {extraYears > 0 && (
                <p className="mt-3 text-xs text-slate-500">
                  {w("Prices shown are for the first tax year. Each additional past year adds")}{" "}
                  {formatUsd(addOnUnitCents)} {w(" on either plan.")}</p>
              )}
              <IncludedFeatures features={sharedTierFeatures()} />
            </section>
          )}

          {!isClient && (
          <section aria-labelledby="review-delivery-title">
            <SectionHeading id="review-delivery-title" icon={Send} title={w("Delivery to the IRS")} />
            <p className="mt-4 rounded-xl border border-paper-edge bg-paper p-4 text-sm leading-relaxed text-slate-700">
              {w("A tax accountant who holds an IRS PTIN reviews your package. You check and sign it, then we fax the signed package to the IRS Ogden PIN Unit once and send you a timestamped receipt.")}</p>
          </section>
          )}
        </div>

        {isClient ? (
          <section
            aria-labelledby="review-handoff-title"
            className="rounded-xl border border-paper-edge bg-paper p-6"
          >
            <h3 id="review-handoff-title" className="font-serif text-xl font-semibold text-ink">
              {w("That's everything")}</h3>
            {finish.status === "sent" ? (
              <>
                <p role="status" className="mt-2 text-sm leading-relaxed text-slate-700">
                  {w("Sent. ")}{who} {returnUrl ? w(" has been notified.") : w(" has been notified. You can close this page.")}</p>
                {returnUrl && (
                  <a
                    href={returnUrl}
                    className="mt-4 inline-flex h-12 w-full items-center justify-center rounded-lg bg-accent px-6 text-base font-medium text-white transition-colors hover:bg-accent-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
                  >
                    {w("Back to {v0}", { v0: who })}
                  </a>
                )}
              </>
            ) : (
              <>
                <p className="mt-2 text-sm leading-relaxed text-slate-700">
                  {w("Send it to ")}{who}{w(". They'll review it and take it from here.")}</p>
                <Button
                  type="button"
                  size="lg"
                  onClick={handleFinish}
                  disabled={finish.status === "sending" || saving}
                  aria-busy={finish.status === "sending"}
                  className="mt-4 h-12 w-full text-base"
                >
                  {finish.status === "sending" ? (
                    <>
                      <Loader2 aria-hidden className="mr-2 h-4 w-4 animate-spin" />
                      {w("Sending…")}</>
                  ) : (
                    w("Finish and send to {v0}", { v0: who })
                  )}
                </Button>
                {finish.error && (
                  <p role="alert" className="mt-3 text-sm text-red-600">
                    {w(finish.error)}
                  </p>
                )}
              </>
            )}
          </section>
        ) : (
        <aside
          aria-label={w("Order summary and payment")}
          className="[@container(min-width:44rem)]:sticky [@container(min-width:44rem)]:top-6 [@container(min-width:44rem)]:col-start-2 [@container(min-width:44rem)]:row-span-2 [@container(min-width:44rem)]:row-start-1 [@container(min-width:44rem)]:self-start"
        >
          {prepaid ? (
            <section className="space-y-4 rounded-2xl border border-slate-200 bg-white p-5 shadow-xl shadow-slate-900/[0.06]">
              <p className="font-medium text-emerald-700">
                {held
                  ? w("Pre-order paid — your {v0} payment covers tax year {v1}.", { v0: formatUsd(filing.prepaidAmountCents ?? 0), v1: filing.prepaidTaxYear ?? "" })
                  : w("Already paid — your {v0} payment covers tax year {v1}.", { v0: formatUsd(filing.prepaidAmountCents ?? 0), v1: filing.prepaidTaxYear ?? "" })}
              </p>
              {heldYear !== null && (
                <p id="preorder-held" className="text-sm text-slate-600">
                  {w("You can't submit yet.")} {w(preorderEmailPromise(heldYear))} {w("You can keep editing until then.")} {w(preorderFinishNow(heldYear, !!filing.isFinalReturn))}
                </p>
              )}
              {checkoutControls}
            </section>
          ) : (
          <OrderSummary
            llcName={filing.llcName}
            taxYears={filing.taxYears}
            activeTier={preorder ? { ...activeTier, subtitle: `${activeTier.subtitle}, starting when you submit your final figures` } : activeTier}
            extraYears={extraYears}
            addOnCents={addOnCents}
            addOnUnitCents={addOnUnitCents}
            promoDiscount={promoDiscount}
            total={total}
            dueNow={dueNow}
          >
            {checkoutControls}
          </OrderSummary>
          )}
        </aside>
        )}

        <div className={isClient ? "" : "[@container(min-width:44rem)]:col-start-1 [@container(min-width:44rem)]:row-start-2"}>
          <Button type="button" variant="outline" onClick={onBack} className="h-11">
            <ArrowLeft aria-hidden className="mr-1.5 h-4 w-4" />
            {w("Back")}</Button>
        </div>
      </div>
    </div>
  );
}
