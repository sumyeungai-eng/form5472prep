import type { Prisma } from "@prisma/client";
import type Stripe from "stripe";
import { prisma } from "@/lib/prisma";
import { partnerTotalPriceCents, promoDiscountCents, totalPriceCents } from "@/lib/pricing";
import { legacySelect, legacyWhere, insertBackfillTasks, type BackfillTask } from "./legacy";
import { applicationType, FILING_TASKS, isPaidCheckout, paymentAlert, paymentReference, paymentTask } from "./tasks";

export const PAYMENT_TRANSACTION_OPTIONS = { maxWait: 8_000, timeout: 10_000 };
const PAYABLE_STATUSES: ("RECEIVED" | "PAYMENT_PENDING")[] = ["RECEIVED", "PAYMENT_PENDING"];

type RecordResult = { claimed: boolean; filingId?: string; tasksEnqueued: number; enqueued?: BackfillTask[] };

export async function recordCheckoutPayment(input: {
  kind: "filing" | "application";
  session: Stripe.Checkout.Session;
  source: "webhook" | "redirect";
  legacySince?: Date;
}): Promise<RecordResult> {
  const { kind, session, legacySince } = input;
  if (!isPaidCheckout(session)) return { claimed: false, tasksEnqueued: 0 };

  const paymentRef = paymentReference(session);
  const payment = {
    stripePaymentId: paymentRef,
    amountPaid: session.amount_total ?? 0,
    paidAt: new Date(),
  };
  const details = { sessionId: session.id, amountCents: payment.amountPaid, currency: session.currency ?? "usd" };

  if (kind === "application") {
    const type = applicationType(session);
    const applicationId = session.metadata?.applicationId;
    if (!type || !applicationId) return recordUnmatched();

    const subject = { applicationType: type, applicationId };

    return prisma.$transaction(async (tx) => {
      // These delegates share the payment/status subset. Keep the overload
      // resolution at the call site by using the model-specific operations.
      const claimWhere = { id: applicationId, stripePaymentId: null };
      const claim = type === "ein"
        ? await tx.einApplication.updateMany({ where: claimWhere, data: payment })
        : type === "itin"
          ? await tx.itinApplication.updateMany({ where: claimWhere, data: payment })
          : await tx.extensionApplication.updateMany({ where: claimWhere, data: payment });

      const whereId = { id: applicationId };
      const select = { stripePaymentId: true, status: true, userId: true, email: true };
      const read = () => type === "ein"
        ? tx.einApplication.findUnique({ where: whereId, select })
        : type === "itin"
          ? tx.itinApplication.findUnique({ where: whereId, select })
          : tx.extensionApplication.findUnique({ where: whereId, select });

      if (!claim.count) {
        const current = await read();
        const tasks = current?.stripePaymentId === paymentRef ? [] : [
          paymentAlert(paymentRef, subject, current ? "duplicate_charge" : "orphaned_payment", details),
        ];
        return finish(tx, false, tasks);
      }

      const where = {
        ...whereId, stripePaymentId: paymentRef, status: { in: PAYABLE_STATUSES },
      };
      const data = { status: "IN_REVIEW" as const };
      const promoted = type === "ein"
        ? await tx.einApplication.updateMany({ where, data })
        : type === "itin"
          ? await tx.itinApplication.updateMany({ where, data })
          : await tx.extensionApplication.updateMany({ where, data });

      const current = await read();
      const mail = { ...details, recipientUserId: current?.userId ?? null, recipientEmail: current?.email ?? null };
      const tasks = [
        paymentTask(paymentRef, subject, "application.admin_paid_email", mail),
        paymentTask(paymentRef, subject, "application.customer_paid_email", mail),
        paymentTask(paymentRef, subject, "admin.telegram_paid_order", { ...details, live: session.livemode }),
      ];
      if (!promoted.count) {
        tasks.push(paymentAlert(paymentRef, subject, "paid_unexpected_status", {
          ...details, status: current?.status ?? "UNKNOWN",
        }));
      }
      return finish(tx, true, tasks);
    }, PAYMENT_TRANSACTION_OPTIONS);
  }

  const filingId = session.metadata?.filingId;
  if (!filingId) return recordUnmatched();
  const subject = { filingId };

  return prisma.$transaction(async (tx) => {
    const where = { id: filingId };
    const filing = await tx.filing.findUnique({
      where,
      select: {
        stripePaymentId: true, stripeSessionId: true, paidAt: true, tier: true, taxYears: true,
        partnerId: true, funnelSource: true, linkedToFilingId: true,
      },
    });
    if (filing?.stripePaymentId === paymentRef) return finish(tx, false, [], filingId);

    const decline = (code: "orphaned_payment" | "duplicate_charge" | "stale_session") => legacySince
      ? { claimed: false, tasksEnqueued: 0 }
      : finish(tx, false, [paymentAlert(paymentRef, subject, code, details)], filingId);
    if (!filing) return decline("orphaned_payment");
    if (filing.stripePaymentId) return decline("duplicate_charge");
    if (filing.stripeSessionId !== session.id || filing.linkedToFilingId) return decline("stale_session");

    const claim = await tx.filing.updateMany({
      where: {
        ...(legacySince ? legacyWhere(legacySince, "redirect") : {}),
        ...where, stripePaymentId: null, stripeSessionId: session.id, linkedToFilingId: null,
      },
      data: {
        ...payment, paidAt: filing.paidAt ?? payment.paidAt,
        // Backfill claims already-paid rows whose archives may be intentional.
        ...(!legacySince ? { partnerHidden: false, adminHidden: false, supersededAt: null, supersededById: null } : {}),
      },
    });
    if (!claim.count) {
      const current = await tx.filing.findUnique({ where, select: { stripePaymentId: true } });
      if (current?.stripePaymentId === paymentRef) return finish(tx, false, [], filingId);
      return decline(!current ? "orphaned_payment" : current.stripePaymentId ? "duplicate_charge" : "stale_session");
    }
    const promoted = await tx.filing.updateMany({ where: { ...where, status: "DRAFT" }, data: { status: "PAID" } });

    const stripeEmail = session.customer_details?.email?.trim().toLowerCase();
    if (!session.metadata?.userId && stripeEmail) {
      // The payment claim holds the filing row lock. Read the current owner
      // after the claim in case the filing was bound while checkout was open.
      const current = await tx.filing.findUnique({ where, select: { userId: true } });
      if (current?.userId === null) {
        const user = await tx.user.upsert({
          where: { email: stripeEmail },
          update: {},
          create: { email: stripeEmail },
        });
        await tx.filing.updateMany({ where: { ...where, userId: null }, data: { userId: user.id } });
      }
    }

    const owner = await tx.filing.findUnique({
      where, select: { userId: true, partnerId: true, user: { select: { email: true } } },
    });
    const mail = { ...details, recipientUserId: owner?.userId ?? null, recipientEmail: owner?.user?.email ?? null };
    const alerts = [];
    if (filing.partnerId && session.amount_total != null) {
      const yearCount = filing.taxYears.length || 1;
      const retail = totalPriceCents(filing.tier, yearCount);
      const expected = Math.min(
        partnerTotalPriceCents(filing.tier, yearCount),
        retail - promoDiscountCents(filing.funnelSource, retail),
      );
      if (payment.amountPaid > expected) {
        alerts.push(paymentAlert(paymentRef, subject, "overpaid", {
          ...details, differenceCents: payment.amountPaid - expected,
        }));
      }
    }
    // Old $0 sessions could send mail without ever storing a payment ID.
    // Both recovery entry points check the same effects under the claim lock.
    if (legacySince || (!promoted.count && paymentRef.startsWith("nopay:"))) {
      const current = await tx.filing.findUniqueOrThrow({ where, select: legacySelect });
      const enqueued = await insertBackfillTasks(tx, current, paymentRef, mail, alerts);
      return { claimed: true, filingId, tasksEnqueued: enqueued.length, enqueued };
    }

    const tasks = FILING_TASKS.map((task) => paymentTask(paymentRef, subject, task, {
      ...details, live: session.livemode,
      ...(task.endsWith("_email") ? { ...mail, partnerId: owner?.partnerId ?? null } : {}),
    }));
    return finish(tx, true, [...tasks, ...alerts], filingId);
  }, PAYMENT_TRANSACTION_OPTIONS);

  function recordUnmatched() {
    if (input.source !== "webhook") return { claimed: false, tasksEnqueued: 0 };
    const alert = paymentAlert(paymentRef, {}, "orphaned_payment", details);
    return prisma.$transaction((tx) => finish(tx, false, [alert]), PAYMENT_TRANSACTION_OPTIONS);
  }
}

async function finish(
  tx: Prisma.TransactionClient,
  claimed: boolean,
  tasks: Prisma.OutboxTaskCreateManyInput[],
  filingId?: string,
): Promise<RecordResult> {
  const tasksEnqueued = tasks.length
    ? (await tx.outboxTask.createMany({ data: tasks, skipDuplicates: true })).count
    : 0;
  return { claimed, ...(filingId ? { filingId } : {}), tasksEnqueued };
}
