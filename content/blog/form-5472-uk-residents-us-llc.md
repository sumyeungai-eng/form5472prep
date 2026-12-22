---
title: "Form 5472 for UK Residents With a U.S. LLC"
description: "Form 5472 for UK residents covers the annual filing package for a foreign-owned US LLC, reportable transactions, deadlines, and late-filing consequences."
date: 2026-05-21
updated: 2026-12-22
author: "Form5472 Prep"
tags: ["form-5472", "uk-residents", "foreign-owned-llc", "disregarded-entity"]
draft: false
---

**A UK resident who is not a US person and wholly owns a US LLC that is disregarded for US tax must file IRS Form 5472 with a pro forma Form 1120 for every year the LLC has a reportable transaction with its owner or another related party**, even with zero US tax to pay. Enter your UK tax identifier on Part II line 4b(3): your Unique Taxpayer Reference (UTR), or your National Insurance number if you have no UTR. If you have no tax number from any country, the IRS instructions say to write "None" or "N/A" there rather than leaving it blank. If you hold an SSN or ITIN, it goes on line 4b(1). If you do not, you must **also** enter a reference ID number on line 4b(2) — a consistent alphanumeric ID you assign yourself and reuse in every filing year. The reference ID is an additional field, not a substitute for the FTIN.

If you're based in the UK and you own a US single-member LLC — Wyoming, Delaware, New Mexico, it doesn't matter — the IRS almost certainly requires you to file **Form 5472** for any year with a reportable transaction, which in practice is most years. This is not an income tax return. You don't pay anything. But the penalty for not filing is **$25,000 per form, per year**, with no cap on continuation penalties.

This guide covers exactly what applies to UK residents specifically: what to file, what counts as a reportable transaction (including Wise transfers), when it's due, and what's changed recently with BOI reporting.

---

## TL;DR — Key Facts for UK LLC Owners

- **You must file Form 5472** if you're a UK resident and not a US person, you own a US single-member LLC with no corporate tax election, and it had a reportable transaction with you or another related party during the year.
- **The filing vehicle** is Form 5472 attached to a pro forma Form 1120 (a mostly blank US corporate return with "Foreign-Owned U.S. DE" written across the top).
- **The deadline** for a calendar-year LLC is generally April 15 of the following year, extendable to October 15 by faxing or mailing Form 7004 by April 15.
- **Zero revenue does not mean zero filing obligation.** The capital you wired into the LLC when you opened it is a reportable transaction.
- **BOI reporting to FinCEN is NOT required** for US-formed LLCs as of March 26, 2025 — most guides you'll find online have this wrong.
- **Want the filing handled?** [Start your Form 5472 package](/start), or review [what Form 5472 is](/blog/what-is-form-5472) first.

---

## Does this apply to you?

Three things need to be true:

1. You own a US single-member LLC that has not elected to be taxed as a corporation.
2. You are not a US person — meaning you're not a US citizen, green card holder, or US tax resident.
3. There was at least one **reportable transaction** between the LLC and you or another related party during the tax year.

If all three are true, you must file. Living in the UK, not having a US bank account, not having any US customers — none of that changes the obligation.

The tricky one is point three. "Reportable transaction" is broader than most people expect. It is not just revenue.

---

## What counts as a reportable transaction if you're in the UK?

