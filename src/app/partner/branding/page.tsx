import Link from "next/link";
import { PARTNER_HOST_PREFIXES } from "@/config/partner-hosts.mjs";
import { requirePartner } from "@/lib/partner/auth";
import { clientBrand } from "@/lib/partner/branding";
import { clientMailSender } from "@/lib/partner/clientLinkEmail";
import { partnerPortalOrigin } from "@/lib/partner/portalHost";
import { BrandingForm } from "./BrandingForm";

export const metadata = { title: "Branding" };

export default async function PartnerBrandingPage() {
  const partner = await requirePartner();
  return (
    <div className="mx-auto max-w-3xl px-6 py-8">
      <Link href="/partner" className="text-sm font-medium text-accent hover:underline">← Client filings</Link>
      <h1 className="mt-3 font-serif text-3xl font-semibold text-ink">Branding</h1>
      <p className="mt-2 text-sm text-slate-600">
        What your clients see on their intake and signing pages. Changes to your logo and details apply straight away,
        including on links you have already sent.
      </p>
      <BrandingForm
        brandName={partner.brandName}
        fallbackName={(partner.company || partner.name).trim()}
        logoUrl={clientBrand(partner).logoUrl}
        accentColor={partner.accentColor}
        contactEmail={partner.brandReplyTo}
        contactPhone={partner.contactPhone}
        portalDomain={partner.portalDomain}
        domainConnected={partner.portalDomainVerifiedAt !== null}
        hostPrefixes={PARTNER_HOST_PREFIXES}
        clientMailSender={clientMailSender()}
        clientEmails={partner.clientEmailsEnabled}
        clientEmailsReady={!!partnerPortalOrigin(partner)}
        replyTo={partner.brandReplyTo ?? partner.email}
      />
    </div>
  );
}
