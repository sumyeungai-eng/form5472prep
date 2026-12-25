import { randomUUID } from "node:crypto";
import type { Partner, Prisma } from "@prisma/client";
import Stripe from "stripe";
import { requiresReasonableCause } from "@/lib/completeness";
import { env } from "@/lib/env";
import { drainPaymentOutbox } from "@/lib/outbox/drain";
import { recordCheckoutPayment } from "@/lib/outbox/record";
import { paymentAlert } from "@/lib/outbox/tasks";
import { isTestTier, partnerChargeCents } from "@/lib/pricing";
import { prisma } from "@/lib/prisma";
import { stripe } from "@/lib/stripe";
import { formatPrice } from "@/lib/utils";
import { ApiProblem } from "./api";

// The partner's saved card, and charging it for an API filing.
//
// While a charge is out, Filing.chargingAt is set: the draft can't be edited,
// deleted or paid another way. Filing.stripeSessionId holds the charge's own id,
// which is also Stripe's idempotency key and in the payment's metadata. If the
// answer is lost, the charge is looked up at Stripe, never sent again.

/** Longer than any request can run (60 s), so nothing is still in flight. */
const LOST_AFTER_MS = 2 * 60_000;
const ALERT_AFTER_MS = 15 * 60_000;
const CHARGE_PREFIX = "api_";

const idOf = (value: string | { id: string } | null | undefined) => (typeof value === "string" ? value : value?.id ?? null);

/** Stores the card from a finished setup page. Safe to repeat; false when it isn't a usable card. */
export async function saveCardFromSession(sessionId: string, partnerId?: string): Promise<boolean> {
  const session = await stripe().checkout.sessions.retrieve(sessionId, { expand: ["setup_intent.payment_method"] });
  const intent = typeof session.setup_intent === "object" ? session.setup_intent : null;
  const method = typeof intent?.payment_method === "object" ? intent.payment_method : null;
  const customer = idOf(session.customer);
  // A card that was removed since has no customer, so an old link can't bring it back.
  if (session.mode !== "setup" || intent?.status !== "succeeded" || !method?.card || !customer || idOf(method.customer) !== customer) return false;

  const partner = await prisma.partner.findUnique({ where: { stripeCustomerId: customer } });
  if (!partner || (partnerId && partner.id !== partnerId)) return false;
  if (partner.cardPaymentMethodId === method.id) return true;
  // Webhooks can arrive late and out of order: the newest card wins.
  if (partner.cardPaymentMethodId) {
    const current = await stripe().paymentMethods.retrieve(partner.cardPaymentMethodId);
    if (current.created > method.created) return false;
  }
  const { brand, last4, exp_month, exp_year } = method.card;
  const { count } = await prisma.partner.updateMany({
    where: { id: partner.id, cardPaymentMethodId: partner.cardPaymentMethodId },
    data: {
      cardPaymentMethodId: method.id,
      cardLabel: `${brand[0].toUpperCase()}${brand.slice(1)} ending ${last4}, expires ${String(exp_month).padStart(2, "0")}/${exp_year}`,
    },
  });
  if (!count) return false;
  if (partner.cardPaymentMethodId) await detachCard(partner.cardPaymentMethodId);
  return true;
}

/** We already stopped using the card; this also removes it at Stripe. */
async function detachCard(paymentMethodId: string) {
  await stripe().paymentMethods.detach(paymentMethodId).catch((err) => {
    console.error("[partner-card] could not detach a card", { code: (err as { code?: string }).code });
  });
}

const processing = () => new ApiProblem(409, "The payment for this filing is still being confirmed. Send the same request again in 2 minutes. You will not be charged twice.");

// Unlike a new checkout, this never goes ahead on a guess: Stripe must say the page can't be paid.
async function closeCheckout(sessionId: string) {
  const { sessions } = stripe().checkout;
  try {
    let page = await sessions.retrieve(sessionId);
    if (page.status === "open") page = await sessions.expire(sessionId);
    if (page.status === "expired") return;
  } catch (err) {
    if ((err as { code?: string }).code === "resource_missing") return;
    console.warn("[partner-card] could not close the open checkout page", { code: (err as { code?: string }).code });
  }
  throw new ApiProblem(409, "A payment page for this filing may still be in use, so nothing was charged. Try again in 2 minutes, or pay on the dashboard.");
}

