# Corrections: wrong outside facts about Form5472 Prep

Date: 2026-11-16. Source: third-party-ledger.md (paraphrased by a summarising tool; re-open each page before sending). The owner sends; update the ledger when sent and again when the page changes. Draft refs are in outreach-drafts.md.

Right facts: Standard $149 per tax year, ready to sign in 5-7 business days; Express $199, ready to sign in under 3 days; +$99 per additional past year; a tax accountant who holds an IRS PTIN reviews every package; done-for-you, not do-it-yourself software.

| ID | Page | Wrong line (as the ledger records it) | Right line | Draft | Status |
|---|---|---|---|---|---|
| C01 | form5472.online/post/form-5472-filing-services-compared-credentials-reviews-pricing-evidence (T01) | "Form5472Prep" $99 flat | $149 per tax year (Standard) or $199 (Express); +$99 per additional past year | E1 | drafted |
| C02 | same page (T01) | No turnaround; "software-assisted, guided wizard" | Ready to sign in 5-7 business days (Standard) or under 3 days (Express); done-for-you: our team prepares the forms and a PTIN-holding tax accountant reviews them | E1 | drafted |
| C03 | same page (T01) | "100% money-back guarantee" (ledger could not confirm it) | Not clearly wrong: src/lib/faq.ts offers a full refund if we fail to submit the filing to the IRS after automatic retries. Owner to decide whether to ask for the condition to be stated; not in the draft email | none | owner decision |
| C04 | www.form5472.online/post/best-form-5472-filing-services-2026 (T02) | "Form5472Prep - $99" | $149 per tax year (Standard) or $199 (Express) | E1 | drafted |
| C05 | same page (T02) | "Software wizard ... No named professional" | A tax accountant who holds an IRS PTIN reviews every package. We do not name the individual accountant publicly; owner to decide whether to publish a reviewer page (about page) first | E1 | drafted |
| C06 | same page (T02) | "No company history independently confirmed" | Not a factual error; answer with a citeable about/trust page rather than an email | none | owner decision |
| C07 | form5472.ai/providers (T04) | "$149 (reported)", no Express $199, no turnaround, no reviewer named | Standard $149 (5-7 business days), Express $199 (under 3 days), +$99 per additional past year, PTIN-holding accountant review | E2 | drafted |
| C08 | same page (T04) | "linked from Snapfile's site ... indicating shared operation" | Probably accurate: src/lib/faq.ts says Snapfile and Form5472 Prep are separate services run by the same team. Do not ask for removal unless the owner disagrees | none | owner decision |
| C09 | trustpilot.com/review/form5472prep.com (T05) | Profile has "fixed-price service" with no dollar figures or turnaround | Add Standard $149, Express $199, turnarounds from the kit | D1 | drafted |
| C10 | same page (T05) | Review dates look inconsistent (profile "May 2026", reviews Oct/Nov 2026) | Not ours to correct; ask Trustpilot support only if it looks like an error on their side | none | owner decision |

10 rows: 6 with a drafted message (C01, C02, C04, C05 via E1; C07 via E2; C09 via D1) and 4 owner decisions with no message (C03, C06, C08, C10).
Not wrong, no row: ledger rows 3, 5-15 do not mention us (inclusion asks only, see targets.md).

## Model answer correction (2026-12-07)

| Model | Wrong claim | Source of truth | Action taken |
|---|---|---|---|
| ChatGPT (Q12) | “Signed PDFs; deleted within 72 hours of fax confirmation.” | `src/app/(marketing)/data-retention/page.tsx:21` states that signed forms, the faxed PDF and the fax receipt are kept for up to 7 years and deleted sooner on request. | Replaced the stale protected quote with the current policy sentence and added retention fact check F03. The current policy was already summarized in the page’s first paragraph. |
