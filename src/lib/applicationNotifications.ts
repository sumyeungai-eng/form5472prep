import {
  sendEinApplicationAdminEmail,
  sendEinApplicationConfirmationEmail,
  sendExtensionApplicationAdminEmail,
  sendExtensionApplicationConfirmationEmail,
  sendItinApplicationAdminEmail,
  sendItinApplicationConfirmationEmail,
} from "@/lib/email";
import { env } from "@/lib/env";
import { makeMagicLink } from "@/lib/magicLink";
import { prisma } from "@/lib/prisma";
import { checkoutEmailSchema } from "@/lib/schemas";
import type { ApplicationType, PaymentMail } from "@/lib/outbox/tasks";

export async function notifyApplicationPaid(
  type: ApplicationType,
  applicationId: string,
  recipient: "admin" | "customer",
  idempotencyKey: string,
  payment: PaymentMail,
  signal: AbortSignal,
): Promise<"mail_recipient_changed" | "mail_recipient_missing" | "mail_no_valid_email" | void> {
  const where = { id: applicationId };
  const email = payment.recipientEmail;
  const common = { idempotencyKey, signal, currency: payment.currency, amountPaidCents: payment.amountCents };
  const admin = { ...common, email: email ?? "", adminEmail: env.adminEmail };
  const ownerChanged = (ownerId: string | null) => ownerId !== payment.recipientUserId;

  if (type === "extension") {
    const app = await prisma.extensionApplication.findUnique({ where });
    if (!app) throw new Error("Application missing");
    // Form 7004 has no portal page. The email carries the next steps.
    if (recipient === "admin") {
      await sendExtensionApplicationAdminEmail({ ...app, ...admin });
    } else {
      if (email === null) return "mail_recipient_missing";
      if (ownerChanged(app.userId)) return "mail_recipient_changed";
      const destination = checkoutEmailSchema.safeParse(email);
      if (!destination.success) return "mail_no_valid_email";
      await sendExtensionApplicationConfirmationEmail({
        ...common, email: destination.data, fullName: app.fullName, llcName: app.llcName, taxYear: app.taxYear,
      });
    }
    return;
  }

  if (!email) return "mail_recipient_missing";
  const include = { user: true } as const;
  if (type === "ein") {
    const app = await prisma.einApplication.findUnique({ where, include });
    if (!app) throw new Error("Application missing");
    if (recipient === "admin") {
      await sendEinApplicationAdminEmail({
        ...admin,
        fullName: app.fullName,
        phone: app.phone ?? undefined,
        llcName: app.llcName,
        llcState: app.llcState ?? undefined,
        llcFormedDate: app.llcFormedDate ?? undefined,
        businessMailingAddress: app.businessMailingAddress ?? undefined,
        businessType: app.businessType ?? undefined,
        businessPurpose: app.businessPurpose ?? undefined,
        principalProducts: app.principalProducts ?? undefined,
        ownerName: app.ownerName ?? undefined,
        dateOfBirth: app.dateOfBirth,
        ownerHomeAddress: app.ownerHomeAddress ?? undefined,
        ownerCitizenship: app.ownerCitizenship ?? undefined,
        ownerResidence: app.ownerResidence ?? undefined,
        notes: app.notes ?? undefined,
      });
    } else {
      if (ownerChanged(app.userId)) return "mail_recipient_changed";
      if (!app.user) return "mail_recipient_missing";
      const sent = await sendEinApplicationConfirmationEmail({
        ...common, email, locale: app.user.locale, fullName: app.fullName,
        llcName: app.llcName, portalLink: makeMagicLink(app.user.id), expectedAccountUserId: app.user.id,
      });
      if (sent?.recipientChanged === true) return "mail_recipient_changed";
    }
    return;
  }

  const app = await prisma.itinApplication.findUnique({ where, include });
  if (!app) throw new Error("Application missing");
  if (recipient === "admin") {
    await sendItinApplicationAdminEmail({
      ...admin,
      fullName: app.fullName,
      phone: app.phone ?? undefined,
      dateOfBirth: app.dateOfBirth ?? undefined,
      countryOfBirth: app.countryOfBirth ?? undefined,
      citizenship: app.citizenship ?? undefined,
      countryOfResidence: app.countryOfResidence ?? undefined,
      itinReason: app.itinReason,
      taxReturnType: app.taxReturnType ?? undefined,
      usActivity: app.usActivity ?? undefined,
      passportNumber: app.passportNumber ?? undefined,
      passportExpiry: app.passportExpiry ?? undefined,
      notes: app.notes ?? undefined,
    });
  } else {
    if (ownerChanged(app.userId)) return "mail_recipient_changed";
    if (!app.user) return "mail_recipient_missing";
    const sent = await sendItinApplicationConfirmationEmail({
      ...common, email, locale: app.user.locale, fullName: app.fullName, portalLink: makeMagicLink(app.user.id),
      expectedAccountUserId: app.user.id,
    });
    if (sent?.recipientChanged === true) return "mail_recipient_changed";
  }
}