type Chargeable = Prisma.FilingGetPayload<object>;

/** Charges the saved card for a draft and submits it. Returns once it is paid; throws ApiProblem otherwise. */
export async function payWithSavedCard(partner: Partner, filing: Chargeable, expectedCents: unknown, started: number): Promise<void> {
  if (filing.chargingAt) {
    const outcome = await settleCharge({ ...filing, partner });
    if (outcome === "paid") return;
    if (outcome === "waiting") throw processing();
  }
  const { stripeCustomerId: customer, cardPaymentMethodId: card } = partner;
  if (!customer || !card) throw new ApiProblem(409, `Save a card first, at ${env.appUrl}/partner/api.`);

  // A payment page opened on the dashboard must not take a second payment.
  if (filing.stripeSessionId && !filing.stripeSessionId.startsWith(CHARGE_PREFIX)) {
    await closeCheckout(filing.stripeSessionId);
  }

  const chargeId = `${CHARGE_PREFIX}${randomUUID()}`;
  const amount = await prisma.$transaction(async (tx) => {
    const { count } = await tx.filing.updateMany({
      where: {
        id: filing.id, partnerId: partner.id, status: "DRAFT", chargingAt: null, stripeSessionId: filing.stripeSessionId,
        stripePaymentId: null, prepaidPaymentRef: null, linkedToFilingId: null,
      },
      data: { chargingAt: new Date(), stripeSessionId: chargeId },
    });
    if (!count) throw new ApiProblem(409, "This filing changed or is being paid. Get it again before you retry.");
    // Read under the row lock, so the price is for exactly what gets submitted.
    const locked = await tx.filing.findUniqueOrThrow({ where: { id: filing.id } });
    if (isTestTier(locked.tier)) throw new ApiProblem(409, "This test filing can't be paid through the API.");
    const cents = partnerChargeCents(locked);
    if (cents !== expectedCents) {
      throw new ApiProblem(409, `The price of this filing is ${cents} (${formatPrice(cents)}). Send that as priceCents to confirm it.`, "priceCents");
    }
    // As checkout does: no client yet means the payment emails need the partner's account.
    const email = partner.email.toLowerCase();
    const userId = locked.userId ?? (await tx.user.upsert({ where: { email }, update: {}, create: { email } })).id;
    await tx.filing.update({ where: { id: filing.id }, data: { userId, faxService: true, isDiirsp: requiresReasonableCause(locked) } });
    return cents;
  });

  let intent: Stripe.PaymentIntent;
  try {
    intent = await stripe().paymentIntents.create({
      amount, currency: "usd", customer, payment_method: card, payment_method_types: ["card"],
      off_session: true, confirm: true,
      description: `Form5472 Prep filing for ${filing.llcName?.trim().slice(0, 200) || "your client's LLC"}`,
      metadata: { filingId: filing.id, partnerId: partner.id, chargeId },
    }, { idempotencyKey: chargeId, timeout: 20_000, maxNetworkRetries: 1 });
  } catch (err) {
    const error = err instanceof Stripe.errors.StripeError ? err : null;
    // Only these answers prove that no money moved. Anything else is looked up later.
    if (![400, 401, 402, 403, 404].includes(error?.statusCode ?? 0)) {
      console.error("[partner-card] charge outcome unknown", { filingId: filing.id, chargeId, type: error?.type });
      throw processing();
    }
    await release(filing.id, chargeId, error?.payment_intent?.id);
    const pay = `Nothing was charged. Pay for this filing at ${env.appUrl}/filings/${filing.id}/edit, or save another card at ${env.appUrl}/partner/api and retry.`;
    if (error?.code === "authentication_required") throw new ApiProblem(402, `The bank wants the cardholder to approve this payment. ${pay}`);
    if (error?.statusCode === 402) throw new ApiProblem(402, `${error.message} ${pay}`);
    console.error("[partner-card] Stripe refused the request", { filingId: filing.id, code: error?.code, status: error?.statusCode });
    // 401 and 403 are our own Stripe setup, not the partner's card.
    if (error?.statusCode === 401 || error?.statusCode === 403) throw new ApiProblem(500, `We could not start the payment. ${pay}`);
    throw new ApiProblem(402, `The saved card could not be used. ${pay}`);
  }
  if (intent.status !== "succeeded") throw processing();

  try {
    await recordCharge(filing.id, chargeId, intent);
  } catch {
    console.error("[partner-card] charged but not recorded yet", { filingId: filing.id, chargeId });
    throw processing();
  }
  await drainPaymentOutbox(intent.id, started).catch(() => {
    console.warn("[partner-card] Outbox drain interrupted", { filingId: filing.id });
  });
}

