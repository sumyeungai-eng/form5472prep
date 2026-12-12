import type { Prisma } from "@prisma/client";
import { paymentTask, type PaymentMail } from "./tasks";

const EMAIL_TASKS = [
  ["magic_link", "filing.magic_link_email"],
  ["order_confirmation", "filing.order_confirmation_email"],
  ["admin_new_order", "filing.admin_new_order_email"],
] as const;
const LEGACY_STATUSES = ["PAID", "PDF_GENERATED"] as const;
const EMAIL_LOG_START = new Date("2026-09-29T00:00:00Z");

export function assertBackfillSince(since: Date) {
  if (!Number.isFinite(since?.getTime())) throw new Error("A valid --since date is required");
  if (since < EMAIL_LOG_START) throw new Error("--since must be 2026-09-29 or later");
}

export const legacySelect = {
  id: true, stripePaymentId: true, stripeSessionId: true, paidAt: true, generatedPdfKey: true, status: true,
  userId: true, partnerId: true, user: { select: { email: true } },
  emailLogs: {
    where: { kind: { in: EMAIL_TASKS.map(([kind]) => kind) }, status: { not: "failed" } },
    select: { kind: true },
  },
} satisfies Prisma.FilingSelect;

type LegacyFiling = Prisma.FilingGetPayload<{ select: typeof legacySelect }>;
export type BackfillTask = { filingId: string | null; kind: string; dedupeKey: string };

export function legacyWhere(
  since: Date, kind: "claimed" | "redirect", { includeUndated = false, ids }: { includeUndated?: boolean; ids?: string[] } = {},
): Prisma.FilingWhereInput {
  const dated = { paidAt: { gte: since } };
  return {
    linkedToFilingId: null,
    status: { in: [...LEGACY_STATUSES] },
    ...(ids ? { id: { in: ids } } : {}),
    ...(includeUndated ? { OR: [dated, { paidAt: null }] } : dated),
    ...(kind === "claimed"
      ? { stripePaymentId: { not: null, notIn: ["test_no_payment"] } }
      : { stripePaymentId: null, stripeSessionId: { not: null } }),
  };
}

export function legacyEffects(filing: LegacyFiling) {
  if (filing.status !== "PAID" && filing.status !== "PDF_GENERATED") return [];
  const emailKinds = new Set(filing.emailLogs.map(({ kind }) => kind));
  return [
    ...(!filing.generatedPdfKey ? ["filing.generate_pdf" as const] : []),
    ...EMAIL_TASKS.filter(([emailKind]) => !emailKinds.has(emailKind)).map(([, taskKind]) => taskKind),
  ];
}

export async function insertBackfillTasks(
  tx: Prisma.TransactionClient,
  filing: LegacyFiling,
  paymentRef: string,
  mail: PaymentMail,
  alerts: Prisma.OutboxTaskCreateManyInput[] = [],
): Promise<BackfillTask[]> {
  const tasks = legacyEffects(filing).map((kind) => paymentTask(
    paymentRef, { filingId: filing.id }, kind, kind === "filing.generate_pdf" ? {} : { ...mail, partnerId: filing.partnerId },
  ));
  if (!tasks.length && !alerts.length) return [];
  return tx.outboxTask.createManyAndReturn({
    data: [...tasks, ...alerts], skipDuplicates: true, select: { filingId: true, kind: true, dedupeKey: true },
  });
}
