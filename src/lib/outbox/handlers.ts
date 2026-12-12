import type { Prisma } from "@prisma/client";
import { sendMetaPurchase } from "@/lib/analytics/metaServer";
import { apnsConfigured, sendAdminPush } from "@/lib/apns";
import { notifyApplicationPaid } from "@/lib/applicationNotifications";
import { requiresReasonableCause } from "@/lib/completeness";
import { emailAlreadyHandled, sendEmail, sendMagicLinkEmail, sendNewOrderAdminEmail, sendOrderConfirmationEmail } from "@/lib/email";
import { env } from "@/lib/env";
import { makeMagicLink } from "@/lib/magicLink";
import { brandForPartner, partnerBrandFields } from "@/lib/partnerBrand";
import { generatePackage, NeedsReviewError, PackageDataError } from "@/lib/pdf/generatePackage";
import { filingToPackageInput } from "@/lib/pdf/packageInput";
import { newUnsignedPdfKey } from "@/lib/pdf/packageKeys";
import {
  CLEARED_PREFLIGHT_OVERRIDE, persistNewPackagePreflight, preflightResultColumns,
} from "@/lib/pdf/persistPreflight";
import { runPreflight } from "@/lib/pdf/preflight";
import { resolveTier, tierLabel } from "@/lib/pricing";
import { prisma } from "@/lib/prisma";
import { effectiveDueDateUtc, extensionUnclear, formatDueDate } from "@/lib/schemas";
import { del, putPdf } from "@/lib/storage";
import { stripe } from "@/lib/stripe";
import { supersedeDraftsFor } from "@/lib/supersedeDrafts";
import { deliverOrderAlert, sendAdminTelegram } from "@/lib/telegram";
import { formatUsd } from "@/lib/utils";
import { withinDeadline } from "./deadline";
import { ownsLease, TaskError, type LeasedTask } from "./lease";
import { paymentAlert, paymentMail, taskKey, type AlertCode, type ApplicationType, type PaymentMail } from "./tasks";
import { withOutboxWrite } from "./write";

type Clock = () => Date;
type TaskOutcome = { runAfter: Date } | { skipped: "superseded" } | { completed: number } | void;
const generationFindings = {
  PDF_MISSING_FORMATION_DATE: "Enter the LLC formation date before generating the package.",
  PDF_MISSING_FIELDS: "Complete the required filing fields before generating the package.",
  PDF_UNSUPPORTED_TAX_YEAR: "Check the stored tax years against the supported Form 1120 revisions.",
  PDF_SIGNER_TITLE: "Review the signer title and Form 1120 layout.",
  PDF_INPUT_NEEDS_REVIEW: "Review the ownership and transaction details before generating the package.",
};
const retryFreshInputs = (now: Clock) => ({ runAfter: new Date(now().getTime() + 1_000) });
const missingSubject = () => new TaskError("subject_missing");
const adminPath = (task: LeasedTask) => task.filingId
  ? `/admin/filings/${encodeURIComponent(task.filingId)}`
  : `/admin/applications/${task.applicationType}/${encodeURIComponent(task.applicationId ?? "")}`;

export async function runTask(
  task: LeasedTask, now: Clock, signal: AbortSignal, remainingMs: () => number,
): Promise<TaskOutcome> {
  switch (task.kind) {
    case "admin.alert":
      return sendAlert(task, now, signal, remainingMs);
    case "admin.telegram_paid_order":
      return sendPaidOrderAlert(task, signal);
    case "application.admin_paid_email":
    case "application.customer_paid_email": {
      const { applicationType: type, applicationId } = task;
      if (!applicationId || (type !== "ein" && type !== "itin" && type !== "extension")) throw missingSubject();
      const mail = paymentMail(readPayload(task));
      const finding = mail
        ? await notifyApplicationPaid(type, applicationId, task.kind === "application.admin_paid_email" ? "admin" : "customer",
          task.dedupeKey, mail, signal)
        : "mail_recipient_missing";
      if (finding) return completeWithMailFinding(task, now, signal, remainingMs, finding);
      return;
    }
  }

  const filingId = task.filingId;
  if (!filingId) throw missingSubject();
  switch (task.kind) {
    case "filing.generate_pdf":
      return generateFilingPdf(task, filingId, now, signal, remainingMs);
    case "filing.supersede_drafts":
      return withOutboxWrite(async (tx, signal) => {
        const where = ownsLease(task, now());
        signal.throwIfAborted();
        const locked = await tx.outboxTask.updateMany({ where, data: { updatedAt: now() } });
        if (!locked.count) return { completed: 0 };
        await tx.$queryRaw`SELECT "id" FROM "Filing" WHERE "id" = ${filingId} FOR UPDATE`;
        await supersedeDraftsFor(filingId, tx, signal);
        signal.throwIfAborted();
      }, signal, remainingMs);
    case "filing.magic_link_email":
    case "filing.order_confirmation_email":
    case "filing.admin_new_order_email":
    case "meta.purchase":
    case "admin.push_new_order":
      return runFilingNotification(task, filingId, now, signal, remainingMs);
    default:
      throw new TaskError("unknown_task");
  }
}

