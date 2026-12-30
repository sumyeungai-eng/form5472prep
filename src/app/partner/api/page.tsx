import Link from "next/link";
import { redirect } from "next/navigation";
import { env } from "@/lib/env";
import { openExtensionTaxYears } from "@/lib/form7004";
import { ATTESTATION_TEXT, ATTESTATION_VERSION } from "@/lib/partner/attestationText";
import { requirePartner } from "@/lib/partner/auth";
import { EXTENSION_PRICE_CENTS } from "@/lib/pricing";
import { prisma } from "@/lib/prisma";
import { saveCardFromSession } from "@/lib/partner/card";
import { formatPrice } from "@/lib/utils";
import { ApiKeys } from "./ApiKeys";
import { Notices } from "./Notices";
import { SavedCard } from "./SavedCard";

export const metadata = { title: "API" };
export const dynamic = "force-dynamic";

const CARD = "mt-6 rounded-2xl border border-slate-200 bg-white p-6 text-sm text-slate-700";
const CODE = "mt-3 overflow-x-auto rounded-lg bg-slate-900 p-4 text-xs leading-relaxed text-slate-100";

const ENDPOINTS: [string, string][] = [
  ["POST /filings", "Start a client filing. Needs clientEmail; every other field is optional and can be added later."],
  ["PATCH /filings/:id", "Add or change details on a draft. Send only what changes."],
  ["GET /filings/:id", "One filing with its status, price, missing fields and clientFinishedAt. That time is empty until the client presses Finish."],
  ["GET /filings", "Your filings, oldest change first. Options: updatedSince, limit (up to 100), cursor. When you check for changes, set updatedSince to 5 minutes before your last check so none are missed."],
  ["POST /filings/:id/client-link", "A link for your client to fill in the draft. Send returnUrl to add a button back to your site after Finish."],
  ["POST /filings/:id/submit", "Pay for the filing with your saved card and submit it. Send the priceCents you were shown."],
  ["POST /filings/:id/sign-link", "A link for your client to check and sign, once the status is ready_to_sign."],
  ["POST /filings/:id/owner-ssn", "Add the owner's U.S. SSN, if they have one, after payment. Stored encrypted; answers show only the last 4 digits. The filed return itself shows it in full, as the IRS requires."],
  ["GET /filings/:id/documents/faxed-pdf", "The filed return as a PDF, once confirmed."],
  ["GET /filings/:id/documents/fax-receipt", "The IRS fax receipt as a PDF."],
  ["GET /filings.csv", "All your filings as a spreadsheet file. It never contains an SSN."],
  ["POST /filings/:id/test-advance", "Test keys only. Moves a submitted test filing to its next status."],
  ["POST /filings/:id/test-client-finished", "Test keys only. Records Finish on a draft, queues the notice if enabled and returns the filing. Returns 409 after the draft moves on and 404 with a live key."],
  ["POST /extensions", "Start a Form 7004 order for a client's LLC. Free until you submit it."],
  ["GET /extensions", "Your Form 7004 orders, with the same options as GET /filings."],
  ["GET /extensions/:id", "One Form 7004 order."],
  ["POST /extensions/:id/submit", "Pay for the order with your saved card. Send the priceCents you were shown."],
  ["GET /extensions/:id/documents/form-7004", "The faxed form as a PDF, once confirmed. fax-receipt works the same way."],
];

const STATUSES: [string, string][] = [
  ["draft", "Not paid yet. Submit it, or pay for it on your dashboard (dashboardUrl)."],
  ["in_review", "Paid. We are preparing and checking the return."],
  ["ready_to_sign", "Send your client a sign link."],
  ["signed", "Your client has signed. We fax it next."],
  ["faxed", "Being faxed to the IRS."],
  ["confirmed", "The IRS fax line confirmed delivery. The return is ready to download; the fax receipt can take a few minutes more."],
];

