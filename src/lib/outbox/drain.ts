import { randomUUID } from "node:crypto";
import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { withinDeadline } from "./deadline";
import { runTask } from "./handlers";
import { ownsLease, TaskError, type LeasedTask } from "./lease";
import { paymentAlert, type ApplicationType } from "./tasks";
import { withOutboxWrite } from "./write";

const LEASE_MS = 120_000;
const START_RESERVE_MS = 15_000;
const PDF_START_RESERVE_MS = 20_000;
const MAX_ATTEMPTS = 8;
const MAX_PDF_CONFLICT_DEFERRALS = 10;
const PDF_CONFLICT_WINDOW_MS = 60 * 60_000;
const INLINE_OUTBOX_BUDGET_MS = 45_000;

export async function drainPaymentOutbox(paymentRef: string, requestStarted: number): Promise<void> {
  const budgetMs = Math.min(INLINE_OUTBOX_BUDGET_MS, 55_000 - (performance.now() - requestStarted));
  if (budgetMs < START_RESERVE_MS) return;
  await drainOutbox({ paymentRef, budgetMs });
}

type DrainOptions = { budgetMs: number; now?: Date; paymentRef?: string };
type DrainResult = { done: number; failed: number; pending: number | null };

export async function drainOutbox(opts: DrainOptions): Promise<DrainResult> {
  const result: DrainResult = { done: 0, failed: 0, pending: null };
  try {
    await withinDeadline(opts.budgetMs, (signal, remaining) => drain(opts, result, signal, remaining));
  } catch (error) {
    if (!(error instanceof TaskError && error.code === "deadline_exceeded")) throw error;
  }
  return { ...result };
}

async function drain(opts: DrainOptions, result: DrainResult, signal: AbortSignal, remaining: () => number) {
  const start = performance.now();
  const base = opts.now?.getTime() ?? Date.now();
  const now = () => new Date(base + performance.now() - start);
  const canStart = (minimum = START_RESERVE_MS) => !signal.aborted && remaining() >= minimum;
  const scope = { paymentRef: opts.paymentRef };

  while (canStart()) {
    const due = {
      ...scope,
      ...(canStart(PDF_START_RESERVE_MS) ? {} : { kind: { not: "filing.generate_pdf" } }),
      OR: [
        { status: "PENDING", runAfter: { lte: now() } },
        { status: "LEASED", leaseExpiresAt: { lte: now() } },
      ],
    } satisfies Prisma.OutboxTaskWhereInput;
    const candidate = await prisma.outboxTask.findFirst({
      where: due, orderBy: [{ runAfter: "asc" }, { createdAt: "asc" }, { id: "asc" }],
    });
    if (!candidate || !canStart()) break;
    const isPdf = candidate.kind === "filing.generate_pdf";
    const minimum = isPdf ? PDF_START_RESERVE_MS : START_RESERVE_MS;
    if (!canStart(minimum)) continue;
    const leaseToken = randomUUID();
    const { count } = await withOutboxWrite((tx) => tx.outboxTask.updateMany({
      where: { ...due, id: candidate.id, leaseToken: candidate.leaseToken },
      data: {
        status: "LEASED", leaseToken, leaseExpiresAt: new Date(now().getTime() + LEASE_MS),
        attempts: { increment: 1 },
      },
    }), signal, remaining);
    if (!count) continue;
    const task = { ...candidate, leaseToken, attempts: candidate.attempts + 1 };

    if (!canStart(minimum)) {
      const releaseAt = now();
      await deferTask(task, releaseAt, releaseAt, signal, remaining);
      continue;
    }

    if (candidate.attempts >= MAX_ATTEMPTS) {
      if (await failTask(task, now(), new TaskError("lease_expired"), signal, remaining)) result.failed++;
      continue;
    }
    let outcome;
    try {
      // Leave time to release the lease and give other tasks a chance this run.
      outcome = await withinDeadline(Math.min(isPdf ? 30_000 : 10_000, remaining() - 5_000),
        (taskSignal, timeLeft) => runTask(task, now, taskSignal, timeLeft), signal);
    } catch (error) {
      if (await failTask(task, now(), error, signal, remaining)) result.failed++;
      continue;
    }
    // Keep the lease for expiry if this acknowledgement write fails. Retrying
    // the handler here could immediately repeat an accepted provider send.
    if (outcome && "runAfter" in outcome) {
      const checkedAt = now();
      const payload = outcome.pdfConflict ? pdfConflictDeferral(task, checkedAt) : undefined;
      if (payload === null) {
        if (await failTask(task, checkedAt, new TaskError("pdf_publication_conflict"), signal, remaining)) result.failed++;
      } else {
        await deferTask(task, checkedAt, outcome.runAfter, signal, remaining, payload);
      }
    } else if (outcome && "completed" in outcome) {
      result.done += outcome.completed;
    } else {
      const completion = await withOutboxWrite((tx) => tx.outboxTask.updateMany({
        where: ownsLease(task, now()),
        data: {
          status: "DONE", leaseToken: null, leaseExpiresAt: null, lastErrorCode: null,
          ...(outcome && "skipped" in outcome ? { result: outcome } : {}),
        },
      }), signal, remaining);
      result.done += completion.count;
    }
  }

  signal.throwIfAborted();
  result.pending = await prisma.outboxTask.count({ where: { ...scope, status: { in: ["PENDING", "LEASED"] } } });
}

