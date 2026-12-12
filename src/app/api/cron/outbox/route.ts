import { createHash } from "node:crypto";
import { NextResponse } from "next/server";
import { withCronAuth } from "@/lib/cronAuth";
import { withinDeadline } from "@/lib/outbox/deadline";
import { drainOutbox } from "@/lib/outbox/drain";
import { OUTBOX_ATTENTION_KEY_PREFIX, paymentTask } from "@/lib/outbox/tasks";
import { withOutboxWrite } from "@/lib/outbox/write";
import { prisma } from "@/lib/prisma";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

const FAILED_ATTENTION_KEY_PREFIX = `${OUTBOX_ATTENTION_KEY_PREFIX}failed:`;
const ATTENTION_REQUEUE_DELAY_MS = 2 * 60_000;

export const GET = withCronAuth("outbox", async () => {
  const result = await drainOutbox({ budgetMs: 40_000 });
  const now = Date.now();
  // Leave time for withCronAuth to report any errors.
  const attention = await withinDeadline(9_000, async (signal, remaining) => {
    const tasks = await prisma.outboxTask.findMany({
      where: {
        // An attention alert retries on its own. Counting it could create
        // further alerts about the same backlog.
        dedupeKey: { not: { startsWith: OUTBOX_ATTENTION_KEY_PREFIX } },
        OR: [
          { status: "PENDING", createdAt: { lt: new Date(now - 30 * 60_000) } },
          { status: "FAILED", updatedAt: { gte: new Date(now - 24 * 60 * 60_000) } },
        ],
      },
      select: { id: true, filingId: true, applicationId: true, status: true },
      orderBy: [{ updatedAt: "desc" }, { id: "asc" }],
    });
    const alert = (key: string, entries: typeof tasks) => ({
      ...paymentTask("cron:outbox", {}, "admin.alert", {
        code: "outbox_attention", count: entries.length,
        tasks: entries.slice(0, 30).map(({ id, filingId, applicationId }) => ({ id, filingId, applicationId })),
      }),
      dedupeKey: `${OUTBOX_ATTENTION_KEY_PREFIX}${key}`,
    });
    const alerts = tasks.filter(({ status }) => status === "FAILED").map((task) => alert(`failed:${task.id}`, [task]));
    const pending = tasks.filter(({ status }) => status === "PENDING");
    if (pending.length) {
      const hour = Math.floor(now / 3_600_000);
      const digest = createHash("sha256").update(JSON.stringify(pending.map(({ id }) => id).sort())).digest("hex");
      alerts.push(alert(`${hour}:${digest}`, pending));
    }
    await withOutboxWrite(async (tx, writeSignal) => {
      if (alerts.length) {
        await tx.outboxTask.createMany({ data: alerts, skipDuplicates: true });
        writeSignal.throwIfAborted();
      }
      await tx.outboxTask.updateMany({
        where: {
          kind: "admin.alert",
          status: "FAILED",
          OR: [
            // A queued alert can outlive the source task's reporting window.
            { dedupeKey: { startsWith: FAILED_ATTENTION_KEY_PREFIX } },
            { dedupeKey: { in: alerts.map(({ dedupeKey }) => dedupeKey) } },
          ],
        },
        data: {
          status: "PENDING", attempts: 0, lastErrorCode: null, leaseToken: null, leaseExpiresAt: null,
          runAfter: new Date(now + ATTENTION_REQUEUE_DELAY_MS),
        },
      });
    }, signal, remaining);
    return tasks.length;
  });
  return NextResponse.json({ ...result, attention });
});
