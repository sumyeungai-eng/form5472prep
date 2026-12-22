import { NextResponse } from "next/server";
import { z } from "zod";
import { env } from "@/lib/env";
import { EXTRA_YEAR_CLOSING_ONLY_FROM, EXTRA_YEAR_OR_AMENDMENT_CENTS, EXTRA_YEAR_OR_AMENDMENT_LABEL } from "@/lib/pricing";
import { clientIp, rateLimit, tooManyRequests } from "@/lib/rateLimit";
import { checkoutEmailSchema } from "@/lib/schemas";
import { stripe } from "@/lib/stripe";
import { createBrandedSession } from "@/lib/stripeCheckoutBranding";

const checkoutInput = z.object({
  email: checkoutEmailSchema,
  llcName: z.string().trim().min(1).max(120),
  orderRef: z.string().trim().max(64).default(""),
  purpose: z.enum(["extra_year", "amendment"]),
  taxYear: z.number().int().min(2018).refine((year) => year <= new Date().getUTCFullYear()).optional(),
  closing: z.boolean().optional(),
}).refine((data) => data.purpose !== "extra_year" || data.taxYear !== undefined, { path: ["taxYear"] });

export async function POST(req: Request) {
  const limit = await rateLimit("pay-additional-year", clientIp(req), 5, 600);
  if (!limit.ok) return tooManyRequests(limit.retryAfterSec);

  const parsed = checkoutInput.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Enter a valid email and LLC name (up to 120 characters). The optional reference can be up to 64 characters. Choose a payment purpose and a valid tax year for an extra return." },
      { status: 400 },
    );
  }

  const { email, llcName, orderRef, purpose, taxYear, closing } = parsed.data;
  const closingOnly = purpose === "extra_year" && taxYear !== undefined && taxYear >= EXTRA_YEAR_CLOSING_ONLY_FROM;
  if (closingOnly && !closing) {
    return NextResponse.json(
      { error: `For tax year ${taxYear}, this price is only for an LLC that has closed or is closing. If yours is, refresh this page and tick the box. If it is staying open, order at ${env.appUrl}/start.` },
      { status: 400 },
    );
  }
  const returnUrl = `${env.appUrl}/pay/additional-year`;
  try {
    const session = await createBrandedSession({
      mode: "payment",
      custom_text: { submit: { message: "We’ll email you with the next steps after payment." } },
      payment_method_types: ["card"],
      adaptive_pricing: { enabled: false },
      line_items: [{
        quantity: 1,
        price_data: {
          currency: "usd",
          unit_amount: EXTRA_YEAR_OR_AMENDMENT_CENTS,
          product_data: { name: EXTRA_YEAR_OR_AMENDMENT_LABEL },
        },
      }],
      customer_email: email,
      metadata: {
        kind: "extra_payment", product: "additional_year_or_amendment", llcName, orderRef, purpose,
        ...(purpose === "extra_year" ? { taxYear: String(taxYear) } : {}),
        ...(closingOnly ? { closing: "yes" } : {}),
      },
      success_url: `${returnUrl}/thanks?for=${purpose === "extra_year" ? "year" : "amendment"}`,
      cancel_url: returnUrl,
    }, undefined, (params, options) => stripe().checkout.sessions.create({ ...params, locale: "en" }, options));
    if (!session.url) throw new Error("Missing Stripe Checkout URL");
    return NextResponse.json({ url: session.url });
  } catch {
    console.error("[pay/additional-year] Stripe Checkout session creation failed");
    return NextResponse.json({ error: "Could not open checkout. Please try again." }, { status: 502 });
  }
}