Reportable transactions are defined in [26 CFR §1.6038A-2(b)(3)–(4)](https://www.law.cornell.edu/cfr/text/26/1.6038A-2) and cover any money, property, or services exchanged between the LLC and you or another related party.

**Things that count:**
- The initial wire from your UK bank account to open the LLC's US bank account (a capital contribution)
- Any further transfers you make into the LLC from your UK account
- Any distributions the LLC pays back to your UK account
- Payments the LLC makes to you for services (e.g. a consulting fee)
- Loans in either direction between you and the LLC

**Things that don't count:**
- Revenue from unrelated customers hitting the LLC's bank account
- Stripe, PayPal, or Paddle payouts that stay within the LLC
- Operating expenses the LLC pays to unrelated third parties

A concrete example: you're a UK-based developer. You opened a Wyoming LLC to receive USD payments from US clients. To open the Mercury account, you wired £500 ($630) from your Barclays account. That wire is a reportable transaction. The $50,000 of client revenue sitting in Mercury is not. But when you send any of it back to yourself via Wise, that distribution is a reportable transaction.

**Wise transfers specifically:** A Wise or Revolut transfer from the LLC's US account to your UK personal account is a distribution — reportable. A transfer from your UK account into the LLC is a contribution — also reportable. The IRS doesn't care what payment rail you use.

---

## What do you actually have to file?

Two documents, submitted together:

**1. Pro forma Form 1120** — this is the US corporation income tax return, but you don't fill most of it in. You complete only the LLC's name and address, EIN (item B) and the applicable item E boxes, the items the Form 5472 instructions require, and write **"Foreign-Owned U.S. DE"** in bold across the top of page 1. That's it. No income figures. No deductions. It's purely a structural envelope for Form 5472.

**2. Form 5472** — the actual information return. You fill in:
- Part I: the LLC's details
- Part II: the foreign owner's details (you, with your UK address and tax identifier)
- Part III: the related party the transactions were with, usually you again. Each related party needs its own Form 5472
- Part IV / V / VI: the reportable transactions. Part IV takes monetary amounts with foreign related parties in US dollars, including owner loans, with a schedule of the exchange rates used if you converted from pounds. Part V is a box plus an attached statement for contributions, distributions and similar items not already in Part IV, and Part VI covers nonmonetary and less-than-full-consideration transactions with foreign related parties. Parts IV and VI are not completed for a US related party
- Part VII: additional questions, with amounts and statements where they apply (for example, customs-value differences on goods imported from a foreign related party, lines 37 to 38c)

Form 5472 has no signature line. You sign and date the pro forma Form 1120.

You attach Form 5472 to the pro forma 1120 and file them together.

---

## When is it due, and how do you actually file?

**Deadline:** for a calendar-year LLC, generally April 15 of the year following the tax year. For the 2026 tax year, that's April 15, 2027.

**Extension:** Fax or mail Form 7004 to the same Ogden PIN Unit by April 15, with "Foreign-owned U.S. DE" across the top, and you get an automatic 6-month extension to October 15, 2027. No explanation required, just the form.

**Method:** You cannot e-file. The IRS does not accept electronic filing for foreign-owned disregarded entity returns. Your options are:

- **Fax** (faster, recommended): fax to the IRS Ogden PIN Unit at **+1-855-887-7737**, minimum 300 DPI resolution. Keep the timestamped receipt as evidence of transmission. It does not show that the IRS accepted the return or that it was complete.
- **Mail:** 1973 Rulon White Blvd, M/S 6112, Attn: PIN Unit, Ogden, UT 84201. Certified mail is advisable — you'll want proof of postmark.

---

## The penalty — what it actually costs UK founders

IRC §6038A(d) sets a **$25,000 penalty** per Form 5472, per year. You don't have to do anything special to trigger it — miss the deadline, and the penalty applies. If you file late, the IRS can assess it systemically while processing the return.

Worse: if the IRS sends you a notice and you still haven't filed 90 days after it was mailed, you owe an additional **$25,000 per affected related party for each 30-day period, or part of one,** after that 90-day window. There is no cap.

So a UK founder who hasn't filed for three years, gets an IRS notice, and ignores it for another six months could realistically face penalties in the hundreds of thousands of dollars on a business that never turned a profit.

The mistake we see most often: people assume that because the LLC had no US income, no US tax return is required, so nothing needs to happen. That logic applies to income tax. Form 5472 is an information return — it reports transactions, not taxable income. The two obligations are completely separate.

**Already missed a year?** If the IRS has not contacted you about the missing returns, and you are not under IRS examination or criminal investigation, file under the [delinquent international information return procedures](/diirsp) (often called DIIRSP). You can attach a [reasonable cause statement](/form-5472-reasonable-cause-statement), but the IRS may assess a penalty before it considers the statement, and you may have to send it again in reply to a notice. It is not a free pass, but filing late with a well-supported statement is better than not filing at all.

---

## Ready to get it filed?

Form5472 Prep prepares your Form 5472 and pro forma Form 1120, writes a reasonable-cause statement from your facts for any late year without an IRS penalty notice, and faxes the signed package to the IRS Ogden PIN Unit on your behalf.

> **Standard filing is {{price.standard}} (5-7 business days), Express is {{price.express}} (ready for you to check and sign in under 3 days, 7 days a week), and each additional past tax year is +{{price.additionalYear}} — IRS fax delivery included.** Takes about 15 minutes. 100% money-back guarantee if we fail to submit.
>
> [Get your Form 5472 filed →](/start)

---

## What about BOI reporting to FinCEN?

Many guides you'll find online — including some published by US CPAs — still instruct UK LLC owners to file a Beneficial Ownership Information (BOI) report with FinCEN under the Corporate Transparency Act.

**This is outdated.** On March 26, 2025, FinCEN revised its rules to exempt all US-formed entities from BOI reporting. A Wyoming LLC or Delaware LLC formed under US state law is a domestic entity — it is now exempt from FinCEN BOI filing.

The remaining BOI obligation applies only to **foreign companies** (formed under the law of a foreign country) that have registered to do business in a US state. A UK-resident who owns a Wyoming LLC does not trigger this obligation — the LLC itself is the US entity, and it's now exempt.

*Note: This rule was originally published as an interim final rule. FinCEN has since issued a final rule, effective 14 August 2026, making the exemption permanent — confirm at [fincen.gov/boi](https://www.fincen.gov/boi) if anything changes.*

---

## What about UK tax on your LLC income?

A common question, though technically outside the scope of Form 5472: do you owe UK tax on what the US LLC earns?

Short answer: probably yes, because HMRC generally taxes UK residents on their worldwide income, and a US LLC that's a disregarded entity for US purposes doesn't by itself create a US income tax liability for a non-US owner (income connected with a US trade or business can) — but it may well create a UK income tax (or capital gains) liability depending on how the income is classified.

This is a separate issue from your Form 5472 obligation. The IRS requirement exists regardless of your UK tax position. But it's worth talking to a UK accountant if you're extracting significant income from a US LLC, because HMRC and the IRS treat the same entity differently.

If you also run a UK limited company, its UK filings are separate from your LLC's IRS filings. They generally include a Company Tax Return (CT600) to HMRC and accounts to Companies House, and software such as [Taxley](https://taxley.co.uk) supports filing them online.

---

## Frequently asked questions

**Do I have to file Form 5472 if my Wyoming LLC made no money?**

Almost certainly yes, if you funded it at all. The initial capital you put in — even £200 to open a bank account — is a reportable transaction. You usually skip Form 5472 only for a year with no reportable transaction between the LLC and you or another related party.

**My LLC has a UK bank account as well as a US account. Does that change anything?**

No. It doesn't matter where the LLC's accounts are held. What matters is whether the LLC had a reportable transaction with you or another related party. A UK account held by the LLC is still the LLC's account — transfers between it and your personal UK account are still reportable.

**I missed the deadline. Can I still file?**

Yes. File as soon as possible. The DIIRSP procedure is open if the IRS has not contacted you about the missing return and you are not under examination or criminal investigation. You can attach a reasonable cause statement explaining why you missed the deadline, with dates and evidence, though a penalty can be assessed before the IRS considers it. The earlier you file, the better: continuation penalties (§6038A(d)(2)) only start after the IRS sends a notice.

**Do I need a US EIN to file?**

Yes. Your LLC must have an Employer Identification Number (EIN) to file Form 5472 and the pro forma 1120. If you don't have one yet, you need to apply before filing. Foreign owners typically apply by fax or by calling the IRS international line.

**Do I need a US address for the LLC?**

You can use a UK address for the federal filing if that's where the LLC is run. State formation records have their own registered-agent requirements. Use the LLC's principal office or place of business on the pro forma Form 1120 and Form 5472 Part I, line 1a. That's where the LLC is actually run, which can be outside the US. Spell out the country name and use an address that can receive IRS mail. Leave the state registered agent's address off the forms. ([IRS Form 1120 instructions](https://www.irs.gov/instructions/i1120))

---

*Disclaimer: This post is general information about IRS filing obligations, not tax advice for your specific situation. Rules can change — always verify current requirements at [irs.gov/instructions/i5472](https://www.irs.gov/instructions/i5472) or consult a qualified preparer before filing.*

[Start your UK Form 5472 filing](/start), or read the [late-filing guide](/blog/form-5472-filed-late-never-filed) if you have missed years.
