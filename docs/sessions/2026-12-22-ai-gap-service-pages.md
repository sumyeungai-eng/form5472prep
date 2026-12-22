# 2026-12-22: service pages answer the questions AI engines get asked

## Ownership
| Checkout / branch | Files |
|---|---|
| `~/Developer/f5472-wt/ai-gaps-1222`, branch `ai-gaps-1222` (base `9d7159ed`) | `src/lib/services-pages.ts`, `src/lib/services-pages.test.ts`, `content/blog/form-5472-cost.md`, the 8 posts below, this log. Released by the other session for date changes only: `src/app/(marketing)/__snapshots__/services.html`, `src/app/sitemap.test.ts` (dormant-page row) |

Another session owns `landing-pages.ts`, `llms.ts`, `faq.ts`, `provider-prices.ts`, `seo.ts`, the rest of `src/app`, `src/components`, `src/i18n`, `src/lib/pdf`, every other snapshot and the comparison posts. None were edited here.

## What changed
- All 12 `SERVICE_OPENINGS` rewritten: 40-60 words, two or three full sentences, each answering its own page's buyer question. The lead sentence each opening made redundant was removed from the intro. Every bold capsule is unchanged.
- Six question sections added, one per page: flagship, late, foreign-owned LLC, hire someone, accountants, bookkeepers. The other six pages already answered their question.
- Scope facts that left the openings (single-member LLCs filing a pro forma 1120, not a CPA firm, no advice, planning or representation, no subscription, turnarounds, past-year price) now sit in each page's scope and price sections.
- `form-5472-cost.md`: guide link re-pointed to the service page; the fee FAQ no longer says the pro forma 1120 is attached to Form 5472.
- One link sentence each in: `how-to-fill-out-form-5472`, `form-5472-extension`, `form-5472-pro-forma-1120-signature`, `registered-agent-foreign-owned-llc`, `first-year-form-5472-new-llc`, `does-foreign-owned-llc-pay-us-tax`, `form-5472-records-to-gather-before-filing`, `form-5472-digital-nomad-us-llc`.

- Codex review (verdict FIX, 14 findings) applied:
  - Filing is described as needed only for a year with a reportable transaction with the owner or another related party, for a disregarded LLC.
  - A reasonable-cause statement is described as optional for the IRS; our service includes one for each missed year without an IRS penalty notice.
  - A PTIN is generally needed when paid to prepare all or substantially all of the return.
  - The fax receipt shows transmission only.
  - Openings are our own wording of those facts, not the review's text: the page's question is answered first, brand and price second.
- `lastModified` and `lastReviewed` are 2026-12-22 on all 12 pages.

## Evidence
- Codex: FIX (14 findings), FIX (1: white-label page, who checks and signs), then SHIP.
- Targeted tests green: service pages, routes, sitemap (390); markdown, links, snapshots, llms, faq (97); blog (370). `tsc` clean. Production build exit 0 before the last wording fix to one white-label paragraph.
- Why: Search Console, 28 days to 2026-12-20: "form 5472 filing service" had 322 impressions over seven of our pages and none for `/services/form-5472-filing-service`. Moz 2026-12-21 lists the buyer questions where no AI engine names us.

## Contracts for future editors
- Tests hold each opening to 40-60 words, one "Form5472 Prep" and no shared sentence, each added question section to 90 words, and every page to its scope facts.
- Word caps count the whole page. The six pages with an added question section have a cap 100 words higher (`buyerQuestionAllowance`).
- `EXPRESS_PROMISE` from `pricing.ts` appears exactly once per page, in the price section, and never in an opening. On the white-label page it reads "ready for your client to check and sign", because the partner's client checks and signs.
- Partner prices must sit next to their own tier ("$99 for Standard", "$149 for Express"); swapped tiers fail.
- The word "best" is allowed only in the flagship's question heading, never in an answer.
- Partner pages must label the opening price as a partner price. The per-year partner price and the retail link live in the price section.

## Open
- Hub copy: closed. Another session added the reportable-transaction condition in `26c1dac8`.
- Follow-up push the same day: "generally" added to the five remaining unconditional April 15 sentences (three in `landing-pages.ts`, plus the filing checker and deadline calculator intros). Sentences naming a specific year's date ("April 15, 2027") are exact and stay as they are.
- Follow-up: recheck Search Console and the Moz AI questions about three weeks after release.

## Lane notes
- Written by a Claude (Opus) builder from `ai-gaps-1222-SPEC.md`. Targeted tests only.
