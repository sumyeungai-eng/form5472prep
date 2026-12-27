import Link from "next/link";
import { extensionDueDateUtc, formatExtensionDate, openExtensionTaxYears } from "@/lib/form7004";
import { requirePartner } from "@/lib/partner/auth";
import { type ApiExtensionStatus, extensionStatus, missingDetails } from "@/lib/partner/extensions";
import { EXTENSION_PRICE_CENTS } from "@/lib/pricing";
import { prisma } from "@/lib/prisma";
import { formatPrice } from "@/lib/utils";
import { ExtensionForm, PayButton } from "./ExtensionForm";

export const metadata = { title: "Form 7004 extensions" };
export const dynamic = "force-dynamic";

const LABELS: Record<ApiExtensionStatus, string> = {
  draft: "Not paid yet",
  in_review: "Paid. We are preparing it",
  faxed: "Being faxed to the IRS",
  confirmed: "Fax delivered. We emailed you the receipt",
  cancelled: "Cancelled",
};

export default async function PartnerExtensionsPage({ searchParams }: { searchParams: { paid?: string; canceled?: string } }) {
  const partner = await requirePartner();
  // shortcut: the newest 100; add pages when a partner has more.
  const orders = await prisma.extensionApplication.findMany({
    where: { partnerId: partner.id }, orderBy: { createdAt: "desc" }, take: 100,
  });

  return (
    <div className="mx-auto max-w-3xl px-6 py-8">
      <Link href="/partner" className="text-sm font-medium text-accent hover:underline">← Client filings</Link>
      <h1 className="mt-3 font-serif text-3xl font-semibold text-ink">Form 7004 extensions</h1>
      <p className="mt-2 text-sm text-slate-600">
        More time to file for a client&apos;s LLC: {formatPrice(EXTENSION_PRICE_CENTS)} per LLC, per tax year. We prepare the form and
        fax it to the IRS. Your client has nothing to sign, and we email only you.
      </p>
      {searchParams.paid === "1" && (
        <p role="status" className="mt-4 rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-900">
          Payment received. It can take a minute to show below.
        </p>
      )}
      {searchParams.canceled === "1" && (
        <p role="status" className="mt-4 rounded-lg border border-slate-200 bg-white px-4 py-3 text-sm text-slate-700">
          You left the payment page without paying. The order is saved below.
        </p>
      )}

      <ExtensionForm
        price={formatPrice(EXTENSION_PRICE_CENTS)}
        years={openExtensionTaxYears().map((year) => ({ year, due: formatExtensionDate(extensionDueDateUtc(year)) }))}
      />

      {orders.length > 0 && (
        <section className="mt-6 rounded-2xl border border-slate-200 bg-white p-6">
          <h2 className="text-lg font-semibold text-slate-900">Your orders</h2>
          <ul className="mt-3 divide-y divide-slate-100 text-sm">
            {orders.map((order) => {
              const status = extensionStatus(order);
              const missing = status === "draft" || status === "in_review" ? missingDetails(order) : [];
              return (
                <li key={order.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
                  <div className="min-w-0">
                    <strong>{order.llcName || "Unnamed LLC"}</strong> · {order.taxYear ?? "Year not chosen"}
                    <span className="block text-xs text-slate-500">
                      {LABELS[status]}. Ordered {order.createdAt.toISOString().slice(0, 10)}.
                    </span>
                    {missing.length > 0 && (
                      <span className="block text-xs text-amber-800">
                        We still need: {missing.join(", ")}. {status === "draft" ? "You can pay now and we'll ask you after." : "We'll ask you for it."}
                      </span>
                    )}
                  </div>
                  {status === "draft" && <PayButton id={order.id} />}
                </li>
              );
            })}
          </ul>
        </section>
      )}
    </div>
  );
}
