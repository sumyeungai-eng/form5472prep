import { preparePreviousCheckout } from "@/lib/checkoutSessions";
import { NextResponse } from "next/server";
import { getOwnedFiling, partnerOwnsFiling } from "@/lib/session";
import { getCurrentPartner } from "@/lib/partner/auth";
import { prisma } from "@/lib/prisma";
import { stripe } from "@/lib/stripe";
import { env } from "@/lib/env";
import { MULTI_YEAR_ADDON_CENTS, MULTI_YEAR_ADDON_LABEL, multiYearAddonCents, tierInfo, isTestTier, resolveTier, promoDiscountCents, partnerDiscountCents, PROMO_LABEL } from "@/lib/pricing";
import { generatePackage, type SignatureLocation } from "@/lib/pdf/generatePackage";
import { filingToPackageInput } from "@/lib/pdf/packageInput";
import { runPreflight } from "@/lib/pdf/preflight";
import { persistNewPackagePreflight } from "@/lib/pdf/persistPreflight";
import { putPdf } from "@/lib/storage";
import { newUnsignedPdfKey } from "@/lib/pdf/packageKeys";
import { sendOrderConfirmationEmail, sendNewOrderAdminEmail } from "@/lib/email";
import { makeMagicLink } from "@/lib/magicLink";
import { checkoutEmailSchema, effectiveDueDateUtc, extensionUnclear, formatDueDate } from "@/lib/schemas";
import { filingCompletionIssues, requiresReasonableCause } from "@/lib/completeness";
import { brandForFiling } from "@/lib/partnerBrand";
import { isPreorderOrder, partnerWaitMessage, preorderEmailPromise, preorderHeldMessage } from "@/lib/preorder";
import { createBrandedSession } from "@/lib/stripeCheckoutBranding";
import { stampPaidAt } from "@/lib/paidAt";

export const maxDuration = 60;

