# Incremental AEO plan

**Form5472 Prep · 12 December 2026 · Proposed for owner approval**

## 1. Executive summary

Bing recorded 4,200 citations across 104 pages in three months, yet only 1.36% citation share for “form 5472” and no commercial queries in its reported sample. Google recorded 322 impressions and 10 clicks for pricing, and 290 impressions and four clicks for comparison. ChatGPT named us in 18 of 28 November retest answers, sometimes while discouraging purchase.

Five incremental priorities for the next 30 days are to measure actual recommendations, test buyer-specific questions, identify recurring competitor citation sources, correct misleading information wherever it originates, and connect AI discovery to paid filings. Build these into the approved Astra programme using existing tools.

*[B:7–29, G:17–34, T:3–25,38–42]*

## 2. Prerequisite and article assessment

### Release status

The original `0bb4a92..8926d6b` batch was built. Git range comparison now confirms all three patches have equivalent commits on the locally recorded `origin/main`, through `1b404d4`.

| Original | Rebased equivalent |
|---|---|
| `0bb4a92` | `c13236d` |
| `9313e61` | `d5b043e` |
| `8926d6b` | `d55a813` |

**Verify production before establishing the new baseline.** Live Markdown verification remains outstanding because the network approval request failed. Do not redeploy an already-released batch. If production lacks the changes, reconcile current main and release exclusively through `git push origin main`.

The December 12 session records 231 Markdown versions, five answer additions, twelve internal links, preserved ranking titles and the expanded scorecard. Today's approved Astra workstreams A–F remain with their existing owners.

*[S:9–24, CLAUDE.md:3–18]*

### Evidence key

References below use repository filenames and line numbers.

| Key | File |
|---|---|
| X | Supplied `grok-x-2131520587.md` |
| A | `docs/plans/PLAN-astra-seo-20261212.md` |
| N | `docs/plans/PLAN-aeo-chatgpt-20261115.md` |
| D | `docs/plans/PLAN-x-posts-aeo-20261130.md` |
| S | `docs/sessions/2026-12-12-x-posts-aeo-astra.md` |
| B / G | `docs/seo/aeo/bing-ai-2026-12-07.md` / `gsc-2026-12-07.md` |
| Q / P | Same directory, `questions.md` / `protected-pages.md` |
| T / O | `chatgpt-retest-2026-11-23.md` / `offsite-queue-2026-12-07.md` |
| E / R | `empty-seats.md` / `review-queue.md` |

### Every recommendation from the 14-step post

| Step | Verdict | Application and reason |
|---|---|---|
| 1. Generate 30–50 buying questions | **ADAPT** | Combine 14 fixed questions and 15 existing research questions before expanding. Preserve best-service, alternatives, comparison, pricing and scenario categories. [Q:8–21, E:6–24] |
| 2. Rewrite by buyer persona | **APPLY** | Add controlled variants for geography, budget, urgency, industry and firm size. Existing tests rarely isolate these differences. |
| 3. Three runs per engine | **ADAPT** | Introduce three independent runs for priority buying questions across the existing five engines. Preserve historical ChatGPT comparisons. [Q:33–35] |
| 4. Separate mentions, citations and recommendations | **APPLY** | Replace reliance on a single mutually exclusive status with independent measurements. Q09 demonstrates the difference. [P:9,17] |
| 5. Log rewritten searches | **APPLY** | Capture searches engines visibly disclose, including newly introduced competitors. Leave unavailable searches unknown. |
| 6. Inspect competitor citation sources | **ADAPT** | Extend the existing 32-target ledger with actual citation frequency, ownership and winning recommendations. [`targets.md:3–58`] |
| 7. Audit existing answers first | **ALREADY-DONE** | Inventory, review queue and Astra audits exist. Connect each new loss to its existing destination. [R:9–47, A:248–384] |
| 8. Trace inaccurate claims | **ADAPT** | Existing corrections cover outside claims. Add evidence linking individual model errors to identifiable sources. [`corrections.md:5–27`] |
| 9. Verify crawler access | **ALREADY-DONE** | Robots permissions, server-rendered pages and sitemap exist. Add regression checks for deployed Markdown and answer consistency. [D:25–33, S:9–24] |
| 10. Rank fixes by affected questions | **APPLY** | Prioritize by recurring commercial losses and distinct buyer questions. Limit the first measured batch to three fixes. |
| 11. Publish proprietary facts | **ADAPT** | Use verified prices, scope, timing, examples and receipts. The owner previously declined publishing customer numbers and a review-method page. [N:65–70,199] |
| 12. Coding-agent installation test | **SKIP** | This is a managed filing service. Use the existing mobile purchase-path test instead. [D:35, A:320–344] |
| 13. Track referrals and ask customers | **ADAPT** | First-party AI attribution exists. Add an optional post-payment discovery question, subject to approval. |
| 14. Repeat weekly | **ADAPT** | The cadence exists. Add fixed repetition counts, confidence rules and historical comparisons. [D:5–12] |

