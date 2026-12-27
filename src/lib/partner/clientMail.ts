import { checkoutEmailSchema } from "@/lib/schemas";

// Partner terms: the partner is the end client's sole point of contact. Every
// email addressed to a partner filing's client goes to the partner instead,
// or nowhere for marketing, login and self-serve link mail. Enforced once, in
// sendEmail(), so no template or new caller can leak by forgetting a check.

// Never touched: staff and partner mail, and standalone products (EIN, ITIN,
// 7004 extension, website questions) the person bought or asked for directly.
const EXEMPT_PREFIXES = ["admin_", "partner_"];
const EXEMPT_KINDS = new Set([
  "ein_application_confirmation",
  "itin_application_confirmation",
  "extension_application_confirmation",
  "extension_fax_delivered",
  "application_signature_request",
  "application_message_customer",
  "website_question_reply",
]);

const REMINDER_KINDS = [
  "january_reminder",
  "march_reminder",
  "april_reminder",
  "september_reminder",
  "abandoned_draft_reminder",
];

// Dropped rather than redirected: marketing, login links and links the client
// would have asked for themselves. Any other kind (including future ones) is
// redirected, so the default never reaches the client.
const DROP_KINDS = new Set([
  ...REMINDER_KINDS,
  "magic_link",
  "client_intake",
  "resume_filing",
  "preorder.confirmation_email",
  "preorder.ready_email",
]);

export type PartnerClientRoute = {
  action: "redirect" | "drop";
  partnerEmail: string;
  filingId: string;
  llcName: string | null;
};

export type ExpectedFilingRecipient = { userId: string; partnerId?: string | null; checkSavedEmail?: boolean };

export async function partnerClientRoute(
  to: string,
  log?: { kind: string; filingId?: string | null },
  expected?: ExpectedFilingRecipient,
): Promise<PartnerClientRoute | "recipient_changed" | "partner_email_invalid" | null> {
  const kind = log?.kind ?? "other";
  if (EXEMPT_KINDS.has(kind) || EXEMPT_PREFIXES.some((p) => kind.startsWith(p))) return null;

  // Lazy, like recordEmailLog: render-only callers never load a DB client.
  const { prisma } = await import("@/lib/prisma");
  if (expected) {
    if (!log?.filingId) return "recipient_changed";
    // A single statement reads both the ownership fields and the destination.
    const [filing] = await prisma.$queryRaw<Array<{
      id: string; llcName: string | null; userId: string | null; partnerId: string | null;
      partnerEmail: string | null; savedEmail: string | null;
    }>>`
      SELECT f."id", f."llcName", f."userId", f."partnerId", p."email" AS "partnerEmail", u."email" AS "savedEmail"
      FROM "Filing" f
      LEFT JOIN "Partner" p ON p."id" = f."partnerId"
      LEFT JOIN "User" u ON u."id" = f."userId"
      WHERE f."id" = ${log.filingId}
    `;
    if (!filing || filing.userId !== expected.userId ||
        (expected.partnerId !== undefined && filing.partnerId !== expected.partnerId)) {
      return "recipient_changed";
    }
    if (expected.checkSavedEmail) {
      const saved = checkoutEmailSchema.safeParse(filing.savedEmail);
      if (!saved.success || saved.data.toLowerCase() !== to.trim().toLowerCase()) return "recipient_changed";
    }
    if (!filing.partnerId) return null;
    if (DROP_KINDS.has(kind)) return routeToPartner(kind, to, filing, filing.partnerEmail ?? "");
    const destination = checkoutEmailSchema.safeParse(filing.partnerEmail);
    if (!destination.success) return "partner_email_invalid";
    return routeToPartner(kind, to, filing, destination.data);
  }

  const select = { id: true, llcName: true, partner: { select: { email: true } } } as const;
  const isReminder = REMINDER_KINDS.includes(kind);
  // shortcut: a partner client stays flagged forever; add the 12-month
  // post-partnership window once Partner records an end date.
  const recipientFiling = !log?.filingId || isReminder
    ? await prisma.filing.findFirst({
        where: { partnerId: { not: null }, user: { email: { equals: to.trim(), mode: "insensitive" } } },
        orderBy: { createdAt: "desc" },
        select,
      })
    : null;
  const filing = recipientFiling ?? (log?.filingId
    ? await prisma.filing.findUnique({ where: { id: log.filingId }, select })
    : null);

  const partnerEmail = filing?.partner?.email;
  if (!filing || !partnerEmail) return null;
  if (isReminder && recipientFiling) {
    return { action: "drop", partnerEmail, filingId: filing.id, llcName: filing.llcName };
  }

  // Other untagged mail goes through when the recipient also has a direct filing.
  if (!log?.filingId) {
    const own = await prisma.filing.count({
      where: { partnerId: null, user: { email: { equals: to.trim(), mode: "insensitive" } } },
    });
    if (own > 0) return null;
  }
  return routeToPartner(kind, to, filing, partnerEmail);
}

function routeToPartner(kind: string, to: string, filing: { id: string; llcName: string | null }, partnerEmail: string) {
  // The partner bound their own address as the filing's user: already theirs.
  if (partnerEmail.trim().toLowerCase() === to.trim().toLowerCase()) return null;

  return {
    action: DROP_KINDS.has(kind) ? "drop" : "redirect",
    partnerEmail,
    filingId: filing.id,
    llcName: filing.llcName,
  } satisfies PartnerClientRoute;
}

// Client magic links (…/auth/<token>[?next=…]) would sign the partner in as
// their client; point them at the partner dashboard instead.
const MAGIC_LINK = /https?:\/\/[^\s"'<>]+\/auth\/[^\s"'<>?#]+(\?[^\s"'<>]*)?/g;

export function redirectForPartner(
  mail: { to: string; subject: string; html: string; text: string },
  route: PartnerClientRoute,
  appUrl: string,
  escapeHtml: (s: string) => string,
) {
  const dashboard = `${appUrl.replace(/\/$/, "")}/partner`;
  const who = route.llcName || mail.to;
  const note = `This was addressed to your client ${mail.to}. We sent it to you instead; your client received nothing.`;
  const noteHtml =
    `<div style="padding:12px 16px;margin:0 0 12px;background:#fef3c7;border:1px solid #fcd34d;` +
    `border-radius:8px;font-family:Arial,sans-serif;font-size:14px;color:#78350f">${escapeHtml(note)}</div>`;
  const html = mail.html.replace(MAGIC_LINK, dashboard);
  return {
    to: route.partnerEmail,
    subject: `[Your client: ${who}] ${mail.subject}`,
    html: /<body[^>]*>/i.test(html) ? html.replace(/<body[^>]*>/i, (m) => m + noteHtml) : noteHtml + html,
    text: `${note}\n\n${mail.text.replace(MAGIC_LINK, dashboard)}`,
  };
}
