import { preparePreviousCheckout } from "@/lib/checkoutSessions";
import { NextResponse } from "next/server";
import { getOwnedFiling, bindFilingToEmail, FilingAccessLostError, partnerOwnsFiling } from "@/lib/session";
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
import { effectiveDueDateUtc, extensionUnclear, formatDueDate } from "@/lib/schemas";
import { filingCompletionIssues, requiresReasonableCause } from "@/lib/completeness";
import { brandForFiling } from "@/lib/partnerBrand";
import { createBrandedSession } from "@/lib/stripeCheckoutBranding";
import { stampPaidAt } from "@/lib/paidAt";

export async function POST(req: Request) {
  const { filingId, email } = await req.json();
  // A partner's filing is paid by the partner and takes the receipt address
  // from their session, so only retail filings need a body email.
  const emailOk = typeof email === "string" && email.includes("@");
  if (!emailOk && typeof filingId !== "string")
    return NextResponse.json({ error: "Email required" }, { status: 400 });

  const filing = await getOwnedFiling(filingId);
  if (!emailOk && !filing?.partnerId)
    return NextResponse.json({ error: "Email required" }, { status: 400 });
  if (!filing) return NextResponse.json({ error: "Not found" }, { status: 404 });
  if (filing.status !== "DRAFT")
    return NextResponse.json({ error: "Already paid" }, { status: 409 });

  // The partner's end client never pays us. Only the partner who owns the
  // filing may check out, and their identity (not the typed email) is used.
  const payingPartner = filing.partnerId && (await partnerOwnsFiling(filing.id)) ? await getCurrentPartner() : null;
  if (filing.partnerId && !payingPartner)
    return NextResponse.json({ error: "Your provider completes payment for this filing." }, { status: 403 });

  const filingYearData = await prisma.filing.findUnique({
    where: { id: filing.id },
    select: { yearData: true },
  });
  const yearDataRows = filingYearData?.yearData ?? [];

  // Completeness gate — the desktop sidebar lets a user jump straight to Review,
  // so refuse to charge for an incomplete filing (which would otherwise pay,
  // skip PDF generation, and strand them in PAID with no product). The rules
  // live in @/lib/completeness so the admin drafts view can flag exactly the
  // drafts this gate would accept.
  const completionIssues = filingCompletionIssues(
    filing,
    yearDataRows,
  );
  if (completionIssues.length > 0) {
    return NextResponse.json(
      { error: "Filing is incomplete — please finish all steps before paying.", issues: completionIssues },
      { status: 400 },
    );
  }

  // Tier is pre-selected at /pricing (or /start?tier=), changeable by the
  // customer on the wizard's Review step, and stored on Filing.tier. Standard
  // and Express are identical packages at different turnarounds, so the tier
  // only moves the base price. Fax delivery is bundled into every tier —
  // there's no separate add-on line item anymore. Multi-year filings add a
  // flat per-extra-year charge on either tier.
  const tier = tierInfo(filing.tier);
  const yearCount = filing.taxYears.length || 1;
  const extraYears = Math.max(0, yearCount - 1);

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
  // the wizard last stored. The completeness gate above already refuses to
  // charge on the FRESH classification, but everything downstream of payment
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
  if (!isTestTier(filing.tier) && filing.stripeSessionId) {
    const decision = await preparePreviousCheckout(
      filing.stripeSessionId, expectedChargeCents, stripe().checkout.sessions, console.warn,
    );
    if (decision.action === "reuse") return NextResponse.json({ url: decision.url });
    if (decision.action === "processing") {
      return NextResponse.json(
        { error: "Your payment is being processed. Please wait before trying again." },
        { status: 409 },
      );
    }
  }

  // Bind the filing to the email before payment so the Stripe webhook can
  // look up the user and email the magic link even if the cookie is lost.
  let user: Awaited<ReturnType<typeof bindFilingToEmail>>;
  try {
    // Partner filing: keep the client already bound to it; only bind the
    // partner's own email when no user is attached yet (webhook needs one).
    const existing = payingPartner && filing.userId
      ? await prisma.user.findUnique({ where: { id: filing.userId } })
      : null;
    user = existing ?? (await bindFilingToEmail(filing.id, payingPartner ? payingPartner.email : email));
  } catch (err) {
    if (err instanceof FilingAccessLostError) {
      return NextResponse.json({ error: "Not found" }, { status: 404 });
    }
    throw err;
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
    return NextResponse.json({ url: `${env.appUrl}/filings/${filing.id}?paid=1` });
  }

  const lineItems = [
    {
      price_data: {
        currency: "usd" as const,
        unit_amount: tier.priceCents,
        product_data: {
          name: `Form5472 Prep filing, ${checkoutYearsLabel(filing.taxYears)}`,
          // The turnaround is the ONLY thing the tier buys, so it has to be on
          // the Checkout page and the receipt — otherwise an Express customer
          // has nothing on paper saying what the extra money was for.
          description: `Filing for ${filing.llcName ?? "your LLC"}, ${filing.taxYears.join(", ") || "tax year"}. ${tier.subtitle}. IRS fax delivery included.`,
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
      customer_email: payingPartner ? payingPartner.email : user.email,
      line_items: lineItems,
      // `discounts` and `allow_promotion_codes` are mutually exclusive in
      // Stripe — only ever set one of them (we never set the latter).
      ...(discounts ? { discounts } : {}),
      success_url: `${env.appUrl}/filings/${filing.id}?paid=1`,
      cancel_url: `${env.appUrl}/filings/${filing.id}/edit`,
      metadata: { filingId: filing.id, userId: user.id, ...(payingPartner ? { partnerId: payingPartner.id } : {}) },
    },
    // Idempotency key scoped to the filing + its priced inputs (discount
    // included, so a promo and non-promo session for the same filing can never
    // collide) — a retried identical create returns the same session instead of
    // a second one. The predecessor prevents replaying a session expired at an earlier price.
    // v2: the branded checkout sends different session params, and Stripe rejects a reused key
    // with different params, so keys from before the branding deploy must not be reused.
    // v4: equal partner/promo amounts can use different coupon ids; include
    // that identity so Stripe never replays a session with different params.
    { idempotencyKey: `checkout_v4_${filing.id}_${tier.priceCents}_${yearCount}_${discountCents}_${couponId ?? "none"}_${filing.stripeSessionId ?? "initial"}` },
    (p, o) => stripe().checkout.sessions.create(p, o),
  );

  await prisma.filing.update({
    where: { id: filing.id },
    data: { stripeSessionId: session.id },
  });

  return NextResponse.json({ url: session.url });
}

// "tax year 2025", "tax years 2023-2025" for consecutive years, "tax years 2022, 2024" otherwise.
function checkoutYearsLabel(years: number[]): string {
  const sorted = [...years].sort((a, b) => a - b);
  if (sorted.length === 0) return "tax year";
  if (sorted.length === 1) return `tax year ${sorted[0]}`;
  const consecutive = sorted.every((y, i) => i === 0 || y === sorted[i - 1] + 1);
  return consecutive ? `tax years ${sorted[0]}-${sorted[sorted.length - 1]}` : `tax years ${sorted.join(", ")}`;
}