export default async function PartnerApiPage({ searchParams }: { searchParams: { card?: string } }) {
  const partner = await requirePartner();
  // Back from Stripe. Its webhook saves the card too, in case this page never opens.
  if (typeof searchParams.card === "string") {
    await saveCardFromSession(searchParams.card, partner.id).catch(() => {
      console.warn("[partner-card] card not saved on return");
    });
    redirect("/partner/api");
  }
  const keys = await prisma.partnerApiKey.findMany({
    where: { partnerId: partner.id, revokedAt: null },
    orderBy: { createdAt: "desc" },
    select: {
      id: true, name: true, last4: true, test: true, createdAt: true,
      requests: { take: 1, orderBy: { createdAt: "desc" }, select: { createdAt: true } },
    },
  });
  const notices = partner.webhookUrl
    ? await prisma.partnerNotice.findMany({
      where: { partnerId: partner.id },
      // Undelivered first.
      orderBy: [{ deliveredAt: { sort: "desc", nulls: "first" } }, { createdAt: "desc" }],
      take: 20,
      select: { id: true, filingId: true, status: true, createdAt: true, deliveredAt: true, nextAttemptAt: true, lastResult: true, filing: { select: { llcName: true, testStatus: true } } },
    })
    : [];
  const base = `${env.appUrl}/api/partner/v1`;
  const day = (d: Date) => d.toISOString().slice(0, 10);

  return (
    <div className="mx-auto max-w-3xl px-6 py-8">
      <Link href="/partner" className="text-sm font-medium text-accent hover:underline">← Client filings</Link>
      <h1 className="mt-3 font-serif text-3xl font-semibold text-ink">API</h1>
      <p className="mt-2 text-sm text-slate-600">
        Start, pay for and follow client filings from your own system. You can still pay for any filing on your dashboard.
        Developers can load the <a href="/partner-openapi.json" className="font-medium text-accent hover:underline">OpenAPI file</a> into
        their own tools.
      </p>

      <ApiKeys keys={keys.map((k) => ({
        id: k.id, name: k.name, last4: k.last4, test: k.test, created: day(k.createdAt),
        lastUsed: k.requests[0] ? day(k.requests[0].createdAt) : null,
      }))} />

      <SavedCard label={partner.cardLabel} />

      <Notices url={partner.webhookUrl} notices={notices.map((n) => ({
        id: n.id,
        name: n.filingId ? (n.filing?.llcName || "Unnamed LLC") + (n.filing?.testStatus ? " (test filing)" : "") : "Test notice",
        status: n.status,
        created: `${n.createdAt.toISOString().slice(0, 16).replace("T", " ")} UTC`,
        result: n.deliveredAt ? "Delivered" : `${n.lastResult ?? "Not sent yet"}${n.nextAttemptAt ? ", will try again" : ""}`,
        undelivered: !!n.filingId && !n.deliveredAt,
      }))} />

      <section className={CARD}>
        <h2 className="text-lg font-semibold text-slate-900">Start a filing</h2>
        <pre className={CODE}>{`curl ${base}/filings \\
  -H "Authorization: Bearer YOUR_KEY" \\
  -H "Content-Type: application/json" \\
  -H "Idempotency-Key: your-order-1234" \\
  -d '{
    "clientEmail": "client@example.com",
    "llcName": "Example LLC",
    "llcEin": "12-3456789",
    "llcFormationState": "WY",
    "llcDateIncorporated": "2025-03-14",
    "ownerName": "Jane Example",
    "ownerCountryCitizenship": "Germany",
    "taxYears": [2025],
    "yearData": [{
      "taxYear": 2025,
      "totalAssetsYearEnd": 12000.50,
      "reportableTransactions": [{
        "date": "2025-04-02",
        "description": "Owner deposit",
        "amountCents": 500000,
        "category": "contribution"
      }]
    }]
  }'`}</pre>
        <ul className="mt-4 list-disc space-y-1 pl-5">
          <li>The answer has the filing&apos;s <code>id</code>, <code>status</code>, <code>priceCents</code>, <code>missing</code> (fields still to complete) and <code>warnings</code> (values to check). Neither stops you paying.</li>
          <li>Repeat a request with the same <code>Idempotency-Key</code> and you get the first filing back, not a second one.</li>
          <li>A list of transactions replaces the one saved for that year, and an empty list clears it. <code>contributions</code> and <code>distributions</code> follow the list unless you send them too.</li>
          <li>Dates are <code>YYYY-MM-DD</code>. Yearly amounts are U.S. dollars; transaction amounts are cents.</li>
          <li>Transaction categories: <code>contribution</code>, <code>distribution</code>, <code>loan_from_owner</code>, <code>loan_from_owner_repaid</code>, <code>loan_to_owner</code>, <code>loan_to_owner_repaid</code>.</li>
          <li><code>tier</code> is <code>standard</code> or <code>express</code>.</li>
        </ul>
      </section>

      <section className={CARD}>
        <h2 className="text-lg font-semibold text-slate-900">Pay and submit</h2>
        <pre className={CODE}>{`curl ${base}/filings/FILING_ID/submit \\
  -H "Authorization: Bearer YOUR_KEY" \\
  -H "Content-Type: application/json" \\
  -d '{ "priceCents": 9900 }'`}</pre>
        <ul className="mt-4 list-disc space-y-1 pl-5">
          <li><code>priceCents</code> is the price the filing shows. If it has changed we answer 409 and charge nothing.</li>
          <li>It can take up to a minute. If you get no answer, or a 409 or 500, send the same request again. A filing is never charged twice.</li>
          <li>Status 402 means the card was refused and nothing was charged. The filing stays a draft; pay on your dashboard or save another card.</li>
          <li>After payment the details can&apos;t be changed through the API.</li>
        </ul>
      </section>

      <section id="test-mode" className={CARD}>
        <h2 className="text-lg font-semibold text-slate-900">Try it with a test key</h2>
        <p className="mt-2">
          A key that starts with <code>f5p_test_</code> makes test filings. They cost nothing, no client is emailed and nothing is
          prepared, signed or sent to the IRS. They are not in your list of filings.
        </p>
        <ul className="mt-4 list-disc space-y-1 pl-5">
          <li>Use the same calls as for a real filing. <code>submit</code> checks the price but charges no card, so you don&apos;t need one saved.</li>
          <li>After that, call <code>POST /filings/:id/test-advance</code> to move the filing through each status up to <code>confirmed</code>.</li>
          <li>Status notices go out for test filings too, marked <code>&quot;test&quot;: true</code>.</li>
          <li>Links from a test key open this page, and the documents are a one-page sample. <code>paidAt</code>, <code>signedAt</code> and <code>faxedAt</code> stay empty.</li>
          <li>Use made-up details. A test SSN is checked and then thrown away.</li>
          <li>Form 7004 orders need a live key.</li>
        </ul>
      </section>

      <section className={CARD}>
        <h2 className="text-lg font-semibold text-slate-900">Form 7004 extensions</h2>
        <pre className={CODE}>{`curl ${base}/extensions \\
  -H "Authorization: Bearer YOUR_KEY" \\
  -H "Content-Type: application/json" \\
  -H "Idempotency-Key: your-order-1235" \\
  -d '{
    "llcName": "Example LLC",
    "llcEin": "12-3456789",
    "llcAddress": "30 N Gould St",
    "llcCity": "Sheridan",
    "llcState": "WY",
    "llcZip": "82801",
    "taxYear": ${openExtensionTaxYears()[0]}
  }'`}</pre>
        <ul className="mt-4 list-disc space-y-1 pl-5">
          <li>{formatPrice(EXTENSION_PRICE_CENTS)} per LLC, per tax year. Then pay with <code>POST /extensions/:id/submit</code>, like a filing.</li>
          <li>The statuses are <code>draft</code>, <code>in_review</code>, <code>faxed</code>, <code>confirmed</code> and <code>cancelled</code>. Your client has nothing to sign.</li>
          <li>Every email about the order comes to you, never to your client.</li>
          <li>Status notices don&apos;t cover these orders yet. Check them with <code>GET /extensions</code>.</li>
        </ul>
      </section>

      <section className={CARD}>
        <h2 className="text-lg font-semibold text-slate-900">Endpoints</h2>
        <p className="mt-1 break-all">All start with <code>{base}</code></p>
        <dl className="mt-3 space-y-3">
          {ENDPOINTS.map(([name, text]) => (
            <div key={name}><dt className="font-mono text-xs font-semibold text-slate-900">{name}</dt><dd>{text}</dd></div>
          ))}
        </dl>
        <p className="mt-4">
          Use a named public HTTPS address on port 443 for <code>returnUrl</code>, up to 500 characters, without
          an IP address or credentials. A fragment such as <code>#/orders</code> is kept. Send <code>null</code> to
          remove the address or leave it out to keep the saved one. Only <code>client-link</code> accepts this option.
        </p>
      </section>

      <section className={CARD}>
        <h2 className="text-lg font-semibold text-slate-900">Statuses</h2>
        <dl className="mt-3 space-y-2">
          {STATUSES.map(([name, text]) => (
            <div key={name}><dt className="font-mono text-xs font-semibold text-slate-900">{name}</dt><dd>{text}</dd></div>
          ))}
        </dl>
      </section>

      <section className={CARD}>
        <h2 className="text-lg font-semibold text-slate-900">Reading a status notice</h2>
        <p className="mt-2">We send a POST request with this JSON to your address:</p>
        <pre className={CODE}>{`{
  "id": "NOTICE_ID",
  "type": "filing.status_changed",
  "createdAt": "2027-01-15T10:05:00.000Z",
  "data": {
    "filing": {
      "id": "FILING_ID",
      "test": false,
      "status": "ready_to_sign",
      "llcName": "Example LLC",
      "taxYears": [2025]
    }
  }
}`}</pre>
        <p className="mt-4">
          Check that it came from us before you trust it. The <code>X-F5P-Signature</code> header looks like <code>t=1800007500,v1=...</code>.
          In Node.js, with <code>body</code> as the exact text you received:
        </p>
        <pre className={CODE}>{`const crypto = require("node:crypto");

function isFromForm5472Prep(header, body, secret) {
  const [, t, v1] = /^t=(\\d+),v1=([0-9a-f]{64})$/.exec(header) ?? [];
  if (!t || Math.abs(Date.now() / 1000 - t) > 300) return false;
  const expected = crypto.createHmac("sha256", secret).update(t + "." + body).digest("hex");
  return crypto.timingSafeEqual(Buffer.from(v1), Buffer.from(expected));
}`}</pre>
        <ul className="mt-4 list-disc space-y-1 pl-5">
          <li>Answer with any 2xx status within 10 seconds. Otherwise we try again, up to 8 tries over about a day.</li>
          <li>Notices go out within about 5 minutes of a change, up to 25 at a time. If a filing moves twice in that time, you hear only about the latest status.</li>
          <li>The same notice can arrive twice. Use its <code>id</code> to ignore repeats.</li>
          <li>
            <code>filing.client_finished</code> means your client pressed Finish. It has the same fields as the example,
            with <code>status</code> set to <code>draft</code>. Your client can still edit until payment.
            Another Finish or a newer status can replace a waiting Finish notice.
          </li>
          <li>A test notice has the type <code>test</code> and is sent once.</li>
        </ul>
      </section>

      <section className={CARD}>
        <h2 className="text-lg font-semibold text-slate-900">Sign links</h2>
        <p className="mt-2">Only your client may sign. Asking for a sign link confirms this statement:</p>
        <blockquote className="mt-2 border-l-4 border-slate-300 pl-3">{ATTESTATION_TEXT}</blockquote>
        <pre className={CODE}>{`curl ${base}/filings/FILING_ID/sign-link \\
  -H "Authorization: Bearer YOUR_KEY" \\
  -H "Content-Type: application/json" \\
  -d '{ "attestation": "${ATTESTATION_VERSION}" }'`}</pre>
        <p className="mt-3">
          Add <code>clientEmail</code> if the filing doesn&apos;t have one yet, or to change it. The answer has the <code>url</code> to send your client. It works for 14 days, and each new link replaces the last one.
        </p>
      </section>

      <section className={CARD}>
        <h2 className="text-lg font-semibold text-slate-900">Errors and limits</h2>
        <p className="mt-2">
          Errors look like <code>{`{"error": {"code": "invalid_request", "message": "...", "field": "clientEmail"}}`}</code>.
          You can make 60 requests a minute per key; after that you get status 429 and a <code>Retry-After</code> header.
          An SSN can be sent 10 times an hour per filing.
          Keep your key on your server, never in a web page or app.
        </p>
      </section>
    </div>
  );
}
