# 2026-11-24 → 2026-12-14: affiliated Snapfile budget line on /pricing

## Ownership
| Checkout / branch | Owns |
|---|---|
| `~/Developer/f5472-wt/snapfile-budget-option`, `feat/snapfile-budget-option` (rebased onto `origin/main` 1a98341, pushed to `main`) | `src/components/marketing/pages/PricingPage.tsx` (one `<p>` after the cost-guide/compare links), `pricing.s057` in `src/i18n/marketing/{en,de,zh-Hans}.json`, `SNAPFILE_FACTS` in `src/lib/faq.ts` plus its check date in the `snapfile` FAQ answers of the three catalogs, `src/app/(marketing)/__snapshots__/{pricing,faq}.html`, this note |

The main checkout `~/Documents/Codex/form5472` had other sessions' uncommitted
work (blog.ts, opengraph-image.tsx, images, docs/design, marketing schedules).
It was not touched.

## What changed
One line under the plan cards on `/pricing`:

> On a budget? Our affiliated service Snapfile prepares and faxes the same Form 5472 + pro forma 1120 package for $49 (no accountant review) at snapfile.tax.

- Link: `https://snapfile.tax/?utm_source=form5472prep&utm_medium=referral&utm_campaign=budget_option` (followed; same owner).
- The price comes from `SNAPFILE_FACTS.aiTier` in `src/lib/faq.ts`.
- **Price changed before release.** The line was written on 2026-11-24 at $79. On
  2026-12-14 Snapfile dropped to $49 (Snapfile commit `5891ffc`, its
  `docs/sessions/2026-12-14-price-49.md`). Before pushing, `SNAPFILE_FACTS` was set to
  `{ aiTier: "$49", extraYear: "$69", checkedOn: "14 December 2026" }`. live
  snapfile.tax/pricing showed $49 (24 hits, no $79) at about 14:15 HKT that day.
- That also corrects the existing "Is Form5472 Prep the same as Snapfile?" FAQ answer
  (/pricing, /faq, llms). Its check date is now 14 December 2026 in en/de/zh-Hans.
- Why: the ChatGPT baseline on 2026-11-23 cited form5472prep.com in 7 of 9 buyer-intent
  Form 5472 answers and never mentioned Snapfile. A mention on the cited site is the
  quickest way into those answers (Snapfile repo `docs/plans/2026-11-23-aeo-plan.md`).

## Verified (2026-12-14, after rebase onto 1a98341)
- `tsc --noEmit` 0 errors.
- `vitest run`: 6290 passed, 1 skipped. Only the frozen pricing and faq snapshots
  changed: $79→$49, "24 October"→"14 December", and the new `<p>`.
- `npm run build` passed, with a placeholder `SESSION_SECRET`. A fresh worktree has no
  env, and `.env.local` (production) was not copied.
- Prerendered `de/pricing.html` and `zh-hans/pricing.html` are entirely English in this
  build (`lang="en"`). That is how main now builds those routes, not this change. The
  de/zh strings for `s057` are in the catalogs.
- **Deployed:** pushed `1a98341..e7834f1` to `main`. Vercel production deployment
  `dpl_75QxC5NEgDS9hewuzV9W3zwQeFca` (sha e7834f1) is READY.
- **Live, 2026-12-14:** https://www.form5472prep.com/pricing shows the line with $49 and
  the UTM link. https://www.form5472prep.com/faq says "Snapfile sells a $49 filing … per
  snapfile.tax/pricing on 14 December 2026". The apex domain redirects to `www`, so
  checks with curl need `-L`.
- `CLAUDE.md` mentions "three production markers" in `REPO-STATE.md`, but that file
  doesn't define any. Verification used the deploy record and the pages above.

## Rules for future editors
- Always say "affiliated" (de "verbunden", zh "关联"). Never imply Snapfile includes
  accountant/PTIN review; the "(no accountant review)" wording must stay.
- When Snapfile's price changes, update `SNAPFILE_FACTS` and the check date in the three
  catalogs' `snapfile` FAQ answers (the date is a literal there, not a placeholder).
- `pricing.s057` must stay in all three catalogs (`marketing.test.ts` checks key parity).

## 2026-12-14 (later): comparison post and Snapfile wording refreshed
- Live snapfile.tax/pricing no longer says "AI system review" or "does not include a human
  tax professional". It now says "System-checked", "automatic completeness and format
  checks; no accountant reviews the package", "+$69 per year" and "File now with Snapfile
  for fast preparation with automatic completeness and format checks, or continue to
  Form5472Prep.com when you want a professional accountant to review the filing."
- `content/blog/form-5472-filing-service-comparison.md` was rewritten to match:
  - every Snapfile $79 is now $49, including the title, description, the closing
    "gap between $49 and $1,500" and `{{price.standard - 49}}`;
  - "AI review" became "automatic checks" / "system-checked";
  - the two stale quotes were replaced with the current page text;
  - the check-date line now gives Snapfile 14 December 2026 and form5472.online 24 October
    2026 (not re-checked);
  - `updated: 2026-12-14`.
- The `snapfile` FAQ answer (faq.ts plus en/de/zh catalogs) now says "automatic completeness
  and format checks and no accountant review" instead of "AI system review and no human tax
  professional".
- Checks: tsc 0; vitest 6290 passed (only the faq/pricing snapshot wording changed); build
  passed; the built post has no "$79" and no "AI system".
- Pushed `b4c21a7..d963342`. The change was live about 6 minutes later. The live post shows
  0 "$79" and 0 "AI system", "updated December 14, 2026" and "What does the extra $100
  buy". Live /faq: "Snapfile sells a $49 filing (+$69 …) with automatic completeness and
  format checks and no accountant review, per snapfile.tax/pricing on 14 December 2026".
- The live post is served from the markdown file. A DB row would override it (`readMerged`
  in `src/lib/blog.ts`), but the live "updated" date matched the file before this change.

## Still open
- **Follow-up:** re-run the ChatGPT buyer-intent baseline in a few weeks to see whether
  Snapfile starts being mentioned.
- `PRICING_LAST_REVIEWED` (2026-10-26) was left alone, since our own prices did not change.
