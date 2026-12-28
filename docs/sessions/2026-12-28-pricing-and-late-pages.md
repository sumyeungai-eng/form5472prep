# 2026-12-28: pricing and late Form 5472 pages

## Ownership
`~/Developer/f5472-wt/ranking-1226`, branch `copy/pricing-late-pages`. Released to main after an independent review.

| Files | Change |
|---|---|
| `src/components/marketing/pages/PricingPage.tsx` | Both tier prices in metadata; compact one/two/three-year Standard/Express table replaces two-year example; review date. |
| `src/i18n/marketing/en.json` | Pricing cost/price title, description, H1 and opening; no IRS filing fee; refund correction. |
| `src/i18n/marketing/de.json`, `src/i18n/marketing/zh-Hans.json` | Matching pricing metadata placeholders; repeated refund cutoff corrected. Translations remain disabled. |
| `src/lib/services-pages.ts` | Only late-service entry and its opening override: lead with prices and notice-year exclusion, missed-Form-5472 question, description and dates. Title/H1/URL preserved. |
| `src/lib/faq.ts` | Refund-policy entry and review date: Terms section 6 wording, transmission-failure refund preserved, source reference corrected. |
| `content/blog/form-5472-cost.md` | Opening pricing link now says “Form 5472 filing prices”; answers/title/URL preserved. |
| `content/blog/form-5472-filed-late-never-filed.md` | Existing late-service link moved near top; old occurrence removed. |
| `content/blog/form-5472-dormant-llc-no-income.md`, `content/blog/stripe-atlas-doola-firstbase-form-5472.md` | One contextual late-service link each, with notice-year exclusions and varied anchors. |
| `src/app/sitemap.ts`, `src/app/sitemap.test.ts` | Pricing/FAQ modified dates and expected FAQ date. Service/hub and blog dates follow their existing source fields. |
| `src/app/(marketing)/__snapshots__/pricing.html`, `pricing.json`, `faq.html` | Affected HTML/metadata baselines refreshed. |
| `src/app/(marketing)/__snapshots__/home.html`, `services.html`, `penalty.html`, `chrome.html` | Company-name baselines updated because the previous company-name release missed them; services also includes this change’s review dates. |
| `docs/COWORK-UPDATES.md`, this handoff | Release status, contracts, refund inventory and verification. |

## What shipped
Released to main after an independent review. Owner-supplied Search Console figures guided page ownership; no live ranking change has been measured.

Pricing totals derive from `totalPriceCents()` in pricing.ts: Standard one/two/three years $149/$248/$347; Express $199/$298/$397. The optional late-page table was omitted because `ServiceRichText`/`parseLandingBody` support paragraphs and lists only. Renderer work is outside scope.

Final `/pricing` copy (title includes root template suffix; 50 characters):

- Title: Form 5472 Filing Cost: $149 / $199 · Form5472 Prep
- H1 (line break shown as a space): Form 5472 filing cost: $149 or $199, nothing hidden.
- Description: Form 5472 filing cost: $149 Standard or $199 Express for one tax year. Preparation, accountant review and IRS fax included. No IRS filing fee.
- Opening: The price includes Form 5472 + pro forma Form 1120 preparation, review and IRS fax delivery for foreign-owned US LLCs. Ready to check and sign in 5-7 business days on Standard, or under 3 days on Express. The IRS charges no filing fee for Form 5472.

Final `/services/late-form-5472-filing-service` copy:

- Title: Late Form 5472 Filing Service for Past Years | Form5472 Prep
- H1: Late Form 5472 Filing Service for Missed Years
- Description: Late Form 5472 filing service from $149. Missed Form 5472? We prepare, review and fax the returns for past years that have no IRS penalty notice.
- Opening (first paragraph): Our late Form 5472 filing service is for owners who missed Form 5472 in past years. File every missed year with a reportable transaction; Form5472 Prep prepares, reviews and faxes the returns for $149 on Standard or $199 on Express, plus $99 per extra past year. We cannot take a year already covered by an IRS penalty notice.

The existing following package explanation and penalty-limit paragraph remain. “What should I do if I missed Form 5472?” replaces the route-selection heading.

## Contracts
- `/pricing` owns the commercial cost/price answer; the cost blog keeps its educational answers and points to pricing.
- Late service retains protected keyword/title/H1. No promised penalty result; notice-covered years excluded in first paragraph. Existing DIIRSP eligibility limits and receipt/acceptance distinction remain.
- Prices and turnarounds derive from pricing.ts. No checkout, signing, authentication, terms or dependency edits.
- Refund answer starts with the owner's three sentences matching Terms section 6, followed by: “We also give a full refund if we cannot transmit your filing to the IRS after three attempts.” This older FAQ benefit is absent from Terms section 6 and was deliberately retained. Terms unchanged.

Refund search inventory (`git grep -i refund`, plus translated refund wording):

- Wrong PDF-generation cutoff: `src/lib/faq.ts` refund-policy; matching `faq.items.refund-policy.a` in all three marketing catalogs; rendered `__snapshots__/faq.html`. All corrected.
- Existing transmission-failure benefit: `src/lib/faq.ts` guarantee answer; marketing catalogs' `home.s014` and `faq.items.guarantee.a`; homepage money-back badge; `src/app/api/chat/route.ts:231`; `src/lib/landing-pages.ts:2796` (brand FAQ landing page); rendered home/FAQ snapshots. Transmission-failure benefits preserved; the landing-page cancellation sentence now refers to the terms refund policy.
- Correct policy: `src/app/(marketing)/terms/page.tsx:71` (section 6), also its service-scope cancellation language; `content/blog/is-form5472-prep-legit.md:40`. Unchanged.
- Other matches concern tax refunds, customer transactions, billing/contact labels, payment reconciliation/admin alerts, or historical research/audit records. These do not repeat the wrong customer refund cutoff and were left alone. Historical audit notes already record the mismatch between the transmission-failure promise and Terms; this task preserves the benefit without rewriting Terms.

## Open
Owner decisions: none needed. No Search Console recheck performed. Actual visual viewport fit was not browser-verified; notice-year exclusion is in the first lead paragraph. Optional late-service table needs renderer work if desired later.

The baseline snapshots for home, services, penalty and shared chrome were updated here because the previous company-name release missed them. Snapshot differences were checked against HEAD.

## Lane notes
- Read CLAUDE.md, COWORK-UPDATES, company-name session and nearby copy-contract tests.
- `npx tsc --noEmit`: exit 0, no output.
- `npx vitest run "src/app/(marketing)/english-baseline.test.tsx" -u`: six tests passed; six snapshots updated.
- Targeted verification: 26 files, 909 tests passed, covering English baseline, services-pages, FAQ, llms, landing-pages, sitemap, i18n and blog content.
- Pricing, service-link and service-rendering checks: four files, 48 tests passed. Total targeted verification: 30 files, 957 tests passed.
- Compared all English baseline differences against HEAD: home and penalty contain only organization legalName additions; shared chrome contains only the company-name footer change; services contains legalName and this change’s review dates; pricing and FAQ contain the scoped copy, metadata, table and review-date changes.
- `git diff --check`: exit 0, no output.
