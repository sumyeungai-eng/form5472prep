import { randomUUID } from "node:crypto";
import type { ExtensionApplication, Partner, Prisma } from "@prisma/client";
import Stripe from "stripe";
import { requiresReasonableCause } from "@/lib/completeness";
import { env } from "@/lib/env";
import { closedExtensionYear } from "@/lib/form7004";
import { drainPaymentOutbox } from "@/lib/outbox/drain";
import { recordCheckoutPayment } from "@/lib/outbox/record";
import { paymentAlert } from "@/lib/outbox/tasks";
import { EXTENSION_PRICE_CENTS, isTestTier, partnerChargeCents } from "@/lib/pricing";
import { partnerWaitMessage } from "@/lib/preorder";
import { prisma } from "@/lib/prisma";
import { stripe } from "@/lib/stripe";
import { formatPrice } from "@/lib/utils";
import { ApiProblem } from "./api";

// The partner's saved card, and charging it for an API filing or Form 7004 order.
//
// While a charge is out, the order's chargingAt is set: it can't be edited,
// deleted or paid another way. Its stripeSessionId holds the charge's own id,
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

const processing = () => new ApiProblem(409, "The payment is still being confirmed. Send the same request again in 2 minutes. You will not be charged twice.");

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
  throw new ApiProblem(409, "A payment page for this order may still be in use, so nothing was charged. Try again in 2 minutes, or pay on the dashboard.");
}

type OrderRef = { kind: "filing" | "extension"; id: string };
type OpenCharge = OrderRef & { stripeSessionId: string | null; chargingAt: Date | null; partner: Pick<Partner, "stripeCustomerId"> | null };

/** The caller must name the price it expects to pay. */
export function confirmPrice(cents: number, expected: unknown) {
  if (cents !== expected) {
    throw new ApiProblem(409, `The price is ${cents} (${formatPrice(cents)}). Send that as priceCents to confirm it.`, "priceCents");
  }
}

/** Settles an earlier charge and closes an open payment page. True when the order turns out to be paid. */
async function alreadyPaid(partner: Partner, order: Omit<OpenCharge, "partner">): Promise<boolean> {
  if (order.chargingAt) {
    const outcome = await settleCharge({ ...order, partner });
    if (outcome === "paid") return true;
    if (outcome === "waiting") throw processing();
  }
  if (!partner.stripeCustomerId || !partner.cardPaymentMethodId) {
    throw new ApiProblem(409, `Save a card first, at ${env.appUrl}/partner/api.`);
  }
  // A payment page opened on the dashboard must not take a second payment.
  if (order.stripeSessionId && !order.stripeSessionId.startsWith(CHARGE_PREFIX)) await closeCheckout(order.stripeSessionId);
  return false;
}

type Chargeable = Prisma.FilingGetPayload<object>;

/** Charges the saved card for a draft and submits it. Returns once it is paid; throws ApiProblem otherwise. */
export async function payWithSavedCard(partner: Partner, filing: Chargeable, expectedCents: unknown, started: number): Promise<void> {
  const order = { kind: "filing" as const, id: filing.id };
  if (await alreadyPaid(partner, { ...order, stripeSessionId: filing.stripeSessionId, chargingAt: filing.chargingAt })) return;

  const chargeId = `${CHARGE_PREFIX}${randomUUID()}`;
  const amount = await prisma.$transaction(async (tx) => {
    const { count } = await tx.filing.updateMany({
      where: {
        id: filing.id, partnerId: partner.id, status: "DRAFT", chargingAt: null, stripeSessionId: filing.stripeSessionId,
        stripePaymentId: null, prepaidPaymentRef: null, linkedToFilingId: null, testStatus: null,
      },
      data: { chargingAt: new Date(), stripeSessionId: chargeId },
    });
    if (!count) throw new ApiProblem(409, "This filing changed or is being paid. Get it again before you retry.");
    // Read under the row lock, so the price is for exactly what gets submitted.
    const locked = await tx.filing.findUniqueOrThrow({ where: { id: filing.id } });
    if (isTestTier(locked.tier)) throw new ApiProblem(409, "This test filing can't be paid through the API.");
    const wait = partnerWaitMessage(locked);
    if (wait) throw new ApiProblem(409, wait, "taxYears");
    const cents = partnerChargeCents(locked);
    confirmPrice(cents, expectedCents);
    // As checkout does: no client yet means the payment emails need the partner's account.
    const email = partner.email.toLowerCase();
    const userId = locked.userId ?? (await tx.user.upsert({ where: { email }, update: {}, create: { email } })).id;
    await tx.filing.update({ where: { id: filing.id }, data: { userId, faxService: true, isDiirsp: requiresReasonableCause(locked) } });
    return cents;
  });
  await charge(partner, order, {
    chargeId, amount, payUrl: `${env.appUrl}/filings/${filing.id}/edit`,
    description: `Form5472 Prep filing for ${filing.llcName?.trim().slice(0, 200) || "your client's LLC"}`,
  }, started);
}

