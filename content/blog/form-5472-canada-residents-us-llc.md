---
title: "Form 5472 for Canada Residents With a US LLC"
description: "Canadian owners of a US disregarded LLC generally file Form 5472 for years with reportable transactions, even with no revenue. Your SIN is the FTIN."
date: 2026-06-19
updated: 2026-12-22
author: "Form5472 Prep"
tags: ["form-5472", "canada-residents", "foreign-owned-llc", "disregarded-entity"]
readingMinutes: 7
draft: false
---

**Canadian residents who are not US persons and wholly own a US disregarded LLC generally file [IRS Form 5472](https://www.irs.gov/instructions/i5472) with a pro forma Form 1120 for every year the LLC has a reportable transaction with them or another related party**, even when no US tax is due. Enter your SIN as the foreign taxpayer identifying number on Part II line 4b(3); if you have no tax number from any country, the IRS instructions say to write "None" or "N/A" there rather than leaving it blank. If you have an SSN or ITIN, it goes on line 4b(1). If that line is blank, you must **also** enter a reference ID number on line 4b(2): a consistent alphanumeric ID you assign yourself and reuse in every filing year. The reference ID is an additional field, not a substitute for the FTIN. Capital you put in counts as a reportable transaction, and missing the filing risks a $25,000 penalty.

If you're based in Canada and own a US single-member LLC — whether it's a Delaware, Wyoming, or any other state entity — the IRS almost certainly requires you to file **Form 5472** for each year money or other value moves between the LLC and you or another related party. This is not an income tax return. You don't pay US federal income tax on your business profits simply because you own a US LLC. But you do have an **information return** filing obligation, and the penalty for missing it is **$25,000 per form, per year** under [IRC §6038A(d)](https://www.irs.gov/instructions/i5472).

This guide covers what's specific to Canadian residents: what Form 5472 requires from you, what your Social Insurance Number has to do with it, whether the Canada-US tax treaty eliminates the obligation (it doesn't), and what counts as a reportable transaction when you're funding a US business from a Canadian bank account.

---

## TL;DR — What Canadian LLC Owners Need to Know

