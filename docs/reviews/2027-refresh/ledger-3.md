# Lane 3 ledger

Reviewed December 22, 2026. Word counts are of the original file (wc -w).

| slug | words read | verdict | what changed or why it is fine | source checked |
|---|---|---|---|---|
| us-llc-vs-estonia-ou-vs-uae-company-digital-nomads | 2307 | changed | No year-bound claims. Estonian 6-month report and TSD 10th-day rule, UAE 9-month return and 3-month registration all still match. Codex round 1: pattern fixes to the US section only (see below). | live rik.ee, emta.ee, mof.gov.ae, Ministerial Decision 84/2025, tax.gov.ae; facts-2027/i5472.txt |
| wyoming-vs-new-mexico-vs-delaware-llc-digital-nomads | 2341 | changed + flag | Delaware $400, June 1, $200 + 1.5% and Wyoming $60 still correct. The note that corp.delaware.gov/frtax/ still showed $300 is dated 18 Sep 2026; that page refused my automated fetch, so I could not re-check it. Codex round 1: pattern fixes made (see below); the Delaware flag stands. | facts-2027/de.txt; live sos.wyo.gov FAQ; legis.delaware.gov HB 400; facts-2027/i5472.txt |
| ein-address-change-form-8822-b | 929 | no change needed | Lines, 60-day rule, 4 to 6 weeks and mailing address match the current form (still Rev. December 2019). | live Form 8822-B PDF |
| ein-application-checklist-foreign-owned-llc | 890 | changed | Line 7b to 7d (3 places). Added caveat that phone may not be open to a US-formed LLC. | facts-2027/iss4.txt (Rev. December 2026); live Form SS-4 PDF; live irs.gov EIN page |
| ein-application-rejected-reference-number-101 | 2200 | changed | Lines 7a/7b to 7c/7d. Phone caveat; fax or mail given as the dependable route. | facts-2027/iss4.txt (Rev. December 2026); live Form SS-4 PDF; live irs.gov EIN page |
| ein-cost-irs-free-vs-service | 816 | changed | Line 7b to 7d; replaced a 404 IRS link; phone caveat. | facts-2027/iss4.txt (Rev. December 2026); live Form SS-4 PDF; live irs.gov EIN page |
| ein-for-foreign-owned-llc-without-ssn | 2491 | changed | Factual errors fixed: said line 7b could be left blank (an entry is required); told readers to put the registered agent address on line 5 and the formation state on line 6; wrong line 10 reason; line 3 blank. Added 9b (now all entities). 7a/7b to 7c/7d. Phone caveat. | facts-2027/iss4.txt (Rev. December 2026); live Form SS-4 PDF; live irs.gov EIN page |
| ein-for-stripe-amazon-paypal-seller-account | 2271 | changed | "For a 2026 seller launch" made undated. Rest matches. | live irs.gov EIN page; facts-2027/iss4.txt |
| ein-processing-time-international-applicants | 811 | changed | Queue snapshot updated: fax 9 to 5 business days, paper still 30 days, dated December 22, 2026. Removed leftover "refreshed before publication" note. 7b to 7d; handwritten signature; phone eligibility corrected. | live IRS processing-status page; facts-2027/iss4.txt (Rev. December 2026); live Form SS-4 PDF |
| ein-responsible-party-foreign-owned-llc | 847 | changed | Lines 7a/7b to 7c/7d, incl. description and heading; replaced a 404 IRS link. | facts-2027/iss4.txt (Rev. December 2026); live Form SS-4 PDF; live responsible-parties page |
| ein-third-party-designee-apply-on-your-behalf | 2344 | changed | Lines 7a/7b to 7c/7d; "2026 application" undated; added handwritten-signature rule for designee authority. | facts-2027/iss4.txt (Rev. December 2026); live Form SS-4 PDF |
| form-5472-ein-pending-deadline | 1526 | changed | Example timeline moved from TY2025 to TY2026 (due April 15, 2027; extended October 15, 2027). "2025 Form 1120 instructions" kept: still the latest edition. | facts-2027/i5472.txt, i7004.txt, iss4.txt; SPEC |
| form-5472-no-ein-yet-what-to-do | 1857 | changed | SS-4 instructions revision to December 2026; corrected a quotation of the online conditions that no longer matches; phone no longer presented as the open or fastest route. Form 5472 instructions still silent on a missing DE EIN. | facts-2027/iss4.txt, i5472.txt, i7004.txt; live irs.gov EIN page |
| how-to-fill-out-form-ss-4-foreign-owned-llc | 2282 | changed | Updated to the December 2026 form. Factual errors fixed: line 9b was "leave blank" (now the formation state); lines 2 and 3 N/A, not blank. 7a/7b to 7c/7d; handwritten signature with a designee; phone caveat. | facts-2027/iss4.txt (Rev. December 2026); live Form SS-4 PDF |
| how-to-fill-out-form-w-7-nonresident-llc-owner | 2282 | changed | Matches the current W-7 and instructions (still Rev. December 2024). Codex round 1: closing line no longer calls the CAA ours. | facts-2027/iw7.txt; live Form W-7 PDF; src/app/(marketing)/itin/page.tsx |
| irsn-vs-itin-rejected-w7 | 1007 | no change needed | IRSN, CP566 and CP567 statements match. | facts-2027/iw7.txt; live CP566 and CP567 pages |
| is-it-safe-to-use-an-ein-service | 2245 | changed | SS-4 instructions revision (3 places); 7a/7b to 7c/7d; "in 2026" removed from a heading. Burden hours unchanged. | facts-2027/iss4.txt (Rev. December 2026); live Form SS-4 PDF |
| itin-application-checklist-nonresidents | 959 | no change needed | Document and reason rules match. | facts-2027/iw7.txt; live ITIN supporting-documents page |
| itin-application-rejected-cp567-cp566 | 2286 | changed | "As an IRS-authorised CAA, we verify" was a false claim about us; now says we forward to one, as on /itin. 45-day and 60-day figures match. | live CP566 and CP567 pages; facts-2027/iw7.txt; src/app/(marketing)/itin/page.tsx |
| itin-caa-vs-mail-vs-tac | 757 | no change needed | Routes, addresses and CAA limits match. | live how-to-apply and supporting-documents pages |
| itin-cost-irs-fee-caa-service | 807 | no change needed | "Not issued solely for a bank account, ecommerce or starting a business" confirmed. | live IRS Topic 857 |
| itin-name-change-marriage-passport | 981 | changed | Replaced "contact the IRS to confirm" with the published procedure: letter plus proof to the Austin ITIN Operation. | live IRS ITIN page |
| itin-nonresident-rental-property | 882 | no change needed | Net election and ITIN points match; no stale year. | live IRS nonresident real-property page; facts-2027/iw7.txt |
| itin-nonresident-spouse-joint-return-w7 | 1083 | no change needed | Election and W-7 rules match. | live IRS nonresident-spouse page; facts-2027/iw7.txt |
| itin-processing-time-status-delays | 770 | changed | Queue snapshot updated from July 2026 to December 2026, dated December 22, 2026. Removed "before publication" note. | live IRS processing-status page |
| itin-refund-30-percent-withholding-1042-s | 2297 | no change needed | Refund time limit (3 years / 2 years) matches; no stale year. | live IRS refund time-limit page |
| itin-renewal-expired-itin-what-to-do | 2141 | changed | Status table and dates corrected in Codex round 1 to the IRS manual examples: 2022 expires December 31, 2026; 2023 is still active on January 1, 2027. The round 1 entry showing 2023 as expired was wrong. | facts-2027/iw7.txt; live Topic 857; law.cornell.edu 26 USC 6109; live IRM 3.21.263.8.2 |
| itin-required-form-5472 | 815 | changed | Line 7b to 7d; phone only "in some cases". FTIN and reference ID rules match. | facts-2027/i5472.txt, iss4.txt |
| itin-without-passport-alternative-documents | 987 | no change needed | 13 documents, two-document rule and certification rules match. | facts-2027/iw7.txt; live supporting-documents page |
| lost-ein-147c-letter-replacement | 2215 | changed | Added the Entity transcript as an IRS-listed way to confirm an EIN. Phone numbers match. | live irs.gov EIN page; live CP575 and international help pages |
| new-ein-llc-ownership-structure-change | 1872 | changed | Replaced a 404 IRS link. Rules table matches. | live when-to-get-a-new-EIN page |
| tax-extension-without-itin | 957 | no change needed | "ITIN TO BE REQUESTED" procedure confirmed. | live IRS ITIN page; facts-2027/iw7.txt |

