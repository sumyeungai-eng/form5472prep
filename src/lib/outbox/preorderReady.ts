import { LATEST_FORM_1120_YEAR } from "@/lib/form1120Years";
import { preorderLogMarker, preorderReadyFor } from "@/lib/preorder";
import { prisma } from "@/lib/prisma";
import { paymentTask } from "./tasks";

const BATCH = 25;
const FIRST_PREORDER_YEAR = 2026;

/**
 * Queues one "ready to finish" email, ever, for each draft that was paid before the year now in it was open. The handler checks the draft again before it sends.
 */
export async function enqueuePreorderReadyEmails(now = new Date()): Promise<number> {
  const openYear = Math.min(LATEST_FORM_1120_YEAR, now.getUTCFullYear() - 1);
  if (openYear < FIRST_PREORDER_YEAR) return 0;
  const kind = "preorder.ready_email" as const;
  // shortcut: reads every earlier send and every unsent draft, fine for thousands of pre-orders; use a column on Filing beyond that.
  const queued = await prisma.outboxTask.findMany({ where: { kind, filingId: { not: null } }, select: { filingId: true } });
  const paid = await prisma.filing.findMany({
    where: {
      id: { notIn: queued.map(({ filingId }) => filingId!) },
      status: "DRAFT", stripePaymentId: null, partnerId: null,
      prepaidPaymentRef: { not: null },
      // The year in the draft now, which the customer may have changed since paying.
      taxYears: { has: openYear },
      // Paid before the year ended, or marked at payment because its Form 1120 was not out yet.
      OR: [
        { prepaidAt: { lt: new Date(Date.UTC(openYear + 1, 0, 1)) } },
        { changeLog: { some: { field: "prepaidPaymentRef", reason: { contains: preorderLogMarker(openYear) } } } },
      ],
    },
    select: {
      id: true, prepaidPaymentRef: true, prepaidTaxYear: true, partnerId: true, taxYears: true, isFinalReturn: true, dissolvedAt: true,
      userId: true, user: { select: { email: true } },
    },
    orderBy: { prepaidAt: "asc" },
  });
  // Filter before the batch limit, so held drafts cannot fill the batch.
  const drafts = paid.filter((draft) => preorderReadyFor(draft, openYear, now)).slice(0, BATCH);
  if (!drafts.length) return 0;
  const { count } = await prisma.outboxTask.createMany({
    data: drafts.map((draft) => ({
      ...paymentTask(draft.prepaidPaymentRef!, { filingId: draft.id }, kind, {
        recipientUserId: draft.userId, recipientEmail: draft.user?.email ?? null, amountCents: 0, currency: "usd", openYear,
      }),
      dedupeKey: `${kind}:${draft.id}`,
    })),
    skipDuplicates: true,
  });
  return count;
}