async function generateFilingPdf(
  task: LeasedTask, filingId: string, now: Clock, signal: AbortSignal, remainingMs: () => number,
): Promise<TaskOutcome> {
  const filing = await prisma.filing.findUnique({ where: { id: filingId }, include: { yearData: true } });
  if (!filing) throw missingSubject();
  if ((filing.status !== "PAID" && filing.status !== "PDF_GENERATED") || filing.generatedPdfKey) {
    return { skipped: "superseded" };
  }
  // Match every year row, detecting edits to older rows as well as inserts and
  // deletions. The predicate is part of the same write as the pointer change.
  const yearRevisions = filing.yearData.map(({ id, updatedAt }) => ({ id, updatedAt }));
  const expect: Prisma.FilingWhereInput = {
    status: filing.status, generatedPdfKey: filing.generatedPdfKey, updatedAt: filing.updatedAt,
    yearData: { every: yearRevisions.length ? { OR: yearRevisions } : { id: { in: [] } } },
    AND: yearRevisions.map((row) => ({ yearData: { some: row } })),
  };
  if (!filing.llcDateIncorporated) {
    return completeWithGenerationFinding(task, filingId, now, signal, remainingMs, expect, "PDF_MISSING_FORMATION_DATE");
  }
  if (!(filing.llcName && filing.llcEin && filing.llcAddress && filing.llcCity &&
      filing.llcState && filing.llcZip && filing.taxYears.length > 0 &&
      filing.llcBusinessActivity && filing.llcBusinessCode && filing.ownerName &&
      filing.ownerAddress && filing.ownerCountryCitizenship &&
      filing.ownerCountryTaxResidence && filing.ownerCountryBusiness &&
      (filing.ownerFtin || filing.ownerHasFtin === false))) {
    return completeWithGenerationFinding(task, filingId, now, signal, remainingMs, expect, "PDF_MISSING_FIELDS");
  }

  let generated;
  try {
    generated = await generatePackage(filingToPackageInput(filing));
  } catch (error) {
    if (!(error instanceof NeedsReviewError)) throw error;
    return completeWithGenerationFinding(task, filingId, now, signal, remainingMs, expect,
      error instanceof PackageDataError ? error.code : "PDF_INPUT_NEEDS_REVIEW");
  }
  const { bytes, record, signatures } = generated;
  const key = newUnsignedPdfKey(filingId, task.leaseToken);
  const preflight = await runPreflight(record, bytes);
  signal.throwIfAborted();
  await putPdf(key, bytes, signal);
  signal.throwIfAborted();

  const result = await withOutboxWrite(async (tx, signal) => {
    // Lock the owned task row before publishing. An expired worker may leave an
    // unreferenced storage object, but it cannot publish its package.
    const checkedAt = now();
    const { count } = await tx.outboxTask.updateMany({
      where: ownsLease(task, checkedAt),
      data: { updatedAt: checkedAt },
    });
    if (!count) return { completed: 0 };
    signal.throwIfAborted();
    await lockGenerationInputs(tx, filingId, signal);
    const saved = await persistNewPackagePreflight({
      tx, filingId, preflight, record, checkedAt,
      expect,
      data: {
        generatedPdfKey: key, status: "PDF_GENERATED",
        reviewApprovedAt: null, reviewApprovedBy: null, reviewApprovedPdfKey: null,
      },
    });
    if (!saved) return retryFreshInputs(now);
    signal.throwIfAborted();
    const result = await tx.outboxTask.updateMany({
      where: ownsLease(task, checkedAt),
      data: {
        status: "DONE", leaseToken: null, leaseExpiresAt: null, lastErrorCode: null,
        result: {
          pdfKey: key,
          carriesSsn: !!filing.ownerSsnCiphertext,
          signatures: !filing.ownerSsnCiphertext ? (signatures ?? []).map((entry) => ({ ...entry })) : [],
        },
      },
    });
    signal.throwIfAborted();
    return { completed: result.count };
  }, signal, remainingMs);
  if (("runAfter" in result || result.completed === 0) && remainingMs() > 200) {
    // This transaction confirmed the key never became visible. Leave a small
    // margin for the worker to release the lease even if cleanup times out.
    await withinDeadline(Math.min(500, remainingMs() - 100), (cleanupSignal) => del(key, cleanupSignal), signal)
      .catch(() => console.warn("[outbox] Could not discard unused package", { taskId: task.id }));
  }
  return result;
}

