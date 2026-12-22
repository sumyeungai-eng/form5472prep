import Link from "next/link";
import type { Metadata } from "next";
import { CheckCircle2, Users, FileText, Send, ArrowRight, LayoutDashboard } from "lucide-react";
import { HowToSummary } from "@/components/HowToSummary";
import { JsonLd } from "@/components/JsonLd";
import { PartnerScreenshots } from "@/components/PartnerScreenshots";
import { env } from "@/lib/env";
import { EXPRESS_TURNAROUND, MULTI_YEAR_ADDON_CENTS, STANDARD_TURNAROUND, PARTNER_DISCOUNT_PER_ITEM_CENTS, partnerTotalPriceCents } from "@/lib/pricing";
import { formatPrice } from "@/lib/utils";
import { CONTENT_LAST_REVIEWED, SPEAKABLE, breadcrumbList, howTo, organizationNode, pageMeta, AREA_SERVED } from "@/lib/seo";
import { PartnerApplyForm } from "./PartnerApplyForm";

const STD = formatPrice(partnerTotalPriceCents("standard", 1));
const EXP = formatPrice(partnerTotalPriceCents("express", 1));
const ADD = formatPrice(MULTI_YEAR_ADDON_CENTS - PARTNER_DISCOUNT_PER_ITEM_CENTS);

export const metadata: Metadata = {
  // `absolute` skips the root layout's "%s · Form5472 Prep" template so the
  // brand isn't doubled (the title already ends in "| Form5472 Prep").
  title: { absolute: "Partner Program for Form 5472 Filings | Form5472 Prep" },
  description:
    "Partner program: formation agencies, CPA firms and registered agents batch filings in one partner account; client signs by secure link; we review, fax to IRS.",
  ...pageMeta({
    title: "Partner Program — Batch Form 5472 Filings for Your Clients",
    description:
      "Partner program: formation agencies, CPA firms and registered agents batch filings in one partner account; client signs by secure link; we review, fax to IRS.",
    path: "/partners",
  }),
};

const faq = [
  {
    q: "Who is the partner program for?",
    a: "Formation agencies, registered agents, CPA and accounting firms, and consultants who manage US LLCs for multiple foreign-owned clients and need to batch Form 5472 filings under a single account.",
  },
  {
    q: "Can filings be batched under a single partner account?",
    a: "Yes. Filings started from your partner dashboard are grouped under your account, so one login lets you follow preparation, signature and submission progress. A provider-reported fax result is transmission evidence, not IRS acceptance of the return.",
  },
  {
    q: "Who signs each filing?",
    a: "The person authorized to sign for the client LLC reviews the completed package. You copy the secure review-and-sign link from your dashboard and send it to them yourself, but signing authority and the method appropriate to the document and filing route must be resolved before submission. Contact us if an ink-signed cover is needed.",
  },
  {
    q: "How does payment work?",
    a: `You pay for each filing at checkout, at partner prices: Standard ${STD} (ready in ${STANDARD_TURNAROUND}) or Express ${EXP} (ready to sign in ${EXPRESS_TURNAROUND}), +${ADD} per additional past year on either tier, IRS fax delivery included. Your clients never see our prices. The filing and the accountant review are identical on both tiers; only the speed differs. Pay per filing, with no platform fee.`,
  },
  {
    q: "How do I become a partner?",
    a: "Fill in the short application form on this page with your company and contact details. We approve partner accounts manually — usually within one business day — then you sign in with a secure email link. No password to manage.",
  },
  {
    q: "Do my clients see Form5472 Prep or my brand?",
    a: "Every partner filing is white-label: Form5472 Prep never emails your clients. You copy each intake and signing link from your dashboard and send it yourself, and emails about a client's filing come to you. The name, logo and contact details you set on your dashboard appear on your client's intake and signing pages, and your name is on the IRS fax receipt. Client pages open on form5472prep.com unless you connect a web address on your own domain.",
  },
];