/** The same for a Form 7004 order. */
export async function payExtension(partner: Partner, app: ExtensionApplication, expectedCents: unknown, started: number): Promise<void> {
  const order = { kind: "extension" as const, id: app.id };
  if (await alreadyPaid(partner, { ...order, stripeSessionId: app.stripeSessionId, chargingAt: app.chargingAt })) return;
  const closed = closedExtensionYear(app.taxYear);
  if (closed) throw new ApiProblem(409, closed);
  confirmPrice(EXTENSION_PRICE_CENTS, expectedCents);

  const chargeId = `${CHARGE_PREFIX}${randomUUID()}`;
  const { count } = await prisma.extensionApplication.updateMany({
    where: {
      id: app.id, partnerId: partner.id, status: "PAYMENT_PENDING", chargingAt: null, stripeSessionId: app.stripeSessionId, stripePaymentId: null,
    },
    data: { chargingAt: new Date(), stripeSessionId: chargeId },
  });
  if (!count) throw new ApiProblem(409, "This order changed or is being paid. Get it again before you retry.");
  await charge(partner, order, {
    chargeId, amount: EXTENSION_PRICE_CENTS, payUrl: `${env.appUrl}/partner/extensions`,
    description: `Form5472 Prep Form 7004 extension for ${app.llcName?.trim().slice(0, 200) || "your client's LLC"}`,
  }, started);
}

type Charge = { chargeId: string; amount: number; description: string; payUrl: string };

/** Sends the one charge a claimed order may have, and records it. */
async function charge(partner: Partner, order: OrderRef, { chargeId, amount, description, payUrl }: Charge, started: number) {
  let intent: Stripe.PaymentIntent;
  try {
    intent = await stripe().paymentIntents.create({
      amount, currency: "usd", customer: partner.stripeCustomerId!, payment_method: partner.cardPaymentMethodId!, payment_method_types: ["card"],
      off_session: true, confirm: true, description,
      metadata: { ...orderMetadata(order), partnerId: partner.id, chargeId },
    }, { idempotencyKey: chargeId, timeout: 20_000, maxNetworkRetries: 1 });
  } catch (err) {
    const error = err instanceof Stripe.errors.StripeError ? err : null;
    // Only these answers prove that no money moved. Anything else is looked up later.
    if (![400, 401, 402, 403, 404].includes(error?.statusCode ?? 0)) {
      console.error("[partner-card] charge outcome unknown", { ...order, chargeId, type: error?.type });
      throw processing();
    }
    await release(order, chargeId, error?.payment_intent?.id);
    const pay = `Nothing was charged. Pay at ${payUrl}, or save another card at ${env.appUrl}/partner/api and retry.`;
    if (error?.code === "authentication_required") throw new ApiProblem(402, `The bank wants the cardholder to approve this payment. ${pay}`);
    if (error?.statusCode === 402) throw new ApiProblem(402, `${error.message} ${pay}`);
    console.error("[partner-card] Stripe refused the request", { ...order, code: error?.code, status: error?.statusCode });
    // 401 and 403 are our own Stripe setup, not the partner's card.
    if (error?.statusCode === 401 || error?.statusCode === 403) throw new ApiProblem(500, `We could not start the payment. ${pay}`);
    throw new ApiProblem(402, `The saved card could not be used. ${pay}`);
  }
  if (intent.status !== "succeeded") throw processing();

  try {
    await recordCharge(order, chargeId, intent);
  } catch {
    console.error("[partner-card] charged but not recorded yet", { ...order, chargeId });
    throw processing();
  }
  await drainPaymentOutbox(intent.id, started).catch(() => {
    console.warn("[partner-card] Outbox drain interrupted", order);
  });
}