async function lockGenerationInputs(tx: Prisma.TransactionClient, filingId: string, signal: AbortSignal) {
  // The parent lock also conflicts with the foreign-key check on a year insert.
  // Existing year rows need their own locks because staff can edit them alone.
  await tx.$queryRaw`SELECT "id" FROM "Filing" WHERE "id" = ${filingId} FOR UPDATE`;
  await tx.$queryRaw`SELECT "id" FROM "FilingYearData" WHERE "filingId" = ${filingId} FOR SHARE`;
  signal.throwIfAborted();
}

async function completeWithGenerationFinding(
  task: LeasedTask,
  filingId: string,
  now: Clock,
  signal: AbortSignal,
  remainingMs: () => number,
  expect: Prisma.FilingWhereInput,
  finding: keyof typeof generationFindings,
): Promise<TaskOutcome> {
  const preflight = { ok: false, failures: [{ id: finding, message: generationFindings[finding] }], warnings: [] };
  return withOutboxWrite(async (tx, signal) => {
    // Commit the staff finding, its alert and DONE together under the lease.
    const checkedAt = now();
    const where = ownsLease(task, checkedAt);
    signal.throwIfAborted();
    const locked = await tx.outboxTask.updateMany({ where, data: { updatedAt: checkedAt } });
    if (!locked.count) return { completed: 0 };

    await lockGenerationInputs(tx, filingId, signal);
    const filing = await tx.filing.updateMany({
      where: { id: filingId, ...expect },
      data: {
        ...preflightResultColumns(preflight, checkedAt),
        ...CLEARED_PREFLIGHT_OVERRIDE,
        preflightPdfKey: null,
      },
    });
    if (!filing.count) return retryFreshInputs(now);
    await tx.outboxTask.createMany({
      data: [paymentAlert(task.paymentRef, { filingId }, "pdf_generation_needs_review", { taskId: task.id })],
      skipDuplicates: true,
    });
    const done = await tx.outboxTask.updateMany({
      where,
      data: {
        status: "DONE", leaseToken: null, leaseExpiresAt: null, lastErrorCode: null,
        result: { finding },
      },
    });
    signal.throwIfAborted();
    return { completed: done.count };
  }, signal, remainingMs);
}

async function completeWithMailFinding(
  task: LeasedTask, now: Clock, signal: AbortSignal, remainingMs: () => number,
  finding: "mail_recipient_changed" | "mail_recipient_missing",
): Promise<{ completed: number }> {
  return withOutboxWrite(async (tx, signal) => {
    signal.throwIfAborted();
    const done = await tx.outboxTask.updateMany({
      where: ownsLease(task, now()),
      data: {
        status: "DONE", leaseToken: null, leaseExpiresAt: null, lastErrorCode: null, result: { finding },
      },
    });
    if (done.count) {
      const subject = task.filingId ? { filingId: task.filingId } : {
        applicationType: task.applicationType as ApplicationType,
        applicationId: task.applicationId!,
      };
      const alert = paymentAlert(task.paymentRef, subject, finding, { taskId: task.id });
      await tx.outboxTask.createMany({ data: [{ ...alert, dedupeKey: `${alert.dedupeKey}:${task.id}` }], skipDuplicates: true });
    }
    signal.throwIfAborted();
    return { completed: done.count };
  }, signal, remainingMs);
}

