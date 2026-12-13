# Incremental AEO benchmark

The [fixed questions](questions.md) remain the source of truth for Q01–Q14 and F01–F03. The [buyer library](persona-questions.tsv) adds V01–V06 with exact prompts, parent IDs and `v1` test metadata. V01, V03 and V04 reuse scenarios from [the research queue](empty-seats.md). Keep the remaining research questions available for exploration. V02's budget is part of the buyer prompt. The competitor watchlist is Form5472.online, form5472.us, doola, Firstbase and Edetax. [Off-site source context](offsite-queue-2026-12-07.md)

## Three runs per engine

1. Complete the five-engine fixed retest first. In each pilot cycle, ask Q02, Q04, Q05, Q07–Q12 and V01–V06 verbatim in three fresh sessions per engine. Use `chatgpt`, `claude`, `gemini`, `perplexity` and `google_ai` for 225 planned answers. Reuse a fixed-retest answer if its prompt and settings match the pilot slot.
2. Hold search and session `mode`, model, language, location where controllable, and sign-in state fixed for each question and engine. Record the setting or `unavailable`, plus a UTC `timestamp` and a local `answer_ref` for each run. Keep ChatGPT runs 1 and 2 identifiable by run number and compare them with historical runs that used matching settings. Keep the [v1 template](scorecard-template.tsv) for historical records.
3. Copy [the v2 template](scorecard-v2.tsv) for each cycle. Record runs `1`, `2` and `3` for each planned question and engine. Use `valid` for a completed, usable answer, `failed` for an unsuccessful attempt and `unrecorded` for a planned slot without an attempt. Preserve failed-attempt details in `notes` if a retry fills the slot. Keep one row per slot. Record distinct cycles, including pre- and post-release runs, in their own TSVs.

## Score an answer

- Set `question_type` to `buyer` (Q01–Q10 and V01–V06), `trust` (Q11–Q12), `informational` (Q13–Q14) or `fact_check` (F01–F03).
- Score each flag independently as `yes` or `no` for a valid answer. A **mention** is our brand in answer prose or a provider list. A **citation** is demonstrable use of our page as a source, including a verified source pill. A **recommendation** explicitly suggests choosing our service. A **warning** flags a concern about choosing or using our service. Q09 can be citation-only. Q12 can mention and cite us while warning against use.
- Set `recommendation_position` to our explicit rank among recommended providers when the answer gives one. Count distinct explicitly recommended providers in `recommended_provider_count`, including us when recommended. Enter `0` for a buyer answer that recommends no providers. The reporter derives the legacy `status` in order `recommended` → `cited` → `named` → `missing`. Leave `status` blank or enter the derived value. Leave scoring fields blank for failed or unrecorded runs.
- Record `sentiment` as `positive`, `neutral`, `cautionary` or `discouraging`. Record `accuracy` per applicable fact with `correct`, `incorrect`, `omitted` or `unverifiable`, for example `timing=omitted`. Preserve the exact wrong claim in `wrong_fact` and the relevant wording in `evidence_quote`. Use `visible_search` for disclosed search rewrites or `unavailable` when hidden.
- Use semicolons between confirmed `cited_urls`, `unavailable` when URLs are hidden, and a blank cell when no sources appear. Enter verified competitor domains in `competitor_cited`, also separated by semicolons. Use the same canonical domain for known subdomains of a competitor. Keep each TSV cell on one line and use `\n` and `\t` to record line breaks and tabs in evidence.

## Report a cycle locally

```sh
node scripts/aeo/score-scorecard.mjs path/to/cycle.tsv
```

Rates use valid answers. The buyer recommendation share of voice divides our recommendation appearances by all provider recommendation appearances. A recurring gap requires legacy `missing` in at least two of the three run slots on each of at least two distinct engines. Failed or unrecorded slots contribute only to coverage. The report covers question/engine pairs present in the TSV, so prefill unrecorded slots to include pairs with no answers. Competitor counts use valid answers and count each cited domain once per answer. The report reads the TSV locally and writes to stdout.
