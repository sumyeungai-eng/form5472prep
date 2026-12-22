# 2027 blog refresh: shared rules (22 Dec 2026)

Owner request: "update all the blog posts to 2027, and review every single blog post".
The reader we write for arrives in **January to April 2027** to file **tax year 2026**.

## The one rule that matters most
**2027 is the filing year. The return is for tax year 2026.** Never blind-replace 2026 with 2027.

| Text | Action |
|---|---|
| Current-season guidance built on tax year 2025 ("the 2025 package is/was due 15 April 2026") | Lead with **tax year 2026, due 15 April 2027, or 15 October 2027 with a timely Form 7004**. Keep tax year 2025 only where the late filer needs it |
| "in 2026", "for 2026", "as of 2026" used to mean *now* | Change to 2027 **only if the statement is verified as still true for 2027**; otherwise make it undated |
| "tax year 2026", "calendar 2026", "31 December 2026" | Usually correct. Keep |
| Dated history (rules, laws, notices, "checked on", "published") | Keep the date. Never re-date a check you did not do |
| Worked examples set in 2025 | Leave if clearly labelled as an example. If presented as the reader's current filing, move to tax year 2026 and recheck every date and total |
| Headings and titles with "2026" meaning "current guide" | Change to 2027 if the body is true for 2027 |

"Generally" matters: 15th day of the 4th month after year-end; Form 7004 is generally 6 months.
15 Apr 2027 is a Thursday, 15 Oct 2027 a Friday. Do not print 2028 dates.

## Verified facts (fetched 22 Dec 2026; full text in ~/Developer/f5472-wt/facts-2027/*.txt)
- **Instructions for Form 5472 are now Rev. 12/2026** (page updated 11 Dec 2026). Any "Rev. 12-2024 /
  December 2024 instructions" cited as current is stale: recheck the claim against i5472.txt, then update the label.
- The form: **Rev. December 2026** is used for tax years 2026 onward; **Rev. December 2023** for tax years up to 2025.
  Revised wording (not new lines): Part VII lines 38a, 38b, 38c (section 1059A) and 41a. On the new form the line 1a address is split into
  parts. Check every line-number claim against i5472.txt (and public/forms/f5472-rev-2026-12.pdf if needed).
- DE filing: fax 855-887-7737 at 300 DPI or higher, or mail to Internal Revenue Service, 1973 Rulon White Blvd, M/S 6112,
  Attn: PIN Unit, Ogden, UT 84201. A foreign-owned US DE **cannot file Form 5472 electronically** (correct, verbatim; leave
  posts that say so). For Form 7004 the instructions direct fax/mail; do not write "cannot e-file Form 7004".
- Penalty: $25,000; continuation $25,000 per related party per 30-day period only after 90 days from IRS notification;
  a substantially incomplete form counts as not filed.
- Instructions for Form 1120: the latest is still the **2025** edition. General information-return instructions: still 2025.
- Mileage 2026: 72.5c (1 Jan to 30 Jun), 76c (1 Jul to 31 Dec). **IRS shows no 2027 rate yet.** Do not invent one.
- IRS yearly average exchange rates: the latest table is **2025**. No 2026 table yet. Say so where it matters.
- Texas no-tax-due threshold $2,650,000 for **2026 and 2027**. Delaware LLC tax $400, due 1 June, $200 + 1.5%/month.
- FinCEN BOI: US-formed entities exempt, permanently (final rule, August 2026).
- Our prices: tokens only ({{price.standard}}, {{price.express}}, {{price.additionalYear}}, {{price.ein}}, {{price.itin}}).
  Form 7004 service: no token, link /form-7004-extension. Snapfile is **$49** with automatic checks.

## Review every post for
1. The year logic above. 2. Any fact that is wrong, unsourced or out of date: check against the primary source.
3. House rules: Express = "ready for you to check and sign in under 3 days, 7 days a week"; Standard = "5-7 business days";
"a tax accountant who holds an IRS PTIN"; never IRS-approved/licensed/CPA about us; never "filed in X"; the fax number is the IRS's.
4. Service boundary: "We prepare preventative filings for tax years that are not themselves covered by an IRS penalty notice";
no general notice-response, appeal or negotiation service; own-error carve-out stays. Name enrolled agent, CPA **and** attorney.
5. Attachments: Part V statement is conditional on entries with a foreign related party, not automatic.
6. Broken or missing internal links, contradictions inside the post, clumsy or repetitive sentences that hurt the reader.

## How to edit
- Read **every word** of every assigned post. Surgical edits. No restructuring, no new sections unless a fact needs one.
- **Never change a slug, `date`, `publishAt` or `updated`.** The orchestrator sets `updated` centrally.
- Titles: change only for a stale year or a false claim. Several of these URLs rank, so keep the main query wording.
  fitTitle(seoTitle ?? title) <= 60 characters; description <= 155.
- Do not delete "We are not a CPA firm", "do not give tax advice" or PTIN wording. Some posts have prose pinned by tests
  (grep src/lib/*.test.ts for the slug first). Never edit a test; report it.
- Plain, direct English. No em dashes in new text.
- A figure you cannot verify on a page you opened: do not change it to a new figure. Flag it.
- Own only your assigned posts plus your ledger file. **No git commands. Never run the full test suite.**

## Ledger (required, one row per assigned post, no exceptions)
`docs/reviews/2027-refresh/ledger-<LANE>.md`:
`| slug | words read | verdict (changed / no change needed / flag) | what changed or why it is fine | source checked |`
Write rows as you go, not at the end.

## Verify before reporting
`npx vitest run src/lib/seo-title.test.ts src/lib/blog.test.ts src/lib/blog-price-tokens.test.ts src/lib/blog-aeo-batch2.test.ts`
