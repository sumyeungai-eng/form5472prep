// Owner runbook: npx tsx scripts/outbox-backfill-legacy.ts --since YYYY-MM-DD [--ids a,b,c] [--apply]
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { prisma } from "@/lib/prisma";
import { stripe } from "@/lib/stripe";
import { assertBackfillSince, insertBackfillTasks, legacyEffects, legacySelect, legacyWhere } from "@/lib/outbox/legacy";
import { PAYMENT_TRANSACTION_OPTIONS, recordCheckoutPayment } from "@/lib/outbox/record";
import { isPaidCheckout, paymentReference, validatedCheckoutEmail } from "@/lib/outbox/tasks";

const stripeOptions = { timeout: 8_000, maxNetworkRetries: 0 };
const usage = "--since <ISO date> [--ids a,b,c] [--apply]";

export function parseBackfillArgs(args: string[]) {
  let date: string | undefined;
  let ids: string[] | undefined;
  let apply = false;
  for (let index = 0; index < args.length; index++) {
    const flag = args[index];
    if (flag === "--apply" && !apply) apply = true;
    else if (flag === "--since" && date === undefined) date = args[++index];
    else if (flag === "--ids" && ids === undefined) {
      const values = args[++index]?.split(",").map((id) => id.trim());
      if (!values?.every((id) => id && !id.startsWith("--"))) {
        throw new Error("Expected a comma-separated list of filing IDs");
      }
      ids = Array.from(new Set(values));
    } else throw new Error(`Expected ${usage}`);
  }
  if (!date || !/^\d{4}-\d{2}-\d{2}(?:T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:\d{2}))?$/.test(date)) {
    throw new Error(`Expected ${usage}`);
  }
  const since = new Date(date);
  const day = new Date(date.slice(0, 10));
  if (!Number.isFinite(since.getTime()) || day.toISOString().slice(0, 10) !== date.slice(0, 10)) {
    throw new Error("Invalid --since date");
  }
  assertBackfillSince(since);
  return { apply, since, ...(ids ? { ids } : {}) };
}

export async function backfillLegacyOutbox({ apply = false, since, ids }: { apply?: boolean; since: Date; ids?: string[] }) {
  assertBackfillSince(since);
  if (!apply) {
    const hidden = await prisma.filing.findMany({
      where: {
        ...(ids ? { id: { in: ids } } : {}),
        status: { not: "DRAFT" },
        AND: [
          { OR: [{ paidAt: { gte: since } }, { paidAt: null }] },
          { OR: [{ supersededAt: { not: null } }, { adminHidden: true }] },
        ],
      },
      select: { id: true, status: true },
      orderBy: { id: "asc" },
    });
    for (const { id, status } of hidden) console.log("hidden paid — review", { filingId: id, status });
  }
  let tasksEnqueued = 0;
  for (const kind of ["claimed", "redirect"] as const) {
    const candidates = await prisma.filing.findMany({
      where: legacyWhere(since, kind, { includeUndated: true, ids }), select: legacySelect, orderBy: { id: "asc" },
    });
    for (const filing of candidates) {
      if (!filing.paidAt) {
        console.log("manual review", { filingId: filing.id, sessionId: filing.stripeSessionId, reason: "missing paidAt" });
        continue;
      }
      const effects = legacyEffects(filing);
      const existing = effects.length ? await prisma.outboxTask.findMany({
        where: { filingId: filing.id, ...(filing.stripePaymentId ? { paymentRef: filing.stripePaymentId } : {}) },
        select: { kind: true },
      }) : [];
      const missing = effects.filter((effect) => !existing.some((task) => task.kind === effect));
      if (!apply) {
        if (missing.length) console.log(kind, { filingId: filing.id, sessionId: filing.stripeSessionId, missing });
        continue;
      }

      if (kind === "claimed" && missing.length === 0) continue;
      const session = filing.stripeSessionId
        ? await stripe().checkout.sessions.retrieve(filing.stripeSessionId, {}, stripeOptions).catch(() => null)
        : null;
      const validSession = session && isPaidCheckout(session) && session.metadata?.filingId === filing.id;
      if (kind === "redirect") {
        if (!validSession) {
          console.warn("stripe_payment_unverified", { filingId: filing.id });
          continue;
        }
        const result = await recordCheckoutPayment({ kind: "filing", session, source: "redirect", legacySince: since });
        for (const task of result.enqueued ?? []) console.log("enqueued", task);
        tasksEnqueued += result.tasksEnqueued;
        continue;
      }

      const paymentRef = filing.stripePaymentId;
      if (!paymentRef) continue;
      const matchingSession = validSession && paymentReference(session) === paymentRef ? session : null;
      // A claimed row can lack its original Checkout Session id. The stored
      // PaymentIntent still identifies the authoritative charge.
      const intent = matchingSession ? null
        : paymentRef.startsWith("pi_")
          ? await stripe().paymentIntents.retrieve(paymentRef, {}, stripeOptions).catch(() => null)
          : null;
      const payment = matchingSession
        ? { amountCents: matchingSession.amount_total ?? 0, currency: matchingSession.currency ?? "usd", sessionId: matchingSession.id }
        : intent?.status === "succeeded" ? { amountCents: intent.amount_received, currency: intent.currency } : null;
      if (!payment) {
        console.warn("stripe_payment_unverified", { filingId: filing.id });
        continue;
      }
      const stripeEmail = matchingSession ? validatedCheckoutEmail(matchingSession) : null;
      const enqueued = await prisma.$transaction(async (tx) => {
        const current = await tx.filing.findFirst({
          where: { ...legacyWhere(since, kind), id: filing.id, stripePaymentId: paymentRef }, select: legacySelect,
        });
        return current ? insertBackfillTasks(tx, current, paymentRef, {
          ...payment, recipientUserId: current.userId, recipientEmail: current.user?.email ?? null,
        }, { stripeEmail, existingKinds: existing.map(({ kind }) => kind) }) : [];
      }, PAYMENT_TRANSACTION_OPTIONS);
      for (const task of enqueued) console.log("enqueued", task);
      tasksEnqueued += enqueued.length;
    }
  }
  return { tasksEnqueued };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  Promise.resolve()
    .then(() => backfillLegacyOutbox(parseBackfillArgs(process.argv.slice(2))))
    .then((result) => console.log(result))
    .catch((error: unknown) => {
      console.error(`Backfill failed. Usage: npx tsx scripts/outbox-backfill-legacy.ts ${usage}`);
      if (error instanceof Error && (error.message.startsWith("--since") || error.message.startsWith("Expected"))) {
        console.error(error.message);
      }
      process.exitCode = 1;
    })
    .finally(() => prisma.$disconnect());
}