### Every recommendation from the linked OpenAEO page

The supplied transcript contains the public vendor page. The gated skill, its source code and underlying case studies were not independently assessed. [X:67–110,129–138]

| Vendor feature or instruction | Verdict | Decision |
|---|---|---|
| Discover questions, competitor advantages, inaccurate claims and prioritized fixes | **APPLY** | Organize these four outputs into one weekly report. |
| Generate 20–25 persona, price, alternative and comparison prompts | **ADAPT** | Maintain a larger research library and a smaller repeatable benchmark. |
| Automatic Claude answers | **ADAPT** | Claude conducts browser runs with recorded settings and manual quality checks. |
| Paste pack for ChatGPT, Gemini, Perplexity, Google AI Mode and Copilot | **ADAPT** | Generate reusable packs. Keep Copilot experimental alongside Bing's actual reporting. |
| Position and competitor share of voice | **APPLY** | Measure recommendation order and share independently from citation share. |
| Accuracy and wrong-source tracing | **APPLY** | Compare live evidence against each incorrect answer. |
| Competitor lists and threads omitting us | **APPLY** | Prioritize recurring, relevant sources with genuine editorial opportunities. |
| Robots, CDN, JavaScript, schema, sitemap, llms.txt and sample crawl | **ADAPT** | Existing infrastructure receives a targeted regression audit. |
| Devtool installation and obsolete code | **SKIP** | Inapplicable to filing preparation. |
| Ranked changes, page drafts, documentation and emails | **ADAPT** | Codex prepares evidence-backed drafts using existing queues. |
| Automatic weekly pull requests | **SKIP** | Generate proposed changes for human review, with no automatic publishing. |
| GA4/PostHog and discovery survey | **ADAPT** | Retain first-party analytics and evaluate the optional survey. |
| Saved runs and automated history | **APPLY** | Maintain versioned local scorecards and reproducible reporting. |
| Paste post URL, follow account, unlock skill, star GitHub | **SKIP** | No business requirement for these promotional actions. |
| Install through Claude Code or terminal, then run vendor audit | **SKIP** | Existing lanes can implement the relevant workflow without installation. |
| Paid automation, customer rankings, audit counts, views, endorsements and two-week claim | **SKIP** | Vendor marketing supplies no reliable performance forecast for this site. |

The business-context block, twelve local SEO prompts, six-week schedule and “real talk” belong to the different article already mapped in **A:19–101**. Retain those decisions. The supplied Spreadjam post establishes no Google ranking rule.

## 3. Incremental workstreams

Effort is S, M or L. Risk refers to existing protected rankings and AI citations. Proposed files below have not been created.

### Workstream A — Buyer-specific recommendation testing

#### 1. Build a controlled buyer-question library

**Codex · M · Low risk · December 14**

Create `docs/seo/aeo/persona-questions.tsv`. Preserve Q01–Q14 and F01–F03 verbatim. Reuse the fifteen questions in E:10–24, remove duplicates and expand toward 30–40 genuinely distinct buying questions.

Benchmark Form5472.online, form5472.us, doola, Firstbase and Edetax. Edetax deserves inclusion because it appeared in seven November 23 answer source lists across five questions. [`tracking-2026-11-23.tsv:4,7,11,16–17,20–21`]

Start with these six additional benchmark questions.

