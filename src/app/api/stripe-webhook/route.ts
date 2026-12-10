import { isSupersededCheckout, sendSupersededCheckoutAlert } from "@/lib/checkoutSessions";
import { notifyPaidOrderTelegram, sendAdminTelegram } from "@/lib/telegram";
import { NextResponse } from "next/server";
import type Stripe from "stripe";
import { stripe } from "@/lib/stripe";
import { env } from "@/lib/env";
import { prisma } from "@/lib/prisma";
import { makeMagicLink } from "@/lib/magicLink";
import { sendEmail, sendMagicLinkEmail, sendOrderConfirmationEmail, sendNewOrderAdminEmail } from "@/lib/email";
import { resolveTier, totalPriceCents, partnerTotalPriceCents, promoDiscountCents } from "@/lib/pricing";
import { effectiveDueDateUtc, extensionUnclear, formatDueDate } from "@/lib/schemas";
import { generatePackage, type SignatureLocation } from "@/lib/pdf/generatePackage";
import { filingToPackageInput } from "@/lib/pdf/packageInput";
import { runPreflight } from "@/lib/pdf/preflight";
import { persistNewPackagePreflight } from "@/lib/pdf/persistPreflight";
import { putPdf } from "@/lib/storage";
import { newUnsignedPdfKey } from "@/lib/pdf/packageKeys";
import { sendMetaPurchase } from "@/lib/analytics/metaServer";
import { apnsConfigured, sendAdminPush } from "@/lib/apns";
import { formatUsd } from "@/lib/utils";
import { brandForFiling } from "@/lib/partnerBrand";
import { notifyApplicationPaid } from "@/lib/applicationNotifications";
import { supersedeDraftsFor } from "@/lib/supersedeDrafts";
import { requiresReasonableCause } from "@/lib/completeness";
import { stampPaidAt } from "@/lib/paidAt";
import { notifyAdminBestEffort } from "@/lib/adminNotify";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function POST(req: Request) {
  const sig = req.headers.get("stripe-signature");
  if (!sig) return new NextResponse("Missing signature", { status: 400 });

  const body = await req.text();
  let event: Stripe.Event;
  try {
    event = stripe().webhooks.constructEvent(body, sig, env.stripe.webhookSecret);
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Unknown";
    return new NextResponse(`Webhook signature failed: ${msg}`, { status: 400 });
  }

  let telegramDelivered = true;
  if (event.type === "checkout.session.completed" || event.type === "checkout.session.async_payment_succeeded") {
    const session = event.data.object as Stripe.Checkout.Session;
    if (session.payment_status !== "paid" && session.payment_status !== "no_payment_required") {
      return NextResponse.json({ received: true, awaitingPayment: true });
    }
    const applicationType = session.metadata?.applicationType;
    const applicationId = session.metadata?.applicationId;
    if (applicationType === "ein" || applicationType === "itin" || applicationType === "extension") {
      if (!applicationId) {
        console.warn("[stripe-webhook] application checkout missing applicationId", {
          applicationType,
          sessionId: session.id,
        });
        return NextResponse.json({ received: true, missingApplicationId: true });
      }

      const paymentIntentId = session.payment_intent as string;
      // The 7004 claim is keyed on stripePaymentId alone (like the filing claim
      // below): redeliveries still match 0, but a payment for an order staff
      // had already moved on from (e.g. CANCELLED) is recorded and alerted
      // instead of being silently dropped.
      const claim =
        applicationType === "extension"
          ? await prisma.extensionApplication.updateMany({
              where: { id: applicationId, stripePaymentId: null },
              data: {
                stripePaymentId: paymentIntentId,
                amountPaid: session.amount_total ?? 0,
                paidAt: new Date(),
                status: "IN_REVIEW",
              },
            })
          : applicationType === "ein"
          ? await prisma.einApplication.updateMany({
              where: { id: applicationId, stripePaymentId: null, status: { in: ["RECEIVED", "PAYMENT_PENDING"] } },
              data: {
                stripePaymentId: paymentIntentId,
                amountPaid: session.amount_total ?? 0,
                paidAt: new Date(),
                status: "IN_REVIEW",
              },
            })
          : await prisma.itinApplication.updateMany({
              where: { id: applicationId, stripePaymentId: null, status: { in: ["RECEIVED", "PAYMENT_PENDING"] } },
              data: {
                stripePaymentId: paymentIntentId,
                amountPaid: session.amount_total ?? 0,
                paidAt: new Date(),
                status: "IN_REVIEW",
              },
            });

      if (claim.count === 0) {
        console.log(`[stripe-webhook] ${applicationType} application ${applicationId} already paid or not payable — skipping duplicate checkout.session.completed`);
        const delivered = await notifyPaidOrderTelegram(session);
        return NextResponse.json({ received: true, deduplicated: true, telegramDelivered: delivered }, { status: delivered ? 200 : 500 });
      }
      telegramDelivered = await notifyPaidOrderTelegram(session);
      console.log(`[stripe-webhook] ${applicationType} application ${applicationId} payment recorded`);
      try {
        await notifyApplicationPaid(applicationType, applicationId);
      } catch (err) {
        console.error("[stripe-webhook] application paid notification failed", err);
      }
      return NextResponse.json({ received: true, telegramDelivered }, { status: telegramDelivered ? 200 : 500 });
    }

    const filingId = session.metadata?.filingId;
    if (filingId) {
      const paymentIntentId = typeof session.payment_intent === "string"
        ? session.payment_intent : session.payment_intent?.id ?? null;
      const alertRefund = () => sendSupersededCheckoutAlert(env.adminEmail, {
        filingId, paidSessionId: session.id, amountCents: session.amount_total,
        currency: session.currency, paymentIntent: session.payment_intent,
      }, sendEmail, console.error);
      // Idempotency guard, keyed on stripePaymentId (NOT status). Stripe
      // delivers events at-least-once, AND the post-payment success page
      // (filings/[id]/page.tsx) promotes DRAFT->PAID as a redirect fallback
      // WITHOUT setting stripePaymentId. Keying the claim on status:DRAFT would
      // therefore let that page win the race and make this handler skip the
      // whole fulfillment (PDF gen + confirmation/magic-link/admin emails),
      // stranding a paid customer. stripePaymentId is only ever written here,
      // so `stripePaymentId: null` == "not yet fulfilled": the first delivery
      // claims it (even if the page already flipped status to PAID) and every
      // redelivery finds it set, matches 0 rows, and no-ops.
      const claim = await prisma.filing.updateMany({
        where: { id: filingId, stripePaymentId: null },
        data: {
          status: "PAID",
          stripePaymentId: paymentIntentId,
          partnerHidden: false,
        },
      });
      if (claim.count === 0) {
        const fulfilled = await prisma.filing.findUnique({
          where: { id: filingId }, select: { stripePaymentId: true },
        });
        if (fulfilled && paymentIntentId && paymentIntentId !== fulfilled.stripePaymentId) {
          await alertRefund();
          return NextResponse.json({ received: true, deduplicated: true });
        }
        // The existing Telegram helper deduplicates delivered order alerts,
        // but must still retry a previously failed notification.
        console.log(`[stripe-webhook] ${filingId} already fulfilled — skipping duplicate checkout.session.completed`);
        const delivered = await notifyPaidOrderTelegram(session);
        return NextResponse.json({ received: true, deduplicated: true, telegramDelivered: delivered }, { status: delivered ? 200 : 500 });
      }
      await stampPaidAt(filingId); // never throws; no-op if the return page stamped first
      const filing = await prisma.filing.findUnique({
        where: { id: filingId },
        include: { user: true },
      });
      if (!filing) return NextResponse.json({ received: true });

      // Stale-session guard. checkout overwrites filing.stripeSessionId with
      // the LATEST session, so a payment against a superseded session (e.g. the
      // customer opened a $149 one-year session, upgraded the draft to a
      // pricier tier/more years which minted a new session, then paid the old
      // tab) must be rejected — otherwise they'd get the bigger package for the
      // old price. Release the idempotency claim so the current session can
      // still fulfill, and don't process this one. (An orphaned charge here
      // needs a manual refund — email the operator as well as logging it.)
      if (isSupersededCheckout(session.id, filing.stripeSessionId)) {
        await prisma.filing.updateMany({
          where: { id: filing.id, stripePaymentId: paymentIntentId },
          data: { status: "DRAFT", stripePaymentId: null },
        });
        console.warn("[stripe-webhook] stale checkout session rejected", {
          filingId,
          paidSessionId: session.id,
          currentSessionId: filing.stripeSessionId,
        });
        await alertRefund();
        return NextResponse.json({ received: true, staleSession: true });
      }

      telegramDelivered = await notifyPaidOrderTelegram(session);

      // Record the amount actually charged (the DB previously held only the
      // pre-checkout expected amount).
      await prisma.filing.update({
        where: { id: filing.id },
        data: { amountPaid: session.amount_total ?? filing.amountPaid },
      });
      if (filing.partnerId && session.amount_total != null) {
        const yearCount = filing.taxYears.length || 1;
        const retailTotal = totalPriceCents(filing.tier, yearCount);
        // Match checkout: the larger discount wins; partner and promo never stack.
        const expectedCharge = Math.min(
          partnerTotalPriceCents(filing.tier, yearCount),
          retailTotal - promoDiscountCents(filing.funnelSource, retailTotal),
        );
        const overpaid = session.amount_total - expectedCharge;
        if (overpaid > 0) {
          const message = `Partner overpaid ${formatUsd(overpaid)} — refund the difference in Stripe`;
          const adminLink = `${env.appUrl}/admin/filings/${encodeURIComponent(filing.id)}`;
          // Operational identifiers only: no customer names, email or tax data.
          const lines = [message, `Ref: ${filing.id}`, adminLink];
          const text = lines.join("\n");
          const escaped = text.replace(/[&<>"']/g, (char) => ({
            "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
          })[char]!);
          // Independent best-effort channels: neither can interrupt fulfilment.
          await notifyAdminBestEffort([
            () => sendEmail({
              to: env.adminEmail,
              subject: message,
              text,
              html: `<pre>${escaped}</pre>`,
              log: { kind: "admin_partner_overpayment", filingId: filing.id },
            }),
            () => sendAdminTelegram(lines),
          ], 4000);
        }
      }
      try {
        await supersedeDraftsFor(filing.id);
      } catch (err) {
        console.error("[stripe-webhook] supersede drafts failed", err);
      }

      // Consent-gated server-side Purchase event. Only a hashed email, order
      // value, currency, and event ID are sent; no filing or tax data leaves
      // the application. The browser Pixel uses the same event ID so Meta can
      // deduplicate the two delivery paths.
      if (filing.marketingConsent && filing.user && (session.amount_total ?? 0) > 0) {
        try {
          await sendMetaPurchase({
            email: filing.user.email,
            eventId: `purchase_${filing.id}`,
            amountCents: session.amount_total ?? 0,
            sourceUrl: `${env.appUrl}/pricing`,
          });
        } catch (err) {
          console.error("[stripe-webhook] Meta Purchase event failed", err);
        }
      }

      // Generate the filled PDF synchronously so we can attach it to the
      // confirmation email and tell the customer exactly where to sign.
      // If generation fails (e.g. missing required fields), we still send the
      // confirmation email — just without the attachment — and the customer
      // can finish the wizard and trigger generation from the portal.
      // The AI-validate endpoint owns sending the order confirmation email
      // (with PDF + signature locations). Webhook only needs to track whether
      // a PDF was successfully produced, to decide between "fire validation"
      // and "fall back to legacy no-attachment confirmation".
      let pdfBytes: Uint8Array | null = null;
      let pdfSignatures: SignatureLocation[] = [];
      // SSN capture: a package that prints the owner's SSN on 4b(1)/8b(1) is
      // never emailed. Only the ATTACHMENT is dropped (storage, pre-flight and
      // the admin "PDF generated" flag are unchanged); this runs after the
      // payment claim and cannot affect it.
      let pdfCarriesSsn = false;
      try {
        const full = await prisma.filing.findUnique({
          where: { id: filing.id },
          include: { yearData: true },
        });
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
          // A failed pre-flight is staff-only: it never changes what the
          // customer is sent (the confirmation below says the package is in
          // review either way) and it is stripped from every customer API.
          // Every new late order fails A32 until an admin writes the RCS
          // narrative; the admin page shows why and how to fix it.
          const preflight = await runPreflight(result.record, result.bytes);
          await persistNewPackagePreflight({
            filingId: filing.id,
            preflight,
            record: result.record,
            data: {
              generatedPdfKey: key,
              status: "PDF_GENERATED",
              // A new package needs a new review: an approval given for an earlier
              // package must never carry over to this one (the helper also
              // clears any pre-flight override).
              reviewApprovedAt: null,
              reviewApprovedBy: null,
              reviewApprovedPdfKey: null,
            },
          });
        } else {
          console.warn("[stripe-webhook] PDF generation skipped — required fields missing");
        }
      } catch (err) {
        console.error("[stripe-webhook] PDF generation failed", err);
      }

      // Send the magic link no matter what — customers always need a way to
      // come back to their portal.
      if (filing.user) {
        // Land on the filing page (its "In review" screen until staff release
        // the package) via the auth route's existing ?next= support.
        const link = `${makeMagicLink(filing.user.id)}?next=${encodeURIComponent(`/filings/${filing.id}`)}`;
        const label = filing.llcName ?? `tax year ${filing.taxYears.join(", ")}`;
        try {
          await sendMagicLinkEmail(filing.user.email, link, label, undefined, filing.id, filing.user.locale);
        } catch (err) {
          console.error("[stripe-webhook] magic link email failed", err);
        }
      }

      // Send the order confirmation email directly — AI compliance check has
      // been removed from the order flow (every package is reviewed by our
      // tax accountant before fax instead). If PDF generation succeeded the
      // email includes the unsigned PDF attachment + signature locations so
      // the customer can sign in-portal immediately. If generation failed
      // (missing required fields) the email goes out without an attachment
      // so the customer at least gets a payment receipt + portal link.
      if (filing.user) {
        const link = makeMagicLink(filing.user.id);
        const amountPaidCents = session.amount_total ?? 0;
        const tier = resolveTier(filing.tier).tier;

        let receiptUrl: string | null = null;
        try {
          const piId = session.payment_intent as string;
          if (piId) {
            const pi = await stripe().paymentIntents.retrieve(piId, { expand: ["latest_charge"] });
            const charge = pi.latest_charge as Stripe.Charge | null;
            receiptUrl = charge?.receipt_url ?? null;
          }
        } catch (err) {
          console.error("[stripe-webhook] receipt url lookup failed", err);
        }

        // Filing deadline for the confirmation email. The latest tax year
        // drives the date the customer actually has to beat; a FINAL return
        // shortens that year, so pass dissolvedAt only when isFinalReturn is
        // set (same rule generatePackage uses above). A valid Form 7004 moves
        // the date six months, so this reads the extension facts too — an
        // extended filer must be shown October 15, not April 15. Null when the
        // filing somehow carries no years — the email just omits the line.
        const maxYear = filing.taxYears.length > 0 ? Math.max(...filing.taxYears) : null;
        const dueDateText =
          maxYear == null
            ? null
            : formatDueDate(
                effectiveDueDateUtc(maxYear, filing.isFinalReturn ? filing.dissolvedAt : null, {
                  filed: filing.extensionFiled,
                  transmittedAt: filing.extensionTransmittedAt,
                }),
              );

        let brand = null;
        try {
          brand = await brandForFiling(filing.id);
        } catch (err) {
          console.error("[stripe-webhook] brand lookup failed", err);
        }

        try {
          await sendOrderConfirmationEmail({
            locale: filing.user.locale,
            email: filing.user.email,
            filingId: filing.id,
            partnerId: filing.partnerId,
            llcName: filing.llcName,
            taxYears: filing.taxYears,
            tier,
            amountPaidCents,
            faxService: filing.faxService,
            portalLink: link,
            receiptUrl,
            funnelSource: filing.funnelSource,
            pdfBytes: pdfCarriesSsn ? null : pdfBytes,
            signatures: pdfCarriesSsn ? [] : pdfSignatures,
            isFinalReturn: filing.isFinalReturn,
            dueDateText,
            requiresReasonableCause: requiresReasonableCause(filing),
            extensionUnclear:
              maxYear == null
                ? false
                : extensionUnclear(
                    { filed: filing.extensionFiled, transmittedAt: filing.extensionTransmittedAt },
                    maxYear,
                    filing.isFinalReturn ? filing.dissolvedAt : null,
                  ),
            brand: brand ?? undefined,
          });
        } catch (err) {
          console.error("[stripe-webhook] order confirmation email failed", err);
        }
        // Admin notification — fires on every new paid order so the
        // operator sees "new order in queue" in their inbox without
        // having to poll the admin dashboard.
        try {
          await sendNewOrderAdminEmail({
            adminEmail: env.adminEmail,
            customerEmail: filing.user.email,
            llcName: filing.llcName,
            taxYears: filing.taxYears,
            filingId: filing.id,
            adminFilingUrl: `${env.appUrl}/admin/filings/${filing.id}`,
            tier,
            amountPaidCents,
            isTestOrder: false,
            pdfGenerated: !!pdfBytes,
          });
        } catch (err) {
          console.error("[stripe-webhook] admin new-order email failed", err);
        }
        if (apnsConfigured()) {
          const dollars = formatUsd(amountPaidCents);
          try {
            await sendAdminPush({
              title: "New order",
              body: `${filing.llcName ?? "New filing"} — ${dollars}`,
              threadId: "orders",
              kind: "new_order",
              filingId: filing.id,
            });
          } catch {}
        }
      }
    }
  }

  return NextResponse.json({ received: true, telegramDelivered }, { status: telegramDelivered ? 200 : 500 });
}
