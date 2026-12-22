import { getTranslations } from "next-intl/server";
import type { Metadata } from "next";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { env } from "@/lib/env";
import { prisma } from "@/lib/prisma";
import { accentCss } from "@/lib/partner/accent";
import { clientBrand, clientBrandSelect, hostServesPartner, type ClientBrand } from "@/lib/partner/branding";
import { hostOrigin, isPortalHost, partnerPortalOrigin } from "@/lib/partner/portalHost";
import { getCurrentUser, hasFilingInviteAccess, partnerOwnsFiling } from "@/lib/session";
import { portalMetadata } from "@/lib/partner/portalMetadata";

type View =
  | { kind: "client"; brand: ClientBrand; origin: string }
  | { kind: "wrongHost" } // a portal domain that doesn't serve this filing's partner
  | { kind: "plain" };

// A partner's client sees the partner's brand, never ours: on a portal domain
// always, on the main site when they came in through an invite link.
async function viewFor(filingId: string): Promise<View> {
  const host = headers().get("host") ?? "";
  const onPortal = isPortalHost(host);
  if (!onPortal && !hasFilingInviteAccess(filingId, "edit") && !hasFilingInviteAccess(filingId, "sign")) {
    return { kind: "plain" };
  }
  const filing = await prisma.filing.findUnique({ where: { id: filingId }, select: { partner: { select: clientBrandSelect } } });
  const partner = filing?.partner;
  if (onPortal && !(await hostServesPartner(host, partner?.id ?? null))) return { kind: "wrongHost" };
  if (!partner) return { kind: "plain" };
  return { kind: "client", brand: clientBrand(partner), origin: onPortal ? hostOrigin(host) : env.appUrl };
}

export async function generateMetadata({ params }: { params: { id: string } }): Promise<Metadata> {
  const view = await viewFor(params.id);
  if (view.kind === "plain") return {};
  if (view.kind === "client") return portalMetadata(view.brand.name, view.origin);
  return portalMetadata((await getTranslations("portal.layout"))("secureFiling"), hostOrigin(headers().get("host") ?? ""));
}

export default async function FilingLayout({ children, params }: { children: React.ReactNode; params: { id: string } }) {
  const view = await viewFor(params.id);
  if (view.kind === "wrongHost") redirect("/portal/expired");
  if (view.kind === "plain") {
    // A partner's client on the main site without an invite must not see us:
    // show the neutral "ask your provider for a new link" page. Relative, so a
    // guessed id does not reveal the partner's address. The partner, and the
    // client if signed in to their account here, keep access.
    const filing = await prisma.filing.findUnique({
      where: { id: params.id },
      select: { partnerId: true, userId: true, partner: { select: { portalDomain: true, portalDomainVerifiedAt: true } } },
    });
    const portal = filing?.partnerId ? partnerPortalOrigin(filing.partner) : null;
    if (portal && !(await partnerOwnsFiling(params.id))) {
      const user = await getCurrentUser();
      if (!user || user.id !== filing?.userId) redirect("/portal/expired");
    }
    return children;
  }
  const { brand } = view;
  const contact = [brand.email, brand.phone].filter(Boolean);
  return (
    <>
      {/* The root layout server-renders the Meta consent banner, and the main
          site its own header; hide both here. */}
      <style>{`[data-meta-consent],[data-site-header]{display:none!important}${accentCss(brand.accentColor) ?? ""}`}</style>
      <header className="border-b border-slate-200 bg-white">
        <div className="max-w-5xl mx-auto px-6 h-16 flex items-center">
          {brand.logoUrl ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={brand.logoUrl} alt={brand.name} className="max-h-10 max-w-[14rem] object-contain" />
          ) : (
            <span className="text-lg font-semibold text-slate-900">{brand.name}</span>
          )}
        </div>
      </header>
      {children}
      {contact.length > 0 && (
        <footer className="px-6 py-6 text-center text-sm text-slate-500">
          {brand.name}
          {brand.email && <> · <a href={`mailto:${brand.email}`} className="underline">{brand.email}</a></>}
          {brand.phone && <> · <a href={`tel:${brand.phone.replace(/[^+\d]/g, "")}`} className="underline">{brand.phone}</a></>}
        </footer>
      )}
    </>
  );
}
