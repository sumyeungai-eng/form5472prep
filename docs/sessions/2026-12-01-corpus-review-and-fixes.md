# 2026-12-01 — Corpus-wide review of all 220 posts, and the fixes

## Ownership

| Checkout / branch | Files |
|---|---|
| `~/Developer/f5472-wt/blog-nov` on `blog-audit` | ~45 `content/blog/*.md`, 3 renamed posts + their `public/blog/*.webp`, `scripts/render-blog-artwork.mjs`, `src/lib/blog.ts`, `src/lib/blog-aeo-batch2.test.ts`, this log |

Three Codex lanes reviewed (read-only), three applied fixes, one Codex pass reviewed the
final diff. The orchestrator did the mechanical corpus scan, topic triage, adjudication,
the slug renames and the date-field pass.

## Method

220 posts is ~440,000 words — too much for any lane to read properly. So the orchestrator
ran a **deterministic scan first** (house-rule greps, temporal decay, frontmatter hygiene,
hub-to-spoke link mapping) and handed each Codex lane a **worklist with a question**,
not a corpus. That is the reusable part of this session.

## What was found and fixed

### Factually wrong (fixed)

1. `amazon-fba-foreign-sellers-form-5472` — "Once you receive a notice, the continuation
   penalty starts immediately". The instructions give **90 days**. Flagged independently
   by two lanes. Same post sourced two IRS-enforcement claims to a **competitor CPA
   firm's homepage** (EcomCPA); both removed and replaced with the instruction text.
2. `form-5472-filed-late-never-filed` — flat "FTA is not the right tool here" in the post
   unfiled readers land on first. Now carries the conditional PRN 711 / PRC 018 route with
   its conditions.
3. `form-5472-extension` — said 3× that a DE "cannot e-file Form 7004". Unsupported;
   replaced with the fax/mail-to-Ogden direction the Form 5472 instructions actually give.
4. `foreign-llc-year-end-checklist-2026` — "a W-8BEN signed in 2023 may already have
   expired"; it is valid through 31 December 2026.
5. `boi-reporting-foreign-owned-us-llc-2026` — one clause omitted non-US **company
   applicants** for foreign-formed entities.

### Temporal (fixed)

6. Five posts in the present tense about a passed deadline (`california`, `texas`,
   `how-to-fax`, `pro-forma-1120`, `currency-conversion`) — now past tense **and** carrying
   the current 15 April 2027 / 15 October 2027 dates.
7. `form-5472-deadline-2026` published tax year 2027 as due **Saturday 15 April 2028** and
   **Sunday 15 October 2028**, contradicting its own next-business-day rule. Replaced with
   a general-rule row; title and description refocused.
8. `form-5472-deadline-tomorrow-urgent-filing` retitled in place (**owner's call: keep the
   URL**, because repo Moz data shows it ranking ~15 for "form 5472 deadline").
9. Three titles lost a year the body did not earn (`form-5472-cost`,
   `foreign-owned-llc-filing-requirements-checklist`, `itin-required-form-5472`).

### Service boundary (fixed — owner decision)

10. Three incompatible statements existed across the penalty cluster. Owner chose the
    year-scoped version. Now everywhere: *"We prepare preventative filings for tax years
    that are not themselves covered by an IRS penalty notice. We do not offer a general
    notice-response, appeal or penalty-negotiation service. If an error in our own
    preparation causes a penalty, we handle the IRS response at no charge."*
    Professional referrals now name enrolled agent, CPA **and** attorney.

### Hygiene (fixed)

11. **19 posts** had `updated` earlier than their publish date, emitting `dateModified`
    before `datePublished`. All aligned to the publish date. Zero remain.
12. **Three slugs exceeded the 41-character limit** and were renamed before publication:
    `firpta-foreign-owned-llc-sells-us-property` → `firpta-foreign-owned-llc-property-sale`,
    `foreign-owned-llc-state-requirements-by-state` → `foreign-owned-llc-state-requirements`,
    `form-8833-treaty-disclosure-foreign-owned-llc` → `form-8833-treaty-disclosure-foreign-llc`.
    They publish Feb–Apr 2027, so nothing was indexed and **no redirects were needed**.

