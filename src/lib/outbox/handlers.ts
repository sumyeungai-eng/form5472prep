import type { Prisma } from "@prisma/client";
import { missingPackageRequiredFields } from "@/lib/admin/filingActions";
import { sendMetaPurchase } from "@/lib/analytics/metaServer";
import { apnsConfigured, sendAdminPush } from "@/lib/apns";
import { notifyApplicationPaid } from "@/lib/applicationNotifications";
import { requiresReasonableCause } from "@/lib/completeness";
import { adminShell, emailAlreadyHandled, sendEmail, sendMagicLinkEmail, sendNewOrderAdminEmail, sendOrderConfirmationEmail, sendPreorderConfirmationEmail, sendPreorderReadyEmail, sendPrepaidDraftEmail } from "@/lib/email";
import { prefillDraftFromExtraPayment } from "@/lib/extraPayment/prefillDraft";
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
import { isExtraYearPrepayment, isPreorderYear, preorderReadyFor } from "@/lib/preorder";
import { EXTRA_YEAR_OR_AMENDMENT_CENTS, resolveTier, tierLabel } from "@/lib/pricing";
import { prisma } from "@/lib/prisma";
import { checkoutEmailSchema, effectiveDueDateUtc, extensionUnclear, formatDueDate } from "@/lib/schemas";
import { del, putPdf } from "@/lib/storage";
import { stripe } from "@/lib/stripe";
import { supersedeDraftsFor } from "@/lib/supersedeDrafts";
import { deliverOrderAlert, sendAdminTelegram } from "@/lib/telegram";
import { formatPaymentAmount, formatUsd } from "@/lib/utils";
import { withinDeadline } from "./deadline";
import { ownsLease, TaskError, type LeasedTask } from "./lease";
import { paymentAlert, paymentMail, taskKey, type AlertCode, type ApplicationType, type PaymentMail } from "./tasks";
import { withOutboxWrite } from "./write";

type Clock = () => Date;
type TaskOutcome = { runAfter: Date; pdfConflict?: true }
  | { skipped: "superseded" | "meta_ineligible" | "meta_disabled" }
  | { completed: number } | void;
const generationFindings = {
  PDF_MISSING_FORMATION_DATE: "Enter the LLC formation date before generating the package.",
  PDF_MISSING_FIELDS: "Complete the required filing fields before generating the package.",
  PDF_UNSUPPORTED_TAX_YEAR: "Check the stored tax years against the supported Form 1120 revisions.",
  PDF_SIGNER_TITLE: "Review the signer title and Form 1120 layout.",
  PDF_INPUT_NEEDS_REVIEW: "Review the ownership and transaction details before generating the package.",
};
const retryFreshInputs = (now: Clock) => ({ runAfter: new Date(now().getTime() + 1_000), pdfConflict: true as const });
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
    case "admin_extra_payment":
      return sendExtraPaymentEmail(task, signal);
    case "extra_payment.prefill_draft":
      return prefillExtraPayment(task, now, signal, remainingMs);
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
    case "preorder.confirmation_email":
    case "preorder.ready_email":
      return runFilingNotification(task, filingId, now, signal, remainingMs);
    default:
      throw new TaskError("unknown_task");
  }
}

async function sendExtraPaymentEmail(task: LeasedTask, signal: AbortSignal) {
  const { amountCents, currency, label, customerEmail, llcName, orderRef, sessionId, paymentIntentId, purpose, taxYear } = readPayload(task);
  if (typeof amountCents !== "number" || typeof currency !== "string" ||
      typeof label !== "string" || typeof sessionId !== "string") throw missingSubject();
  // Preview and stub delivery would store or print customer details.
  if (!process.env.RESEND_API_KEY || process.env.EMAIL_PREVIEW_DIR) throw new TaskError("handler_failed");

  const value = (field: Prisma.JsonValue | undefined) => typeof field === "string" && field ? field : "(not provided)";
  const rows: Array<[string, string]> = [
    ["Amount paid", currency === "unknown" ? `${amountCents} minor units (currency unavailable)` : formatPaymentAmount(amountCents, currency)],
    ["Customer email", value(customerEmail)],
    ["LLC name", value(llcName)],
    ["Order or filing reference", value(orderRef)],
    ["Stripe session ID", sessionId],
    ["Payment intent ID", value(paymentIntentId)],
  ];
  if (typeof purpose === "string") rows.push(["Purpose", purpose === "extra_year" ? "Extra tax year" : purpose === "amendment" ? "Amended return" : value(purpose)]);
  if (typeof taxYear === "string") rows.push(["Tax year", taxYear]);
  if (purpose === "extra_year") rows.push(["Payment reference", task.paymentRef]);
  const prefillNote = purpose === "extra_year" && amountCents === EXTRA_YEAR_OR_AMENDMENT_CENTS && currency === "usd"
    ? "If this customer has an account with a matching LLC, a pre-filled draft was created automatically — search /admin/filings for this payment reference."
    : "No automatic draft — handle manually.";
  await sendEmail({
    to: env.adminEmail,
    subject: `[Paid] ${label}`,
    html: adminShell({ tag: "Payment received", heading: label, rows, extraHtml: prefillNote ? `<p>${prefillNote}</p>` : undefined }),
    text: [label, ...rows.map(([name, detail]) => `${name}: ${detail}`), ...(prefillNote ? [prefillNote] : [])].join("\n"),
    log: { kind: task.kind, idempotencyKey: task.dedupeKey },
    signal,
  });
}