## Codex round 1

| # | finding | result | reason / source |
|---|---|---|---|
| 1 | itin-renewal, 2023 row (blocker) | applied | IRM 3.21.263.8.2 example: December 31, 2026 covers ITINs not on 2023, 2024 or 2025 returns. 2023 row is now Active. |
| 2 | itin-renewal, note under the table | applied | Now says a timely 2023 user need not renew before filing for 2026, and why some IRS pages read a year earlier. |
| 3 | itin-renewal, last used 2022 | applied | December 31, 2025 changed to December 31, 2026 in every place, including FAQ and Scenario 1. |
| 4 | itin-renewal, 2028 date in table | applied | No 2028 date left. 2021 row (December 31, 2025) follows the same IRM examples. |
| 5 | is-it-safe, line 7d shows "foreign" | applied, reworded | Our SS-4 code leaves the line blank when intake is blank, so the post tells the reader to check it. |
| 6 | is-it-safe, drawn signature | applied in part | Added the handwritten-signature rule from the SS-4 instructions. Rejected rewriting the sentence on our own signing: PATTERNS item 14 forbids it. Owner flag below. The IRM section Codex cited is about application status, not this rule. |
| 7 | no-ein, online eligibility | applied | LLC needs a responsible party with SSN or ITIN; US territories added. IRS online EIN page. |
| 8 | no-ein, try the phone first | applied | IRM 21.7.13 tells phone staff to send domestic applicants to the other methods. Same correction made to the shared phone caveat in all seven posts that carry it. |
| 9 | no-ein, wait for EIN before extension | applied | Decide before the due date either way; fax or mail Form 7004. IRM 3.11.212.8.4(2) allows EIN research or assignment for an unnumbered Form 7004, but that is staff procedure, so the post does not promise it. |
| 10 | ein-101, "foreign" condition | applied | Needs no SSN/ITIN and ineligibility for both. |
| 11 | ein-101, online FAQ | applied | Yes only with an ITIN and a US principal place of business. |
| 12 | ein-for-foreign, intro and fax numbers | applied | Ineligibility added; 855-641-6935 added for LLCs with a US base, also in three sibling posts. |
| 13 | ein-for-foreign, must file | applied | Now conditional on a reportable transaction. |
| 14 | ein-for-foreign, online closed to non-residents | applied | Closed for lack of SSN/ITIN or a non-US principal place of business. |
| 15 | ein-for-foreign, company owner | applied | Name the individual who ultimately owns or controls it. |
| 16 | ein-for-foreign, line 11 | applied | Actual start or acquisition date; US date for foreign applicants. |
| 17 | ein-for-foreign, line 13 | applied | Highest headcount expected in the next 12 months. |
| 18 | cp567, "our IRS-authorised CAA" | applied | Same wording also fixed in itin-renewal and the W-7 post. |
| 19 | itin-required, plan wording | applied | Preparation time separated from fax and receipt; 7 days a week added. |

