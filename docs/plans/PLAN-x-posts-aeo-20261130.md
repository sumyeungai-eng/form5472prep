# Plan: AEO improvements from two X posts (2026-11-30)

Status: **APPROVED 2026-12-07.** The owner said "do all, also shorten the time frame" and "yes do all youtube videos".

## Shortened timeline (replaces the weekly pacing below)
| When | What |
|---|---|
| Dec 7 (today) | A: Bing read done (already verified; 4.2K Copilot citations in 3 months; "form 5472" share 1.36%). B, C, E and G built by Codex. D: one batch of 5 pages + internal links, not 1 page a week. F: Reddit and listicle queue researched; 3 video scripts drafted. |
| Dec 8–9 | Two reviews, then deploy. Request indexing in GSC (≤10/day) and send IndexNow. Owner sends outreach. Voice the videos after the owner OKs the scripts and credit cost. |
| Dec 10–11 | Render the 3 videos and upload as Private. The owner says "public", then we embed them on the matching pages. |
| Dec 14 | Retest Q01–Q14 and F01–F03 across 5 engines, plus a Bing AI Performance snapshot. Revert any protected page that lost its citation. |
| From then on | One improvement batch every **week** (up to 3 pages, not 1). Review cycle: **14 days** for money and protected pages, **30 days** for the rest (was 30–90). |

Data: `docs/seo/aeo/bing-ai-2026-12-07.md`, `docs/seo/aeo/gsc-2026-12-07.md`.

Sources (read in full with Grok):
- @yaohongan2025 (29 Nov 2026): use Bing Webmaster Tools "AI Performance" weekly to see which page Copilot cites, and strengthen that page first. ChatGPT sometimes looks up Bing results.
- @ethanplusai (29 Nov 2026), quoted by the post above: a 30-point "organic + AI search" checklist.
- Gap matrix (Codex, read-only, with file:line evidence): kept in the session scratchpad. The summary is below.

## 1. Where we already stand