async function prefillExtraPayment(task: LeasedTask, now: Clock, signal: AbortSignal, remainingMs: () => number) {
  const { sessionId, customerEmail, llcName, taxYear, amountCents, livemode } = readPayload(task);
  if (typeof sessionId !== "string" || typeof llcName !== "string" || typeof taxYear !== "number" ||
      typeof amountCents !== "number" || typeof livemode !== "boolean" ||
      (customerEmail !== null && typeof customerEmail !== "string")) throw missingSubject();

  const result = await prefillDraftFromExtraPayment({
    paymentRef: task.paymentRef, sessionId, customerEmail, llcName, taxYear, amountCents, livemode,
  }, task, now);
  const alert = (reason: string) => withOutboxWrite(async (tx, signal) => {
    signal.throwIfAborted();
    const done = await tx.outboxTask.updateMany({
      where: ownsLease(task, now()),
      data: {
        status: "DONE", leaseToken: null, leaseExpiresAt: null, lastErrorCode: null,
        result: { outcome: reason },
      },
    });
    if (done.count) {
      await tx.outboxTask.createMany({
        data: [paymentAlert(task.paymentRef, {}, "extra_payment_unmatched", { sessionId, reason })],
        skipDuplicates: true,
      });
    }
    signal.throwIfAborted();
    return { completed: done.count };
  }, signal, remainingMs);
  if (!("filingId" in result)) return alert(result.outcome);
  signal.throwIfAborted();
  if (await emailAlreadyHandled(task.dedupeKey)) return;
  const filing = await prisma.filing.findUnique({
    where: { id: result.filingId },
    select: { status: true, stripePaymentId: true, prepaidPaymentRef: true, userId: true, partnerId: true, user: { select: { email: true } }, partner: { select: partnerBrandFields } },
  });
  if (filing?.prepaidPaymentRef !== task.paymentRef || filing.status !== "DRAFT" || filing.stripePaymentId !== null) return;
  if (filing?.partnerId) {
    return alert("partner_order");
  }
  const email = checkoutEmailSchema.safeParse(filing?.user?.email);
  // Never send an account sign-in link to a different address after an owner edit.
  if (!filing?.userId || !email.success || email.data.toLowerCase() !== customerEmail) {
    return alert("mail_recipient_changed");
  }
  if (!process.env.RESEND_API_KEY || process.env.EMAIL_PREVIEW_DIR) throw new TaskError("handler_failed");
  const delivered = await sendPrepaidDraftEmail({
    email: email.data.toLowerCase(), userId: filing.userId, filingId: result.filingId, llcName, taxYear, amountCents,
    link: `${makeMagicLink(filing.userId, task.createdAt)}?next=${encodeURIComponent(`/filings/${result.filingId}/edit`)}`,
    brand: brandForPartner(filing.partner) ?? undefined, idempotencyKey: task.dedupeKey, signal,
    preorder: isPreorderYear(taxYear, {}, now()),
  });
  if (delivered?.recipientChanged || delivered?.partnerEmailInvalid || delivered?.dropped) {
    return alert("mail_recipient_changed");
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
  const fields = missingPackageRequiredFields(filing);
  if (fields.length) {
    return completeWithGenerationFinding(task, filingId, now, signal, remainingMs, expect, "PDF_MISSING_FIELDS",
      `Complete the following fields before generating the package: ${fields.join(", ")}.`);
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
  message = generationFindings[finding],
): Promise<TaskOutcome> {
  const preflight = { ok: false, failures: [{ id: finding, message }], warnings: [] };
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
  finding: "mail_recipient_changed" | "mail_recipient_missing" | "mail_no_valid_email" | "mail_partner_email_invalid",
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
  const partnerId = typeof payload.partnerId === "string" ? payload.partnerId : null;
  if (task.kind.endsWith("_email")) {
    if (!mail || (task.kind !== "filing.admin_new_order_email" && (!mail.recipientUserId || mail.recipientEmail === null))) {
      return completeWithMailFinding(task, now, signal, remainingMs, "mail_recipient_missing");
    }
    if (!partnerId && task.kind !== "filing.admin_new_order_email") {
      const recipient = checkoutEmailSchema.safeParse(mail.recipientEmail);
      if (!recipient.success) return completeWithMailFinding(task, now, signal, remainingMs, "mail_no_valid_email");
      mail.recipientEmail = recipient.data;
    }
  }

  switch (task.kind) {
    case "meta.purchase": {
      if (partnerId || filing.partnerId || !filing.marketingConsent || !user || !(amountPaidCents > 0)) {
        return { skipped: "meta_ineligible" };
      }
      const { sent } = await sendMetaPurchase({
        email: user.email, eventId: `purchase_${filingId}`,
        amountCents: amountPaidCents, sourceUrl: `${env.appUrl}/pricing`, signal,
      });
      return sent ? undefined : { skipped: "meta_disabled" };
    }
    case "admin.push_new_order":
      if (apnsConfigured()) {
        try {
          await sendAdminPush({
            title: typeof payload.preorderYear === "number" ? `New pre-order (${payload.preorderYear})` : "New order",
            body: `${filing.llcName ?? "New filing"} — ${formatUsd(amountPaidCents)}`,
            threadId: "orders", kind: "new_order", filingId,
          }, { signal });
        } catch { /* Push delivery is best effort. */ }
      }
      return;
    case "preorder.confirmation_email":
    case "preorder.ready_email": {
      if (!mail?.recipientUserId || !mail.recipientEmail) throw missingSubject();
      // Submitted, revoked or re-bought since this was queued.
      if (filing.prepaidPaymentRef !== task.paymentRef || filing.status !== "DRAFT" || filing.stripePaymentId) return;
      const ready = task.kind === "preorder.ready_email";
      if (ready && !preorderReadyFor(filing, Number(payload.openYear), now())) {
        // The customer changed the years. Remove the task, so the cron queues it again if the draft becomes
        // eligible. The EmailLog key still stops a second send.
        const removed = await withOutboxWrite((tx) => tx.outboxTask.deleteMany({ where: ownsLease(task, now()) }), signal, remainingMs);
        return { completed: removed.count };
      }
      if (payload.receiptOnly === true) {
        return sendReceiptOnly(task, filingId, { ...mail, recipientUserId: mail.recipientUserId, recipientEmail: mail.recipientEmail }, now, signal, remainingMs);
      }
      if (!matchesSavedEmail(user, mail)) {
        return completeWithMailFinding(task, now, signal, remainingMs, "mail_recipient_changed");
      }
      const args = {
        email: mail.recipientEmail, userId: mail.recipientUserId, filingId, llcName: filing.llcName,
        taxYear: ready ? Number(payload.openYear) : filing.prepaidTaxYear ?? Math.max(...filing.taxYears), idempotencyKey: task.dedupeKey, signal,
        // Issued at enqueue time so a retry sends identical content under the same provider key.
        link: `${makeMagicLink(mail.recipientUserId, task.createdAt)}?next=${encodeURIComponent(`/filings/${filingId}/edit`)}`,
      };
      const sent = ready
        ? await sendPreorderReadyEmail(args)
        : await sendPreorderConfirmationEmail({ ...args, tier, amountCents: mail.amountCents, currency: mail.currency });
      if (sent?.recipientChanged === true) return completeWithMailFinding(task, now, signal, remainingMs, "mail_recipient_changed");
      return;
    }
    case "filing.magic_link_email": {
      if (!mail?.recipientUserId || !mail.recipientEmail) throw missingSubject();
      if (!matchesSavedEmail(user, mail)) {
        return completeWithMailFinding(task, now, signal, remainingMs, "mail_recipient_changed");
      }
      const link = `${makeMagicLink(mail.recipientUserId)}?next=${encodeURIComponent(`/filings/${filingId}`)}`;
      const label = filing.llcName ?? `tax year ${filing.taxYears.join(", ")}`;
      const sent = await sendMagicLinkEmail(mail.recipientEmail, link, label, undefined, filingId, user?.locale, {
        idempotencyKey: task.dedupeKey, signal, expectedRecipient: { userId: mail.recipientUserId, partnerId, checkSavedEmail: true },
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
          preorder: filing.prepaidPaymentRef === task.paymentRef && !isExtraYearPrepayment(filing),
        });
        return;
      }
      return sendConfirmation(task, filing, mail, partnerId, payload.receiptOnly === true,
        pdf?.result as Prisma.JsonObject | null, now, signal, remainingMs);
  }
}

const notificationRelations = { user: true, partner: { select: partnerBrandFields } } as const;
type FilingForNotification = Prisma.FilingGetPayload<{ include: typeof notificationRelations }>;
function matchesSavedEmail(user: { id: string; email: string } | null, mail: PaymentMail): boolean {
  const saved = checkoutEmailSchema.safeParse(user?.email);
  return user?.id === mail.recipientUserId && saved.success &&
    saved.data.toLowerCase() === mail.recipientEmail?.trim().toLowerCase();
}

async function sendReceiptOnly(
  task: LeasedTask, filingId: string, mail: PaymentMail & { recipientUserId: string; recipientEmail: string },
  now: Clock, signal: AbortSignal, remainingMs: () => number, checkSavedEmail = false, prepaid = false,
): Promise<TaskOutcome> {
  const amount = formatPaymentAmount(mail.amountCents, mail.currency);
  const message = `We received your payment of ${amount} for your Form 5472 order. Our team will be in touch.`;
  const sent = await sendEmail({
    to: mail.recipientEmail, subject: "Form 5472 order confirmed",
    text: prepaid ? `${message}\n\nAdditional tax year (prepaid): ${amount}\nTotal paid: ${amount}` : message,
    html: prepaid ? `<p>${message}</p><p>Additional tax year (prepaid): ${amount}<br>Total paid: ${amount}</p>` : `<p>${message}</p>`, signal,
    log: { kind: "order_confirmation", filingId, idempotencyKey: task.dedupeKey },
    expectedRecipient: { userId: mail.recipientUserId, partnerId: null, ...(checkSavedEmail ? { checkSavedEmail } : {}) },
  });
  if (sent?.recipientChanged === true) return completeWithMailFinding(task, now, signal, remainingMs, "mail_recipient_changed");
}

async function sendConfirmation(
  task: LeasedTask, filing: FilingForNotification, mail: PaymentMail, partnerId: string | null, receiptOnly: boolean,
  packageResult: Prisma.JsonObject | null,
  now: Clock, signal: AbortSignal, remainingMs: () => number,
): Promise<TaskOutcome> {
  if (!mail.recipientUserId || mail.recipientEmail === null) throw missingSubject();
  const prepaid = filing.prepaidPaymentRef === task.paymentRef && isExtraYearPrepayment(filing);
  const recipient = { ...mail, recipientUserId: mail.recipientUserId, recipientEmail: mail.recipientEmail };
  if (!partnerId && receiptOnly) {
    return sendReceiptOnly(task, filing.id, recipient, now, signal, remainingMs, false, prepaid);
  }
  const receiptAfterChange = async (user: { id: string; email: string } | null) => {
    const saved = checkoutEmailSchema.safeParse(user?.email);
    if (user?.id !== recipient.recipientUserId || !saved.success) {
      return completeWithMailFinding(task, now, signal, remainingMs, "mail_recipient_changed");
    }
    // Record the downgrade before sending so a retry that skips already sent mail preserves the alert.
    const alert = paymentAlert(task.paymentRef, { filingId: filing.id }, "mail_recipient_changed", {
      taskId: task.id, receiptOnly: true,
    });
    const leased = await withOutboxWrite(async (tx) => {
      const updated = await tx.outboxTask.updateMany({ where: ownsLease(task, now()), data: { updatedAt: now() } });
      if (updated.count) {
        await tx.outboxTask.createMany({
          data: [{ ...alert, dedupeKey: `${alert.dedupeKey}:${task.id}:receipt-only` }], skipDuplicates: true,
        });
      }
      return updated.count;
    }, signal, remainingMs);
    if (!leased) return { completed: 0 };
    return sendReceiptOnly(task, filing.id, { ...recipient, recipientEmail: saved.data }, now, signal, remainingMs, true, prepaid);
  };
  if (!partnerId && !matchesSavedEmail(filing.user, mail)) return receiptAfterChange(filing.user);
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
  const current = partnerId ? filing : await prisma.filing.findUnique({
    where: { id: filing.id }, select: { user: { select: { id: true, email: true } } },
  });
  const matchesSaved = matchesSavedEmail(current?.user ?? null, mail);
  if (!partnerId && !matchesSaved) return receiptAfterChange(current?.user ?? null);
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
    expectedRecipient: { userId: mail.recipientUserId, partnerId, checkSavedEmail: matchesSaved },
    llcName: filing.llcName, taxYears: filing.taxYears, tier: resolveTier(filing.tier).tier,
    amountPaidCents: mail.amountCents, currency: mail.currency, faxService: filing.faxService, prepaid,
    portalLink: matchesSaved ? makeMagicLink(mail.recipientUserId) : `${env.appUrl}/partner`,
    packageGenerated,
    receiptUrl, funnelSource: filing.funnelSource, isFinalReturn: filing.isFinalReturn,
    dueDateText: maxYear == null ? null : formatDueDate(effectiveDueDateUtc(maxYear, dissolvedAt, extension)),
    requiresReasonableCause: requiresReasonableCause(filing),
    extensionUnclear: maxYear != null && extensionUnclear(extension, maxYear, dissolvedAt),
    brand: brandForPartner(filing.partner) ?? undefined,
  });
  if (sent?.partnerEmailInvalid === true) return completeWithMailFinding(task, now, signal, remainingMs, "mail_partner_email_invalid");
  if (sent?.recipientChanged === true) return completeWithMailFinding(task, now, signal, remainingMs, "mail_recipient_changed");
}

