# Astra GEO audit and implementation plan · 13 December 2026

Scope covers the public English site at f4483eb. The objective is a correct recommendation when the service fits and a useful citation for research questions. Estimates below are ordinal judgments, not measured lifts.

## Evidence and exclusions

- [Owner crawl](../seo/aeo/geo-evidence-2026-12-13.md) captured 298 sitemap entries, 13 successful user-agent probes, a 68,755-byte index and 358,185-byte core document. Its schema lists are truncated. A successful request does not demonstrate indexing or use in an answer. The crawl is an owner-supplied local file.
- [Bing](../seo/aeo/bing-ai-2026-12-07.md) recorded 4.2K citations across 104 pages, only 12 for “form 5472” (1.36% share) and no commercial query in the listed sample. [ChatGPT retest](../seo/aeo/chatgpt-retest-2026-11-23.md) recorded 18/28 mentions versus 15/28 in a different session mode. Q12 attracted warnings. No equivalent results supplied for the other engines or paid attribution.
- The [SEO](PLAN-astra-seo-20261212.md), [Spreadjam](PLAN-astra-aeo-spreadjam-20261212.md) and [X](PLAN-x-posts-aeo-20261130.md) passes shipped the revision refresh, calculator next steps, pricing example, comparison tradeoffs, service summaries, contextual links, public Markdown infrastructure, tracking and scorecard tooling. Preserve those and the five add-only pages. No new crawlers, price research, scheduled posts, outreach or indexing submissions in this pass.

## Ranked backlog

Impact and effort use 1–5, sorted by impact divided by effort within each lane. SAFE 1–8 form one source-consistency change. File names are relative to src unless noted.

|Rank|Lane|Impact / effort|Evidence and action|
|---|---|---|---|
|1|SAFE|5 / 1|Q05 fell to one mention in two runs. In lib/services-pages.ts give a named, conditional hiring answer under a question. Connect the 73-citation /blog/foreign-owned-llc-filing-requirements-checklist to that exact service when an owner funded a quiet year.|
|2|SAFE|5 / 1|Q12, F03 and how-to. lib/llms.ts reverses the attachment, suggests filling assets on the cover and promises next-year prefill despite the reminders handoff. Correct shared summaries, qualify the deadline and link the actual retention and security policies.|
|3|SAFE|5 / 2|Q09 was cited without naming in November and then absent twice. The hub answers price already. Add a scope decision beside the detailed provider evidence and mirror it in Markdown. Distinguish annual services, delivery and standalone preparation using lib/provider-prices.ts. Keep the October survey date separate from the edit date.|
|4|SAFE|5 / 2|Q14 already has the penalty and arithmetic. Its continuation example recommends DIIRSP unconditionally and implies savings. Separate prevention, eligibility and noticed years, link to the checker and late service, keep the IRS source beside the rule.|
|5|SAFE|4 / 2|Q13 exists in HTML and FAQ schema but the first answer lives outside the four shared answers. Share it, including sources, in both text files and a focused Markdown alternate.|
|6|SAFE|4 / 2|lib/llms.ts loses source lists, service links and worked tables. Preserve primary references and service links, provide focused Markdown for instructions, worked example, penalty guidance and statistics. Include only reviewed tables. Keep canonical HTML, alternate discovery, noindex, private and scheduled exclusions and byte budgets.|
|7|SAFE|3 / 2|app/sitemap.ts hardcodes earlier dates for security, FAQ, About, compare and extension. Reuse actual visible dates. Date the core corpus from included content. Keep guide dates independent, never use build time.|
|8|SAFE|2 / 2|The home Service lacks an ID and its WebPage has no mainEntity. Connect both to the flagship service ID and existing site and publisher. Keep extension separate and link the service detail graph to the same site.|
|9|SAFE|2 / 3|Later, reconcile remaining historical home, service and policy dates from individual content history. Review legacy wording before exposing more topic Markdown. The RSS feed uses published posts and publication dates, so older edits can leave channel lastBuildDate unchanged. Evaluate using the latest real change while keeping pubDate stable.|
|1|OWNER|5 / 1|Reinspect the [two commercial canonicals](../seo/aeo/gsc-indexing-2026-12-12.md) on Dec 16. Google selected 747live.bet at old crawls despite current self-canonicals. Check stored versus live responses before changing routing. Owner retains GSC and IndexNow.|
|2|OWNER|5 / 2|Q11–12 need independently verifiable operator facts and permission before any public reviewer identity, Person or legalName. Confirm controlled profile URLs first.|
|3|OWNER|4 / 2|Recheck the October provider survey and Edetax announced change. Verify T01/T02 incorrect first-year pricing, T04 omissions and T05 profile, then use existing E1/E2 and T08/E5 if appropriate. See [offsite queue](../seo/aeo/offsite-queue-2026-12-07.md).|
|4|OWNER|3 / 3|Confirm demand and native review for Q03/Q06 before enabling translations. New customer statistics, policy, pricing, ranking titles or metadata, accounts, videos and spend require separate decisions.|