Of the 31 points (Ethan's 30 plus the Bing step), we have **7 done**, **21 partly done**, **2 missing** and **1 that doesn't apply**.

| Already done | Evidence |
|---|---|
| 8+ word GSC regex pass (#2) | Nov 4 wave |
| Question H2 + 2-sentence answer (#3) | Nov 4 wave, services-pages |
| AI bots allowed, server-rendered (#11) | robots.ts; GPTBot/ClaudeBot/PerplexityBot/OAI-SearchBot get 200 |
| Clear "what / for whom / not for whom" (#14) | faq.ts, /compare |
| Narrow use-case pages (#16) | dormant, dissolved, late-filing service pages |
| Programmatic pages with unique content (#19) | services-pages.ts |
| AI referrals as their own channel (#24) | /admin/traffic |

**Not applicable:** #25, the coding-agent install test. We are a filing service, not software.

**Skipped deliberately:**
- G2, Capterra and GitHub listings (#13, #22). These are software directories and don't fit a filing service.
- Mass AI articles (#27). Another session has already scheduled ten posts, from Dec 1 to Apr 6.
- Blanket deletion of thin pages (#18). We will audit only, and nothing is deleted without approval.

## 2. Problems found while checking

1. **ChatGPT is quoting an old retention fact.** `docs/seo/aeo/protected-pages.md:12` records ChatGPT quoting "Signed PDFs; deleted within 72 hours of fax confirmation". The live /data-retention page now says up to 7 years, after the 2026-11-24 owner decision. The live site is correct, but the model's answer is out of date. This is exactly Ethan's #29: fix the source and make the right fact unmistakable.
2. **Bing verification tag is not live.** `src/app/layout.tsx:77` only emits `msvalidate.01` when `BING_SITE_VERIFICATION` is set, and the live homepage has no such tag. So either Bing was verified another way (for example by importing from GSC), or it is not verified at all. The Bing AI Performance report needs a verified site.

## 3. Proposed work (in priority order)

### A. Bing first: the new idea in today's posts (owner + Claude, browser)
1. **Owner:** sign in to Bing Webmaster Tools in Chrome. If the site isn't there yet, use "Import from Google Search Console", which takes one click and needs no env var.
2. **Claude:** submit the sitemap. Open **AI Performance → Intents** (Commercial and Comparison), then **Grounding Query-Page Mapping**. Save a dated snapshot to `docs/seo/aeo/bing-ai-YYYY-MM-DD.md`: which pages are cited, and our citation share.
3. Feed the cited pages into step D. If Copilot cites an old blog post where /compare is better, strengthen that page rather than writing a new one.

### B. Fix the stale retention fact (Codex, add-only)
1. Update `protected-pages.md` and `corrections.md` so the protected quote is the current 7-year fact, not 72 hours.
2. On /data-retention, add one plain sentence near the top stating the current rule. It must come from the live code, not new wording about behaviour. Request indexing and send IndexNow.
3. Add a retention question to the branded-prompt checks. See step E.

### C. Markdown versions of key pages (#10) (Codex)
1. Serve `.md` versions of about 12 priority pages: home, /pricing, /compare/*, /faq, /data-retention, /security, the top service pages and the top 3 blogs.
2. Build them from the same data the pages use, so prices still come from `pricing.ts` and nothing is typed twice.
3. Link each one from `llms.txt` and add `<link rel="alternate" type="text/markdown">` on the HTML page.
4. HTML URLs, titles and wording stay unchanged. Tests check that each `.md` returns 200, contains no hard-coded price that differs from `pricing.ts`, and that noindex rules still hold.
5. Effort M. Risk to cited pages: low, because this only adds.

### D. One-page-per-week refresh loop (#4, #5, #6, #26) (needs GSC in Chrome)
1. **Every week:**
   - Run Ethan's "vs / alternatives / compare" regex and pull pages at positions 4–20 for the last 16 months.
   - Choose **one** page, using Bing (step A) and GSC together.
   - Codex drafts the change: a question H2 copied from the real query, the first 2 sentences give 1 concrete fact, and 3–5 internal links from pages that rank for related queries.
   - **Before editing, show you a table:** source | anchor | target | current position.
2. **Rules:**
   - Add-only on protected pages.
   - No title changes on top-10 pages. A title or H1 rewrite is allowed only on pages at positions 11–20, and only with your OK.
   - Request indexing after each ship and keep a changelog.
3. **First candidates (to confirm with data):** /compare/form-5472-filing-services, with an honest "when DIY or another provider is the better choice" block in about 100 words (#15), and "form 5472 instructions" (volume 647, from the form5472.us analysis).

### E. Scorecard upgrade (#8, #9, #29) (Claude for browser runs, Codex for the file)
1. Keep the 14 fixed questions; don't reword them.
2. Add columns for **ChatGPT, Perplexity, Claude, Gemini and Google AI**, each scored named / cited / recommended / missing.
3. Add a "cited URL" column: the exact URL, or "unavailable".
4. Add a branded check for price, turnaround and retention, and flag any wrong fact (for example the 72-hour one).
5. "Missing" cells become the weekly work queue for step D.

### F. Off-site (owner actions; we draft)
- **One identical sentence** (#13, #22): one approved service sentence, pasted unchanged into Trustpilot, LinkedIn, Crunchbase (if it fits) and /about. The draft is already in `listing-kit.md`.
- **Listicle authors** (#28): `outreach-drafts.md` E1–E10 are ready. We recheck that each target page still exists, then you send them.
- **Reddit** (#20): we list real threads (`site:reddit.com` plus the problem) that already rank. You answer them yourself, with disclosure and no link-dumping.
- **YouTube** (#21): an optional 5-minute screen recording, "DIY vs done-for-you Form 5472", with dated prices and a transcript. We write the script.

### G. Refresh cadence (#30) (Codex)
- Keep a review queue so each important page is checked every 30–90 days.
- Visible "Last reviewed" dates, schema `dateModified` and sitemap `lastmod` must agree, and change only when the content really changes.

## 4. Risks to ChatGPT ranking
- **Steps A, C, E and F** don't touch existing page wording. Risk: none to low.
- **Step B** changes a fact ChatGPT quotes, but the live site already says 7 years, so this only makes the correct fact clearer. Risk: low.
- **Step D** edits ranking pages. It stays add-only, does one page a week and never touches top-10 titles. If a protected page loses its citation in the weekly retest, we revert it.

## 5. Owner decisions needed
1. Approve steps A–G, or tell me which ones to drop.
2. Bing: will you sign in, or should I add a `BING_SITE_VERIFICATION` env var? Sign-in is needed either way to read the AI Performance report.
3. Chrome: reconnect the Claude in Chrome extension, which is needed for GSC (step D) and Bing (step A).
4. Step D, title rewrites on pages at positions 11–20: always ask first, or approve them in the weekly table?
5. YouTube video (F): yes or skip?

## 6. Lanes
- Codex: steps B, C, G and the step D drafts.
- Claude: Bing and GSC reads in Chrome, weekly AI-engine runs, reviews and shipping.
- Two independent reviews (Codex plus Opus/Fable) before any wording ships. Deploy with `git push origin main` once tests are green.
