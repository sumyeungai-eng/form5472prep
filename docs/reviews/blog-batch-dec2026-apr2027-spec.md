# Batch addendum — December 2026 to April 2027 (10 posts, fortnightly)

Read `docs/reviews/blog-batch-nov-2026-spec.md` FIRST — it is the base contract
(frontmatter key order, the seoTitle guard, price tokens, fixed wording, structure).
This file adds what that one does not cover. Where they differ, this file wins.

## 1. publishAt is assigned, not scheduled

Each post's brief gives an exact `publishAt`. Write it verbatim. **Do not write
`publishAt: auto`** and do not run `npm run blog:schedule` — the scheduler only does
daily slots and would collapse the fortnightly spacing. The offsets are already correct
for Europe/London (`+00:00` through 23 March 2027, `+01:00` from 6 April 2027, because
BST begins 28 March 2027). Do not recompute them.

## 2. Never hand-write schema or metadata

`src/app/(marketing)/blog/[slug]/page.tsx` already emits `BlogPosting` + `FAQPage` +
`HowTo` in one `@graph`, builds OG and Twitter tags from frontmatter, and renders
"Last updated" from `updated:`. Writing your own JSON-LD, OG tags, meta tags or a
"Last updated" line duplicates it. Don't.

## 3. Earning the HowTo schema (mechanical and exact)

`extractHowTo` in `src/lib/blog.ts` emits HowTo schema only when an `##` H2 whose text
**begins with the word "How"** is followed by **at least two numbered list items**
(`1.`, `2.`, …) before the next H2. No other shape works. Include one genuine numbered
process in exactly that shape.

## 4. GEO/AEO requirements beyond the base spec

- `description` **155 characters or fewer** (tighter than the repo's 160 guard).
- **At least one self-contained statistic**, all five parts inline: number, population,
  action, timeframe, named source with its revision or date. A bare figure is not
  liftable.
- **One proprietary asset** no competitor has — a decision table, a worked calculation,
  or a framework. For a hub post the routing table *is* that asset.
- Key facts as clean subject-verb-object sentences so they map into a knowledge graph.
- Primary query in the H1, the slug (already fixed) and the first 100 words.
- Current year in exactly one heading where it reads naturally.
- Answer the **fan-out sub-queries** an engine decomposes the question into — each from a
  single self-contained section, no cross-section pronouns.

## 5. Internal links: verify every slug

`blogSlugFromHref` renders a link to a non-existent or unpublished slug as plain text,
so a wrong slug silently becomes dead prose. **Run `ls content/blog/ | grep <slug>` for
every `/blog/...` link you write.** This matters most for the hub posts, which link many
spokes at once: a hub whose links are half-dead is worse than no hub.

Watch for spelling variants that already exist in both forms — `w8ben` vs `w-8ben`,
`1120x` vs `1120-x`. Check before you link, and before you claim a topic is uncovered.

## 6. Anti-duplication

There are ~210 posts. This site has twice shipped near-duplicate URLs that compete with
each other. Before writing, `ls content/blog/` and grep for your topic's terms. If your
assigned angle turns out to be already covered, **stop and say so in your report rather
than writing a near-duplicate** — an honest "this is taken" is worth more than a second
page on the same query.