function pdfConflictDeferral(task: LeasedTask, now: Date): Prisma.InputJsonObject | null {
  const payload = task.payload && typeof task.payload === "object" && !Array.isArray(task.payload) ? task.payload : {};
  const count = typeof payload.pdfConflictDeferrals === "number" ? payload.pdfConflictDeferrals : 0;
  const firstAt = typeof payload.firstPdfConflictAt === "number" ? payload.firstPdfConflictAt : now.getTime();
  if (count >= MAX_PDF_CONFLICT_DEFERRALS || now.getTime() - firstAt >= PDF_CONFLICT_WINDOW_MS) return null;
  return { ...payload, pdfConflictDeferrals: count + 1, firstPdfConflictAt: firstAt };
}

async function deferTask(
  task: LeasedTask, now: Date, runAfter: Date, signal: AbortSignal, remaining: () => number,
  payload?: Prisma.InputJsonObject,
) {
  await withOutboxWrite((tx) => tx.outboxTask.updateMany({
    where: ownsLease(task, now),
    data: {
      status: "PENDING", leaseToken: null, leaseExpiresAt: null,
      attempts: { decrement: 1 }, runAfter,
      ...(payload ? { payload } : {}),
    },
  }), signal, remaining);
}

async function failTask(task: LeasedTask, now: Date, error: unknown, signal: AbortSignal, remaining: () => number): Promise<boolean> {
  const code = error instanceof TaskError ? error.code
    : typeof error === "object" && error && "code" in error && /^P\d{4}$/.test(String(error.code))
      ? "database" : "handler_failed";
  const where = ownsLease(task, now);
  const data = { leaseToken: null, leaseExpiresAt: null, lastErrorCode: code };
  if (task.attempts < MAX_ATTEMPTS) {
    await withOutboxWrite((tx) => tx.outboxTask.updateMany({
      where,
      data: { ...data, status: "PENDING", runAfter: new Date(now.getTime() + Math.min(2 ** task.attempts, 60) * 60_000) },
    }), signal, remaining);
    return false;
  }

  const failed = await withOutboxWrite(async (tx, writeSignal) => {
    const { count } = await tx.outboxTask.updateMany({ where, data: { ...data, status: "FAILED" } });
    if (!count) return false;
    writeSignal.throwIfAborted();
    if (task.kind !== "admin.alert") {
      const alert = failureAlert(task);
      const extraPaymentKind = task.kind === "extra_payment.prefill_draft" || task.kind === "admin_extra_payment"
        ? `:${task.kind}` : "";
      await tx.outboxTask.createMany({
        data: [{ ...alert, dedupeKey: `${alert.dedupeKey}${extraPaymentKind}:${task.id}` }], skipDuplicates: true,
      });
    }
    return true;
  }, signal, remaining);
  if (failed) console.error("[outbox] Task failed", { taskId: task.id, code });
  return failed;
}

function failureAlert(task: LeasedTask) {
  if (task.kind === "extra_payment.prefill_draft") {
    const payload = task.payload as Prisma.JsonObject | null;
    return paymentAlert(task.paymentRef, {}, "extra_payment_task_failed", {
      sessionId: typeof payload?.sessionId === "string" ? payload.sessionId : null,
      taskId: task.id,
    });
  }
  if (task.kind === "admin_extra_payment") {
    const payload = task.payload as Prisma.JsonObject | null;
    return paymentAlert(task.paymentRef, {}, "extra_payment_task_failed", {
      sessionId: typeof payload?.sessionId === "string" ? payload.sessionId : null,
      amountCents: typeof payload?.amountCents === "number" ? payload.amountCents : null,
      currency: typeof payload?.currency === "string" ? payload.currency : null,
    });
  }
  const subject = task.filingId ? { filingId: task.filingId } : {
    applicationType: task.applicationType as ApplicationType, applicationId: task.applicationId!,
  };
  return paymentAlert(task.paymentRef, subject, "outbox_task_failed", { taskId: task.id });
}