## Verified evidence

- Form 5472 instructions, verbatim: *"If you are a foreign-owned U.S. DE, you cannot file
  Form 5472 electronically."* — so the ~10 posts saying that are **correct and were left
  alone**. This is distinct from the Form 7004 claim, which was wrong. Do not conflate them.
- *"If the failure continues for more than 90 days after notification by the IRS, an
  additional penalty of $25,000 will apply…"*
- i7004 e-file exclusions list Forms 8612, 8613, 8725, 8831, 8876, 706-GS(D) — **not** 1120.
- IRM 20.1.9.5.5(3) PRN 711 / PRC 018 with the "$0 tax due" parenthetical.
- FinCEN BOI page: US-created entities exempt, permanent. The BOI post was **already
  correct** despite a stale `updated` date.
- `ftb.ca.gov` returns 200 (a reviewer's 403 was transient) and states the $800 annual tax.
- **614 tests pass across all 15 blog/SEO test files.** `tsc` clean.

## Still open

### Owner-gated

1. `form-5472-penalty-notice-what-to-do:136` keeps the own-error warranty ("If an error in
   our own preparation ever causes a penalty, we handle the IRS response at no charge").
   It is now consistent with the agreed boundary, but it is a commercial promise worth a
   deliberate decision.
2. The four car posts (`business-car-mileage-vs-actual-2026`,
   `electric-company-car-llc-tax-2026`, `foreign-owned-llc-company-car-deduction`,
   `uk-company-car-vat-buy-lease-electric`) still do not serve a Form 5472 buyer.
3. **15 posts have no `updated` field**, including all ten digital-nomad city posts. The
   honest fix is reviewing their residency rules first, not stamping a date on unreviewed
   content.

### Follow-ups

4. Neither this review nor the pre-publication reviews read every hub-linked spoke in full.
   13 of the 18 posts the scan flagged are linked from a hub.
5. `/start` and `/diirsp` landing pages and other non-blog copy were **not** checked for the
   same three-way service-boundary contradiction. Scope was `content/blog/` only.
6. `form-5472-no-ein-yet-what-to-do` and `form-5472-ein-pending-deadline` target the same
   query and should be merged or differentiated.

## Lane notes

- **"Targeted tests only" nearly shipped a failure.** The 30 November batch was pushed with
  `blog-slug-length` failing, because the orchestrator ran 4 test files rather than all 15
  that read `content/blog/`. *Related* must mean every test that reads the files you touch.
  Run `ls src/lib/*.test.ts | grep -iE "blog|seo|aeo"` and run all of them.
- **A boundary rewrite stripped a compliance disclaimer.** `form-5472-penalty-appeal-after-denial`
  lost both "We are not a CPA firm and give no tax advice" and the PTIN wording — in the post
  about IRS penalty disputes. Restored by hand from git. When a lane rewrites for policy, diff
  for *removed* boilerplate, not just for the new wording.
- **A test can pin prose.** `blog-aeo-batch2.test.ts` requires exact strings in
  `is-form5472-prep-legit.md`, caps it at 900 words, and **forbids the word "CPA"** outside
  "not a CPA firm" — so the "name all three professions" rule cannot apply on that page.
  Check for a pinning test before rewriting any post.
- **Mechanical flags over-report.** Of the house-rule grep hits, most were false positives
  (the IRS asking for a signed SS-4 "within 24 hours"; a post correctly *disclaiming* filing
  in under 3 days; Apple's $99 developer fee). Two contradictions escalated from an earlier
  session did not reproduce at all. Verify before escalating.
- **Age is not decay.** The BOI post was flagged by the scan as stale and turned out to be
  the most accurate post in the set.
- Lanes disputed reviewer findings three times in the previous session and were right all
  three times. Brief them to push back.
