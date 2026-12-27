import { NextResponse } from "next/server";
import { env } from "@/lib/env";
import { getCurrentPartner } from "@/lib/partner/auth";
import { prisma } from "@/lib/prisma";
import { stripe } from "@/lib/stripe";

export const runtime = "nodejs";

// Opens Stripe's page for saving a card. We never see the card number.
export async function POST() {
  const partner = await getCurrentPartner();
  if (!partner) return NextResponse.json({ error: "Sign in again" }, { status: 401 });
  try {
    let customer = partner.stripeCustomerId;
    if (!customer) {
      const created = await stripe().customers.create(
        { email: partner.email, name: partner.company || partner.name, metadata: { partnerId: partner.id } },
        { idempotencyKey: `partner_customer_${partner.id}` },
      );
      customer = created.id;
      await prisma.partner.update({ where: { id: partner.id }, data: { stripeCustomerId: customer } });
    }
    const session = await stripe().checkout.sessions.create({
      mode: "setup",
      customer,
      payment_method_types: ["card"],
      success_url: `${env.appUrl}/partner/api?card={CHECKOUT_SESSION_ID}`,
      cancel_url: `${env.appUrl}/partner/api`,
      metadata: { partnerId: partner.id },
      custom_text: { submit: { message: "You allow Form5472 Prep to charge this card the price of each filing and Form 7004 order submitted with your API keys. You can remove the card at any time." } },
    });
    return NextResponse.json({ url: session.url });
  } catch (err) {
    console.error("[partner-card] could not open the card page", { code: (err as { code?: string }).code });
    return NextResponse.json({ error: "We couldn't open the card page. Please try again." }, { status: 502 });
  }
}

export async function DELETE() {
  const partner = await getCurrentPartner();
  if (!partner) return NextResponse.json({ error: "Sign in again" }, { status: 401 });
  if (partner.cardPaymentMethodId) {
    // Removed at Stripe first, so a late webhook can't bring it back. 400 and 404 mean it is already gone.
    try {
      await stripe().paymentMethods.detach(partner.cardPaymentMethodId);
    } catch (err) {
      if (![400, 404].includes((err as { statusCode?: number }).statusCode ?? 0)) {
        console.error("[partner-card] could not remove a card", { code: (err as { code?: string }).code });
        return NextResponse.json({ error: "We couldn't remove the card. Please try again." }, { status: 502 });
      }
    }
    const { count } = await prisma.partner.updateMany({
      where: { id: partner.id, cardPaymentMethodId: partner.cardPaymentMethodId },
      data: { cardPaymentMethodId: null, cardLabel: null },
    });
    if (!count) return NextResponse.json({ error: "Your card just changed. Reload the page and check it." }, { status: 409 });
  }
  return NextResponse.json({ ok: true });
}