async function runFilingNotification(
  task: LeasedTask, filingId: string, now: Clock, signal: AbortSignal, remainingMs: () => number,
): Promise<TaskOutcome> {
  if (task.kind === "filing.order_confirmation_email" && await emailAlreadyHandled(task.dedupeKey)) return;
  const filing = await prisma.filing.findUnique({ where: { id: filingId }, include: notificationRelations });
  if (!filing) throw missingSubject();
  const { user } = filing;
  const tier = resolveTier(filing.tier).tier;
  const payload = readPayload(task);
  const amountPaidCents = Number(payload.amountCents ?? 0);
  const mail = paymentMail(payload);
  if (task.kind.endsWith("_email")) {
    if (!mail || (task.kind !== "filing.admin_new_order_email" && (!mail.recipientUserId || !mail.recipientEmail))) {
      return completeWithMailFinding(task, now, signal, remainingMs, "mail_recipient_missing");
    }
  }
  const partnerId = typeof payload.partnerId === "string" ? payload.partnerId : null;

  switch (task.kind) {
    case "meta.purchase":
      if (filing.marketingConsent && user && amountPaidCents > 0) {
        await sendMetaPurchase({
          email: user.email, eventId: `purchase_${filingId}`,
          amountCents: amountPaidCents, sourceUrl: `${env.appUrl}/pricing`, signal,
        });
      }
      return;
    case "admin.push_new_order":
      if (apnsConfigured()) {
        try {
          await sendAdminPush({
            title: "New order",
            body: `${filing.llcName ?? "New filing"} — ${formatUsd(amountPaidCents)}`,
            threadId: "orders", kind: "new_order", filingId,
          }, { signal });
        } catch { /* Push delivery is best effort. */ }
      }
      return;
    case "filing.magic_link_email": {
      if (!mail?.recipientUserId || !mail.recipientEmail) throw missingSubject();
      const link = `${makeMagicLink(mail.recipientUserId)}?next=${encodeURIComponent(`/filings/${filingId}`)}`;
      const label = filing.llcName ?? `tax year ${filing.taxYears.join(", ")}`;
      const sent = await sendMagicLinkEmail(mail.recipientEmail, link, label, undefined, filingId, user?.locale, {
        idempotencyKey: task.dedupeKey, signal, expectedRecipient: { userId: mail.recipientUserId, partnerId },
      });
      if (sent?.recipientChanged === true) return completeWithMailFinding(task, now, signal, remainingMs, "mail_recipient_changed");
      return;
    }
    case "filing.admin_new_order_email":
    case "filing.order_confirmation_email":
      const currentTime = now().getTime();
      const waitUntil = task.createdAt.getTime() + 15 * 60_000;
      const pdf = await prisma.outboxTask.findUnique({
        where: { dedupeKey: taskKey(task.paymentRef, "filing.generate_pdf") },
        select: { status: true, runAfter: true, result: true },
      });
      if (!filing.generatedPdfKey && currentTime < waitUntil) {
        if (pdf?.status === "LEASED" || pdf?.status === "PENDING") {
          // Keep the package attempt ahead of these emails when the cron
          // resumes a batch whose retry times have all passed.
          return { runAfter: new Date(Math.min(waitUntil, Math.max(currentTime + 30_000, pdf.runAfter.getTime() + 1))) };
        }
      }
      if (!mail) throw missingSubject();
      if (task.kind === "filing.admin_new_order_email") {
        await sendNewOrderAdminEmail({
          idempotencyKey: task.dedupeKey,
          adminEmail: env.adminEmail, customerEmail: mail.recipientEmail, signal, currency: mail.currency,
          llcName: filing.llcName, taxYears: filing.taxYears, filingId,
          adminFilingUrl: `${env.appUrl}${adminPath(task)}`, tier, amountPaidCents: mail.amountCents,
          isTestOrder: false, pdfGenerated: !!filing.generatedPdfKey,
        });
        return;
      }
      return sendConfirmation(task, filing, mail, partnerId, pdf?.result as Prisma.JsonObject | null, now, signal, remainingMs);
  }
}

