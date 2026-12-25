import { createHash } from "node:crypto";
import { Prisma } from "@prisma/client";
import { NextResponse } from "next/server";
import { withCronAuth } from "@/lib/cronAuth";
import { withinDeadline } from "@/lib/outbox/deadline";
import { drainOutbox } from "@/lib/outbox/drain";
import { enqueuePreorderReadyEmails } from "@/lib/outbox/preorderReady";
import { OUTBOX_ATTENTION_KEY_PREFIX, paymentTask } from "@/lib/outbox/tasks";
import { settleLostCharges } from "@/lib/partner/card";
import { withOutboxWrite } from "@/lib/outbox/write";
import { prisma } from "@/lib/prisma";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

const FAILED_ATTENTION_KEY_PREFIX = `${OUTBOX_ATTENTION_KEY_PREFIX}failed:`;
const ATTENTION_REQUEUE_DELAY_MS = 2 * 60_000;
const MAX_ATTENTION_REQUEUES = 5;

export const GET = withCronAuth("outbox", async () => {
  // A failure here must not stop paid orders from draining; the next run tries again.
  await Promise.all([
    withinDeadline(4_000, () => enqueuePreorderReadyEmails()).catch(() => {
      console.error("[cron outbox] Pre-order emails were not queued");
    }),
    withinDeadline(4_000, () => settleLostCharges()).catch(() => {
      console.error("[cron outbox] Lost charges were not settled");
    }),
  ]);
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
    let pendingAlertKey: string | null = null;
    if (pending.length) {
      const hour = Math.floor(now / 3_600_000);
      const digest = createHash("sha256").update(JSON.stringify(pending.map(({ id }) => id).sort())).digest("hex");
      const pendingAlert = alert(`${hour}:${digest}`, pending);
      pendingAlertKey = pendingAlert.dedupeKey;
      alerts.push(pendingAlert);
    }
    if (alerts.length) {
      await withOutboxWrite(async (tx) => {
        await tx.outboxTask.createMany({ data: alerts, skipDuplicates: true });
      }, signal, remaining);
    }
    await withOutboxWrite(async (tx) => {
      const requeues = Prisma.sql`CASE WHEN jsonb_typeof("payload"->'attentionRequeues') = 'number'
        THEN ("payload"->>'attentionRequeues')::numeric ELSE 0 END`;
      // Per-task alerts remain eligible after their source ages out. Status and
      // the counter are checked in the same statement as the reset.
      await tx.$executeRaw`
        UPDATE "OutboxTask"
        SET "status" = 'PENDING', "attempts" = 0, "lastErrorCode" = NULL,
            "leaseToken" = NULL, "leaseExpiresAt" = NULL,
            "runAfter" = ${new Date(now + ATTENTION_REQUEUE_DELAY_MS)}, "updatedAt" = ${new Date(now)},
            "payload" = jsonb_set("payload", '{attentionRequeues}', to_jsonb((${requeues}) + 1))
        WHERE "kind" = 'admin.alert' AND "status" = 'FAILED'
          AND ("dedupeKey" LIKE ${`${FAILED_ATTENTION_KEY_PREFIX}%`} OR "dedupeKey" = ${pendingAlertKey})
          AND jsonb_typeof("payload") = 'object' AND (${requeues}) < ${MAX_ATTENTION_REQUEUES}`;
    }, signal, remaining);
    return tasks.length;
  });
  return NextResponse.json({ ...result, attention });
});
