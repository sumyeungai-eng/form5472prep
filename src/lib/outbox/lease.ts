import type { OutboxTask, Prisma } from "@prisma/client";

export type LeasedTask = OutboxTask & { leaseToken: string };

export function ownsLease(task: LeasedTask, now: Date): Prisma.OutboxTaskWhereInput {
  return { id: task.id, status: "LEASED", leaseToken: task.leaseToken, leaseExpiresAt: { gt: now } };
}

export type TaskErrorCode = "database" | "handler_failed" | "telegram_delivery" | "subject_missing" | "unknown_task" | "lease_expired" | "deadline_exceeded" | "pdf_publication_conflict";
export class TaskError extends Error {
  constructor(readonly code: TaskErrorCode) {
    super(code);
  }
}
