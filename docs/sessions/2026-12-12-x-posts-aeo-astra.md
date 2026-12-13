# 2026-12-12 — X-posts AEO batch ship + Astra 6.3 SEO plan

## Ownership
| Checkout / branch | Owns |
|---|---|
| `~/Developer/f5472-wt/moz-1104-fix` · `seo/taxley-links` (rebased onto origin/main 3c020ac) | `src/app/md/[...path]/route.ts`, `next.config.mjs` (md rewrites + file tracing), `src/lib/llms.ts` (`getPageMarkdown`), `src/lib/seo.ts` (`hasMarkdown` alternates), translation.tsx md-alternate strip, data-retention/security alternates, 5 page answer blocks, 12 blog internal links, admin post + blog-release `revalidatePath('/md/blog/…')`, `docs/seo/aeo/*`, `docs/plans/PLAN-x-posts-aeo-20261130.md`, `docs/plans/PLAN-astra-seo-20261212.md` |
| `~/Developer/f5472-wt/x-aeo-md`, `x-aeo-d` | Spent lane worktrees (work cherry-picked into the branch). Safe to remove. |

## What shipped (c13236d..aeeaed1 + this log)
- `.md` copies of 231 pages (8 core, 12 services, published blog posts): `text/markdown`, `X-Robots-Tag: noindex`, 404 for unknown/draft/future, path segments `^[a-z0-9-]+$`. `<link rel="alternate" type="text/markdown">` on those pages only.
- Query-matched answer blocks on /irs-yearly-average-exchange-rates (year + CAD rates derived from `exchange-rates/data.ts`), /blog/form-5472-reportable-transactions-examples, /irs-form-5472 (lead 40–60 words), /blog/form-5472-vs-form-5471, /compare/form-5472-filing-services (add-only tradeoff block, no "CPA").
- Titles/meta of exchange-rates and 5471-vs-5472 deliberately KEPT as on main (ranking pages).
- Retention fact fix in protected-pages/corrections; AEO scorecard template + F01–F03 fact checks; review queue; off-site queue; Bing AI + GSC snapshots (2026-12-07).
- Evidence: tsc 0; related vitest 943/943 + markdown/admin/cron suites green; `next build` OK, md route trace includes all 220 `content/blog` files. Reviews: Opus SHIP; Codex FIX → 3 fixes applied (md cache purge, release purge, 5471 wording), remaining items judged pre-existing (below).

## Contracts for future editors
- Any code that `revalidatePath('/blog/<slug>')` must also revalidate `/md/blog/<slug>`.
- `hasMarkdown` in seo.ts and the md route must list the same paths; adding a page to one means adding to the other + markdown-pages.test.ts.
- Do not add `.map` over `buildI18nRedirects()` (breaks i18n-switch.test).
- Exchange-rate answer text must read from data.ts, never hardcode rates/years.

## Open
**Owner-gated:** approve `docs/plans/PLAN-astra-seo-20261212.md` (section 6 decisions); GSC request-indexing for changed URLs (≤10/day); ElevenLabs reconnect + voice/credit OK for videos; Trustpilot/listicle outreach; make GitHub repo private.
**Follow-ups:** (a) "wizard"/"CPA" phrases pre-existing in `src/lib/llms.ts` copy (pricing, data-retention, faq, accountants) — also in /llms-full.txt; copy cleanup pass. (b) `getPost` DB-outage fallback can serve a repo copy of a drafted post (HTML and md alike). (c) `/:path*.md` afterFiles rewrite also catches `/api/**.md` (harmless today). (d) /irs-form-5472 unconditional "file annually" line vs reportable-transaction rule — Astra plan task 6. (e) IRS Form 5472 + instructions revised 12/2026 — update revision references (Astra plan task 6). (f) sitemap lastmod vs visible dates mismatch on /pricing, /compare/form-5472-filing-services, /data-retention. (g) post-deploy curl: `/pricing.md` 200, `/md/pricing` 404, `/index.md` 200, a blog `.md` 200.

## Lane notes
- "Astra 6.3" = Codex model `gpt-6.3-astra` (`codex exec -m gpt-6.3-astra`); works on this machine.
- Codex workspace-write cannot commit inside worktrees; commit yourself.
- vitest paths with `[slug]` must be passed as a name filter (`npx vitest run admin/posts`), not a literal path.
