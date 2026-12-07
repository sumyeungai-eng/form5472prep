# AEO review queue

Baseline assembled 2026-12-07. The last substantive change column uses the latest commit date for the listed source file (`git log -1 --format=%cs -- <file>`). Service detail pages share a content file and therefore share its commit date. Next due is that date plus the cycle in calendar days. Prioritize overdue rows at the next review.

The 15 blog rows include every post cited in [Protected pages](protected-pages.md). The remaining slots go to published, repository-backed posts with the most distinct referring source files under `src/`, `content/` and `public/`. The count uses explicit internal Markdown links and literal link targets, excluding self-links, tests, snapshots, drafts and scheduled posts. Ties are sorted by slug. The 14-day cycle applies to home, pricing, comparison routes and first-party pages cited or protected in that document.

| URL | Source file | Last substantive change | Cycle | Next due | Owner note |
|---|---|---|---|---|---|
| / | `src/components/marketing/pages/HomePage.tsx` | 2026-11-23 | 14 days | 2026-12-07 | Protected. Check filing summary and current tier wording. |
| /pricing | `src/components/marketing/pages/PricingPage.tsx` | 2026-11-23 | 14 days | 2026-12-07 | Protected. Check tier prices, turnaround and review date. |
| /faq | `src/components/marketing/pages/FaqPage.tsx` | 2026-11-23 | 30 days | 2026-12-23 | Check answers against product and policy sources. |
| /compare | `src/app/(marketing)/compare/page.tsx` | 2026-11-02 | 14 days | 2026-11-16 | Recheck comparison facts against their sources. |
| /compare/form-5472-filing-services | `src/app/(marketing)/compare/form-5472-filing-services/page.tsx` | 2026-11-16 | 14 days | 2026-11-30 | Protected. Recheck comparison facts against their sources. |
| /data-retention | `src/app/(marketing)/data-retention/page.tsx` | 2026-11-24 | 14 days | 2026-12-08 | Protected. Check the signed-document retention sentence and early deletion wording. |
| /security | `src/app/(marketing)/security/page.tsx` | 2026-11-24 | 14 days | 2026-12-08 | Protected. Review security controls and breach notification wording. |
| /about | `src/app/(marketing)/about/content.ts` | 2026-11-24 | 14 days | 2026-12-08 | Protected. Confirm reviewer and business details. |
| /terms | `src/app/(marketing)/terms/page.tsx` | 2026-11-24 | 14 days | 2026-12-08 | Protected. Confirm the terms cited in AI answers. |
| /partners | `src/app/(marketing)/partners/page.tsx` | 2026-11-30 | 14 days | 2026-12-14 | Protected. Check partner onboarding and service scope. |
| /form-5472-reasonable-cause-statement | `src/lib/landing-pages.ts` | 2026-11-24 | 14 days | 2026-12-08 | Protected. Check the cited reasonable-cause guidance. |
| /services | `src/app/(marketing)/services/page.tsx` | 2026-11-23 | 30 days | 2026-12-23 | Check the directory and service links. |
| /services/final-form-5472-for-dissolved-llc | `src/lib/services-pages.ts` | 2026-11-30 | 14 days | 2026-12-14 | Protected. Review the service scope, timing and links. |
| /services/foreign-owned-llc-tax-filing-service | `src/lib/services-pages.ts` | 2026-11-30 | 30 days | 2026-12-30 | Review the service scope, timing and links. |
| /services/form-5472-fax-filing-service | `src/lib/services-pages.ts` | 2026-11-30 | 14 days | 2026-12-14 | Protected. Review the service scope, timing and links. |
| /services/form-5472-filing-for-dormant-llc | `src/lib/services-pages.ts` | 2026-11-30 | 30 days | 2026-12-30 | Review the service scope, timing and links. |
| /services/form-5472-filing-service | `src/lib/services-pages.ts` | 2026-11-30 | 14 days | 2026-12-14 | Protected. Review the service scope, timing and links. |
| /services/form-5472-for-accountants | `src/lib/services-pages.ts` | 2026-11-30 | 30 days | 2026-12-30 | Review the service scope, timing and links. |
| /services/form-5472-for-bookkeepers | `src/lib/services-pages.ts` | 2026-11-30 | 30 days | 2026-12-30 | Review the service scope, timing and links. |
| /services/form-5472-preparer | `src/lib/services-pages.ts` | 2026-11-30 | 30 days | 2026-12-30 | Review the service scope, timing and links. |
| /services/hire-someone-to-file-form-5472 | `src/lib/services-pages.ts` | 2026-11-30 | 30 days | 2026-12-30 | Review the service scope, timing and links. |
| /services/late-form-5472-filing-service | `src/lib/services-pages.ts` | 2026-11-30 | 30 days | 2026-12-30 | Review the service scope, timing and links. |
| /services/pro-forma-1120-filing-service | `src/lib/services-pages.ts` | 2026-11-30 | 30 days | 2026-12-30 | Review the service scope, timing and links. |
| /services/white-label-form-5472-filing | `src/lib/services-pages.ts` | 2026-11-30 | 14 days | 2026-12-14 | Protected. Review the service scope, timing and links. |
| /blog/form-5472-pro-forma-1120-signature | `content/blog/form-5472-pro-forma-1120-signature.md` | 2026-11-24 | 14 days | 2026-12-08 | Protected. 5 linking source files. |
| /blog/form-5472-filing-service-comparison | `content/blog/form-5472-filing-service-comparison.md` | 2026-11-04 | 14 days | 2026-11-18 | Protected. 4 linking source files. |
| /blog/form-5472-partner-program-how-it-works | `content/blog/form-5472-partner-program-how-it-works.md` | 2026-11-04 | 14 days | 2026-11-18 | Protected. 4 linking source files. |
| /blog/form-5472-in-house-vs-outsourced-firm | `content/blog/form-5472-in-house-vs-outsourced-firm.md` | 2026-11-24 | 14 days | 2026-12-08 | Protected. 1 linking source file. |
| /blog/form-5472-filed-late-never-filed | `content/blog/form-5472-filed-late-never-filed.md` | 2026-12-01 | 30 days | 2026-12-31 | 41 linking source files. |
| /blog/form-5472-digital-nomad-us-llc | `content/blog/form-5472-digital-nomad-us-llc.md` | 2026-11-02 | 30 days | 2026-12-02 | 35 linking source files. |
| /blog/form-5472-reportable-transactions-examples | `content/blog/form-5472-reportable-transactions-examples.md` | 2026-11-02 | 30 days | 2026-12-02 | 34 linking source files. |
| /blog/form-5472-deadline-2026 | `content/blog/form-5472-deadline-2026.md` | 2026-12-01 | 30 days | 2026-12-31 | 31 linking source files. |
| /blog/form-5472-recordkeeping-checklist | `content/blog/form-5472-recordkeeping-checklist.md` | 2026-11-04 | 30 days | 2026-12-04 | 24 linking source files. |
| /blog/form-5472-ftin-reference-id-foreign-address | `content/blog/form-5472-ftin-reference-id-foreign-address.md` | 2026-11-23 | 30 days | 2026-12-23 | 23 linking source files. |
| /blog/does-foreign-owned-llc-pay-us-tax | `content/blog/does-foreign-owned-llc-pay-us-tax.md` | 2026-11-02 | 30 days | 2026-12-02 | 21 linking source files. |
| /blog/foreign-owned-llc-filing-requirements-checklist | `content/blog/foreign-owned-llc-filing-requirements-checklist.md` | 2026-12-01 | 30 days | 2026-12-31 | 21 linking source files. |
| /blog/itin-required-form-5472 | `content/blog/itin-required-form-5472.md` | 2026-12-01 | 30 days | 2026-12-31 | 20 linking source files. |
| /blog/form-5472-currency-conversion-exchange-rates | `content/blog/form-5472-currency-conversion-exchange-rates.md` | 2026-12-01 | 30 days | 2026-12-31 | 18 linking source files. |
| /blog/how-to-fill-out-form-5472 | `content/blog/how-to-fill-out-form-5472.md` | 2026-11-24 | 30 days | 2026-12-24 | 15 linking source files. |
