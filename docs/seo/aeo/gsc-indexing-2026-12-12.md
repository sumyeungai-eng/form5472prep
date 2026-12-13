# GSC indexing check — 2026-12-12 (Claude, Chrome, sc-domain:form5472prep.com)

## Requested indexing today (6 of ~10/day)
| URL | State before request |
|---|---|
| /irs-yearly-average-exchange-rates | Indexed |
| /blog/form-5472-reportable-transactions-examples | Indexed |
| /irs-form-5472 | Indexed |
| /blog/form-5472-vs-form-5471 | **Unknown to Google** (in sitemap, 200, self-canonical) |
| /compare/form-5472-filing-services | **Not indexed — Duplicate without user-selected canonical; Google-selected canonical https://www.747live.bet/** (last crawl 2026-10-07, user-declared canonical "None" at that crawl) |
| /services/hire-someone-to-file-form-5472 | **Same — Google canonical 747live.bet** (last crawl 2026-10-08) |

## Diagnosis
- Live HTML (incl. Googlebot UA) now has correct self-canonical + index,follow on both money pages.
- 747live.bet (betting site) returns 404 for our paths — not a mirror today. Most likely our Oct 6–8 crawl received a thin/empty response without canonical and Google clustered it with an unrelated site. Recrawl should clear it.
- "Duplicate without user-selected canonical" = 8 URLs: the 2 money pages + 6 blog pagination pages (/blog/page/2,5,6,9; /blog/topics/foreign-owned-llc/page/4,6). **Validate fix started 2026-12-12.**
- Page indexing totals: 288 indexed / 175 not (93 noindex, 10 robots, 8 dup-no-canonical, 4 redirect, 2 404, 32 crawled-not-indexed, 25 discovered-not-indexed, 1 Google-chose-different).

## Next
- Re-inspect both money pages on 2026-12-16; if still 747live canonical, check Vercel logs for Googlebot responses around Oct 6–8 and consider whether pagination pages should be noindex,follow.
- Also queued for indexing on later days: /pricing, /, /form-5472-instructions (after IRS-revision lane ships), /services/white-label-form-5472-filing, /blog/is-form5472-prep-legit.
