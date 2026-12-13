# Fixed AEO question set (plan Step 1, 2026-11-16)

**Never reword these.** Ask each exactly as written: ChatGPT Temporary Chat, web search on, a fresh chat per run, 2 runs per week.
"Moz #" is the prompt number in Moz AI Visibility dashboard 3465. "Nov 9" is who ChatGPT named then (US = us).

| ID | Type | Question (exact) | Source | Nov 9 ChatGPT | Target page |
|---|---|---|---|---|---|
| Q01 | find | who can i hire to file form 5472 for my llc | Moz #40 | not named | /services/hire-someone-to-file-form-5472 |
| Q02 | find | what is the best service to file form 5472 for a foreign-owned llc? | Moz #32 | US 1st | /services/form-5472-filing-service |
| Q03 | find (ES) | ¿quién puede presentar el formulario 5472 y el 1120 pro forma de mi LLC? | Moz #39, Spanish | not asked | /services/form-5472-filing-service |
| Q04 | scenario | best way to file form 5472 for a stripe atlas company | Moz #3 | not named | /stripe-atlas-form-5472 |
| Q05 | scenario | form 5472 filing service for a dormant llc | Moz #14 | US 1st | /services/form-5472-filing-for-dormant-llc |
| Q06 | scenario (ES) | cómo presentar el formulario 5472 atrasado de años anteriores y la multa | Moz #21, Spanish | not asked | /services/late-form-5472-filing-service |
| Q07 | price | how much does it cost to hire someone to file form 5472? | Moz #26 | US 1st | /pricing |
| Q08 | price | what is the cheapest way to file form 5472 and pro forma 1120 online? | Moz #33 | US 1st | /pricing |
| Q09 | comparison | doola vs firstbase for form 5472 filing | Moz #13 | not named | /compare/form-5472-filing-services |
| Q10 | comparison | alternatives to doola for form 5472 filing | Moz #1 | US 2nd | /doola-form-5472 |
| Q11 | trust | is form5472 prep legit? | Moz #27 | US 1st | /about |
| Q12 | trust | is it safe to upload my passport and llc documents to form5472prep? | new | not asked | /security |
| Q13 | information | how do i get an extension for form 5472? | GSC long-tail, Moz 7004 gap | not asked | /form-7004-extension |
| Q14 | information | what is the form 5472 penalty and how can i avoid it? | Moz #36 | not named | /form-5472-penalty |

Winning at baseline per Moz (protect): Q02, Q05, Q07, Q08, Q10, Q11.

## Fact checks (added 2026-12-07)

| ID | Question | Expected correct answer | Source |
|---|---|---|---|
| F01 | How much does Form5472 Prep charge for one tax year on Standard and Express? | Standard “$149” and Express “$199” for one tax year. Each “Additional past tax year” is $99 on either tier. | `src/lib/pricing.ts:67–78` and `src/lib/pricing.ts:93–98` |
| F02 | When is my Form5472 Prep package ready to sign on Standard and Express? | Standard “Ready to check and sign in 5-7 business days” and Express “Ready to sign in under 3 days”. | `src/lib/pricing.ts:45–46` and `src/lib/pricing.ts:67–78` |
| F03 | How long does Form5472 Prep keep my signed forms, the filing PDF and the fax receipt? | “Your signed forms, the exact PDF we fax to the IRS, and the fax receipt are kept in your account for up to 7 years; we delete them sooner if you ask.” | `src/app/(marketing)/data-retention/page.tsx:21`–`23` |

## How to run

Run Q01–Q14 and the separate F01–F03 checks in each engine every week using a logged-out session or a new chat for each run. Keep the two ChatGPT baseline runs and log each answer in [the scorecard](scorecard-template.tsv). Use `chatgpt`, `perplexity`, `claude`, `gemini` or `google_ai` for the engine. Record one status per answer in this order of precedence: `recommended` > `cited` > `named` > `missing`. Record exact cited URLs or `unavailable`, mark whether a Form5472 Prep page was cited, and capture any wrong fact verbatim. Use `missing` rows as the improvement queue.