async function sendPaidOrderAlert(task: LeasedTask, signal: AbortSignal) {
  const payload = readPayload(task);
  if (payload.live !== true) return;
  let service: string;
  if (task.filingId) {
    const filing = await prisma.filing.findUnique({ where: { id: task.filingId }, select: { tier: true } });
    service = filing ? `Form 5472 — ${tierLabel(filing.tier)}` : "Form 5472";
    if (typeof payload.preorderYear === "number") service += ` · Pre-order ${payload.preorderYear}`;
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
  charge_unsettled: "A partner's saved-card charge could not be confirmed — check in Stripe that the order was charged once at most",
  orphaned_payment: "Payment for a missing order — review and refund in Stripe",
  duplicate_charge: "Second charge for an order — review and refund in Stripe",
  stale_session: "Payment on a superseded checkout — review and refund in Stripe",
  paid_unexpected_status: "Application paid after a staff status change",
  outbox_task_failed: "Post-payment task needs staff attention",
  extra_payment_task_failed: "Extra payment notification needs staff attention",
  extra_payment_unmatched: "Extra payment could not be matched automatically",
  prepaid_year_mismatch: "Prepaid filing tax years differ from the paid tax year",
  prepaid_tier_changed: "Prepaid filing service tier changed",
  preorder_mixed_years: "Order mixes finished years with a year whose Form 1120 is not out — staff review needed",
  prepaid_identity_changed: "Prepaid filing EIN differs from the source filing",
  prepaid_ssn_cleared: "Inherited SSN cleared after customer owner edit — staff review needed",
  prepaid_ssn_owner_changed: "Owner changed while inherited SSN remains on file — staff review needed",
  pdf_generation_needs_review: "PDF generation needs staff review",
  mail_recipient_changed: "Held: the order's owner or saved email changed before sending",
  mail_recipient_missing: "Post-payment email needs a recorded recipient",
  mail_checkout_email_used: "saved email invalid; receipt sent to the checkout email without a sign-in link; correct the account email, then resend the sign-in link",
  mail_no_valid_email: "No valid email address available for post-payment emails",
  mail_partner_email_invalid: "Held: the partner email is invalid",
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
  const subject = code === "mail_recipient_changed" && payload.receiptOnly === true
    ? "Saved email changed — confirmation limited to a link-free receipt"
    : alertSubjects[code];
  if (!subject) throw new TaskError("unknown_task");
  const lines = [subject];
  if (code !== "prepaid_ssn_cleared" && code !== "prepaid_ssn_owner_changed" && (code !== "extra_payment_task_failed" || typeof payload.taskId === "string")) lines.push(`Payment: ${task.paymentRef}`);
  const orderId = task.filingId ?? task.applicationId;
  if (orderId) lines.splice(1, 0, `Order: ${orderId}`);
  if (typeof payload.sessionId === "string") lines.push(`Checkout: ${payload.sessionId}`);
  if (typeof payload.amountCents === "number") lines.push(`Amount (minor units): ${payload.amountCents} ${payload.currency}`);
  if (typeof payload.differenceCents === "number") lines.push(`Difference: ${formatUsd(payload.differenceCents)}`);
  if (code === "extra_payment_unmatched" && typeof payload.reason === "string") lines.push(`Reason: ${payload.reason}`);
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
