import { NextResponse } from "next/server";
import { env } from "@/lib/env";
import { prisma } from "@/lib/prisma";
import { EIN_PRICE_CENTS, EXTENSION_PRICE_CENTS, ITIN_PRICE_CENTS } from "@/lib/pricing";
import { stripe } from "@/lib/stripe";
import { createBrandedSession } from "@/lib/stripeCheckoutBranding";
import { getCurrentPartner } from "@/lib/partner/auth";
import { closedExtensionYear } from "@/lib/form7004";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type ApplicationType = "ein" | "itin" | "extension";
type CheckoutApplication = {
  id: string;
  email: string;
  stripePaymentId: string | null;
  taxYear?: number | null;
  partnerId?: string | null;
  stripeSessionId?: string | null;
  status?: string;
  chargingAt?: Date | null;
};

function applicationType(value: string): ApplicationType | null {
  if (value === "ein" || value === "itin" || value === "extension") return value;
  return null;
}

function checkoutBody(input: unknown): { applicationId: string } | null {
  if (typeof input !== "object" || input === null) return null;
  const { applicationId } = input as { applicationId?: unknown };
  return typeof applicationId === "string" && applicationId ? { applicationId } : null;
}

async function findApplication(type: ApplicationType, id: string): Promise<CheckoutApplication | null> {
  if (type === "extension") {
    return prisma.extensionApplication.findUnique({
      where: { id },
      select: { id: true, email: true, stripePaymentId: true, taxYear: true, partnerId: true, stripeSessionId: true, chargingAt: true, status: true },
    });
  }
  if (type === "ein") {
    return prisma.einApplication.findUnique({
      where: { id },
      select: { id: true, email: true, stripePaymentId: true },
    });
  }
  return prisma.itinApplication.findUnique({
    where: { id },
    select: { id: true, email: true, stripePaymentId: true },
  });
}

/** False when a partner's saved card is paying for this order: then this page must not be paid too. */
async function saveStripeSessionId(type: ApplicationType, app: CheckoutApplication, stripeSessionId: string): Promise<boolean> {
  const { id } = app;
  if (type === "extension") {
    const { count } = await prisma.extensionApplication.updateMany({
      where: {
        id, stripePaymentId: null, chargingAt: null,
        // A partner's order: only over the page or charge we read, or over this same page after a double click.
        ...(app.partnerId ? { status: "PAYMENT_PENDING" as const, OR: [{ stripeSessionId: app.stripeSessionId ?? null }, { stripeSessionId }] } : {}),
      },
      data: { stripeSessionId },
    });
    return count > 0;
  }
  if (type === "ein") {
    await prisma.einApplication.update({
      where: { id },
      data: { stripeSessionId },
    });
    return true;
  }
  await prisma.itinApplication.update({
    where: { id },
    data: { stripeSessionId },
  });
  return true;
}

function applyPath(type: ApplicationType): string {
  return type === "extension" ? "form-7004-extension/apply" : `${type}/apply`;
}

export async function POST(req: Request, { params }: { params: { type: string } }) {
  const type = applicationType(params.type);
  if (!type) return NextResponse.json({ error: "Not found" }, { status: 404 });

  const body = checkoutBody(await req.json().catch(() => null));
  if (!body) return NextResponse.json({ error: "Invalid request" }, { status: 400 });

  const app = await findApplication(type, body.applicationId);
  if (!app) return NextResponse.json({ error: "Not found" }, { status: 404 });
  if (app.partnerId && (await getCurrentPartner())?.id !== app.partnerId) {
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }
  if (app.stripePaymentId) return NextResponse.json({ error: "Already paid" }, { status: 409 });
  if (app.partnerId && app.status !== "PAYMENT_PENDING") {
    return NextResponse.json({ error: "This order was cancelled. Start a new one." }, { status: 409 });
  }
  const closed = type === "extension" ? closedExtensionYear(app.taxYear) : null;
  if (closed) return NextResponse.json({ error: closed }, { status: 409 });

  // A partner's order can also be paid with their saved card, so only one way may be open at a time.
  const paying = () => NextResponse.json({ error: "This order is already being paid. Try again in a few minutes." }, { status: 409 });
  if (app.chargingAt) return paying();
  if (app.partnerId && app.stripeSessionId?.startsWith("cs_")) {
    // The price never changes, so an open page is always the right one. Unless Stripe says it has ended, there is no second one.
    const previous = await stripe().checkout.sessions.retrieve(app.stripeSessionId).catch(() => null);
    if (previous?.status === "open" && previous.url) return NextResponse.json({ url: previous.url });
    if (previous?.status !== "expired") return paying();
  }
  const returnTo = app.partnerId ? "partner/extensions" : applyPath(type);

  const price = type === "extension" ? EXTENSION_PRICE_CENTS : type === "ein" ? EIN_PRICE_CENTS : ITIN_PRICE_CENTS;
  const product =
    type === "extension"
      ? {
          name: "Form 7004 extension filing",
          description: "Form 7004 prepared for your foreign-owned LLC and faxed to the IRS Ogden PIN Unit; we email you the fax confirmation.",
          images: [`${env.appUrl}/brand/product-ein-itin.png`],
        }
      : type === "ein"
      ? {
          name: "EIN application (Form SS-4) preparation",
          description: "Form SS-4 prepared from your answers, reviewed, and submitted to the IRS on your behalf.",
          images: [`${env.appUrl}/brand/product-ein-itin.png`],
        }
      : {
          name: "ITIN application (Form W-7) preparation",
          description: "Form W-7 prepared from your answers and reviewed; we guide you through submission.",
          images: [`${env.appUrl}/brand/product-ein-itin.png`],
        };

  const session = await createBrandedSession(
    {
      mode: "payment",
      payment_method_types: ["card"],
      customer_email: app.email,
      line_items: [
        {
          quantity: 1,
          price_data: {
            currency: "usd",
            unit_amount: price,
            product_data: product,
          },
        },
      ],
      success_url: `${env.appUrl}/${returnTo}?paid=1`,
      cancel_url: `${env.appUrl}/${returnTo}?canceled=1`,
      metadata: { applicationType: type, applicationId: app.id },
      custom_text: {
        submit: {
          message: type === "extension"
            ? "Your Form 7004 is prepared from your answers and checked by our team before it is faxed to the IRS."
            : "Your application is prepared from your answers and reviewed by our team before anything is sent.",
        },
      },
    },
    // v2: see src/app/api/checkout/route.ts (keys from before the branded checkout must not be reused).
    // A partner's closed page must not come back, so theirs also names the page or charge before it.
    { idempotencyKey: `appcheckout_v3_${type}_${app.id}${app.partnerId ? `_${app.stripeSessionId ?? "first"}` : ""}` },
    (p, o) => stripe().checkout.sessions.create(p, o),
  );

  if (!(await saveStripeSessionId(type, app, session.id))) return paying();

  if (!session.url) return NextResponse.json({ error: "Checkout unavailable" }, { status: 500 });
  return NextResponse.json({ url: session.url });
}
