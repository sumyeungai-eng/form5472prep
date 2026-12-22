---
title: "Form 5472 for India Residents With a US LLC"
description: "Form 5472 for India residents covers the US LLC filing package, PAN-as-FTIN rules, and which owner transactions to report."
date: 2026-05-28
updated: 2026-12-22
author: "Form5472 Prep"
tags: ["form-5472", "india-residents", "foreign-owned-llc", "disregarded-entity"]
readingMinutes: 8
draft: false
---

**Indian residents who are not US persons and wholly own a US disregarded LLC generally file [IRS Form 5472](https://www.irs.gov/instructions/i5472) with a pro forma Form 1120 for every year the LLC has a reportable transaction with them or another related party**, even if the LLC owes no US tax. Enter your PAN (Permanent Account Number) as the foreign taxpayer identifying number on Part II line 4b(3); if you have no tax number from any country, the IRS instructions say to write "None" or "N/A" there rather than leaving it blank. If you have an SSN or ITIN, it goes on line 4b(1). If that line is blank, you must **also** enter a reference ID number on line 4b(2): a consistent alphanumeric ID you assign yourself and reuse in every filing year. The reference ID is an additional field, not a substitute for the FTIN. The penalty for missing the filing is $25,000.

If you're based in India — whether you're a [solo freelancer](/blog/form-5472-freelancers-upwork-fiverr-us-llc), a [SaaS founder](/blog/form-5472-saas-founders), or a consultant who opened a US LLC for Stripe or US banking — the IRS almost certainly requires you to file **Form 5472** for each year money or other value moves between the LLC and you or another related party. This is not an income tax return. You don't pay US federal income tax on your business profits just because your LLC is a US entity. But you do have an **information return** filing obligation, and the penalty for missing it is **$25,000 per form, per year**.

This guide covers everything specific to India residents: what to file, how your PAN number factors in, whether the India–US tax treaty eliminates the obligation (it doesn't), and what to know about recent regulatory changes.

---

## TL;DR — India-Resident LLC Owners and Form 5472

- **You must file Form 5472** if you're an India resident and not a US person, you wholly own a US disregarded LLC, and it had a reportable transaction with you or another related party during the year.
- **Your Indian PAN number is your FTIN** (Foreign Taxpayer Identification Number) on the form.
- **The India–US tax treaty** reduces withholding rates on certain income categories but does not eliminate the Form 5472 filing obligation.
- **Zero revenue doesn't mean zero filing.** The initial transfer you made to open your US bank account is a reportable capital contribution.
- **BOI reporting to FinCEN is NOT required** for US-formed LLCs. The exemption began on March 26, 2025, and a final rule effective August 14, 2026 made it permanent. Guides that still say you must file are out of date.
- **The US remittance excise tax (IRC §4475) does not reach ordinary bank transfers** from your LLC to your Indian account — the 1% tax can apply to consumer remittances paid for with cash, a money order, a cashier's check or a similar physical instrument.
- **Want the federal filing handled?** [Start your Form 5472 package](/start) after gathering the LLC EIN and owner ledger.

---

## Does the filing requirement apply to you?

Three conditions must all be true:

1. You wholly own a US single-member LLC that is disregarded for US tax, meaning it has not elected to be taxed as a corporation.
2. You are not a US person — not a US citizen, green card holder, or US tax resident.
3. There was at least one **reportable transaction** between the LLC and you or another related party during the tax year.

Check the second condition separately: living in India with no US visa does not settle it, because days spent in the US can make you a US tax resident under the [substantial presence test](https://www.irs.gov/individuals/international-taxpayers/substantial-presence-test). The tricky part is the third — "reportable transactions" are broader than most people assume, and most Indian founders who think their LLC is dormant actually had at least one.

---

## What counts as a reportable transaction?

Reportable transactions are defined in [26 CFR §1.6038A-2(b)(3)–(4)](https://www.law.cornell.edu/cfr/text/26/1.6038A-2) and cover any money, property, or services exchanged between the LLC and you or another related party.

**Common examples for India-based founders:**

- **Transferring money from your Indian bank account to the LLC's US bank account** — this is a capital contribution and is reportable
- **Using Wise or Remitly** to fund the LLC's Mercury, Relay, or Brex account — same thing, capital contribution
- **Any distributions the LLC pays back to your Indian bank account** — reportable
- **Payments the LLC makes to you for services** (for example, a consulting fee from the LLC to yourself as an individual) — reportable
- **Loans in either direction** — if you lend money to the LLC or the LLC lends to you, both are reportable

**What is not a reportable transaction:**

Revenue going into the LLC from unrelated customers — your Stripe payments, your client invoices, your SaaS subscription revenue — is not a reportable transaction. The form covers value moving between the LLC and you or another related party, so sales or services to a company you own can be reportable.

---

## Which number is your FTIN if you're in India?

Form 5472 Part II asks for the foreign shareholder's **Taxpayer Identification Number** and a **Foreign Taxpayer Identification Number (FTIN)**. For Indian residents, the FTIN is your **PAN (Permanent Account Number)** — the 10-character alphanumeric ID issued by the Income Tax Department of India.

If you have a PAN, enter it in the FTIN field on Part II line 4b(3). If you have no PAN and no tax number from any other country, the IRS instructions say to enter "None" or "N/A" in the FTIN block rather than leaving it blank. If you have no US identifying number on line 4b(1), you also need a consistent reference ID number on line 4b(2).

You do not need to obtain a US Individual Taxpayer Identification Number (ITIN) just to file Form 5472, unless you have other US filing obligations that require one.

---

## Does the India–US tax treaty eliminate the filing obligation?

No. The India–US Double Taxation Avoidance Agreement (DTAA) covers income tax — it determines whether certain income is taxed in India, the US, or both, and at what rates. It doesn't touch the Form 5472 obligation at all.

Form 5472 is an **information return**, not a tax payment mechanism. The IRS uses it to understand related-party transactions, not to calculate tax. The treaty has nothing to do with whether you need to file it. See [who must file Form 5472](/do-i-need-to-file-form-5472) for the test that does apply.

Similarly, if you qualify for treaty benefits that reduce your US withholding on dividends or royalties, that doesn't change your Form 5472 obligations. The two things are entirely separate.

---

## Do you still need to file a BOI report?

Until early 2025, most foreign-owned US LLCs were expected to file a Beneficial Ownership Information (BOI) report with FinCEN under the Corporate Transparency Act.

On March 26, 2025, the Treasury Department issued an **interim final rule** that **exempted all US-formed entities** — including domestic LLCs formed in Wyoming, Delaware, New Mexico, Florida, or any other US state — from the BOI filing requirement. Only foreign-formed entities that register to do business in the US still need to file ([Federal Register notice](https://www.federalregister.gov/documents/2025/03/26/2025-05199/beneficial-ownership-information-reporting-requirement-revision-and-deadline-extension)). FinCEN then issued a **final rule**, effective 14 August 2026, that made this exemption permanent rather than interim.

If you formed your LLC in a US state (which is the typical structure for Indian founders accessing Stripe and US banking), **you do not need to file a BOI report**. A large number of online guides and advisors still say you do — they haven't been updated since the rule change. The exemption is real, permanent, and in effect.

This has nothing to do with Form 5472, which is still fully required. The BOI exemption only covers the FinCEN BOI reporting obligation.

---

## How does the US remittance tax affect you?

The One Big Beautiful Bill Act added a 1% federal excise tax on remittance transfers (IRC §4475) for transfers occurring after 31 December 2025. It is narrower than most summaries suggest: it applies **only** when the sender funds the transfer with cash, a money order, a cashier's check, or a similar physical instrument handed to a remittance transfer provider. Transfers funded by withdrawal from an account at a US financial institution, or with a US-issued debit or credit card, are **expressly excluded**. An ordinary wire or ACH from your LLC's own US business bank account to your Indian bank account is therefore outside the tax. Source: [IRS guidance on the remittance transfer tax](https://www.irs.gov/newsroom/treasury-irs-provide-penalty-relief-for-remittance-transfer-providers-who-fail-to-deposit-excise-tax-under-the-one-big-beautiful-bill).

If you send money from the LLC's US bank account to your Indian bank account by wire or ACH, the 1% tax does not apply. It can apply when a consumer pays a money-transfer provider with cash, a cashier's check or a similar physical instrument.

---

## What do you actually need to file?

**For each tax year** with a reportable transaction:

1. **Pro forma Form 1120**: the LLC's name and address, EIN (item B) and the applicable item E boxes, the only items the Form 5472 instructions require. Write "Foreign-owned U.S. DE" across the top of page 1. Leave income and deduction fields blank.

2. **Form 5472**:
   - Part I: The LLC's information (EIN, name, address, tax year)
   - Part II: Your information as the foreign shareholder (name, country of residence — India — PAN number as FTIN)
   - Part III: The related party's details. If you are the related party, that is you again
   - Part IV: Monetary transactions with a foreign related party, including you, such as service fees and loan balances (line 17 for amounts borrowed, line 31 for amounts loaned). Report US dollars and attach a schedule of any exchange rates used
   - Part V: Check the box if you had capital contributions, distributions or other transactions not already in Part IV, and attach a statement
   - Part VII: Additional information, completed on every Form 5472

3. **Part V supporting statement, if required**: describe qualifying transactions with the foreign related party that are not already in Part IV. For example: "Capital contributions from foreign shareholder: $3,000."

Sign and date the pro forma Form 1120. Fax the signed package at 300 DPI or higher to the **IRS Ogden PIN Unit at +1-855-887-7737**, or mail it to Internal Revenue Service, 1973 Rulon White Blvd, M/S 6112, Attn: PIN Unit, Ogden, UT 84201. There is no e-file option for this filing type, and you cannot mail it to a regular IRS service center.

For a calendar-year LLC, the deadline is generally **April 15** of the year following the tax year (April 15, 2027 for tax year 2026), extendable to **October 15** by faxing or mailing Form 7004 to the same Ogden unit by the original due date.

---

## What if you've missed previous years?

The fix is the **Delinquent International Information Return Submission Procedure (DIIRSP)**. You prepare each missing year's return separately. If you are asserting reasonable cause, you may attach a [reasonable cause statement](/form-5472-reasonable-cause-statement) to each late return. The returns go to the IRS Ogden PIN Unit by fax or mail, and our service sends eligible years together in one fax. This route is for taxpayers who are not under a civil examination or criminal investigation and have not already been contacted by the IRS about the missing returns. The IRS may still assess penalties before it considers any statement you attach.

Not knowing about the requirement can be relevant, but it does not establish reasonable cause by itself. Explain what happened, the evidence you have and what you have done to put it right. Relief is decided case by case. It is better to file before the IRS sends a notice: if a failure continues more than 90 days after the IRS notifies you, another $25,000 applies per affected related party for each 30-day period, or part of one, after that. See our [late-filing guide](/blog/form-5472-filed-late-never-filed) for the full playbook.

---

## Frequently asked questions

**Do I need a US address to file Form 5472?**

No. Your Indian address goes on Form 5472 Part II as the foreign shareholder's address. Use the LLC's principal office or place of business on the pro forma Form 1120 and Form 5472 Part I, line 1a. That's where the LLC is actually run, which can be outside the US. Spell out the country name and use an address that can receive IRS mail. Leave the state registered agent's address off the forms. ([IRS Form 1120 instructions](https://www.irs.gov/instructions/i1120))

**My LLC is registered in Delaware but I've never set foot in the US. Do I still need to file?**

Yes, if it had a reportable transaction that year. The obligation follows ownership and transactions, not physical presence. A disregarded Delaware LLC owned 100% by a non-US person who has never visited the US still files Form 5472 for any year with a reportable transaction.

**Do I need to report my LLC on my Indian income tax return?**

That's a question for an Indian tax advisor, not the IRS. Your Indian income tax obligations depend on whether income earned by the US LLC is considered your income under Indian tax law. Form 5472 is a US-only filing and doesn't interact with your Indian return.

**I use Razorpay or a PayPal India account to receive money from the LLC. Does that matter?**

Any transfer from the LLC to you — regardless of the payment channel — is a reportable transaction. Whether it comes via wire, PayPal, Wise, or any other method, what matters is that money moved from the LLC to you personally.

**What if I co-own the LLC with another Indian resident?**

A single-member LLC has exactly one owner. If there are two of you, the entity is likely treated as a multi-member partnership, which has different filing requirements (Form 1065, not a pro forma 1120). Clarify the ownership structure before filing.

---

## The bottom line

The Form 5472 obligation applies to Indian residents exactly as it does to anyone else who is a non-US person owning a US single-member LLC. The form isn't complex — three pages, plus a supporting statement where Part V applies. The penalty for ignoring it is not.

Use your PAN number as your FTIN, remember that the BOI obligation has been lifted for US-formed LLCs, and, for a calendar-year LLC, generally file by April 15 (or October 15 with a timely Form 7004). The penalty for ignoring the federal package is **$25,000 per form, per year** (IRC §6038A(d)).

For a broader overview of the form, see [what Form 5472 is and who must file](/blog/what-is-form-5472). If you have missed years to sort out, the [late-filing guide](/blog/form-5472-filed-late-never-filed) covers DIIRSP step by step.

Standard filing is {{price.standard}} (5-7 business days), Express {{price.express}} (ready for you to check and sign in under 3 days, 7 days a week), +{{price.additionalYear}} per additional past tax year — IRS fax delivery included on both.

We are not a CPA firm and do not give tax advice. We prepare and submit the US information return accurately.

Ready to file your Form 5472? [Start here — takes about 15 minutes](/start).
