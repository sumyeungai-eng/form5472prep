import type { Prisma } from "@prisma/client";
import type Stripe from "stripe";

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

export type ApplicationType = "ein" | "itin" | "extension";
type TaskKind = (typeof FILING_TASKS)[number] | "application.admin_paid_email" |
  "application.customer_paid_email" | "admin.alert";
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

export type AlertCode = "overpaid" | "orphaned_payment" | "stale_session" | "duplicate_charge" |
  "paid_unexpected_status" | "outbox_task_failed" | "pdf_generation_needs_review" | "mail_recipient_changed" |
  "mail_recipient_missing" | "outbox_attention";

export const OUTBOX_ATTENTION_KEY_PREFIX = "cron:outbox:attention:";

export function paymentReference(session: Stripe.Checkout.Session): string {
  const intent = session.payment_intent;
  return (typeof intent === "string" ? intent : intent?.id) ?? `nopay:${session.id}`;
}

export function isPaidCheckout(session: Stripe.Checkout.Session): boolean {
  return session.payment_status === "paid" || session.payment_status === "no_payment_required";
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