const steps = [
  {
    icon: Users,
    title: "Get approved",
    anchor: "#step-1",
    body: "Submit the short application form with your company and contact details. We approve partner accounts manually, usually within one business day, then you sign in with a secure email link. The partner account is designed for formation agencies, registered agents, accounting firms, and consultants managing Form 5472 filings for multiple foreign-owned client LLCs.",
  },
  {
    icon: FileText,
    title: "Prepare client filings",
    anchor: "#step-2",
    body: "Start one filing for each client LLC from the partner dashboard. The same guided intake form collects LLC details, owner details, reportable transaction totals, and year-end total assets, with the filing pre-tagged to your partner account. Filings started from the dashboard stay grouped under one login for preparation, signature, and submission tracking.",
  },
  {
    icon: Send,
    title: "Send the client the signing link",
    anchor: "#step-3",
    body: "Copy the secure review-and-sign link from your dashboard and send it from your own email to the client LLC's owner; we never email your clients. They review the completed package and draw their signature once in the browser. We place it on the pro forma 1120; Form 5472 has no taxpayer signature block, and we never sign for the owner.",
  },
  {
    icon: LayoutDashboard,
    title: "Track everything in one place",
    anchor: "#step-4",
    body: "Track preparation, signature, submission progress, and provider-reported fax results from one partner dashboard. One login shows live status for every client filing, including the IRS fax confirmation receipt for each package. The receipt is transmission evidence, not IRS acceptance of the return, so it should be retained with the exact submitted package.",
  },
  {
    icon: CheckCircle2,
    title: "Confirm it is done",
    anchor: "#step-5",
    body: "Confirm completion in the partner dashboard when the client's filing shows the IRS fax confirmation receipt. That dashboard status gives your team a concrete record that the package moved through preparation, signature, fax submission, and receipt storage. Use the receipt and the filed package as the client record for the submitted Form 5472 package.",
  },
];

const HOW_TO_META = {
  totalTime: "PT10M", // Partner hands-on time per client filing, not IRS processing time.
  tools: ["Form5472 Prep partner dashboard", "Secure client review and sign link"],
  supplies: ["Client LLC information", "Client owner information", "Reportable transaction totals"],
  cost: { currency: "USD", value: String(partnerTotalPriceCents("standard", 1) / 100) },
};

