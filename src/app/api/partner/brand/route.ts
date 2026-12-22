import { NextResponse } from "next/server";
import { Prisma } from "@prisma/client";
import { z } from "zod";
import { sendPartnerDomainAdminEmail } from "@/lib/email";
import { env } from "@/lib/env";
import { getCurrentPartner } from "@/lib/partner/auth";
import { normalizePortalDomain } from "@/lib/partner/branding";
import { clientMailSender } from "@/lib/partner/clientLinkEmail";
import { partnerDisplayName } from "@/lib/partner/displayName";
import { prisma } from "@/lib/prisma";

const bad = (error: string) => NextResponse.json({ error }, { status: 400 });
const clean = (v: string) => v.replace(/[\u0000-\u001f\u007f]/g, "").replace(/\s+/g, " ").trim();

// A partner sets what their clients see: name, colour, contact details and web
// address. Only the fields sent are changed; blank clears one. A blank name
// falls back to the company or contact name.
export async function PATCH(req: Request) {
  const partner = await getCurrentPartner();
  if (!partner) return NextResponse.json({ error: "Sign in again" }, { status: 401 });

  const body = (await req.json().catch(() => null)) as Record<string, unknown> | null;
  const field = (key: string) => (typeof body?.[key] === "string" ? clean(body[key] as string) : undefined);
  const data: Prisma.PartnerUpdateInput = {};

  const brandName = field("brandName");
  if (brandName !== undefined) {
    if (brandName.length > 120) return bad("Keep the name under 120 characters");
    data.brandName = brandName || null;
  }
  const accentColor = field("accentColor");
  if (accentColor !== undefined) {
    if (accentColor && !/^#[0-9a-f]{6}$/i.test(accentColor)) return bad("Choose a colour like #1e3a8a");
    data.accentColor = accentColor.toLowerCase() || null;
  }
  const email = field("contactEmail");
  if (email !== undefined) {
    if (email && (email.length > 120 || !z.string().email().safeParse(email).success)) return bad("Enter a valid contact email");
    data.brandReplyTo = email || null;
  }
  const phone = field("contactPhone");
  if (phone !== undefined) {
    if (phone && !/^[+()\d\s.-]{5,40}$/.test(phone)) return bad("Enter a valid contact phone");
    data.contactPhone = phone || null;
  }
  if (typeof body?.clientEmails === "boolean") {
    if (body.clientEmails && !clientMailSender()) return bad("Client emails are not available yet");
    data.clientEmailsEnabled = body.clientEmails;
  }
  const rawDomain = field("portalDomain");
  let newDomain: string | null = null;
  if (rawDomain !== undefined) {
    const domain = rawDomain ? normalizePortalDomain(rawDomain) : null;
    if (rawDomain && !domain) return bad("Use an address on your own domain, such as sign.yourfirm.com");
    if (domain !== (partner.portalDomain ?? null)) {
      data.portalDomain = domain;
      data.portalDomainVerifiedAt = null;
      newDomain = domain;
    }
  }
  if (Object.keys(data).length === 0 && rawDomain === undefined) return bad("Nothing to save");

  let updated: { brandName: string | null; company: string | null; name: string };
  try {
    updated = await prisma.partner.update({
      where: { id: partner.id },
      data,
      select: { brandName: true, company: true, name: true },
    });
  } catch (err) {
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002") {
      return NextResponse.json({ error: "That web address is already registered to another partner. Contact us if it is yours." }, { status: 409 });
    }
    throw err;
  }

  if (newDomain) {
    await sendPartnerDomainAdminEmail({
      adminEmail: env.adminEmail,
      partnerName: partner.company || partner.name,
      domain: newDomain,
      adminPartnersUrl: `${env.appUrl}/admin/partners`,
    }).catch((err) => console.error("[partner/brand] domain alert failed", err));
  }
  return NextResponse.json({ displayName: partnerDisplayName(updated) });
}