// The same record as a paid checkout, so there is one way a filing becomes paid.
async function recordCharge(filingId: string, chargeId: string, intent: Stripe.PaymentIntent) {
  const session = {
    id: chargeId, payment_status: "paid", payment_intent: intent.id, amount_total: intent.amount_received,
    currency: intent.currency, livemode: intent.livemode, metadata: { filingId }, customer_details: null,
  } as unknown as Stripe.Checkout.Session;
  await recordCheckoutPayment({ kind: "filing", session, source: "webhook" });
  await prisma.filing.updateMany({ where: { id: filingId, stripeSessionId: chargeId }, data: { chargingAt: null } });
}

async function release(filingId: string, chargeId: string, intentId?: string) {
  if (intentId) await stripe().paymentIntents.cancel(intentId).catch(() => {});
  await prisma.filing.updateMany({ where: { id: filingId, stripeSessionId: chargeId }, data: { chargingAt: null } });
}

type OpenCharge = Pick<Chargeable, "id" | "stripeSessionId" | "chargingAt"> & { partner: Pick<Partner, "stripeCustomerId"> | null };

/** Finds out from Stripe what happened to a charge whose answer was lost. */
export async function settleCharge(filing: OpenCharge): Promise<"paid" | "failed" | "waiting"> {
  const { id, stripeSessionId: chargeId, chargingAt } = filing;
  const customer = filing.partner?.stripeCustomerId;
  if (!chargeId || !chargingAt || !customer || Date.now() - chargingAt.getTime() < LOST_AFTER_MS) return "waiting";
  let found: Stripe.PaymentIntent | undefined;
  const sent = Math.floor(chargingAt.getTime() / 1000);
  for await (const intent of stripe().paymentIntents.list({ customer, created: { gte: sent - 300, lte: sent + 300 }, limit: 100 }, { timeout: 3_000, maxNetworkRetries: 0 })) {
    if (intent.metadata.chargeId === chargeId) {
      found = intent;
      break;
    }
  }
  if (found?.status === "succeeded") {
    await recordCharge(id, chargeId, found);
    return "paid";
  }
  if (found?.status === "processing") return "waiting";
  await release(id, chargeId, found?.id);
  return "failed";
}

/** Cron: settles charges nobody asked about again. */
export async function settleLostCharges() {
  const filings = await prisma.filing.findMany({
    where: { chargingAt: { lt: new Date(Date.now() - LOST_AFTER_MS) } },
    select: { id: true, stripeSessionId: true, chargingAt: true, partner: { select: { stripeCustomerId: true } } },
    orderBy: { chargingAt: "desc" }, take: 20, // newest first, so a stuck one never holds up the rest
  });
  // Before asking Stripe, so the alert goes out even when Stripe hangs. Earlier runs already failed by now.
  const overdue = filings.filter((filing) => Date.now() - filing.chargingAt!.getTime() > ALERT_AFTER_MS);
  if (overdue.length) {
    await prisma.outboxTask.createMany({
      data: overdue.map((filing) => paymentAlert(filing.stripeSessionId!, { filingId: filing.id }, "charge_unsettled")),
      skipDuplicates: true,
    });
  }
  await Promise.all(filings.map(async (filing) => {
    const outcome = await settleCharge(filing).catch(() => "error");
    console.log("[partner-card] lost charge", { filingId: filing.id, outcome });
  }));
}
