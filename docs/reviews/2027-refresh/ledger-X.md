# Ledger, lane X

Words read is the body word count after edits.

| slug | words read | verdict | what changed or why it is fine | source checked |
|---|---:|---|---|---|
| best-form-5472-filing-service-2027 | 2197 | new | Decision page: pick, price test plus four criteria shown in the table, one table, best-for list, six FAQs. Prices of rivals that equal our own ($149, $199, $349) are written as fixed-number tokens such as {{199}}, so they do not move if our price changes. Artwork rendered and viewed. | price-check-2026-12-22.md; Form 5472 instructions (Rev. 12/2026); IRS preparer-credentials page |
| form-5472-filing-service-comparison | 2918 | changed | form5472.online quotes were no longer on its site: replaced, and its 10-business-day turnaround added (was "not stated"). doola sourcing moved to its help-centre price list. All five prices re-dated to 22 December 2026. "Services most buyers actually weigh" removed (unsupported). Part VII and the TY2026 dates added. Links to the new post. | price-check-2026-12-22.md; Form 5472 instructions (Rev. 12/2026); IRS preparer-credentials page |
| stripe-atlas-doola-firstbase-form-5472 | 2298 | changed | "Checked today" in the description and the 18 September dates updated after reopening all three pages and the Firstbase redirect. doola's help article now says Tax and Compliance includes Form 5472. Penalty wording follows the instructions ("will be assessed"). TY2026 dates and house turnaround wording. PATTERNS.md fixes: other related parties, unrelated customers, FTIN plus reference ID, Parts III and VII, rate schedule. "Most founders we hear from" removed (unsupported). Links to the new post. | price-check-2026-12-22.md; Form 5472 instructions (Rev. 12/2026) |
| form-5472-software-turbotax-taxact-hr-block | 2068 | changed + flag | ERROR fixed: said no H&R Block page mentions foreign-owned disregarded entities; its expat article does. TurboTax is now the 2026 edition and its C-Corps "don't support" quote is gone, so removed. Part V statement now conditional. TY2026 dates added. FLAG: TaxAct e-file help page, Intuit help article and forum posts not reopened, so they keep 7 October 2026. | price-check-2026-12-22.md; Form 5472 instructions (Rev. 12/2026); TaxAct, TurboTax and H&R Block pages |

## Second pass: stale competitor claims outside the blog (22 December 2026)

| file | what changed | source checked |
|---|---|---|
| src/app/(marketing)/compare/form-5472-filing-services/page.tsx | IRS-delivery FAQ (5472Direct fax now in its $199 price; form5472.io $7.99 add-on), "30-minute call" text, doola summary and section. Title, H1 and meta unchanged. | price-check-2026-12-22.md, both passes |
| src/lib/landing-pages.ts, doola | Coverage now follows doola's help center (Tax and Compliance includes Form 5472). Removed the quotes and source link from an article that now returns 404. | same |
| src/lib/landing-pages.ts, StartGlobal | FALSE claim fixed in body, table and FAQs: StartGlobal does name, prepare and file Form 5472. FLAG: metaDescription still says its pages do not name the form, because meta was to stay unchanged; the same text is in src/i18n/marketing/en.json (plus de and zh-Hans) and the services snapshot. | same |
| src/lib/landing-pages.ts, Wyoming and Delaware | Stripe Atlas: removed "docs explicitly state", "$100/month" ongoing service and "$5K-equivalent" claims; now quotes Atlas's own page. FLAG: Delaware page still lists a BOI report "one-time at formation", which contradicts its own BOI note. | same |
| src/lib/provider-prices.ts, src/app/sitemap.test.ts | COMPARISON_UPDATED, its label and the pinned sitemap date moved to 22 December 2026. doola product name corrected in FILING_SCOPE; StartGlobal reviewNote filled. | same |

Not mine, still open: src/app/(marketing)/compare/page.tsx line 78 calls doola's service "Tax Filing-only"; doola's price list calls it "Annual IRS Tax Filing". No conflicting competitor claim was found in blog posts owned by other lanes, form-5472-cost included. The four lane X posts were rechecked against PATTERNS.md; no further change was needed.

## Codex round 1 (22 December 2026)

Evidence: "Third pass" in price-check-2026-12-22.md.

| area | result |
|---|---|
| New post, 10 findings | Applied. "For most" removed. Best value is a dated price test with 5472Direct's returning-customer price disclosed. Best service is stated as our own opinion, not from testing. Criteria cut to four, each with a table column; the own-error policy is stated as a fact about us, not ranked. |
| Three older posts | Applied. The TaxAct wording, doola and Firstbase descriptions, Snapfile catch-up years, LLC (not owner) as penalised party, signing date and 300 DPI, e-file FAQs limited to disregarded entities. |
| provider-prices.ts | Applied: 5472Direct tax years, Form5472.online turnaround and rush tiers, form5472.io time removed, tax-usa.net active total, StartGlobal bundled price. |
| StartGlobal blurb | Applied in all five places. No figure in it, because the i18n tests ban prices in catalog prose; the $149-a-month figure is in the page body and price data. |
| landing-pages.ts | Named lines fixed, then the whole file swept for the same faults: 19 pages changed, "updated" set to 22 December 2026 on those pages only. Unsupported "most customers/founders" claims removed where found beside them. |
| compare pages | Snapfile's exclusion disclosed in the answer and above the table. Hub review date and its sitemap pin moved to 22 December 2026. |
| Rejected | Retitling the compare pages for the "2027 filing season": the prices were read in 2026, so "2026 prices" is accurate, and titles were to stay. |
| Not changed | Meta descriptions that say eligible LLCs file "annually" or "each year" (titles and meta were to stay). StartGlobal stays in the "no standalone price" list, not the priced table. |

## Codex round 2 (22 December 2026)

Evidence: "Fourth pass" in price-check-2026-12-22.md; IRS texts in facts-2027. All 24 findings held against their source; none rejected.

| area | result |
|---|---|
| Three blockers | Applied: filing trigger, tax exposure by activity, Wise and FBAR. |
| Landing pages, other named findings | Applied: Atlas year-two total, 83(b), Delaware entry, doola state fee, lowest-price answer, Parts III, V and VII, Form 1040-NR, UAE tax ID, exchange-rate schedule, DIIRSP conditions, fax receipt, continuation penalty per related party, CP 575. |
| Comparison posts, prices, compare pages | Applied to body text. The $2,841 sentence names Form5472.online's no-activity price rather than calling every provider's total "inactive". |
| Full read of landing-pages.ts | Same faults fixed on every page except foreign-owned-llc-tax, which had none. Five metas over 155 characters shortened. |
| Extra | Forms 8804 and 8805 replace Form 8865 for a US LLC with foreign partners. The example page no longer says where an owner loan "would go"; it only names the form lines. |
| Dates | Every changed landing page reads 2026-12-22. |
| Test expectation changed | sitemap.test.ts, /form-5472-penalty pin, 2026-12-13 to 2026-12-22. |
| Not touched | Homepage string s071 ("both forms every year") is on a page outside this lane. Florida and Texas state-tax lines not checked. The software post's meta still says "LLC's package cannot be e-filed" (body text only this round). |

Word counts: 2271 / 3061 / 2136 / 2360. Related tests: 1436 passed in 53 files.
