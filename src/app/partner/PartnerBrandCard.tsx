import Link from "next/link";

// "Get ready" card on the partner dashboard: how the white-label flow works.
// Text must match what the code does. clientHost is where this partner's
// client links open, or null while that is still our main site.
export function PartnerBrandCard({ displayName, clientHost, clientEmails }: { displayName: string; clientHost: string | null; clientEmails: boolean }) {
  return (
    <section className="rounded-2xl border border-slate-200 bg-white p-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <h2 className="text-lg font-semibold text-slate-900">Your clients deal only with you</h2>
        <Link href="/partner/extensions" className="py-2 sm:ml-auto text-sm font-medium text-accent hover:underline">
          Form 7004 extensions
        </Link>
        <Link href="/partner/api" className="py-2 text-sm font-medium text-accent hover:underline">
          API
        </Link>
        <Link
          href="/partner/branding"
          className="rounded-lg bg-slate-900 px-4 py-2 text-sm font-semibold text-white hover:bg-slate-800"
        >
          Edit your branding
        </Link>
      </div>
      <p className="mt-1 text-sm text-slate-600">
        Add your logo, name, colour and contact details.{" "}
        {clientEmails
          ? "We email a client only when you press Email link, and never show them our prices."
          : "We never contact your clients about these filings or show them our prices."}
      </p>

      <ul className="mt-5 space-y-2 text-sm text-slate-700">
        <li>
          <strong>Links:</strong>{" "}
          {clientEmails
            ? "on a filing below, copy each intake or sign link into your own message, or press Email link to have it sent in your name."
            : "copy each intake or sign link from a filing below and send it from your own email. We never email your clients about these filings."}
        </li>
        <li>
          <strong>Emails about a client&apos;s filing</strong> (fax confirmation, messages from our team) come to you,
          marked &ldquo;[Your client: LLC name]&rdquo;. Forward what you need.
        </li>
        <li>
          <strong>Payment:</strong> you pay for each filing at checkout and the receipt comes to you. Your clients never
          see our prices.
        </li>
        <li>
          <strong>Where &ldquo;{displayName}&rdquo; appears:</strong> on your client&apos;s intake and signing pages and on
          the IRS fax receipt.{" "}
          {clientHost
            ? `Client links open on ${clientHost}, never form5472prep.com.`
            : "Client links open on form5472prep.com until you connect your own web address."}
        </li>
      </ul>
    </section>
  );
}