const notificationRelations = { user: true, partner: { select: partnerBrandFields } } as const;
type FilingForNotification = Prisma.FilingGetPayload<{ include: typeof notificationRelations }>;
async function sendConfirmation(
  task: LeasedTask, filing: FilingForNotification, mail: PaymentMail, partnerId: string | null,
  packageResult: Prisma.JsonObject | null,
  now: Clock, signal: AbortSignal, remainingMs: () => number,
): Promise<TaskOutcome> {
  if (!mail.recipientUserId || !mail.recipientEmail) throw missingSubject();
  let receiptUrl: string | null = null;
  if (task.paymentRef.startsWith("pi_")) {
    signal.throwIfAborted();
    try {
      const intent = await stripe().paymentIntents.retrieve(
        task.paymentRef, { expand: ["latest_charge"] },
        { timeout: Math.min(5_000, Math.max(1, remainingMs())), maxNetworkRetries: 0 },
      );
      const charge = intent.latest_charge;
      receiptUrl = typeof charge === "object" ? charge?.receipt_url ?? null : null;
    } catch (error) {
      signal.throwIfAborted();
      if (error instanceof TaskError && error.code === "deadline_exceeded") throw error;
      if (error instanceof Error && error.name === "AbortError") throw error;
    }
  }

  signal.throwIfAborted();
  const maxYear = filing.taxYears.length ? Math.max(...filing.taxYears) : null;
  const dissolvedAt = filing.isFinalReturn ? filing.dissolvedAt : null;
  const extension = { filed: filing.extensionFiled, transmittedAt: filing.extensionTransmittedAt };
  // Legacy or staff-generated packages can exist without a matching task result.
  const packageGenerated = !!filing.generatedPdfKey && (
    packageResult?.pdfKey !== filing.generatedPdfKey ||
    (!filing.ownerSsnCiphertext && packageResult.carriesSsn === false)
  );
  const sent = await sendOrderConfirmationEmail({
    idempotencyKey: task.dedupeKey,
    locale: filing.user?.locale, email: mail.recipientEmail, filingId: filing.id, partnerId, signal,
    expectedRecipient: { userId: mail.recipientUserId, partnerId },
    llcName: filing.llcName, taxYears: filing.taxYears, tier: resolveTier(filing.tier).tier,
    amountPaidCents: mail.amountCents, currency: mail.currency, faxService: filing.faxService,
    portalLink: makeMagicLink(mail.recipientUserId),
    packageGenerated,
    receiptUrl, funnelSource: filing.funnelSource, isFinalReturn: filing.isFinalReturn,
    dueDateText: maxYear == null ? null : formatDueDate(effectiveDueDateUtc(maxYear, dissolvedAt, extension)),
    requiresReasonableCause: requiresReasonableCause(filing),
    extensionUnclear: maxYear != null && extensionUnclear(extension, maxYear, dissolvedAt),
    brand: brandForPartner(filing.partner) ?? undefined,
  });
  if (sent?.recipientChanged === true) return completeWithMailFinding(task, now, signal, remainingMs, "mail_recipient_changed");
}

async function sendPaidOrderAlert(task: LeasedTask, signal: AbortSignal) {
  const payload = readPayload(task);
  if (payload.live !== true) return;
  let service: string;
  if (task.filingId) {
    const filing = await prisma.filing.findUnique({ where: { id: task.filingId }, select: { tier: true } });
    service = filing ? `Form 5472 — ${tierLabel(filing.tier)}` : "Form 5472";
  } else {
    service = task.applicationType === "extension" ? "Form 7004 extension" : `${task.applicationType?.toUpperCase()} application`;
  }
  if (!await deliverOrderAlert({
    id: task.filingId ? `filing:${task.filingId}` : `${task.applicationType}:${task.applicationId}`,
    service, amountCents: Number(payload.amountCents ?? 0),
    currency: String(payload.currency ?? "usd"), adminPath: adminPath(task),
  }, signal)) throw new TaskError("telegram_delivery");
}

const alertSubjects: Record<Exclude<AlertCode, "outbox_attention">, string> = {
  overpaid: "Partner overpayment — refund the difference in Stripe",
  orphaned_payment: "Payment for a missing order — review and refund in Stripe",
  duplicate_charge: "Second charge for an order — review and refund in Stripe",
  stale_session: "Payment on a superseded checkout — review and refund in Stripe",
  paid_unexpected_status: "Application paid after a staff status change",
  outbox_task_failed: "Post-payment task needs staff attention",
  pdf_generation_needs_review: "PDF generation needs staff review",
  mail_recipient_changed: "Post-payment email held after the order owner changed",
  mail_recipient_missing: "Post-payment email needs a recorded recipient",
};

