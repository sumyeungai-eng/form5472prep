# 2026-11-30 — Ten posts, fortnightly to April 2027

## Ownership

| Checkout / branch | Files |
|---|---|
| `~/Developer/f5472-wt/blog-nov` on `blog-fortnightly` | the 10 new `content/blog/*.md`, their 10 `public/blog/*.webp`, new entries in `scripts/render-blog-artwork.mjs` and `src/lib/blog.ts`, `docs/reviews/blog-batch-dec2026-apr2027-spec.md`, this log |

Four Codex lanes wrote; two fresh Opus reviewers reviewed; the orchestrator owned
topic selection, the shared maps, artwork, dates, adjudication and the commit.
`gpt-5.5` is rejected on this ChatGPT-account Codex CLI — every lane ran the default
`gpt-6.1-sol` at high reasoning effort.

## Why these topics

The blog had gone quiet since 18 November and the rate had fallen from 83 posts in
September to 12 in November. A gap sweep over all 210 existing posts found the decisive
fact: **the site has no hub layer at all** — 38 country posts unindexed, 18 platform
posts unlinked, 16 penalty posts competing on overlapping queries. Four of the ten are
therefore hubs, which consolidate internal link equity and give answer engines a
table-led page to extract. The other six are verified-open query families. The easy
wins (more country and platform clones) were deliberately skipped: that template
extension is what produced this site's duplicate URLs twice before.

| Date (09:00 London) | Slug |
|---|---|
| 2026-12-01 | `form-5472-by-country-of-residence` (hub) |
| 2026-12-15 | `form-5472-penalty-and-late-filing-guide` (hub) |
| 2026-12-29 | `pay-form-5472-penalty-from-abroad` |
| 2027-01-12 | `form-5472-for-online-sellers-and-creators` (hub) |
| 2027-01-26 | `new-york-llc-foreign-owner-tax-filing` |
| 2027-02-09 | `foreign-owned-llc-state-requirements-by-state` (hub) |
| 2027-02-23 | `form-5472-penalty-appeal-after-denial` |
| 2027-03-09 | `owner-died-who-files-form-5472` |
| 2027-03-23 | `firpta-foreign-owned-llc-sells-us-property` |
| 2027-04-06 | `form-8833-treaty-disclosure-foreign-owned-llc` |

## Contracts a future editor must respect

- **`publishAt` was assigned by hand, not scheduled.** `npm run blog:schedule` only does
  *daily* slots and would collapse the fortnightly spacing. Do not run it against this
  batch. The 6 April 2027 slot is `+01:00` — BST begins 28 March 2027; every earlier
  slot is `+00:00`.
- **`date` and `updated` must equal the publish date, never the writing date.** The
  30 October batch shipped with `updated` months *before* `publishAt`, which emits
  `dateModified` earlier than `datePublished`. 19 older posts still carry that defect
  (see open items). The spec now says publication-time, not writing-time, and the same
  applies to the year named in a heading.
- **`extractHowTo` (`src/lib/blog.ts`) fires only when an H2 begins with the word "How"
  and is followed by ≥2 numbered list items.** No other shape emits HowTo schema.
- **Never hand-write JSON-LD, OG tags or a "Last updated" line** — the post page already
  emits `BlogPosting` + `FAQPage` + `HowTo` in one `@graph` and renders the date from
  `updated:`.
- Service boundary, now stated verbatim in four posts: *"We prepare preventative late
  filings for tax years that are not themselves the subject of an IRS penalty notice; we
  never respond to a notice."* See the owner-gated item below — this is looser than the
  standing policy.
- Say "an enrolled agent, CPA or attorney". One post said "a tax attorney or enrolled
  agent" eleven times, which excludes CPAs, who hold identical Circular 230 practice
  rights.

## Verified evidence (orchestrator, against primary sources)

- Form 1120 instructions: "a corporation must file its income tax return by the 15th day
  of the 4th month after the end of its tax year"; Form 7004 instructions: automatic
  extension "generally 6 months". Checked **before** propagating the deadline sentence to
  five posts.
- IRS treaty A-to-Z: 8 rows spot-checked against the hub's table, all matched. Hungary is
  listed but carries "CAUTION Treaty Terminated", and the cell says exactly that.
