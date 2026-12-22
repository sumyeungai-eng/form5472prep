import { EMAIL_STYLES, escapeHtml, sendEmail } from "@/lib/email";
import { INVITE_TTL_DAYS, type InviteScope } from "@/lib/filingInvite";
import { readableAccent } from "@/lib/partner/accent";
import { clientBrand, clientBrandSelect } from "@/lib/partner/branding";
import { partnerPortalOrigin } from "@/lib/partner/portalHost";
import { prisma } from "@/lib/prisma";

// The only mail a partner's client gets from us: an intake or sign link the
// partner chose to send, in the partner's name, from an address that is not
// ours. Everything else still goes through clientMail.ts, which never reaches
// the client.

// Bare address on a neutral domain verified in Resend. Unset = nobody can
// switch client emails on, and nothing is sent.
export function clientMailSender(): string | null {
  const from = process.env.PARTNER_MAIL_FROM?.trim();
  return from && !/form5472prep/i.test(from) ? from : null;
}

// The link and logo sit in the email, so the partner also needs an address
// that is not ours: their own, or the neutral portal domain.
export function canEmailClients(partner: {
  active: boolean; clientEmailsEnabled: boolean; portalDomain: string | null; portalDomainVerifiedAt: Date | null;
}): boolean {
  return partner.active && partner.clientEmailsEnabled && !!clientMailSender() && !!partnerPortalOrigin(partner);
}

// One Resend account carries all our mail, so one partner login must not be
// able to burn its quota or reputation. Approximate: parallel sends can pass it.
const DAILY_LIMIT = 100;

export async function sendClientLinkEmail(args: { filingId: string; to: string; link: string; scope: InviteScope }) {
  const filing = await prisma.filing.findUnique({
    where: { id: args.filingId },
    select: { llcName: true, partner: { select: { ...clientBrandSelect, email: true, active: true, clientEmailsEnabled: true, portalDomain: true, portalDomainVerifiedAt: true } } },
  });
  const partner = filing?.partner;
  const llc = filing?.llcName?.trim() || "your LLC";
  const sender = clientMailSender();
  if (!sender || !partner || !canEmailClients(partner)) throw new Error("Client emails are off for this partner");
  if (new URL(args.link).origin !== partnerPortalOrigin(partner)) throw new Error("The link does not open on the partner's address");

  const sentToday = await prisma.emailLog.count({
    where: {
      kind: { startsWith: "partner_client_link_" },
      createdAt: { gt: new Date(Date.now() - 24 * 60 * 60 * 1000) },
      filing: { partnerId: partner.id },
    },
  });
  if (sentToday >= DAILY_LIMIT) throw new Error("Daily client email limit reached");

  const brand = clientBrand(partner);
  const copy = args.scope === "sign"
    ? {
        subject: `Please review and sign: ${llc}`,
        heading: "Ready for you to review and sign",
        body: `The US tax forms for ${llc} are ready. Please check them, then sign online.`,
        cta: "Review and sign",
      }
    : {
        subject: `Your details are needed for ${llc}`,
        heading: "We need a few details from you",
        body: `We are preparing the US tax forms for ${llc}. Please answer the remaining questions and upload your documents.`,
        cta: "Open the form",
      };
  const note = `This link works for ${INVITE_TTL_DAYS} days and is only for you, so please do not forward it. If you were not expecting this email, you can ignore it.`;
  const contact = [brand.name, brand.email, brand.phone].filter(Boolean).join(" · ");
  const color = `rgb(${(readableAccent(brand.accentColor) ?? [30, 58, 138]).join(",")})`;
  // Same host as the link, so the logo never points anywhere the link does not.
  const header = brand.logoUrl
    ? `<img src="${escapeHtml(new URL(brand.logoUrl, args.link).href)}" alt="${escapeHtml(brand.name)}" height="40" style="display:block;width:auto;height:auto;max-height:40px;max-width:224px;border:0;font-size:18px;font-weight:600;" />`
    : escapeHtml(brand.name);
  const p = `margin:0 0 24px;color:${EMAIL_STYLES.subtle};line-height:1.6;`;

  return sendEmail({
    // "partner_" kinds pass the client mail guard: the partner asked for this one.
    log: { kind: `partner_client_link_${args.scope}`, filingId: args.filingId },
    to: args.to,
    fromName: brand.name,
    fromEmail: sender,
    replyTo: brand.email ?? partner.email,
    subject: copy.subject,
    text: `Hello,\n\n${copy.body}\n\n${copy.cta}: ${args.link}\n\n${note}\n\nReply to this email to reach us.\n\n${contact}`,
    html: `<!doctype html>
<html lang="en">
<head><meta charset="utf-8" /><meta name="viewport" content="width=device-width,initial-scale=1" /><title>${escapeHtml(copy.heading)}</title></head>
<body style="margin:0;padding:0;background:${EMAIL_STYLES.bg};font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;color:${EMAIL_STYLES.ink};">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td align="center" style="padding:32px 16px;">
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;background:${EMAIL_STYLES.white};border:1px solid ${EMAIL_STYLES.border};border-radius:12px;">
      <tr><td style="padding:20px 32px;border-bottom:1px solid ${EMAIL_STYLES.border};font-size:20px;font-weight:600;">${header}</td></tr>
      <tr><td style="padding:32px;">
        <h1 style="font-size:22px;line-height:1.3;margin:0 0 16px;font-weight:600;">${escapeHtml(copy.heading)}</h1>
        <p style="${p}font-size:15px;">Hello,</p>
        <p style="${p}font-size:15px;">${escapeHtml(copy.body)}</p>
        <p style="margin:0 0 24px;"><a href="${escapeHtml(args.link)}" style="display:inline-block;background:${color};color:${EMAIL_STYLES.white};text-decoration:none;padding:14px 24px;border-radius:8px;font-weight:600;font-size:15px;">${escapeHtml(copy.cta)}</a></p>
        <p style="${p}font-size:13px;">${escapeHtml(note)}</p>
        <p style="margin:0;color:${EMAIL_STYLES.subtle};line-height:1.6;font-size:14px;">Reply to this email to reach us.</p>
      </td></tr>
      <tr><td style="padding:20px 32px;border-top:1px solid ${EMAIL_STYLES.border};background:${EMAIL_STYLES.bg};color:${EMAIL_STYLES.muted};font-size:12px;line-height:1.5;border-radius:0 0 12px 12px;">${escapeHtml(contact)}</td></tr>
    </table>
  </td></tr></table>
</body>
</html>`,
  });
}
