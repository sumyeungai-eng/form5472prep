import type { Prisma } from "@prisma/client";
import type Stripe from "stripe";
import { prisma } from "@/lib/prisma";
import { logFilingChange } from "@/lib/admin/mutations";
import { requiresReasonableCause } from "@/lib/completeness";
import { EXTRA_YEAR_OR_AMENDMENT_CENTS, EXTRA_YEAR_OR_AMENDMENT_LABEL, partnerTotalPriceCents, promoDiscountCents, totalPriceCents } from "@/lib/pricing";
import { firstPreorderYear, isExtraYearPrepayment, isPreorderOrder, mixedPreorderYear, preorderHeldMessage, preorderLogMarker } from "@/lib/preorder";
import { legacySelect, legacyWhere, insertBackfillTasks, type BackfillTask } from "./legacy";
import { applicationType, FILING_TASKS, insertFilingPaymentTasks, isPaidCheckout, paymentAlert, paymentReference, paymentTask, PREORDER_TASKS, validatedCheckoutEmail } from "./tasks";

export const PAYMENT_TRANSACTION_OPTIONS = { maxWait: 8_000, timeout: 10_000 };
const PAYABLE_STATUSES: ("RECEIVED" | "PAYMENT_PENDING")[] = ["RECEIVED", "PAYMENT_PENDING"];

type RecordResult = { claimed: boolean; filingId?: string; tasksEnqueued: number; enqueued?: BackfillTask[] };

export async function recordExtraCheckoutPayment(session: Stripe.Checkout.Session, paymentRef: string): Promise<RecordResult> {
  const metadata = session.metadata;
  const sessionId = session.id;
  const valid = metadata?.kind === "extra_payment" && metadata.product === "additional_year_or_amendment" &&
    !["filingId", "applicationType", "applicationId", "partnerId"].some((key) => Object.hasOwn(metadata, key));
  // Conflicting product and order metadata makes routing unsafe. Surface only Stripe IDs.
  const kind = "admin_extra_payment";
  const task = valid ? {
    ...paymentTask(paymentRef, {}, kind, {
      amountCents: session.amount_total ?? 0,
      currency: session.currency ?? "unknown",
      label: EXTRA_YEAR_OR_AMENDMENT_LABEL,
      customerEmail: session.customer_details?.email || session.customer_email || null,
      llcName: metadata.llcName || null,
      orderRef: metadata.orderRef || null,
      ...(metadata.purpose ? { purpose: metadata.purpose } : {}),
      ...(metadata.taxYear ? { taxYear: metadata.taxYear } : {}),
      sessionId,
      paymentIntentId: typeof session.payment_intent === "string" ? session.payment_intent : session.payment_intent?.id ?? null,
    }),
    dedupeKey: `${sessionId}:${kind}`,
  } : paymentAlert(paymentRef, {}, "orphaned_payment", { sessionId });
  const tasks = [task];
  const taxYear = Number(metadata?.taxYear);
  if (valid && metadata.purpose === "extra_year" && Number.isInteger(taxYear) &&
      taxYear >= 2018 && taxYear <= new Date().getUTCFullYear()) {
    const prefillKind = "extra_payment.prefill_draft";
    if (session.amount_total !== EXTRA_YEAR_OR_AMENDMENT_CENTS || session.currency !== "usd") {
      tasks.push(paymentAlert(paymentRef, {}, "extra_payment_unmatched", { sessionId, reason: "amount_mismatch" }));
    } else tasks.push({
      ...paymentTask(paymentRef, {}, prefillKind, {
        paymentRef, sessionId, customerEmail: validatedCheckoutEmail(session),
        llcName: metadata.llcName || "", taxYear, amountCents: session.amount_total ?? 0, livemode: session.livemode,
      }),
      dedupeKey: `${sessionId}:${prefillKind}`,
    });
  }
  return prisma.$transaction((tx) => finish(tx, false, tasks), PAYMENT_TRANSACTION_OPTIONS);
}

class PreorderHeldError extends Error {}