- `ftb.ca.gov` returns **200**, not the 403 a reviewer reported, and states the $800
  annual tax verbatim.
- Form 8288 instructions: "(for example, Form 1040-NR or 1120-F)" **does** appear in the
  §1445 section — a reviewer finding was wrong here and the lane's refusal was right.
- 26 CFR 1.1445-3: **(f)** is "Amendments to application"; **(g)** is "Early refund of
  overwithheld amounts". The lane corrected the reviewer's citation.
- Publication 556: all three quoted sentences verbatim, including the section headed
  "District Court and Court of Federal Claims".
- Guards: 509 passed. `tsc` clean. House lint clean. Answer blocks 48–54 words,
  descriptions ≤149, HowTo fires on all ten, no FAQ over 50 words.

## Still open

### Owner-gated

1. **The service-boundary sentence is looser than the standing policy.** As written it
   permits preparing tax year 2024 for someone holding a notice about 2023. The standing
   policy is preventative *before any notice*. Both versions say we never respond to a
   notice. One sentence across four posts if the stricter reading is wanted.
2. **19 existing posts have `updated` earlier than their publish date**, emitting
   `dateModified` before `datePublished`. Nine came from the 30 October batch. Mechanical
   to fix.
3. **15 posts have no `updated` field** — the ten digital-nomad city posts, four car
   posts, and `is-form5472-prep-legit`. For the nomad posts the honest fix is reviewing
   the residency rules first; stamping a date on unreviewed content claims a freshness
   that isn't there.
4. **Four car posts** (`business-car-mileage-vs-actual-2026`, `electric-company-car-llc-tax-2026`,
   `foreign-owned-llc-company-car-deduction`, `uk-company-car-vat-buy-lease-electric`)
   don't serve a Form 5472 buyer, carry year-stamped titles and have no `updated`.

### Follow-ups

5. **Neither reviewer read the linked spoke posts.** The four hubs route to ~70 existing
   posts; if a spoke states a rule differently, the hub now launders it. A consistency
   pass across hub-and-spoke claims is the obvious next job.
6. `form-5472-penalty-notice-what-to-do:136` says "If an error in our own preparation ever
   causes a penalty, we handle the IRS response at no charge." That is a warranty on our
   own errors, not a general offer — but it sits oddly beside the new boundary sentence.
   **Earlier in this session I reported this more broadly than the text supports; two
   other flagged problems in existing posts (a UK "must file every year" claim and DIIRSP
   framed as a programme) did not reproduce at all.** Verify before acting on any of it.
7. `form-5472-deadline-2026` is linked from a hub going live in 2027; the slug has
   outgrown its content.

## Lane notes

- **Lanes beat the reviewer three times out of three disputes** (the §1445 example text,
  the (f)/(g) citation, the FTB 403). Briefing lanes to "push back with reasoning rather
  than comply" produced better output than treating review as authoritative. Keep doing it.
- **Every lane passed its own guards while shipping a defect.** Across the batch: a
  National Taxpayer Advocate "74%" that is actually a taxpayer-sentiment figure about
  enforcement resources, a cannabis-licensing slide deck cited for an LLC publication
  cost, pipeline language ("the supplied instructions") in reader-facing prose, a 36-row
  table whose fourth column said "See the country guide" in every row, and eleven
  instances of advice that excluded CPAs. **The vitest guards check structure, not truth.**
- **The orchestrator's own verification script produced the same false positive twice** —
  counting each post's closing CTA as part of the final FAQ answer, because the last FAQ
  has no following `###`. Fixed properly: an answer is the first paragraph after the
  heading. Check the checker before believing it.
- **An orchestrator fix introduced a defect**: replacing a weakly-sourced New York cost
  range with "New York County is at the expensive end" swapped a bad citation for an
  unsourced claim. The reviewer caught it.
- Two Codex processes briefly ran against the same three files in one lane. Verify
  surviving edits **by content**, not by report.
- The shell here is **zsh**, which does not word-split unquoted parameter expansions —
  `cmd $FILES` passes one argument. Inline the command substitution instead.