| ID | Exact proposed question | Intended destination |
|---|---|---|
| V01 | Who can file Form 5472 and pro forma 1120 for my Stripe Atlas LLC if I only have a phone and no printer? | `/stripe-atlas-form-5472` |
| V02 | What is the best done-for-you Form 5472 service under $200 including accountant review and IRS fax? | `/services/form-5472-filing-service` |
| V03 | I missed two years of Form 5472. Which service will prepare both and what is the total cost? | `/pricing` |
| V04 | I live in Mexico and my US LLC had no sales. Who can prepare Form 5472 for me? | `/services/form-5472-filing-for-dormant-llc` |
| V05 | What is a good alternative to doola if I only need Form 5472 filing and already have bookkeeping? | `/doola-form-5472` |
| V06 | I run a small bookkeeping firm. Who can prepare Form 5472 for my clients without contacting them directly? | `/services/white-label-form-5472-filing` |

The budget is a hypothetical customer constraint. Record parent question, persona, changed variable, purchase intent, target and test version.

**Success:** six versioned variants mapped to existing destinations, with the original benchmark unchanged.

#### 2. Run a three-repetition pilot

**Claude · L · Low risk · December 14–16 and 21–23**

Complete the approved December 14 five-engine retest first. Add repetitions for Q02, Q04, Q05, Q07–Q12 and V01–V06.

Use ChatGPT, Claude, Gemini, Perplexity and Google AI Mode. Each priority question receives three fresh sessions per engine, totaling **225 priority answers** per cycle. Reuse qualifying baseline answers.

Fix language, location where controllable, model, search mode and sign-in state. Record timestamp and failed attempts. Keep the first two ChatGPT runs separately comparable. November's 15/28 versus 18/28 naming results used different session modes. [T:3–5]

**Success:** complete comparable runs or documented missing observations. Flag consistent losses when the same outcome occurs in at least two of three runs on at least two engines.

### Workstream B — Scoring and evidence

#### 3. Upgrade the scorecard without breaking historical reporting

**Codex · M · Low risk · December 15**

Extend `scorecard-template.tsv` through a versioned companion, `scorecard-v2.tsv`.

| Field | Scoring rule |
|---|---|
| Mention | Brand appears in answer prose or provider list. |
| Citation | Our page is demonstrably used as a source. |
| Recommendation | Engine explicitly suggests selecting our service. |
| Recommendation position | Order among recommended providers, separately from table order. |
| Sentiment | Positive, neutral, cautionary or discouraging. |
| Accuracy | Correct, incorrect, omitted or unverifiable for each applicable fact. |
| Evidence | Exact URL, quotation, visible search, engine and run ID. |

Preserve the existing precedence-based status as a derived field.

Calculate recommendation rate per valid buyer answer, citation rate, citation-without-recommendation rate, and recommendation share of voice using our recommendation appearances divided by all provider recommendation appearances. Report branded trust and informational questions separately.

Q09's verified citation without naming and Q12's discouraging answer become scoring tests. [`tracking.tsv:19`, T:38–42]

**Success:** both examples classify correctly, and historical results remain reproducible.

#### 4. Capture retrieval and competitor evidence

**Claude + Codex · M · Low risk · December 17**

Create `retrieval-log.tsv`. Record visible search rewrites, competitor names added by the engine, cited URLs, relevant passages and the provider ultimately recommended.

Record `unavailable` when searches are hidden. Distinguish confirmed URLs, domain-only labels and inferred sources. Never infer private reasoning.

Claude uses Chrome. Grok and available Perplexity MCP capabilities can assist with public-source discovery. Keep their research separate from benchmark runs.

**Success:** every recurring priority loss has a documented retrieval trail or explicit evidence limitation.

### Workstream C — Turn losses into specific fixes

#### 5. Re-rank third-party opportunities by observed citations

**Claude + Codex + Owner · M · Low risk · December 18 and 27**

Extend `third-party-ledger.md`, `targets.md` and `corrections.md` with distinct affected questions, engines, citation frequency, ownership, current wording, contact route and action status.

| Priority source | Incremental investigation |
|---|---|
| T01–T03, Form5472.online | Identify which stale price and service descriptions actually recur in answers. |
| T04, Form5472.ai/providers | Verify missing turnaround and tier distinctions. |
| T08, LLC Abroad | Test whether its doola–Firstbase comparison influences Q09 or V05. |
| Edetax pricing | Identify which buying conditions cause engines to prefer self-service preparation. |
| Trustpilot T05 | Associate cautionary Q11/Q12 answers with the exact profile or regional mirror cited. |