Pattern check: all 32 posts swept for the 16 patterns; posts fixed per pattern (a post can count under several):

| pattern | posts fixed |
|---|---|
| 1 Form 7004 fax or mail | 3 (us-llc-vs-estonia, wyoming, no-ein) |
| 2 unrelated customers | 2 (us-llc-vs-estonia, wyoming) |
| 3 owner or another related party | 3 (us-llc-vs-estonia, wyoming, ein-for-foreign) |
| 4 FTIN and reference ID | 4 (us-llc-vs-estonia, wyoming, ein-for-foreign, itin-required) |
| 5 Part III and Part VII | 1 (wyoming) |
| 8 schedule of rates | 2 (us-llc-vs-estonia, wyoming) |
| 9 fax receipt | 1 (itin-required) |
| 13 generally / calendar-year | 1 (us-llc-vs-estonia) |
| 14 sign and date | 2 (us-llc-vs-estonia, wyoming) |
| 16 Express wording | 4 (us-llc-vs-estonia, wyoming, ein-for-foreign, itin-required) |
| 6, 7, 10, 11, 12, 15 | 0 (no wrong wording found) |

Owner flags: the EIN product still fills the December 2025 SS-4 (`public/forms/fss4.pdf`, labels in `src/lib/pdf/ss4Options.ts`); a blank tax-number answer prints a blank line, not "foreign"; the intake uses a drawn signature while the SS-4 instructions require a handwritten one for third-party designee authority.

## Codex round 2

The other findings in r2-review-B.md name posts outside this lane.

| # | finding | result | reason |
|---|---|---|---|
| 1 | ein-for-foreign, online table row | applied | Now conditional, matching the text above it. |
| 2 | ein-for-foreign, lines 7c-7d heading | applied | SSN or ITIN, or "foreign". EIN removed: government entities only. |
| 3 | ein-101, action table | applied | Destination now chosen by the LLC's location. |
| 4 | ein-cost, phone offered | applied | US-formed LLC run from abroad: fax or mail. |
| 5 | SS-4 walkthrough, fax and mail steps | applied | Both now use the location test in the SS-4 instructions; EIN Operation address added. |
| 6 | ein-responsible-party, service offer | applied | Neutral wording, no SS-4 line number. |
| 7 | is-it-safe, signature | applied | IRS handwritten rule stated for any provider, "including us"; our drawn signature described separately, with no claim that it does or does not satisfy the rule. Codex's own sentence was not used, on the coordinator's instruction. |
| 8 | itin-required, "None" or "N/A" | applied | Turns on having no foreign tax number, even with a US number (i5472 FTIN rule). |

Same faults found elsewhere in the 32 posts and fixed: ein-application-checklist, form-5472-no-ein-yet, ein-101 body and FAQ, and ein-for-foreign gave one mailing address or an incomplete location test; ein-processing-time, ein-third-party-designee, itin-required and ein-cost still suggested phone or international handling for a US-formed LLC. The location test is quoted from the SS-4 instructions: legal residence, principal place of business, or principal office or agency in a state or DC.

Open owner decision: how the EIN product obtains the handwritten signature the SS-4 instructions require for third-party designee authority. The intake currently collects a signature drawn on screen. The posts take no position on it.
