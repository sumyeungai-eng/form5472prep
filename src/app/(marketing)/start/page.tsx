import { NextIntlClientProvider } from "next-intl";
import { getLocale, getMessages } from "next-intl/server";
import { Suspense } from "react";
import Link from "next/link";
import type { Metadata } from "next";
import { StartForm } from "./StartForm";
import { SITE_URL } from "@/lib/seo";
import { getCurrentUser } from "@/lib/session";
import { prisma } from "@/lib/prisma";

export const metadata: Metadata = {
  title: "Start your filing",
  description:
    "Start your IRS Form 5472 and pro forma Form 1120 filing. Enter your email to begin — we'll save your progress and send a reminder if you don't finish.",
  alternates: {
    canonical: "/start",
    types: { "application/rss+xml": `${SITE_URL}/feed.xml` },
  },
  robots: { index: false, follow: false },
};

export default async function StartPage() {
  const user = await getCurrentUser();
  const locale = await getLocale();
  const messages = await getMessages();
  const clientMessages = Object.fromEntries(["common", "domain", "wizard"].map((key) => [key, messages[key]]));

  // Signed-in visitors land here both from the header "Start filing" CTA
  // (may already have filings) and from the January/March renewal reminder
  // emails (`src/lib/reminders.ts`, linking to /start?utm_campaign=...
  // -reminder) — those are returning customers who intend to file another
  // year, so the signed-in card must lead with starting a new filing, not
  // steer them away from it. "Go to my filings" and any draft-in-progress
  // are offered as secondary options alongside it.
  let filingCount = 0;
  let draftId: string | null = null;
  if (user) {
    const [count, recentFilings] = await Promise.all([
      prisma.filing.count({ where: { userId: user.id } }),
      prisma.filing.findMany({
        where: { userId: user.id },
        orderBy: { updatedAt: "desc" },
        take: 3,
        select: { id: true, llcName: true, status: true, taxYears: true, updatedAt: true },
      }),
    ]);
    filingCount = count;
    draftId = recentFilings.find((f) => f.status === "DRAFT")?.id ?? null;
  }

  return (
    <div className="max-w-md mx-auto px-6 py-20">
      {user ? (
        <div className="bg-white border border-slate-200 rounded-xl p-8">
          <p className="text-xs font-medium uppercase tracking-wide text-slate-400">
            Signed in as {user.email}
            {filingCount > 0 ? ` · ${filingCount} filing${filingCount === 1 ? "" : "s"} on file` : ""}
          </p>
          <p className="mt-3 text-sm text-slate-600">
            Start a filing for another tax year or another LLC, or check on the filings you already have.
          </p>
          <div className="mt-5 space-y-3">
            <Suspense fallback={<div className="h-11" aria-hidden />}>
              <NextIntlClientProvider locale={locale} messages={clientMessages}>
                <StartForm signedIn />
              </NextIntlClientProvider>
            </Suspense>
            <div className="flex flex-wrap items-center justify-center gap-x-4 gap-y-1 text-sm">
              <Link href="/dashboard" className="text-accent hover:underline">
                Go to my filings
              </Link>
              {draftId && (
                <>
                  <span className="text-slate-300" aria-hidden="true">
                    &middot;
                  </span>
                  <Link href={`/filings/${draftId}/edit`} className="text-accent hover:underline">
                    Continue your draft
                  </Link>
                </>
              )}
            </div>
          </div>
        </div>
      ) : (
        <>
          <div className="bg-white border border-slate-200 rounded-xl p-8">
            <h1 className="text-2xl font-semibold tracking-tight">Start your filing</h1>
            <p className="mt-2 text-sm text-slate-600">
              Answer a few questions about your LLC and its transactions. Your progress is saved, and you pay at the end.
              After payment, we prepare your forms for review by a tax accountant who holds an IRS PTIN.
              You check and sign before we fax them.
            </p>
            {/* Suspense boundary required by useSearchParams inside StartForm. */}
            <Suspense fallback={<div className="mt-6 h-[380px]" aria-hidden />}>
              <NextIntlClientProvider locale={locale} messages={clientMessages}>
                <div lang={locale} className="contents"><StartForm /></div>
              </NextIntlClientProvider>
            </Suspense>
            <p className="mt-6 text-xs text-slate-500 text-center">
              Already started a filing?{" "}
              <a className="text-accent hover:underline" href="/sign-in">
                Sign in
              </a>
              .
            </p>
          </div>
          <p className="mt-5 text-xs text-slate-500 text-center flex items-center justify-center gap-1.5">
            <svg className="h-3.5 w-3.5 text-emerald-500 flex-none" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2.5}>
              <path strokeLinecap="round" strokeLinejoin="round" d="M9 12l2 2 4-4m6 2a9 9 0 11-18 0 9 9 0 0118 0z" />
            </svg>
            Every order is reviewed by a tax accountant who holds an IRS Preparer Tax Identification Number (PTIN) before submission to the IRS.
          </p>
        </>
      )}
    </div>
  );
}