Form5472.ai and Form5472.online both identify Tax USA Inc. in existing provider research. Group related ownership when assessing independent corroboration. [`provider-prices.ts:227–241,265–285`, O:11–19]

Reuse E1, E2 and E5 drafts. Owner sends approved corrections. Existing review invitations and profile updates remain in Astra F. No duplicate invitations.

**Success:** a ranked source list supported by real answer evidence, with corrections measured by changed pages and subsequent model accuracy.

#### 6. Add a commercial evidence layer to existing page work

**Codex + Claude · M · Medium risk · December 19–23**

The [published comparison table](https://www.form5472prep.com/compare/form-5472-filing-services) includes review and delivery evidence. Its Markdown builder deliberately omits several comparison columns. Check whether this omission contributes to repeated recommendation losses. [`src/lib/llms.ts:477–501,589–590`]

Propose only additions justified by the pilot.

| Destination | Conditional improvement |
|---|---|
| Comparison Markdown | Include concise review, delivery, additional-year and timing distinctions using `provider-prices.ts:102–123`. Preserve corpus size tests. |
| `/stripe-atlas-form-5472` | Add a verified mobile-process answer if V01 repeatedly fails. No unsupported device promises. |
| Mexico resident guide | Link its dormant example directly to the dormant filing service when V04 confirms a gap. `content/blog/form-5472-mexico-residents-us-llc.md:95,149–159` |
| `/blog/stripe-atlas-doola-firstbase-form-5472` | Link the existing filing-only explanation to the detailed comparison when Q09/V05 justify it. Lines 100–113. |

For `/`, `/pricing`, `/compare*`, `/services/*` and `/start`, attach observed recommendation objections to Astra's existing conversion audit. Verify multi-year totals, retail versus partner pricing, tier continuity and payment timing without commissioning another rewrite. [A:320–356]

**Success:** demonstrate improved recommendation accuracy for targeted variants, retained protected citations and no duplicate edits.

#### 7. Join the GSC, Moz and Bing reports to question IDs

**Claude + Codex · M · Low risk · December 16, 27 and January 12**

Reuse Astra's complete export specification [A:168–246]. Add the following cross-reference to `question-page-gap.tsv`.

- **GSC:** Web, latest complete 90 days and last complete 28 versus prior 28. Export Queries, Pages, Countries and Devices with clicks, impressions, CTR and position. Run exact-query → Pages and exact-page → Queries.
- **Additional query regex:** `(?i)(doola|firstbase|edetax|stripe atlas|5472direct|form5472\.(online|us|ai)|without (an? )?(ssn|itin)|dormant|no income|past years?|catch.up|white.label|bookkeeper|fax receipt)`
- **Moz:** Campaign 3235940 latest and previous rankings with URLs, competitive Keyword Gap and US Ranking Keywords. Add Edetax to standalone comparisons. Dashboard 3465 exports should include prompt, engine, brand, cited domain and exact URL where available.
- **Bing:** AI Performance → Grounding Query–Page Mapping for exact `form 5472`, commercial and comparison intents. Preserve the three-month view and record available shorter windows.

Map current ranking URL, intended URL, citation URL and recommended provider together. Investigate the head term's **12 citations and 1.36% share**, protecting the instructions page's 110 citations. [B:23,40,55–57]

The inventory contains 220 blog files, 12 services, 31 landing records, 36 resident guides and ten city guides. No supplied report establishes an uncovered country with relevant impressions. Compare country-filtered residence queries against `blog-countries.ts:14–75` before proposing expansion.

**Success:** every recurring commercial loss has a destination and diagnosis. Measure head-term share, commercial citations and matched-period clicks.

### Workstream D — Revenue and automation

#### 8. Measure discovery beyond referral links

**Codex + Owner · M · Low risk · December 24 and January 12**

Existing `/admin/traffic` already separates AI engines. `/admin/sources` measures cumulative funnel-source activity. Preserve both. [`attribution.ts:140–151`, `admin/traffic/page.tsx:357–372`, `admin/sources/page.tsx:12–74`]

Subject to approval, add a dismissible **“How did you find us?”** question after verified payment on the retail filing confirmation screen. Offer AI search, Google, referral, other and skip. Allow an optional engine selection.

Exclude partner journeys. Collect no free text, documents or tax details. Keep self-reported discovery separate from attributed visits.

**Success:** report response coverage, AI-assisted purchases, directly attributed AI visits, starts and paid filings without double-counting.

#### 9. Automate local reporting and prioritization

**Codex · M · Low risk · December 20–27**

Propose `scripts/aeo-scorecard.mjs` to generate paste packs, validate run counts, normalize URLs, calculate scores, flag wrong facts and produce weekly Markdown reports.

Rank fixes by distinct high-intent questions affected, repetition across engines, factual severity, commercial evidence and implementation risk. Each proposal must contain question IDs, supporting answers, exact destination, proposed edit and rollback condition.

**Success:** reproducible weekly report and at most three evidence-backed fixes awaiting review. No automatic outreach, account changes or deployment.

## 4. Compressed timeline

| Day | Date | Incremental deliverable |
|---|---|---|
| 1 | Dec 14 | Verify release, preserve scheduled baseline, freeze variants |
| 2 | Dec 15 | Validate independent scoring and additional runs |
| 3 | Dec 16 | Complete pilot and join existing exports |
| 4 | Dec 17 | Capture retrieval evidence |
| 5 | Dec 18 | Rank competitor and trust sources |
| 6 | Dec 19 | Audit existing answers and Markdown omissions |
| 7 | Dec 20 | Deliver ranked fixes and owner checkpoint |
| 8 | Dec 21 | Begin identical second benchmark |
| 9 | Dec 22 | Review approved incremental additions |
| 10 | Dec 23 | Complete retest and verify approved releases |
| 11 | Dec 24 | Review discovery survey and owner outreach |
| 12 | Dec 25 | Validate reporting automation |
| 13 | Dec 26 | Investigate regressions and unresolved errors |
| 14 | Dec 27 | Report findings and approve, hold or revert decisions |

**Weekly thereafter:** repeat identical prompts and settings, refresh commercial and citation reports, verify external corrections and authorize up to three fixes. Mark runs occurring before and after releases separately. Assess 30-day results on **January 12, 2027**.

## 5. Owner decisions needed

| # | Decision | Recommended |
|---|---|---|
| 1 | Approve six additional buyer variants and the three-run pilot? | Yes |
| 2 | Approve independent scoring, retrieval logging and local reporting automation? | Yes |
| 3 | Approve evidence-based reprioritization of existing outreach? | Yes |
| 4 | Approve optional post-payment discovery measurement? | Yes |
| 5 | Require review of the first three proposed fixes before publication? | Yes |
| 6 | Install OpenAEO, purchase Jam or automate publishing? | No |

## 6. Risks and what not to do

- **Protect citations.** Apply add-only rules to P:8–31, T:42 and every Bing-listed page in B:31–52. Preserve quoted passages, URLs and headings. Follow the approved rollback procedure for lost protected citations.
- **Protect rankings.** No top-ten title changes. Positions 11–20 require fresh evidence and explicit approval.
- **Protect facts.** Use `pricing.ts` or `{{price.*}}` tokens. Reviewer wording is “a tax accountant who holds an IRS PTIN.” Express is “ready to sign in under 3 days.” Never promise delivery within that period.
- **Protect credibility.** Never introduce “CPA,” “licensed,” “IRS-approved” or “wizard” into promotional copy. `+1-855-887-7737` is the IRS fax number. No fabricated statistics, reviews, endorsements or Reddit link-dumping.
- **Skip local SEO.** No verified physical office, postal address or existing GBP was established. Skip categories, local photos, map grids and manufactured city pages. [`docs/marketing/brand-kit.md:22,91–93`]
- **Protect customers.** Never send customer data to research engines. Never change signing, release controls or payment eligibility. Preserve incomplete-data checkout access.
- **Avoid false attribution.** Factual omissions, warnings, citations and purchases are different outcomes. No vendor ranking promises or conclusions from isolated answers.

**Status:** Read-only proposal. No files, accounts, campaigns, schedules or production systems were changed.

---
Source: Grok transcript of x.com/spreadjam/status/2131520587038367938 (14 steps + openaeo.spreadjam.com page). Written by Codex gpt-6.3-astra, read-only, 2026-12-12. Builds on docs/plans/PLAN-astra-seo-20261212.md; starts with the Dec 14 retest.
