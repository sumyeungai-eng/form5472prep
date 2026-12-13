# Protected pages (do not weaken or rewrite without re-measuring)

Source: ChatGPT logged-out baseline 2026-11-16 (28 runs) + Moz "1.3 Citations" Nov 9. The logged-out ChatGPT UI exposes source labels only; full URLs were captured by real click for two pills. Other mappings are by source-pill label plus the closest matching sentence on our page (checked live 2026-11-16).

## A. Cited by ChatGPT in runs on 2026-11-16 where it named us (or cited us)
| URL | qids (run) | How evidenced | Our sentence ChatGPT appears to quote/paraphrase |
|---|---|---|---|
| https://www.form5472prep.com/ (home) | Q11 (run 1, verified by click on inline "Form5472Prep.com" link) | URL verified | "Form5472 Prep costs $149 Standard or $199 Express per tax year, IRS fax delivery included." / "Reviewed by a PTIN-holding tax accountant" / "Faxed to IRS Ogden PIN Unit" |
| /compare/form-5472-filing-services | Q09 run 2 (verified full URL, cited, not named); likely Q05 run 2 ("Form5472 Prep comparison" link), Q08 run 1/2, Q10 run 1/2 (pills "Form5472 Prep +2/+3") | Q09 URL verified; others by pill | "Form5472 Prep charges a flat $149 Standard or $199 Express, with IRS fax delivery included." / "Form5472 Prep charges $149, with a PTIN-holding tax accountant's review and IRS fax delivery included." / "Among paid options checked 15 October 2026, the lowest published one-year price is Edetax at $79.99" |
| /about | Q11 run 1-2 ("About the company" pill in Q12 run 2) | label | "Every filing is reviewed by a tax accountant who holds an IRS Preparer Tax Identification Number (PTIN) before it is submitted." / "FOUNDED 2025" / "We are not a CPA firm or a general tax firm." |
| /security (Information Security Policy) | Q12 run 1-2 | pill label "Information Security Policy" | "All data in transit is encrypted via TLS 1.2+ (HTTPS enforced)." / "vendor consoles require two-factor authentication" / "File storage (Cloudflare R2) uses server-side encryption." / "affected customers will be notified within 72 hours" |
| /data-retention | Q12 run 1-2 | pill label "Data Retention Policy" | "Your signed forms, the exact PDF we fax to the IRS, and the fax receipt are kept in your account for up to 7 years; we delete them sooner if you ask." Stale model answer: 72-hour quote is outdated since 2026-11-24; do not restore. |
| /pricing (probable; page not named by label) | Q02, Q07, Q08 (runs named with price) | inferred from content only | "Form5472 Prep costs $149 Standard or $199 Express per tax year, IRS fax delivery included." / "Done-for-you, not DIY software" |
| /services/form-5472-filing-service (probable) | Q02 run 1-2 | inferred; Moz lists it cited for #32 (= Q02) | "Form5472 Prep charges $149 per filing year on Standard, ready in 5-7 business days, or $199 on Express, ready to sign in under 3 days." |
| /terms, trustpilot.com/review/form5472prep.com | Q11 (Trustpilot pill confirmed in Q11, Q12) | label | Trustpilot "6 reviews, 4.2" quoted by ChatGPT; /terms for "not a CPA firm / liability" |

Pages used as cited-without-naming (protect for Q09): /compare/form-5472-filing-services.

## B. Moz "1.3 Citations" (Nov 9): our URLs cited on ChatGPT for prompts that name us (Y)
- / (home) x3: Moz prompts #15, #25, #26 (Y)
- /about, /terms, trustpilot.com/review/form5472prep.com: #27 (= Q11) (Y)
- /compare/form-5472-filing-services x3: #28 (Y), #33 (= Q08) (Y), #13 (= Q09) cited but NOT named
- /services/form-5472-filing-service: #32 (= Q02) (Y)
- /services/white-label-form-5472-filing, /partners, /blog/form-5472-partner-program-how-it-works: #38 (Y)

AI Mode (also in Moz, for reference): /services/form-5472-fax-filing-service (#15 Y), /blog/form-5472-filing-service-comparison (#25, #26 Y), /blog/form-5472-in-house-vs-outsourced-firm (#38 Y). Cited without naming: /blog/form-5472-pro-forma-1120-signature (#6), /services/final-form-5472-for-dissolved-llc (#9), /form-5472-reasonable-cause-statement (#21, #22).

Not cited by any engine per Moz: /form-7004-extension, /pricing, /form-5472-by-country, /form-5472-penalty (not seen in our Q13/Q14 runs either).

## Protect list (union)
/ , /compare/form-5472-filing-services , /about , /security , /data-retention , /terms , /services/form-5472-filing-service , /pricing , Trustpilot profile. Keep the tier prices and additional past tax year price from `src/lib/pricing.ts`, PTIN-holding tax accountant review, fax to the IRS Ogden PIN Unit with a timestamped receipt, the company scope wording in the /about row, the 2025 founding year, the current retention sentence, and TLS 1.2+.