export async function POST(req: Request) {
  const started = performance.now();
  const body = await req.json();
  const { filingId, email, renderedPrepaidRef } = body;
  if (typeof filingId !== "string") return NextResponse.json({ error: "Not found" }, { status: 404 });
  const typedEmail = typeof email === "string" ? email.trim().toLowerCase() : "";
  const filing = await getOwnedFiling(filingId);
  if (!filing) return NextResponse.json({ error: "Not found" }, { status: 404 });
  const hasRenderedRef = Object.hasOwn(body, "renderedPrepaidRef");
  if (hasRenderedRef && renderedPrepaidRef !== (filing.prepaidPaymentRef ?? null)) {
    return NextResponse.json({ error: "This return changed — please reload." }, { status: 409 });
  }
  const prepaidPaid = filing.prepaidPaymentRef && filing.stripePaymentId === filing.prepaidPaymentRef;
  if (filing.status !== "DRAFT" && !prepaidPaid)
    return NextResponse.json({ error: "Already paid" }, { status: 409 });

  // The partner's end client never pays us. Only the partner who owns the
  // filing may check out, and their identity (not the typed email) is used.
  const payingPartner = filing.partnerId && (await partnerOwnsFiling(filing.id)) ? await getCurrentPartner() : null;
  if (filing.partnerId && (!payingPartner || filing.prepaidPaymentRef))
    return NextResponse.json({ error: "Your provider completes payment for this filing." }, { status: 403 });

  const charging = () => NextResponse.json({ error: "This filing is already being paid. Try again in a few minutes." }, { status: 409 });
  if (filing.chargingAt) return charging();

  const wait = partnerWaitMessage(filing);
  if (wait) return NextResponse.json({ error: wait }, { status: 409 });

  // Checked again inside the submit transaction.
  const held = filing.status === "DRAFT" ? preorderHeldMessage(filing) : null;
  if (held) return NextResponse.json({ error: held }, { status: 409 });

  const filingYearData = await prisma.filing.findUnique({
    where: { id: filing.id },
    select: { yearData: true },
  });
  const yearDataRows = filingYearData?.yearData ?? [];

  const issues = filingCompletionIssues(filing, yearDataRows);
  const warnings = issues.length > 0 ? { warnings: issues } : {};

  async function submitPrepaid(expectedPrepaidRef: string) {
    const { recordPrepaidFilingPayment } = await import("@/lib/outbox/record");
    const result = await recordPrepaidFilingPayment(filingId, undefined, expectedPrepaidRef);
    if (result.held) return NextResponse.json({ error: result.held }, { status: 409 });
    if (!result.paymentRef) return NextResponse.json({ error: "This return changed — please reload." }, { status: 409 });
    const { paymentRef } = result;
    await import("@/lib/outbox/drain").then(({ drainPaymentOutbox }) => drainPaymentOutbox(paymentRef, started)).catch(() => {
      console.error("[checkout prepaid] Outbox drain failed", { filingId, paymentRef: result.paymentRef });
    });
    return NextResponse.json({ url: `${env.appUrl}/filings/${filingId}?paid=1`, ...warnings });
  }
  if (filing.status !== "DRAFT" && prepaidPaid) return submitPrepaid(filing.prepaidPaymentRef!);

  // Tier is pre-selected at /pricing (or /start?tier=), changeable by the
  // customer on the wizard's Review step, and stored on Filing.tier. Standard
  // and Express are identical packages at different turnarounds, so the tier
  // only moves the base price. Fax delivery is bundled into every tier —
  // there's no separate add-on line item anymore. Multi-year filings add a
  // flat per-extra-year charge on either tier.
  const tier = tierInfo(filing.tier);
  const yearCount = filing.taxYears.length || 1;
  const extraYears = Math.max(0, yearCount - 1);
  // Wording only: recordCheckoutPayment decides again from the filing as it is when the payment lands.
  const preorder = isPreorderOrder(filing);

  // Final list total: tier base + multi-year add-on...
  const expectedTotalCents = tier.priceCents + multiYearAddonCents(yearCount);
  // ...and the promotion taken off it. Decided SERVER-SIDE from the filing's
  // own funnelSource (the landing page the customer actually arrived through,
  // persisted at draft creation) — never from anything in this request body.
  // Computed here, ahead of the session-reuse check below, because the amount
  // is what decides whether an existing session is still the right one.
  const promoDiscount = promoDiscountCents(filing.funnelSource, expectedTotalCents);
  const partnerDiscount = filing.partnerId && !isTestTier(filing.tier)
    ? Math.min(expectedTotalCents, partnerDiscountCents(yearCount))
    : 0;
  // Owner decision 2026-11-29: partner and promo discounts never stack.
  const partnerDiscountWins = partnerDiscount > 0 && partnerDiscount >= promoDiscount;
  const discountCents = Math.max(partnerDiscount, promoDiscount);
  const couponId = discountCents > 0
    ? `f5472_${partnerDiscountWins ? "partner" : "promo50"}_${discountCents}`
    : null;
  const expectedChargeCents = expectedTotalCents - discountCents;

  // ─── Re-pin the stored classification BEFORE anything can return early ───
  // Fax delivery is included on every tier — pin faxService=true so post-
  // payment UI + admin views never branch into the legacy "self-fax" path.
  //
  // The same update re-pins isDiirsp when the live verdict disagrees with what
  // the wizard last stored. Everything downstream of payment
  // (Stripe webhook, PDF generation, the emails) reads the stored column — so a
  // draft that went delinquent while it sat, or one that a Form 7004 answer
  // just rescued, would otherwise produce a package classified by a stale flag.
  //
  // ORDER IS LOAD-BEARING: this must run on EVERY checkout attempt, including
  // the session-reuse short-circuit below. When it sat after that `return`, a
  // draft that crossed its deadline between two checkout attempts reused the
  // old Stripe session and paid carrying the stale classification — the fresh
  // verdict never reached the database, so the package was built (and the
  // reasonable-cause statement omitted) on the wizard's obsolete answer.
  const freshIsDiirsp = requiresReasonableCause(filing);
  await prisma.filing.update({
    where: { id: filing.id },
    data: {
      faxService: true,
      ...(freshIsDiirsp !== filing.isDiirsp ? { isDiirsp: freshIsDiirsp } : {}),
    },
  });

  // Retire a previous payable price before opening its replacement.
  if (!filing.prepaidPaymentRef && !isTestTier(filing.tier) && filing.stripeSessionId) {
    const decision = await preparePreviousCheckout(
      filing.stripeSessionId, expectedChargeCents, stripe().checkout.sessions, console.warn, preorder,
      // A saved-card charge has an id of its own, which is not a page.
      !!filing.partnerId && filing.stripeSessionId.startsWith("cs_"),
    );
    if (decision.action === "reuse") return NextResponse.json({ url: decision.url, ...warnings });
    if (decision.action === "processing") {
      return NextResponse.json(
        { error: "Your payment is being processed. Please wait before trying again." },
        { status: 409 },
      );
    }
  }

  // Only an unbound draft can adopt the validated Stripe email.
  const stripeEmail = checkoutEmailSchema.safeParse(payingPartner?.email ?? typedEmail);
  let current = await getOwnedFiling(filing.id);
  if (!current || current.partnerId !== filing.partnerId) {
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }
  if ((hasRenderedRef && renderedPrepaidRef !== (current.prepaidPaymentRef ?? null)) ||
      (filing.prepaidPaymentRef && current.prepaidPaymentRef !== filing.prepaidPaymentRef)) {
    return NextResponse.json({ error: "This return changed — please reload." }, { status: 409 });
  }
  if (current.status !== "DRAFT") {
    if (current.prepaidPaymentRef && current.stripePaymentId === current.prepaidPaymentRef && !current.partnerId) return submitPrepaid(current.prepaidPaymentRef!);
    return NextResponse.json({ error: "Already paid" }, { status: 409 });
  }
  let userId = current.userId;
  if (!current.prepaidPaymentRef && !userId && stripeEmail.success) {
    const user = await prisma.user.upsert({
      where: { email: stripeEmail.data }, update: {}, create: { email: stripeEmail.data },
    });
    const bound = await prisma.filing.updateMany({
      where: { id: current.id, status: "DRAFT", userId: null, sessionId: current.sessionId, partnerId: current.partnerId, prepaidPaymentRef: null },
      data: { userId: user.id },
    });
    if (bound.count) {
      userId = user.id;
    } else {
      // Save for later or another checkout may have bound the draft in the meantime.
      current = await getOwnedFiling(filing.id);
      if (!current || current.partnerId !== filing.partnerId) {
        return NextResponse.json({ error: "Not found" }, { status: 404 });
      }
      if (hasRenderedRef && renderedPrepaidRef !== (current.prepaidPaymentRef ?? null)) {
        return NextResponse.json({ error: "This return changed — please reload." }, { status: 409 });
      }
      if (current.status !== "DRAFT") {
        if (current.prepaidPaymentRef && current.stripePaymentId === current.prepaidPaymentRef && !current.partnerId) return submitPrepaid(current.prepaidPaymentRef!);
        return NextResponse.json({ error: "Already paid" }, { status: 409 });
      }
      userId = current.userId;
    }
  }

  if (current.prepaidPaymentRef) {
    if (current.partnerId) return NextResponse.json({ error: "Your provider completes payment for this filing." }, { status: 403 });
    return submitPrepaid(current.prepaidPaymentRef!);
  }

  // ─── Admin-only $0 test path ───
  // Skip Stripe entirely. Mark PAID, generate the PDF inline (mirroring the
  // production Stripe webhook), and send the order-confirmation email with
  // the PDF + sign link. No AI compliance check — the accountant reviews
  // the package before fax, same as real orders.
  if (isTestTier(filing.tier)) {
    await prisma.filing.update({
      where: { id: filing.id },
      data: { status: "PAID", stripePaymentId: "test_no_payment" },
    });
    await stampPaidAt(filing.id); // never throws

    // Refetch with yearData + user so we have everything generatePackage +
    // sendOrderConfirmationEmail need.
    const full = await prisma.filing.findUnique({
      where: { id: filing.id },
      include: { user: true, yearData: true },
    });

    let pdfBytes: Uint8Array | null = null;
    let pdfSignatures: SignatureLocation[] = [];
    // SSN capture: never email a package that prints the owner's SSN (see the
    // Stripe webhook). Attachment only; storage and pre-flight are unchanged.
    let pdfCarriesSsn = false;
    try {
      if (full && full.llcName && full.llcEin && full.llcAddress && full.llcCity &&
          full.llcState && full.llcZip && full.llcDateIncorporated &&
          full.llcBusinessActivity && full.llcBusinessCode && full.ownerName &&
          full.ownerAddress && full.ownerCountryCitizenship &&
          full.ownerCountryTaxResidence && full.ownerCountryBusiness &&
          (full.ownerFtin || full.ownerHasFtin === false)) {
        const result = await generatePackage(filingToPackageInput(full));
        pdfBytes = result.bytes;
        pdfSignatures = result.signatures;
        pdfCarriesSsn = !!full.ownerSsnCiphertext;
        const key = newUnsignedPdfKey(filing.id);
        await putPdf(key, result.bytes);
        // Staff-only result (see the Stripe webhook): never shown to the customer.
        const preflight = await runPreflight(result.record, result.bytes);
        await persistNewPackagePreflight({
          filingId: filing.id,
          preflight,
          record: result.record,
          data: {
            generatedPdfKey: key,
            status: "PDF_GENERATED",
            reviewApprovedAt: null,
            reviewApprovedBy: null,
            reviewApprovedPdfKey: null,
          },
        });
      } else {
        console.warn("[checkout test] PDF generation skipped — required fields missing");
      }
    } catch (err) {
      console.error("[checkout test] PDF generation failed", err);
    }

    if (full?.user) {
      let brand = null;
      try {
        brand = await brandForFiling(full.id);
      } catch (err) {
        console.error("[checkout test] brand lookup failed", err);
      }

      try {
        await sendOrderConfirmationEmail({
          locale: full.user.locale,
          email: full.user.email,
          recipientName: full.ownerName,
          filingId: full.id,
          llcName: full.llcName,
          taxYears: full.taxYears,
          tier: resolveTier(full.tier).tier,
          amountPaidCents: 0,
          faxService: full.faxService,
          portalLink: makeMagicLink(full.user.id),
          receiptUrl: null,
          funnelSource: full.funnelSource,
          pdfBytes: pdfCarriesSsn ? null : pdfBytes,
          signatures: pdfCarriesSsn ? [] : pdfSignatures,
          // Keep admin test orders identical to real ones: final returns get
          // the EIN-cancellation warning + deadline line.
          isFinalReturn: full.isFinalReturn,
          // effectiveDueDateUtc, NOT filingDueDateUtc: a validly-extended filer's
          // deadline is the ORIGINAL date plus six months, so the raw statutory
          // date would tell them April 15 when they actually have until
          // October 15 — a date wrong in the direction that makes them panic
          // (or, on a short year, act on a deadline that isn't theirs).
          dueDateText:
            full.taxYears.length > 0
              ? formatDueDate(
                  effectiveDueDateUtc(
                    Math.max(...full.taxYears),
                    full.isFinalReturn ? full.dissolvedAt : null,
                    {
                      filed: full.extensionFiled,
                      transmittedAt: full.extensionTransmittedAt,
                    },
                  ),
                )
              : null,
          requiresReasonableCause: requiresReasonableCause(full),
          extensionUnclear:
            full.taxYears.length > 0
              ? extensionUnclear(
                  { filed: full.extensionFiled, transmittedAt: full.extensionTransmittedAt },
                  Math.max(...full.taxYears),
                  full.isFinalReturn ? full.dissolvedAt : null,
                )
              : false,
          brand: brand ?? undefined,
        });
      } catch (err) {
        console.error("[checkout test] order confirmation email failed", err);
      }
    }
    // Admin notification — same as the real Stripe webhook path, marked as
    // a test order so the operator can ignore it when triaging real orders.
    try {
      await sendNewOrderAdminEmail({
        adminEmail: env.adminEmail,
        customerEmail: full?.user?.email ?? null,
        llcName: full?.llcName ?? null,
        taxYears: full?.taxYears ?? [],
        filingId: filing.id,
        adminFilingUrl: `${env.appUrl}/admin/filings/${filing.id}`,
        tier: resolveTier(filing.tier).tier,
        amountPaidCents: 0,
        isTestOrder: true,
        pdfGenerated: !!pdfBytes,
      });
    } catch (err) {
      console.error("[checkout test] admin new-order email failed", err);
    }
    return NextResponse.json({ url: `${env.appUrl}/filings/${filing.id}?paid=1`, ...warnings });
  }

  const lineItems = [
    {
      price_data: {
        currency: "usd" as const,
        unit_amount: tier.priceCents,
        product_data: {
          name: `Form5472 Prep ${preorder ? "pre-order" : "filing"}, ${checkoutYearsLabel(filing.taxYears)}`,
          // The turnaround is the ONLY thing the tier buys, so it has to be on
          // the Checkout page and the receipt — otherwise an Express customer
          // has nothing on paper saying what the extra money was for.
          description: `${preorder ? "Pre-order" : "Filing"} for ${filing.llcName?.trim().slice(0, 200) || "your LLC"}, ${filing.taxYears.join(", ") || "tax year"}. ${preorder
            ? `${preorderEmailPromise(Math.max(...filing.taxYears))} Then we prepare your return. ${tier.subtitle}, starting when you submit your final figures.`
            : `${tier.subtitle}.`} IRS fax delivery included.`,
          images: [`${env.appUrl}/brand/product-5472.png`],
        },
      },
      quantity: 1,
    },
  ];
  if (extraYears > 0) {
    lineItems.push({
      price_data: {
        currency: "usd" as const,
        unit_amount: MULTI_YEAR_ADDON_CENTS,
        product_data: {
          name: MULTI_YEAR_ADDON_LABEL,
          description: `Each additional past tax year beyond the first (${extraYears} x $${(MULTI_YEAR_ADDON_CENTS / 100).toFixed(0)}).`,
          images: [`${env.appUrl}/brand/product-5472.png`],
        },
      },
      quantity: extraYears,
    });
  }
  // Keep retail line items and apply the single winning discount through the
  // same coupon path used by promotions. Reuse and Stripe see the same total.
  let discounts: Array<{ coupon: string }> | undefined;
  if (couponId) {
    try {
      try {
        await stripe().coupons.retrieve(couponId);
      } catch {
        try {
          await stripe().coupons.create({
            id: couponId,
            amount_off: discountCents,
            currency: "usd",
            duration: "once",
            name: partnerDiscountWins ? "Partner pricing" : PROMO_LABEL,
          });
        } catch (err) {
          // Another checkout may have created this deterministic ID after
          // our retrieve. Both partner and promo coupons can safely reuse it.
          if ((err as { code?: string } | null)?.code !== "resource_already_exists") throw err;
        }
      }
    } catch (err) {
      // NEVER fall through to full price here. The customer was shown the
      // discounted figure on the landing page and in the wizard; charging them
      // list price instead is a chargeback and an ad-policy violation. Fail the
      // request loudly instead.
      console.error("[checkout] discount coupon setup failed — refusing to charge full price", err);
      return NextResponse.json(
        { error: "We couldn't apply your discount. Nothing has been charged — please try again." },
        { status: 500 },
      );
    }
    discounts = [{ coupon: couponId }];
  }
  console.log(
    "[checkout] list total cents:", expectedTotalCents,
    "discount:", discountCents,
    "charged:", expectedTotalCents - discountCents,
    "filing:", filing.id,
  );

  const session = await createBrandedSession(
    {
      mode: "payment",
      payment_method_types: ["card"],
      ...(stripeEmail.success ? { customer_email: stripeEmail.data } : {}),
      line_items: lineItems,
      // `discounts` and `allow_promotion_codes` are mutually exclusive in
      // Stripe — only ever set one of them (we never set the latter).
      ...(discounts ? { discounts } : {}),
      success_url: `${env.appUrl}/filings/${filing.id}?paid=1`,
      cancel_url: `${env.appUrl}/filings/${filing.id}/edit`,
      metadata: { filingId: filing.id, ...(preorder ? { preorder: "1" } : {}), ...(userId ? { userId } : {}), ...(payingPartner ? { partnerId: payingPartner.id } : {}) },
    },
    // Idempotency key scoped to the filing + its priced inputs (discount
    // included, so a promo and non-promo session for the same filing can never
    // collide) — a retried identical create returns the same session instead of
    // a second one. The predecessor prevents replaying a session expired at an earlier price.
    // v2: the branded checkout sends different session params, and Stripe rejects a reused key
    // with different params, so keys from before the branding deploy must not be reused.
    // v4: equal partner/promo amounts can use different coupon ids; include
    // that identity so Stripe never replays a session with different params.
    // Revoking a pre-order clears its session; the revoked payment's time keeps the paid session from replaying.
    { idempotencyKey: `checkout_v4_${filing.id}_${tier.priceCents}_${yearCount}_${discountCents}_${couponId ?? "none"}_${filing.stripeSessionId ?? (filing.prepaidAt ? `revoked${filing.prepaidAt.getTime()}` : "initial")}${preorder ? "_preorder" : ""}` },
    (p, o) => stripe().checkout.sessions.create(p, o),
  );

  // An API charge may have started since: its claim must survive, and this page must not be paid too.
  const opened = await prisma.filing.updateMany({
    where: {
      id: filing.id, status: "DRAFT", chargingAt: null,
      // Partner drafts: only over the page or charge we read, or over this same page after a double click.
      ...(filing.partnerId ? { OR: [{ stripeSessionId: filing.stripeSessionId }, { stripeSessionId: session.id }] } : {}),
    },
    data: { stripeSessionId: session.id },
  });
  if (!opened.count) return charging();

  return NextResponse.json({ url: session.url, ...warnings });
}

// "tax year 2025", "tax years 2023-2025" for consecutive years, "tax years 2022, 2024" otherwise.
function checkoutYearsLabel(years: number[]): string {
  const sorted = [...years].sort((a, b) => a - b);
  if (sorted.length === 0) return "tax year";
  if (sorted.length === 1) return `tax year ${sorted[0]}`;
  const consecutive = sorted.every((y, i) => i === 0 || y === sorted[i - 1] + 1);
  return consecutive ? `tax years ${sorted[0]}-${sorted[sorted.length - 1]}` : `tax years ${sorted.join(", ")}`;
}