## Question ownership

The [fixed prompts](../seo/aeo/questions.md) and v2 scoring rules remain unchanged. Paths below identify where a reader should land, including cases where a supporting page answers more directly.

|IDs|Best answer and gap|
|---|---|
|Q01 / Q02|/services/hire-someone-to-file-form-5472 and /services/form-5472-filing-service. Distinct hire and package intent. Check Q01 indexing.|
|Q03 / Q06|**No single Spanish answer** with localization off. English fallbacks are the flagship and /services/late-form-5472-filing-service. Q06 also needs the notice distinction.|
|Q04 / Q05|/stripe-atlas-form-5472 owns Atlas. /services/form-5472-filing-for-dormant-llc explains transactions but the first hire answer should include the provider and example together.|
|Q07 / Q08|/pricing owns tier totals. Cheapest overall is split with /compare/form-5472-filing-services#lowest-cost, the better DIY versus paid answer. Avoid an unsupported cheapest claim.|
|Q09 / Q10|Q09 is split between /compare#doola-vs-firstbase and the sourced table. Consolidate the scope answer on /compare/form-5472-filing-services. /doola-form-5472 owns alternatives.|
|Q11 / Q12|/about and /security have direct answers. /data-retention documents the separate record periods. Identity evidence remains the gap.|
|Q13 / Q14|/form-7004-extension and /form-5472-penalty already own both questions. Improve extraction and next steps. Measure citations separately from recommendations.|
|F01 / F02 / F03|/pricing for first versus extra year and readiness versus transmission. /data-retention for up to seven years and earlier deletion on request. A breach notification window is a different rule.|

## Source and engine checks

The Organization already has one /#organization ID, a raster logo, Trustpilot as sole sameAs and support email. About and Press agree on founding year, review, scope and brand. No named public reviewer is substantiated. Existing Article and Service references are preferable to duplicate organizations. The IRS fax belongs only to delivery. The statistical compilation has source URLs and periods backed by docs/seo/stats-sources-2026-10-05.md. Combined historical forms data cannot predict a customer's relief. The dated provider survey, worked examples, receipt illustration, currency series and eight free tools are more defensible citation targets than a new unsourced dataset.

The instructions and pro forma guides already link to filing services. The 362-citation late guide already links to late preparation and pricing. The prior [link batch](../seo/aeo/link-table-2026-12-07.md) covers rates and transaction examples. Add only missing contextual paths. Existing landing tests enforce many 40–60 word leads with list exceptions, service tests allow 12–60. Check new answers individually.

|Engine|Evidence to collect after release (OWNER)|
|---|---|
|ChatGPT / SearchGPT|Preserve the first two runs, record exact clicked source vs label, and separate Q05 selection, Q09 source-only answers and Q12 warnings. OAI-SearchBot and ChatGPT-User probes passed.|
|Perplexity|Both supplied probes passed. Log whether a citation lands on a sourced paragraph, competitor or IRS page and verify the adjacent claim.|
|Gemini / AI Overviews / AI Mode|Keep Gemini and Google results separate. Check HTML, selected canonicals, dates and visible schema. Record whether an Overview appeared separately from AI Mode. Google-Extended access cannot establish search inclusion.|
|Claude|ClaudeBot and Claude-User probes passed. Check web-enabled responses and source URLs for form order, tier totals and retention. No evidence that it ingests any specific text file.|
|Copilot|Use Bing query–page mapping for head term and commercial intents. Track the protected 369 pro forma, 138 rates and 110 instruction citations in equivalent windows, separate from chat results.|

Use the [existing protocol](../seo/aeo/README.md) on Dec 14 and at the next matched cycle. Keep pre/post changes separate. Compare recommendation, citation, warning, fact error and omission rates with coverage. Investigate recurring misses in two of three runs across two engines. Revert an implicated protected-page addition on citation loss under the existing plan. No inference of sales lift without channel and paid-order evidence.

Source checks for this batch use the [IRS instructions](https://www.irs.gov/instructions/i5472), [delinquent procedures](https://www.irs.gov/individuals/international-taxpayers/delinquent-international-information-return-submission-procedures), lib/tools/late-filing/content.ts, lib/faq.ts, lib/pricing.ts, the dated provider records and the visible policy pages. All commercial assertions stay within those sources.
