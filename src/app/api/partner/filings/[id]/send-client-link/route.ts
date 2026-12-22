import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { getCurrentPartner } from "@/lib/partner/auth";
import { bindFilingToEmail } from "@/lib/session";
import { canEmailClients, sendClientLinkEmail } from "@/lib/partner/clientLinkEmail";
import { checkClientInvite } from "@/lib/partner/clientInvite";
import { createFilingInvite } from "@/lib/filingInvite";

export const runtime = "nodejs";

// Partner sends their client a secure link to fill in a DRAFT filing —
// answer the wizard questions and upload documents — while the partner
// keeps full visibility and can finish or review it afterward.
//
// Flow:
//   1. Verify the partner owns this filing (filing.partnerId === partner.id)
//      and it is still an untouched DRAFT (checkClientInvite).
//   2. Bind the filing to the client's email (creates/links a User) for later
//      portal access.
//   3. Email the client a filing-scoped invite link to the edit wizard.
//
// The client fills in their own answers as themselves (their own User
// identity) — the partner never impersonates the client.
export async function POST(req: Request, { params }: { params: { id: string } }) {
  const partner = await getCurrentPartner();
  if (!partner) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const { email } = await req.json().catch(() => ({}));
  if (typeof email !== "string" || !email.includes("@")) {
    return NextResponse.json({ error: "Valid client email required" }, { status: 400 });
  }

  const filing = await prisma.filing.findUnique({ where: { id: params.id } });
  if (!filing) {
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }
  const guard = checkClientInvite(filing, partner.id);
  if (!guard.ok) {
    return NextResponse.json({ error: guard.error }, { status: guard.status });
  }

  // Before the new link is made: making one cancels the last one.
  if (!canEmailClients(partner)) {
    return NextResponse.json({ error: "Emails to your clients are switched off. Copy the link instead." }, { status: 409 });
  }

  // Bind to the client's email for later portal access, but do not derive the
  // emailed link from that user identity.
  const user = await bindFilingToEmail(filing.id, email);
  const { url: clientLink } = await createFilingInvite(filing.id, "edit", email);

  try {
    await sendClientLinkEmail({ filingId: filing.id, to: user.email, link: clientLink, scope: "edit" });
  } catch (err) {
    console.error("[partner send-client-link] email failed", err);
    return NextResponse.json({ error: "Could not send the email. Try again." }, { status: 500 });
  }

  // The email is out: failing here would tell the partner it was not.
  await prisma.filing.update({
    where: { id: filing.id },
    data: { clientInviteSentAt: new Date() },
  }).catch((err) => console.error("[partner send-client-link] could not record the send", err));

  return NextResponse.json({ ok: true });
}