export default function PartnersPage() {
  return (
    <>
      <PartnersStructuredData />

      {/* Hero */}
      <section className="relative overflow-hidden bg-ink text-white">
        <div aria-hidden className="absolute inset-x-0 top-0 h-px bg-seal/50" />
        <div
          aria-hidden
          className="pointer-events-none absolute inset-0 opacity-70"
          style={{
            background:
              "radial-gradient(55% 55% at 20% 0%, rgba(30,58,138,0.5) 0%, rgba(14,27,51,0) 70%)",
          }}
        />
        <div className="relative max-w-6xl mx-auto px-6 py-16 sm:py-20 grid md:grid-cols-[1fr_340px] gap-12 items-start">
          <div>
            <p className="flex items-center gap-2 font-mono text-[11px] font-medium uppercase tracking-[0.2em] text-accent-100 mb-6">
              <Users className="h-3.5 w-3.5" />
              For agencies, CPA firms &amp; registered agents
            </p>
            <h1 className="font-serif text-4xl sm:text-5xl font-semibold tracking-tight text-balance leading-[1.08]">
              All your clients&apos; Form 5472 filings,
              <br />
              <span className="text-accent-100">one partner account.</span>
            </h1>
            <p data-speakable className="mt-6 text-lg leading-relaxed text-slate-300 max-w-xl">
              The Form5472 Prep partner program batches filings for every foreign-owned LLC you manage. You prepare
              each filing in minutes, a tax accountant who holds an IRS PTIN reviews it, your client checks and signs
              with the secure link you send them, and we fax it to the IRS Ogden PIN Unit — with a timestamped receipt
              for every one. We never email your clients.
            </p>
            <ul className="mt-6 space-y-2">
              {[
                "One dashboard for every client filing's live status",
                "Clients sign with a one-click secure link — no paperwork chasing",
                "Every package reviewed by a tax accountant who holds an IRS PTIN (Preparer Tax Identification Number)",
                "IRS fax receipt stored per filing as proof of submission",
              ].map((item) => (
                <li key={item} className="flex items-start gap-2.5 text-sm text-slate-300">
                  <CheckCircle2 className="h-4 w-4 text-emerald-400 mt-0.5 shrink-0" />
                  {item}
                </li>
              ))}
            </ul>
          </div>

          {/* CTA card */}
          <div className="rounded-2xl bg-white text-slate-900 ring-1 ring-black/5 shadow-2xl shadow-black/30 p-6 sticky top-6">
            <p className="font-mono text-[11px] font-medium uppercase tracking-[0.15em] text-accent mb-1">
              Partner Program
            </p>
            <p className="font-serif text-2xl font-semibold text-ink">Partner pricing</p>
            <p className="text-sm text-slate-500 mt-1">
              Standard {STD} · Express {EXP} · fax included
            </p>
            <a
              href="#apply"
              className="mt-5 flex items-center justify-center gap-2 w-full h-11 rounded-lg bg-accent text-white text-sm font-medium hover:bg-accent-700 transition-colors"
            >
              Request a partner account
              <ArrowRight className="h-4 w-4" />
            </a>
            <Link
              href="/partner/sign-in"
              className="mt-2 flex items-center justify-center w-full h-10 rounded-lg border border-slate-200 text-sm text-slate-700 hover:bg-slate-50 transition-colors"
            >
              Already a partner? Sign in →
            </Link>
            <ul className="mt-5 space-y-1.5 text-xs text-slate-600">
              {[
                "Approved within ~1 business day",
                "Passwordless email sign-in",
                "Pay per filing — no platform fee",
                `Each extra past year ${ADD}`,
              ].map((item) => (
                <li key={item} className="flex items-center gap-2">
                  <CheckCircle2 className="h-3.5 w-3.5 text-emerald-500 shrink-0" />
                  {item}
                </li>
              ))}
            </ul>
          </div>
        </div>
      </section>

      {/* How it works */}
      <section className="py-16 border-b border-slate-100">
        <div className="max-w-5xl mx-auto px-6">
          <h2 className="font-serif text-2xl sm:text-3xl font-semibold text-ink mb-4">How does the partner flow work?</h2>
          <p className="mb-10 max-w-3xl text-sm leading-relaxed text-slate-600">
            You get approved, prepare client filings, send the client signing link, track every filing, and confirm completion in one dashboard.
          </p>
          <HowToSummary {...HOW_TO_META} className="mb-10" />
          <ol className="list-none m-0 p-0 grid sm:grid-cols-2 lg:grid-cols-4 gap-6">
            {steps.map((step, i) => (
              <li key={step.title}>
                <div className="h-10 w-10 rounded-full bg-accent-50 border border-accent/20 flex items-center justify-center mb-4">
                  <step.icon className="h-5 w-5 text-accent" />
                </div>
                <p className="text-xs font-semibold uppercase tracking-wider text-slate-400 mb-1">
                  Step {i + 1}
                </p>
                <h3 id={step.anchor.slice(1)} className="text-sm font-semibold text-slate-900 mb-2">{step.title}</h3>
                <p className="text-sm text-slate-600 leading-relaxed">{step.body}</p>
              </li>
            ))}
          </ol>
        </div>
      </section>

      {/* Dashboard screenshots */}
      <section className="py-16 border-b border-slate-100">
        <div className="max-w-5xl mx-auto px-6">
          <p className="font-mono text-[11px] font-semibold uppercase tracking-[0.2em] text-accent mb-4">
            Inside the dashboard
          </p>
          <h2 className="font-serif text-2xl sm:text-3xl font-semibold text-ink mb-4">
            See where every client filing stands
          </h2>
          <p className="mb-10 max-w-3xl text-sm leading-relaxed text-slate-600">
            Filings are grouped by whether they need you, your client, or the IRS, with search and
            filters, plus sign links and client intake links for each one.
          </p>
          <PartnerScreenshots />
        </div>
      </section>

      {/* Apply form */}
      <section id="apply" className="py-16 border-b border-slate-100 bg-slate-50 scroll-mt-20">
        <div className="max-w-2xl mx-auto px-6">
          <PartnerApplyForm />
        </div>
      </section>

      {/* FAQ */}
      <section className="py-16 border-b border-slate-100">
        <div className="max-w-3xl mx-auto px-6">
          <h2 className="font-serif text-2xl sm:text-3xl font-semibold text-ink mb-8">What partner questions do firms ask?</h2>
          <div className="space-y-6">
            {faq.map(({ q, a }) => (
              <div key={q}>
                <h3 className="text-sm font-semibold text-slate-900 mb-1">{q}</h3>
                <p className="text-sm text-slate-600 leading-relaxed">{a}</p>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* Bottom CTA */}
      <section className="py-16 bg-accent text-white text-center">
        <div className="max-w-xl mx-auto px-6">
          <h2 className="text-2xl font-semibold mb-3">Filing 5472s for more than one client?</h2>
          <p className="text-accent-100 mb-6 text-sm leading-relaxed">
            Stop juggling separate accounts and email threads. One dashboard, every client, full
            audit trail.
          </p>
          <a
            href="#apply"
            className="inline-flex items-center gap-2 bg-white text-accent font-semibold text-sm px-6 py-3 rounded-md hover:bg-accent-50 transition-colors"
          >
            Request a partner account
            <ArrowRight className="h-4 w-4" />
          </a>
          <p className="mt-4 text-xs text-accent-200">
            Already approved?{" "}
            <Link href="/partner/sign-in" className="underline hover:no-underline">
              Sign in to your dashboard →
            </Link>
          </p>
        </div>
      </section>
    </>
  );
}

// Structured data: Service + FAQPage + Breadcrumb, mirroring /ein and /itin.
function PartnersStructuredData() {
  const url = `${env.appUrl}/partners`;

  const service = {
    "@context": "https://schema.org",
    "@type": "Service",
    serviceType: "Form 5472 partner / reseller program for agencies and firms",
    name: "Form5472 Prep Partner Program",
    provider: organizationNode(),
    dateModified: CONTENT_LAST_REVIEWED,
    areaServed: AREA_SERVED,
    audience: {
      "@type": "Audience",
      audienceType:
        "Formation agencies, CPA firms, and registered agents managing foreign-owned US LLCs",
    },
    description:
      `Batch IRS Form 5472 + pro forma 1120 filings for multiple client LLCs under a single partner account. Per-filing pricing from ${STD}, client e-sign links the partner sends, no email from us to the partner's clients, review by a tax accountant who holds an IRS PTIN, and IRS fax delivery with receipts.`,
  };

  const faqSchema = {
    "@context": "https://schema.org",
    "@type": "FAQPage",
    mainEntity: faq.map((f) => ({
      "@type": "Question",
      name: f.q,
      acceptedAnswer: { "@type": "Answer", text: f.a },
    })),
  };

  const breadcrumb = breadcrumbList([
    { name: "Home", path: "/" },
    { name: "Partner Program", path: "/partners" },
  ]);

  const howToSchema = howTo({
    name: "How the Form5472 Prep partner flow works",
    description:
      "Prepare client Form 5472 filings from one partner dashboard, send secure sign links, and track fax receipts.",
    url,
    totalTime: HOW_TO_META.totalTime,
    steps: steps.map(({ title, body, anchor }) => ({ name: title, text: body, anchor })),
    tools: HOW_TO_META.tools,
    supplies: HOW_TO_META.supplies,
    estimatedCost: HOW_TO_META.cost,
  });

  const webPage = {
    "@context": "https://schema.org",
    "@type": "WebPage",
    url,
    name: "Form5472 Prep Partner Program",
    dateModified: CONTENT_LAST_REVIEWED,
    speakable: SPEAKABLE,
  };

  return (
    <>
      <JsonLd data={service} />
      <JsonLd data={faqSchema} />
      <JsonLd data={breadcrumb} />
      <JsonLd data={howToSchema} />
      <JsonLd data={webPage} />
    </>
  );
}