const orderMetadata = ({ kind, id }: OrderRef): { filingId: string } | { applicationType: "extension"; applicationId: string } =>
  kind === "filing" ? { filingId: id } : { applicationType: "extension", applicationId: id };

// The same record as a paid checkout, so there is one way an order becomes paid.
async function recordCharge(order: OrderRef, chargeId: string, intent: Stripe.PaymentIntent) {
  const session = {
    id: chargeId, payment_status: "paid", payment_intent: intent.id, amount_total: intent.amount_received,
    currency: intent.currency, livemode: intent.livemode, metadata: orderMetadata(order), customer_details: null,
  } as unknown as Stripe.Checkout.Session;
  await recordCheckoutPayment({ kind: order.kind === "filing" ? "filing" : "application", session, source: "webhook" });
  await unlock(order, chargeId);
}

async function release(order: OrderRef, chargeId: string, intentId?: string) {
  if (intentId) await stripe().paymentIntents.cancel(intentId).catch(() => {});
  await unlock(order, chargeId);
}

async function unlock({ kind, id }: OrderRef, chargeId: string) {
  const args = { where: { id, stripeSessionId: chargeId }, data: { chargingAt: null } };
  await (kind === "filing" ? prisma.filing.updateMany(args) : prisma.extensionApplication.updateMany(args));
}

/** Finds out from Stripe what happened to a charge whose answer was lost. */
export async function settleCharge(order: OpenCharge): Promise<"paid" | "failed" | "waiting"> {
  const { kind, id, stripeSessionId: chargeId, chargingAt } = order;
  const customer = order.partner?.stripeCustomerId;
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
    await recordCharge({ kind, id }, chargeId, found);
    return "paid";
  }
  if (found?.status === "processing") return "waiting";
  // No trace of it, so the order can be paid again. Stripe could still complete the first one later: staff look.
  if (!found) await prisma.outboxTask.createMany({ data: [paymentAlert(chargeId, orderMetadata({ kind, id }), "charge_unsettled")], skipDuplicates: true });
  await release({ kind, id }, chargeId, found?.id);
  return "failed";
}

/**
 * Webhook: a saved-card charge went through. Normally it is recorded already and this changes nothing.
 * One we had given up on is recorded now, or staff are told when the order was paid another way.
 */
export async function recordLateCharge(intent: Stripe.PaymentIntent) {
  const { chargeId, filingId, applicationId } = intent.metadata;
  if (!chargeId?.startsWith(CHARGE_PREFIX) || !(filingId || applicationId)) return;
  await recordCharge(filingId ? { kind: "filing", id: filingId } : { kind: "extension", id: applicationId }, chargeId, intent);
}

/** Cron: settles charges nobody asked about again. */
export async function settleLostCharges() {
  const lost = {
    where: { chargingAt: { lt: new Date(Date.now() - LOST_AFTER_MS) } },
    select: { id: true, stripeSessionId: true, chargingAt: true, partner: { select: { stripeCustomerId: true } } },
    orderBy: { chargingAt: "desc" as const }, take: 20, // newest first, so a stuck one never holds up the rest
  };
  const [filings, extensions] = await Promise.all([prisma.filing.findMany(lost), prisma.extensionApplication.findMany(lost)]);
  const orders: OpenCharge[] = [
    ...filings.map((row) => ({ ...row, kind: "filing" as const })),
    ...extensions.map((row) => ({ ...row, kind: "extension" as const })),
  ];
  // Before asking Stripe, so the alert goes out even when Stripe hangs. Earlier runs already failed by now.
  const overdue = orders.filter((order) => Date.now() - order.chargingAt!.getTime() > ALERT_AFTER_MS);
  if (overdue.length) {
    await prisma.outboxTask.createMany({
      data: overdue.map((order) => paymentAlert(order.stripeSessionId!, orderMetadata(order), "charge_unsettled")),
      skipDuplicates: true,
    });
  }
  await Promise.all(orders.map(async (order) => {
    const outcome = await settleCharge(order).catch(() => "error");
    console.log("[partner-card] lost charge", { kind: order.kind, id: order.id, outcome });
  }));
}