- **You must file Form 5472** attached to a pro forma Form 1120 if you're a Canadian resident and not a US person, you wholly own a US disregarded LLC, and it had a reportable transaction with you or another related party during the year.
- **Your SIN (Social Insurance Number) is your FTIN** — the Foreign Taxpayer Identification Number required on Form 5472 Part II.
- **The Canada-US tax treaty** reduces withholding on certain income types but does not eliminate the Form 5472 obligation. These are separate regimes.
- **Zero revenue ≠ zero filing.** The wire transfer you made from your TD or RBC account to open your US LLC bank account is a reportable capital contribution.
- **BOI reporting to FinCEN is NOT required** for US-formed LLCs. The exemption began on March 26, 2025, and a final rule effective August 14, 2026 made it permanent. Many online guides haven't caught up with this.
- **The deadline** for a calendar-year LLC is generally April 15, 2027 for tax year 2026, extendable to October 15, 2027 by faxing or mailing [Form 7004](https://www.irs.gov/instructions/i7004) to the Ogden PIN Unit by April 15.

If you want the federal filing handled, [start your Form 5472 filing](/start) — about 15 minutes.

---

## Does this apply to you?

Three conditions must all be true:

1. You wholly own a US single-member LLC that is disregarded for US tax, meaning it has not elected to be taxed as a corporation.
2. You are not a US person — not a US citizen, green card holder, or US tax resident.
3. There was at least one **reportable transaction** between the LLC and you or another related party during the tax year.

Check the second condition separately: living in Canada with no US visa does not settle it, because days spent in the US can make you a US tax resident under the [substantial presence test](https://www.irs.gov/individuals/international-taxpayers/substantial-presence-test). The tricky part is the third — most Canadians who think their LLC is "quiet" actually had at least one reportable transaction.

---

## What counts as a reportable transaction if you're in Canada?

Reportable transactions are defined in [26 CFR §1.6038A-2(b)(3)–(4)](https://www.law.cornell.edu/cfr/text/26/1.6038A-2) and cover any money, property, or services exchanged between the LLC and you or another related party.

**Common examples for Canadian LLC owners:**

- **Sending a wire from your TD, RBC, Scotiabank, or other Canadian bank account** to fund the LLC's [Mercury, Relay, or US bank account](/blog/form-5472-from-mercury-wise-relay-statements) — a capital contribution, reportable
- **Using Wise or Interac e-Transfer** routed into a US-linked account — still a capital contribution if it ends up in the LLC
- **Any time the LLC pays you back** — distributions from the LLC to your Canadian account, reportable
- **Paying the LLC's registered agent fee or state renewal** from your personal Canadian credit card — the LLC owes you that money back, making it either a capital contribution or a loan, both reportable
- **Loans in either direction** — you lending to the LLC, or the LLC lending to you

**What is not a reportable transaction:**

Your Stripe revenue, your client invoices, any payments from unrelated customers into the LLC. That is the LLC's business income and is not reported on Form 5472. The form covers value moving between the LLC and you or another related party, so sales or services to a company you own can be reportable.

---

## Which number is your FTIN if you're in Canada?

Form 5472 Part II asks for your **Foreign Taxpayer Identification Number (FTIN)**. For Canadian individuals, the FTIN is your **Social Insurance Number (SIN)** — the nine-digit number issued by Service Canada and used for tax filing with the Canada Revenue Agency.

Enter your SIN in the FTIN field on Part II. If you are a Canadian corporation (not an individual) that owns the US LLC, then the FTIN for the corporation is its **Business Number (BN)** — the 9-digit registration number assigned by the CRA.

A few things worth clarifying about the SIN on US forms:

- Your SIN **is not** the same as a US Individual Taxpayer Identification Number (ITIN). You don't need to apply for an ITIN just to file Form 5472.
- Form W-8BEN, used for US withholding, is a separate form with its own rules. Its [IRS instructions](https://www.irs.gov/instructions/iw8ben) let you give your foreign tax number on line 6a to claim treaty benefits, instead of a US number on line 5. On Form 5472, your SIN is the correct FTIN for Part II.
- If you have no SIN and no tax number from any other country, enter "None" or "N/A" in the FTIN block. There is no explanation checkbox. Separately, line 4b(2) needs a reference ID whenever line 4b(1) is blank, with or without a SIN.

---

## What about the Canada-US tax treaty?

The Convention Between Canada and the United States of America with Respect to Taxes on Income and on Capital (the "Canada-US Treaty") is a comprehensive double-taxation agreement. It covers things like: reduced withholding rates on dividends (typically 15% rather than 30%), interest (often 0%), and royalties between the two countries; tie-breaker rules for determining residency; and relief from double-taxation on income.

**What the treaty doesn't do:** eliminate the Form 5472 filing obligation. Form 5472 is an **information return**, not a mechanism for calculating or paying tax. The treaty negotiates tax rates between two countries; the IRS's requirement to know about related-party transactions between a US LLC and its foreign owner is separate and not subject to treaty override.

If you're thinking "but my LLC is taxed in Canada, not the US, so I shouldn't need to file anything in the US" — that's a misunderstanding of what Form 5472 is. It reports *transactions*, not taxable income. The US doesn't assert income tax over your LLC profits simply because it's a disregarded entity. It does assert the right to information about money flowing between you and the US entity you own.

---

## What if you own your US LLC through a Canadian holding company?

Some Canadian founders use a structure like: Canadian corporation (e.g., a holding company or operating company) → owns 100% of a US LLC. This is a legitimate structure, especially for founders who have already incorporated in Canada and want a US entity for US business.

In this structure:

- The **Canadian corporation** is the **direct foreign shareholder** in Part II. Its FTIN is its **Business Number (BN)**.
- You, as the individual who owns the corporation, are generally the **ultimate indirect foreign shareholder**, also reported in Part II. Your FTIN is your **SIN**. Each owner with no US identifying number also needs its own reference ID.
- Part III names whichever related party had the reportable transaction. If the LLC dealt with both the corporation and you, prepare a separate Form 5472 for each.
- Reportable transactions include any money flowing between the US LLC and the Canadian corporation (intercompany loans, service fees, management fees, distributions upward to the Canadian parent).

This structure is more complex and often warrants a tax professional who handles cross-border work. The Form 5472 filing itself follows the same mechanics — pro forma 1120 + Form 5472 faxed to Ogden — but the transaction analysis is more nuanced.

---

## What do you actually file?

For each tax year with a reportable transaction, you need:

1. **Pro forma Form 1120**: the LLC's name and address, EIN (item B) and the applicable item E boxes, the only items the Form 5472 instructions require. Write "Foreign-owned U.S. DE" across the top of page 1. Leave income fields blank.

2. **Form 5472**:
   - Part I: LLC's information (EIN, name, address, tax year)
   - Part II: Your information as the foreign shareholder (name, country — Canada — and your SIN as the FTIN)
   - Part III: The related party's details. If you are the related party, that is you again
   - Part IV: Monetary transactions with a foreign related party, including you, such as loan balances (line 17 for amounts borrowed, line 31 for amounts loaned). Report US dollars and attach a schedule of any exchange rates used
   - Part V: Check the box if you had contributions, distributions or other transactions not already in Part IV, and attach a statement
   - Part VII: Additional information, completed on every Form 5472

3. **Part V supporting statement, if required**: describe qualifying transactions with the foreign related party that are not already in Part IV. For example: "Capital contributions from foreign shareholder: $X,XXX."

Sign and date the pro forma Form 1120. Fax the signed package at 300 DPI or higher to the **IRS Ogden PIN Unit at +1-855-887-7737**, or send it by mail to Internal Revenue Service, 1973 Rulon White Blvd, M/S 6112, Attn: PIN Unit, Ogden, UT 84201. There is no e-file option. Do not mail it to a regular IRS service center.

For a calendar-year LLC, the deadline is generally **April 15** of the following year (so April 15, 2027 for tax year 2026), extendable to **October 15** by faxing or mailing [Form 7004](https://www.irs.gov/instructions/i7004) to the same Ogden unit by the original due date.

---

## What if you haven't filed for previous years?

The fix is the **Delinquent International Information Return Submission Procedure (DIIRSP)**. You prepare each missing year's return separately. If you are asserting reasonable cause, you may attach a supporting statement to each late return. The returns go to the IRS Ogden PIN Unit by fax or mail, and our service sends eligible years together in one fax. This route is for taxpayers who are not under a civil examination or criminal investigation and have not already been contacted by the IRS about the missing returns. The IRS may still assess penalties before it considers any statement you attach.

Reasonable cause relief is decided on the facts and circumstances; not knowing about the requirement can be relevant, but it is not enough by itself and relief is not automatic. Earlier is better: if a failure continues more than 90 days after the IRS notifies you, another $25,000 applies per affected related party for each 30-day period, or part of one, after that, on top of the initial penalty.

See our [complete guide to filing late Form 5472 returns](/blog/form-5472-filed-late-never-filed) for the full DIIRSP walkthrough.

---

## Frequently asked questions

**Do I need a US address to file Form 5472?**

No. Your Canadian address goes on Part II as the foreign shareholder's address. Use the LLC's principal office or place of business on the pro forma Form 1120 and Form 5472 Part I, line 1a. That's where the LLC is actually run, which can be outside the US. Spell out the country name and use an address that can receive IRS mail. Leave the state registered agent's address off the forms. ([IRS Form 1120 instructions](https://www.irs.gov/instructions/i1120))

**My US LLC has a Canadian accountant. Can they file Form 5472?**

Yes, if they're familiar with the filing workflow for a foreign-owned disregarded entity. The key requirement is knowing that the return goes to the IRS Ogden PIN Unit by fax or mail and that it must be attached to a pro forma Form 1120.

**Does my LLC need to file a state tax return in addition to the federal Form 5472?**

Possibly. State filing requirements vary. Delaware, for example, charges LLCs a flat $400 annual tax due June 1, with no annual report. Wyoming has an annual report fee. These are state-level obligations separate from the federal Form 5472, and they're typically much simpler. Check the requirements for the state where your LLC is formed.

**I used a Wyoming LLC registered agent service. Does the registered agent file Form 5472 for me?**

No. Registered agent services handle service of process and annual report filings — they're not tax preparers and they don't file Form 5472. You or your tax preparer must handle the Form 5472 filing separately.

**Can I file jointly for multiple tax years in one package?**

No, but you can fax all years in one transmission. Each year requires its own pro forma Form 1120 and Form 5472. If you are asserting reasonable cause, attach the statement to each late return. Our service combines eligible years in one fax with a single cover letter.

---

## The bottom line

If you're a Canadian resident who owns a US single-member LLC, your Form 5472 obligation is the same as any other non-US person who owns a US disregarded entity. The form is not complex, the filing process is straightforward, and the Canada-US treaty doesn't change any of it. Your SIN is your FTIN, your initial bank transfer to the LLC was a reportable capital contribution, and the penalty for not filing is $25,000 per year.

For a broader overview, see [what Form 5472 is and who must file](/blog/what-is-form-5472). If you need to catch up on prior years, the [DIIRSP guide](/blog/form-5472-filed-late-never-filed) covers the process step by step.

Ready to file? [Start your filing here — takes about 15 minutes, fax to the IRS included.](/start)