/** `held` tells the customer why their paid pre-order cannot be submitted yet; nothing was written. */
export async function recordPrepaidFilingPayment(
  filingId: string,
  admin?: { adminId: string | null; reason?: string; expectedPrepaidRef?: string; expectedStatus?: string },
  expectedPrepaidRef?: string,
): Promise<RecordResult & { paymentRef?: string; held?: string }> {
  return prisma.$transaction(async (tx) => {
    const where = { id: filingId };
    const filing = await tx.filing.findUnique({ where });
    if (!filing?.prepaidPaymentRef || filing.partnerId) return { claimed: false, tasksEnqueued: 0 };
    const paymentRef = filing.prepaidPaymentRef;
    if (expectedPrepaidRef !== undefined && paymentRef !== expectedPrepaidRef) return { claimed: false, tasksEnqueued: 0 };
    if (admin?.expectedStatus !== undefined && filing.status !== admin.expectedStatus) return { claimed: false, tasksEnqueued: 0 };
    if (admin?.expectedPrepaidRef && (paymentRef !== admin.expectedPrepaidRef ||
        (filing.status !== "DRAFT" && filing.status !== "PAID"))) {
      return { claimed: false, tasksEnqueued: 0 };
    }
    const claim = await tx.filing.updateMany({
      where: { ...where, status: "DRAFT", stripePaymentId: null, prepaidPaymentRef: paymentRef, partnerId: null, userId: filing.userId },
      data: {
        stripePaymentId: paymentRef, amountPaid: filing.prepaidAmountCents ?? 0, paidAt: new Date(), status: "PAID",
        partnerHidden: false, adminHidden: false, supersededAt: null, supersededById: null,
        // The admin path bypasses checkout's classification re-pin.
        ...(admin ? { faxService: true, isDiirsp: requiresReasonableCause(filing) } : {}),
      },
    });
    if (!claim.count) {
      const current = await tx.filing.findUnique({
        where, select: { stripePaymentId: true, status: true, partnerId: true, userId: true },
      });
      return current?.stripePaymentId === paymentRef && current.status !== "DRAFT" && !current.partnerId &&
        current.userId === filing.userId && (!admin?.expectedPrepaidRef || current.status === "PAID") &&
        (admin?.expectedStatus === undefined || current.status === admin.expectedStatus)
        ? { claimed: false, filingId, paymentRef, tasksEnqueued: 0 }
        : { claimed: false, tasksEnqueued: 0 };
    }
    const current = await tx.filing.findUniqueOrThrow({ where, include: { user: { select: { email: true } } } });
    // Checked under the claim's row lock, so a concurrent year edit cannot slip past; throwing undoes the claim.
    const held = admin ? null : preorderHeldMessage(current);
    if (held) throw new PreorderHeldError(held);
    const alerts = current.taxYears.length === 1 && current.taxYears[0] === current.prepaidTaxYear
      ? [] : [paymentAlert(paymentRef, { filingId }, "prepaid_year_mismatch")];
    // $99 drafts are always Standard. A pre-order's price was checked when it was paid.
    if (isExtraYearPrepayment(current) && current.tier !== "standard") alerts.push(paymentAlert(paymentRef, { filingId }, "prepaid_tier_changed"));
    if (current.prepaidSourceFilingId) {
      const source = await tx.filing.findUnique({ where: { id: current.prepaidSourceFilingId }, select: { llcEin: true } });
      if (source && (source.llcEin ?? "").replace(/\D/g, "") !== (current.llcEin ?? "").replace(/\D/g, "")) {
        alerts.push(paymentAlert(paymentRef, { filingId }, "prepaid_identity_changed"));
      }
    }
    const enqueued = await insertFilingPaymentTasks(tx, paymentRef, {
      filingId, partnerId: null, kinds: FILING_TASKS, alerts,
      mail: {
        recipientUserId: current.userId, recipientEmail: current.user?.email ?? null,
        amountCents: current.amountPaid, currency: "usd", live: current.prepaidLivemode ?? false,
      },
    });
    if (admin) {
      await logFilingChange({
        tx, filingId, adminId: admin.adminId, source: "admin",
        field: "status", before: "DRAFT", after: "PAID",
        reason: admin.reason ?? "Marked prepaid filing paid",
      });
    }
    return { claimed: true, filingId, paymentRef, tasksEnqueued: enqueued.length };
  }, PAYMENT_TRANSACTION_OPTIONS).catch((error) => {
    if (error instanceof PreorderHeldError) return { claimed: false, tasksEnqueued: 0, held: error.message };
    throw error;
  });
}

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
        funnelSource: true, linkedToFilingId: true, prepaidPaymentRef: true, amountPaid: true,
      },
    });
    if (filing?.stripePaymentId === paymentRef || filing?.prepaidPaymentRef === paymentRef) return finish(tx, false, [], filingId);

    const decline = (code: "orphaned_payment" | "duplicate_charge" | "stale_session") => legacySince
      ? { claimed: false, tasksEnqueued: 0 }
      : finish(tx, false, [paymentAlert(paymentRef, subject, code, details)], filingId);
    if (!filing) return decline("orphaned_payment");
    if (filing.stripePaymentId || filing.prepaidPaymentRef) return decline("duplicate_charge");
    if (filing.stripeSessionId !== session.id || filing.linkedToFilingId) return decline("stale_session");

    const claim = await tx.filing.updateMany({
      where: {
        ...(legacySince ? legacyWhere(legacySince, "redirect") : {}),
        // A paid pre-order keeps stripePaymentId null, so prepaidPaymentRef must block the second source.
        ...where, stripePaymentId: null, prepaidPaymentRef: null, stripeSessionId: session.id, linkedToFilingId: null,
      },
      data: {
        ...payment, paidAt: filing.paidAt ?? payment.paidAt,
        // Backfill claims already-paid rows whose archives may be intentional.
        ...(!legacySince ? { partnerHidden: false, adminHidden: false, supersededAt: null, supersededById: null } : {}),
      },
    });
    if (!claim.count) {
      const current = await tx.filing.findUnique({ where, select: { stripePaymentId: true, prepaidPaymentRef: true } });
      if (current?.stripePaymentId === paymentRef || current?.prepaidPaymentRef === paymentRef) return finish(tx, false, [], filingId);
      return decline(!current ? "orphaned_payment"
        : current.stripePaymentId || current.prepaidPaymentRef ? "duplicate_charge" : "stale_session");
    }
    // Read again under the claim's row lock: the years may have been edited while checkout was open.
    const paid = legacySince ? null : await tx.filing.findUnique({
      where, select: { status: true, tier: true, taxYears: true, isFinalReturn: true, dissolvedAt: true, partnerId: true },
    });
    const preorderYear = paid?.status === "DRAFT" && isPreorderOrder(paid) ? Math.max(...paid.taxYears) : null;
    if (preorderYear !== null) {
      await tx.filing.update({
        where,
        data: {
          // The order is submitted, and its turnaround starts, only when the customer confirms the final figures.
          stripePaymentId: null, amountPaid: filing.amountPaid, paidAt: filing.paidAt,
          prepaidPaymentRef: paymentRef, prepaidAmountCents: payment.amountPaid, prepaidTaxYear: preorderYear,
          prepaidLivemode: session.livemode, prepaidAt: payment.paidAt,
          // Set only on a revoked $99 draft, whose copied SSN was cleared on revocation.
          prepaidSourceFilingId: null,
        },
      });
      await logFilingChange({
        tx, filingId, adminId: null, source: "system", field: "prepaidPaymentRef",
        before: null, after: paymentRef, reason: `Pre-order paid (${preorderLogMarker(firstPreorderYear())})`,
      });
    }
    const promoted = preorderYear !== null ? { count: 1 }
      : await tx.filing.updateMany({ where: { ...where, status: "DRAFT" }, data: { status: "PAID" } });

    const stripeEmail = validatedCheckoutEmail(session);
    // The payment claim holds the filing row lock. Read the account and
    // partner together in case either changed while checkout was open.
    const ownerSelect = { userId: true, partnerId: true, user: { select: { email: true } } } as const;
    let owner = await tx.filing.findUnique({ where, select: ownerSelect });
    if (owner?.userId === null && !owner.partnerId && !session.metadata?.userId && stripeEmail) {
      const user = await tx.user.upsert({
        where: { email: stripeEmail },
        update: {},
        create: { email: stripeEmail },
      });
      await tx.filing.updateMany({ where: { ...where, userId: null }, data: { userId: user.id } });
      owner = await tx.filing.findUnique({ where, select: ownerSelect });
    }

    const partnerId = owner?.partnerId ?? null;
    const mail = { ...details, recipientUserId: owner?.userId ?? null, recipientEmail: owner?.user?.email ?? null };
    const alerts = [];
    if (paid && preorderYear !== null) {
      const retail = totalPriceCents(paid.tier, paid.taxYears.length);
      // The tier or years were edited while checkout was open (0 = fully discounted).
      if (payment.amountPaid > 0 && payment.amountPaid !== retail - promoDiscountCents(filing.funnelSource, retail)) {
        alerts.push(paymentAlert(paymentRef, subject, "prepaid_tier_changed"));
      }
    }
    if (paid && mixedPreorderYear(paid) !== null) alerts.push(paymentAlert(paymentRef, subject, "preorder_mixed_years"));
    if (partnerId && session.amount_total != null) {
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
      const enqueued = await insertBackfillTasks(tx, current, paymentRef, mail, { alerts, stripeEmail });
      return { claimed: true, filingId, tasksEnqueued: enqueued.length, enqueued };
    }

    const enqueued = await insertFilingPaymentTasks(tx, paymentRef, {
      filingId, partnerId, kinds: preorderYear === null ? FILING_TASKS : PREORDER_TASKS,
      mail: { ...mail, live: session.livemode, ...(preorderYear === null ? {} : { preorderYear }) }, alerts, stripeEmail,
    });
    return { claimed: true, filingId, tasksEnqueued: enqueued.length };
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