async function sendAlert(task: LeasedTask, now: Clock, signal: AbortSignal, remainingMs: () => number) {
  const payload = readPayload(task);
  const code = payload.code as AlertCode;
  if (code === "outbox_attention") {
    const entries = Array.isArray(payload.tasks) ? payload.tasks as Prisma.JsonObject[] : [];
    const lines = ["Cron: outbox", `Attention: ${payload.count}`];
    for (const { id, filingId, applicationId } of entries) {
      lines.push(`Task ${id}${filingId || applicationId ? ` · Order ${filingId ?? applicationId}` : ""}`);
    }
    // Give both channels a chance to deliver, with time to acknowledge the
    // task even if one provider hangs.
    const budget = remainingMs() - 250;
    const [email, telegram] = await Promise.allSettled([
      withinDeadline(budget, (channelSignal) => sendAlertEmail(task, "Outbox needs staff attention", lines,
        "admin_outbox_attention", channelSignal), signal),
      withinDeadline(budget, (channelSignal) => sendAdminTelegram(lines, channelSignal), signal),
    ]);
    if (telegram.status === "fulfilled" && telegram.value) return;
    if (email.status === "fulfilled" && !email.value?.sandbox && !email.value?.preview && !email.value?.dropped) return;
    throw new TaskError("handler_failed");
  }
  const subject = alertSubjects[code];
  if (!subject) throw new TaskError("unknown_task");
  const lines = [subject, `Payment: ${task.paymentRef}`];
  const orderId = task.filingId ?? task.applicationId;
  if (orderId) lines.splice(1, 0, `Order: ${orderId}`);
  if (typeof payload.sessionId === "string") lines.push(`Checkout: ${payload.sessionId}`);
  if (typeof payload.amountCents === "number") lines.push(`Amount (minor units): ${payload.amountCents} ${payload.currency}`);
  if (typeof payload.differenceCents === "number") lines.push(`Difference: ${formatUsd(payload.differenceCents)}`);
  if (typeof payload.status === "string") lines.push(`Status: ${payload.status}`);
  if (typeof payload.taskId === "string") lines.push(`Task: ${payload.taskId}`);
  if (orderId) lines.push(`${env.appUrl}${adminPath(task)}`);
  // Each channel can run even when the other fails. The email log guards a
  // second mail send if the Telegram channel must be retried.
  const [email, telegram] = await Promise.allSettled([
    sendAlertEmail(task, subject, lines, code === "overpaid" ? "admin_partner_overpayment" : "admin_payment_alert", signal),
    deliverAlertTelegram(task, now, lines, signal, remainingMs),
  ]);
  if (email.status === "rejected") throw email.reason;
  if (telegram.status === "rejected") throw telegram.reason;
}

function sendAlertEmail(task: LeasedTask, subject: string, lines: string[], kind: string, signal: AbortSignal) {
  const text = lines.join("\n");
  const escaped = text.replace(/[&<>"']/g, (char) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
  })[char]!);
  return sendEmail({
    to: env.adminEmail, subject, text, signal, html: `<pre>${escaped}</pre>`,
    log: { kind, filingId: task.filingId, idempotencyKey: task.dedupeKey },
  });
}

async function deliverAlertTelegram(task: LeasedTask, now: Clock, lines: string[], signal: AbortSignal, remainingMs: () => number) {
  if (!process.env.TELEGRAM_BOT_TOKEN || !process.env.TELEGRAM_CHAT_ID) return;
  const result = task.result as Prisma.JsonObject | null;
  if (result?.telegramSent === true) return;
  if (!await sendAdminTelegram(lines, signal)) throw new TaskError("telegram_delivery");
  await withOutboxWrite((tx) => tx.outboxTask.updateMany({
    where: ownsLease(task, now()),
    data: { result: { telegramSent: true } },
  }), signal, remainingMs);
}

function readPayload(task: LeasedTask): Prisma.JsonObject {
  return task.payload && typeof task.payload === "object" && !Array.isArray(task.payload) ? task.payload : {};
}
