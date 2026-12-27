import { NextResponse } from "next/server";
import type Stripe from "stripe";
import { env } from "@/lib/env";
import { recordLateCharge, saveCardFromSession } from "@/lib/partner/card";
import { drainPaymentOutbox } from "@/lib/outbox/drain";
import { recordCheckoutPayment, recordExtraCheckoutPayment } from "@/lib/outbox/record";
import { isPaidCheckout, paymentReference } from "@/lib/outbox/tasks";
import { stripe } from "@/lib/stripe";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function POST(req: Request) {
  const started = performance.now();
  const sig = req.headers.get("stripe-signature");
  if (!sig) return new NextResponse("Missing signature", { status: 400 });

  const body = await req.text();
  let event: Stripe.Event;
  try {
    event = stripe().webhooks.constructEvent(body, sig, env.stripe.webhookSecret);
  } catch {
    return new NextResponse("Webhook signature failed", { status: 400 });
  }

  if (event.type === "payment_intent.succeeded") {
    const intent = event.data.object as Stripe.PaymentIntent;
    try {
      await recordLateCharge(intent);
    } catch {
      console.error("[stripe-webhook] Could not record a saved-card charge", { paymentRef: intent.id });
      return NextResponse.json({ received: false }, { status: 500 });
    }
    return NextResponse.json({ received: true });
  }
  if (event.type !== "checkout.session.completed" && event.type !== "checkout.session.async_payment_succeeded") {
    return NextResponse.json({ received: true });
  }
  const session = event.data.object as Stripe.Checkout.Session;
  // A partner saved a card: nothing was bought.
  if (session.mode === "setup") {
    try {
      await saveCardFromSession(session.id);
    } catch {
      console.error("[stripe-webhook] Could not save a partner card");
      return NextResponse.json({ received: false }, { status: 500 });
    }
    return NextResponse.json({ received: true });
  }
  const extraPayment = session.metadata?.kind === "extra_payment";
  const paid = extraPayment ? session.payment_status === "paid" : isPaidCheckout(session);
  if (!paid) return NextResponse.json({ received: true, awaitingPayment: true });
  const kind = session.metadata?.applicationType ? "application" : "filing";

  const paymentRef = paymentReference(session);
  let recorded;
  try {
    recorded = extraPayment
      ? await recordExtraCheckoutPayment(session, paymentRef)
      : await recordCheckoutPayment({ kind, session, source: "webhook" });
  } catch {
    console.error("[stripe-webhook] Payment transaction failed", { paymentRef });
    return NextResponse.json({ received: false }, { status: 500 });
  }

  try {
    await drainPaymentOutbox(paymentRef, started);
  } catch {
    console.warn("[stripe-webhook] Outbox drain interrupted", { paymentRef });
  }
  return NextResponse.json({ received: true, deduplicated: !recorded.claimed && recorded.tasksEnqueued === 0 });
}
