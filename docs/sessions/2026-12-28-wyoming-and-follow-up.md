# 2026-12-28: Wyoming company state and follow-up response clarified

## Ownership
`~/Developer/f5472-wt/ranking-1226`, branch `copy/wyoming-followup`. Company details: `src/lib/seo.ts`, terms, privacy, About, press and `src/lib/llms.ts`. Dates: `src/app/sitemap.ts` and `src/app/sitemap.test.ts`. Update log: `docs/COWORK-UPDATES.md`.

Files changed for the follow-up wording, including its generated baselines and affected word-count checks:
- `content/blog/best-form-5472-filing-service-2027.md`
- `content/blog/form-5472-hong-kong-residents-us-llc.md`
- `content/blog/form-5472-irs-notice-numbers-decoder.md`
- `content/blog/form-5472-mexico-residents-us-llc.md`
- `content/blog/form-5472-penalty-and-late-filing-guide.md`
- `content/blog/form-5472-penalty-appeal-after-denial.md`
- `content/blog/form-5472-penalty-notice-what-to-do.md`
- `content/blog/form-5472-reasonable-cause-letter.md`
- `content/blog/is-form5472-prep-legit.md`
- `content/blog/llc-annual-report-late-fees-by-state.md`
- `content/blog/pay-form-5472-penalty-from-abroad.md`
- `content/blog/reinstate-dissolved-llc-catch-up-form-5472.md`
- `messages/de/wizard.json`
- `messages/en/wizard.json`
- `messages/es/wizard.json`
- `messages/fr/wizard.json`
- `messages/zh-Hans/wizard.json`
- `messages/zh-Hant/wizard.json`
- `src/app/(marketing)/__snapshots__/faq.html`
- `src/app/(marketing)/__snapshots__/home.html`
- `src/app/api/chat/route.ts`
- `src/components/wizard/ReasonableCauseStep.tsx`
- `src/i18n/marketing/de.json`
- `src/i18n/marketing/en.json`
- `src/i18n/marketing/zh-Hans.json`
- `src/lib/blog-aeo-batch2.test.ts`
- `src/lib/faq.ts`
- `src/lib/landing-pages.ts`
- `src/lib/llms.ts`
- `src/lib/services-pages.test.ts`

## What shipped
The reviewed copy states: "If an error in our own preparation causes a penalty, we write the follow-up response to the IRS at no charge, for you to sign and send." The customer signs and sends the response; Form5472 Prep does not represent the customer before the IRS. Matching German and Simplified Chinese marketing strings describe the same steps. Chat, service pages and llms output also receive the shared FAQ wording.

The terms, privacy policy, About key facts, press facts and llms company line describe Horizon Furness LLC as a Wyoming limited liability company, using `COMPANY_STATE`. The owner confirmed both facts on 28 December 2026. Terms, privacy, About, press and FAQ show that review date; affected landing pages, blog update dates and sitemap dates match.

Released to main after an independent read-only review.

## Contracts
Only our own preparation error triggers the free written follow-up. The customer signs and sends it. There is no promised penalty outcome. EIN third-party-designee authority, failed-transmission refunds, general notice-response exclusions and reviewer wording remain unchanged. The terms change only the company description. The footer and `organizationNode()` remain unchanged.

Blog changes are limited to that sentence and `updated: 2026-12-28`. The client-filing article had no matching promise and remains unchanged. Historical audits retain their original quotations. Two posts scheduled for later keep their own later dates.

## Open
Nothing open for these copy changes.

## Lane notes
Reviewed read-only before release. The English baseline update changed only home and FAQ HTML, solely for the requested follow-up sentence. The longer canonical sentence needs a narrow word-count allowance in the service FAQ and legitimacy-article checks. Verification results are recorded below.

- `npx tsc --noEmit`: passed.
- Targeted Vitest coverage: 41 test files, 1,122 tests passed across the final runs. Coverage includes English baselines, SEO, FAQ, llms, landing pages, service pages, sitemap, i18n, blogs, chat, About, press, legal pages, reasonable-cause guidance and the permissive bad-data checkout path. The full suite was not run.
- `npx vitest run "src/app/(marketing)/english-baseline.test.tsx" -u`: passed; exactly two HTML baselines changed. A subsequent comparison confirmed only the requested sentence substitutions.
- The initial word-count failures were resolved with narrow allowances for the longer required sentence. A new sitemap assertion for the intentionally excluded `pro-form-5472` route was removed; its exclusion is unchanged.
- The required repository-wide grep leaves only historical audit quotations and recommendations. There are no matching promises in `src`, `messages` or `content`.
- `git diff --check`: passed.
