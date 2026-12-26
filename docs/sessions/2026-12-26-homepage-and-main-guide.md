# 2026-12-26: homepage as the filing-service page, /irs-form-5472 as the main guide

Owner approved the work on 26 December ("fix all"; Codex builds, Opus reviews). The full plan and data are kept outside this public repo, in the owner's local Claude folder.

## Ownership
| Checkout / branch | Files |
|---|---|
| `~/Developer/f5472-wt/ranking-1226`, `seo/ranking-1226` -> `main` | `HomePage.tsx`, `en.json`, `landing-pages.ts` (`/irs-form-5472`, one link in `/file-form-5472`), `services-pages.ts` (comments), `sitemap.ts` (home date), `what-is-form-5472.md`, 17 link-only blog edits, related tests and snapshots |

## What shipped
- Homepage title, H1, description, hero, one line under the button, and a 2026 pre-order notice shown while `isPreorderYear(2026)` is true (disappears when `LATEST_FORM_1120_YEAR` becomes 2026).
- `/irs-form-5472`: who-must-file table, quiet years, fictional ledger, Parts I-IX table, missed years versus an IRS notice, preparation choices, two more FAQs.
- Corrections: fax/mail rule limited to foreign-owned US disregarded entities; reasonable cause statement is optional; "When in doubt, file" removed.
- Links: 12 definition links and the homepage guide link now go to `/irs-form-5472`; 4 general "Form 5472 filing service" blog links go to `/`; the fax-number link goes to `/form-5472-fax-number`; `/file-form-5472` links to the hiring page.

## Contracts
- `/` owns "form 5472 filing service" and "form 5472 preparation service". `/services/form-5472-filing-service` keeps its title, cited answers and "1120 and 5472" scope. This replaces the 15 October assignment (dated note in `docs/seo/service-pages-audit-2026-10-15.md`).
- `/irs-form-5472` is the main guide. `/blog/what-is-form-5472` stays live. Do not redirect it before the review on 9 March 2027 and a separate owner decision.
- "Reviewed by a PTIN-holding tax accountant" on the homepage is a protected sentence.
- No title, redirect or structural changes from 1 February to 15 April 2027. Factual fixes are fine.
- Never add a reviewer's name or a "reviewed on" date until that person has agreed and read the page.

## Open
Owner decisions:
- Reviewer's consent to be named; correction emails (drafted, not sent); Trustpilot description.
- Four older passages were flagged, not changed: comparisons with CPAs in `landing-pages.ts`, the refund and IRS-notice answer in `en.json`, the "who is required" wording, and self-rating language in `best-form-5472-filing-service-2027.md`.

Follow-ups:
- `/compare/form-5472-filing-services` and `/services/hire-someone-to-file-form-5472` were not in Google on 26 December (last crawl 5-6 October, wrong canonical stored). Both pages serve 200, `index, follow` and a correct canonical. Recheck on 4 and 12 January.
- Paid orders by landing page before any new content spending. Eight-week review on 9 March 2027.
- `llms` text leaves out tables for this guide; the example's amounts are in the paragraph too.

## Lane notes
Codex built in two lanes with separate files. Opus reviewed: FIX FIRST; Codex applied the fixes in this commit. If a Codex run stops early, its report can be empty with no files changed: check the report and the diff, not only that the process ended.
