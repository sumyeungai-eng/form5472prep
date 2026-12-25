import type { Prisma } from "@prisma/client";
import type Stripe from "stripe";
import { checkoutEmailSchema } from "@/lib/schemas";

export const FILING_TASKS = [
  "filing.generate_pdf",
  "filing.magic_link_email",
  "filing.order_confirmation_email",
  "filing.admin_new_order_email",
  "admin.telegram_paid_order",
  "filing.supersede_drafts",
  "meta.purchase",
  "admin.push_new_order",
] as const;

/** Sent when a pre-order is paid. Submitting later enqueues FILING_TASKS; the shared kinds dedupe. */
export const PREORDER_TASKS = [
  "preorder.confirmation_email",
  "admin.telegram_paid_order",
  "meta.purchase",
  "admin.push_new_order",
] as const;

export type ApplicationType = "ein" | "itin" | "extension";
type FilingTaskKind = (typeof FILING_TASKS)[number] | (typeof PREORDER_TASKS)[number];
type TaskKind = FilingTaskKind | "application.admin_paid_email" | "admin_extra_payment" | "extra_payment.prefill_draft" |
  "application.customer_paid_email" | "admin.alert" | "preorder.ready_email";
type Subject = { filingId: string } | { applicationType: ApplicationType; applicationId: string } | Record<string, never>;

export type PaymentMail = {
  recipientUserId: string | null;
  recipientEmail: string | null;
  amountCents: number;
  currency: string;
};

export function paymentMail(
  payload: Prisma.JsonObject,
): PaymentMail | null {
  const { recipientUserId, recipientEmail, amountCents, currency } = payload;
  if ((recipientUserId !== null && typeof recipientUserId !== "string") ||
      (recipientEmail !== null && typeof recipientEmail !== "string") ||
      typeof amountCents !== "number" || typeof currency !== "string") return null;
  return { recipientUserId, recipientEmail, amountCents, currency };
}

export type AlertCode = "overpaid" | "charge_unsettled" | "orphaned_payment" | "stale_session" | "duplicate_charge" |
  "paid_unexpected_status" | "outbox_task_failed" | "pdf_generation_needs_review" | "mail_recipient_changed" |
  "mail_recipient_missing" | "mail_checkout_email_used" | "mail_no_valid_email" | "mail_partner_email_invalid" |
  "outbox_attention" | "extra_payment_task_failed" | "extra_payment_unmatched" | "prepaid_year_mismatch" | "prepaid_tier_changed" | "prepaid_identity_changed" | "prepaid_ssn_cleared" | "prepaid_ssn_owner_changed" | "preorder_mixed_years";

export const OUTBOX_ATTENTION_KEY_PREFIX = "cron:outbox:attention:";

export function paymentReference(session: Stripe.Checkout.Session): string {
  const intent = session.payment_intent;
  return (typeof intent === "string" ? intent : intent?.id) ?? `nopay:${session.id}`;
}

export function isPaidCheckout(session: Stripe.Checkout.Session): boolean {
  return session.payment_status === "paid" || session.payment_status === "no_payment_required";
}

export function validatedCheckoutEmail(session: Stripe.Checkout.Session): string | null {
  const email = checkoutEmailSchema.safeParse(session.customer_details?.email);
  return email.success ? email.data.toLowerCase() : null;
}

export function applicationType(session: Stripe.Checkout.Session): ApplicationType | undefined {
  const type = session.metadata?.applicationType;
  if (type === "ein" || type === "itin" || type === "extension") return type;
}

export function taskKey(paymentRef: string, kind: TaskKind): string {
  return `pay:${paymentRef}:${kind}`;
}

export function paymentTask(
  paymentRef: string,
  subject: Subject,
  kind: TaskKind,
  payload: Prisma.InputJsonObject = {},
): Prisma.OutboxTaskCreateManyInput {
  return { kind, dedupeKey: taskKey(paymentRef, kind), paymentRef, ...subject, payload };
}

export function paymentAlert(
  paymentRef: string,
  subject: Subject,
  code: AlertCode,
  details: Prisma.InputJsonObject = {},
): Prisma.OutboxTaskCreateManyInput {
  return {
    ...paymentTask(paymentRef, subject, "admin.alert", { ...details, code }),
    dedupeKey: `${taskKey(paymentRef, "admin.alert")}:${code}`,
  };
}

export async function insertFilingPaymentTasks(
  tx: Prisma.TransactionClient,
  paymentRef: string,
  options: {
    filingId: string;
    partnerId: string | null;
    kinds: readonly FilingTaskKind[];
    mail: PaymentMail & { sessionId?: string; live?: boolean; preorderYear?: number };
    stripeEmail?: string | null;
    alerts?: Prisma.OutboxTaskCreateManyInput[];
    backfill?: boolean;
  },
) {
  const { filingId, partnerId, kinds, stripeEmail, alerts = [], backfill } = options;
  const { recipientUserId, recipientEmail: savedAddress, ...details } = options.mail;
  const subject = { filingId };
  const savedEmail = checkoutEmailSchema.safeParse(savedAddress);
  const checkoutRecipient = !partnerId && recipientUserId && !savedEmail.success ? stripeEmail : null;
  const validAddress = savedEmail.success ? savedEmail.data : checkoutRecipient;
  // The partner router uses the original client address to decide whether to
  // redirect and rewrite links for the partner.
  const recipientEmail = partnerId ? savedAddress : validAddress ?? null;
  // These carry a receipt, so an unusable saved address falls back to the checkout one without a sign-in link.
  const isReceipt = (kind: string) => kind === "filing.order_confirmation_email" || kind === "preorder.confirmation_email";
  const tasks = kinds
    .filter((kind) => {
      if (kind === "filing.magic_link_email") return !!recipientUserId && savedEmail.success;
      if (isReceipt(kind)) return !!recipientUserId && recipientEmail !== null;
      return true;
    })
    .map((kind) => paymentTask(paymentRef, subject, kind, kind.endsWith("_email")
      ? {
          ...details, recipientUserId, recipientEmail, partnerId,
          ...(isReceipt(kind) && checkoutRecipient ? { receiptOnly: true } : {}),
        }
      : details));
  const findingDetails = details.sessionId ? { sessionId: details.sessionId } : {};
  const missingBackfillLink = backfill && !savedEmail.success && kinds.includes("filing.magic_link_email");
  tasks.push(...alerts);
  if (!missingBackfillLink && !savedEmail.success && !checkoutRecipient &&
      (kinds.includes("filing.magic_link_email") || kinds.some(isReceipt))) {
    tasks.push(paymentAlert(paymentRef, subject, "mail_no_valid_email", findingDetails));
  }
  const insert = (data: Prisma.OutboxTaskCreateManyInput[]) => tx.outboxTask.createManyAndReturn({
    data, skipDuplicates: true, select: { filingId: true, kind: true, dedupeKey: true },
  });
  const enqueued = tasks.length ? await insert(tasks) : [];
  const checkoutAlert = paymentAlert(paymentRef, subject, "mail_checkout_email_used", findingDetails);
  if (checkoutRecipient && enqueued.some(({ kind }) => isReceipt(kind))) {
    enqueued.push(...await insert([checkoutAlert]));
  } else if (missingBackfillLink && !await tx.outboxTask.findUnique({
    where: { dedupeKey: checkoutAlert.dedupeKey }, select: { id: true },
  })) {
    enqueued.push(...await insert([paymentAlert(paymentRef, subject, "mail_no_valid_email", findingDetails)]));
  }
  return enqueued;
}
