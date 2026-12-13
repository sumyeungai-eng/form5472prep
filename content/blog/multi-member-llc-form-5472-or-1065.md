---
title: "Foreign-Owned Multi-Member LLC: Form 5472 or 1065?"
description: "A 2-member LLC defaults to a partnership and files Form 1065, not Form 5472. See when the switch happens and which structures bring back Form 5472."
date: 2026-08-15
updated: 2026-12-12
author: "Form5472 Prep"
tags: ["form-5472", "form-1065", "multi-member-llc", "partnership", "foreign-owned-llc"]
draft: false
---

**A US LLC with two or more members is a partnership by default, not a disregarded entity — so it files Form 1065 with Schedules K-1 and K-2/K-3, not Form 5472. Form 5472 applies to a single-member LLC wholly owned by one foreign person, or to any LLC that elected to be taxed as a corporation and is at least 25% foreign-owned.**

Adding a second member changes your entire federal filing profile. The obligations do not get lighter — a partnership with foreign partners has more moving parts than a foreign-owned disregarded entity, including potential withholding at 37% — but the specific form changes, and filing the wrong one wastes months. If Form 5472 was required before the second member joined, the missed-form penalty is **$25,000 per form, per year** under the [IRS Form 5472 instructions](https://www.irs.gov/instructions/i5472).

This guide covers which return applies to which structure, what a foreign-owned multi-member LLC actually files, and the three ownership arrangements that put a multi-member LLC back into Form 5472 territory. For the ownership rules themselves, see [can a foreigner own a US LLC](/can-a-foreigner-own-a-us-llc).

If you have concluded you are a single-member disregarded entity after all, [we prepare and fax the Form 5472 package from {{price.standard}}](/start).

## Which return does your LLC file?

| Structure | Default federal classification | Primary return | Form 5472? |
|---|---|---|---|
| One member, non-US person | Disregarded entity | Pro forma Form 1120 (cover only) | **Yes** — Form 5472 attached |
| One member, US person | Disregarded entity | Owner's own return | No |
| Two or more members, any nationality | Partnership | **Form 1065** + Schedules K-1, K-2, K-3 | No |
| Any LLC that filed Form 8832 / 2553 electing corporate treatment, ≥25% foreign-owned | Corporation | Real Form 1120 (or 1120-S) | **Yes** — Form 5472 attached |
| Two members who are the same foreign person's disregarded entities | Still effectively one owner | Pro forma Form 1120 | **Likely yes** — see below |

The rule that decides most cases is simple: **Form 5472 is filed by a "reporting corporation."** For these purposes that means a 25%-foreign-owned domestic corporation, a foreign corporation engaged in a US trade or business, or — since the 2017 extension in Treasury Regulation § 1.6038A-1 — a foreign-owned US **[disregarded entity](/what-is-a-disregarded-entity)**. A partnership is none of those.

If you are not sure whether you are in the single-member disregarded-entity row, the [Do I need to file Form 5472? checker](/do-i-need-to-file-form-5472) helps separate Form 5472 cases from Form 1065 cases.

## Why does a second member change the classification?

Because the default entity classification rules turn on the number of members, not on ownership nationality or business activity.

Under the check-the-box regulations, a domestic LLC with a single owner is disregarded as separate from its owner. A domestic LLC with two or more owners is classified as a **partnership**. No election is required and nothing is filed to make it happen — it is the default the moment the second member is admitted.

Two consequences catch people out:

**The change is immediate and can be mid-year.** Admitting a second member on 1 July converts the entity for the remainder of the tax year. The period before conversion may still carry disregarded-entity reporting obligations, including a final Form 5472 for the transactions in that period. That is a genuinely technical area and worth a professional's view rather than a guess.

**Ownership percentage is irrelevant.** A 99%/1% split is still two members and still a partnership. There is no de minimis second member.

## What does a foreign-owned multi-member LLC file?

**A foreign-owned multi-member LLC that has not elected corporate treatment is a partnership, so it files Form 1065 with a Schedule K-1 for each member and, generally, Schedules K-2 and K-3. If it has income effectively connected with a US business, it must also pay section 1446 withholding tax for its foreign partners.**

That is more than a foreign-owned disregarded entity files. Per the [Form 1065 instructions](https://www.irs.gov/instructions/i1065), a domestic partnership files by the 15th day of the 3rd month after its tax year ends, which is 15 March for a calendar year. Nationality does not change the classification: two foreign members, or one foreign and one US member, still make a partnership by default.

The core set:

**Form 1065, US Return of Partnership Income.** Due 15 March for a calendar-year partnership, extendable six months to 15 September on Form 7004. Unlike the Form 5472 package, Form 1065 **can** be e-filed, and is frequently required to be.

**Schedule K-1 for each partner**, reporting their distributive share.

**Schedules K-2 and K-3.** These report items of international tax relevance and are generally required where the partnership has foreign partners. K-3 goes to the partners; they need it for their own filings.

**Section 1446 withholding, if the partnership has effectively connected income.** This is the one with real cash consequences. Under IRC § 1446(a), a partnership with income effectively connected with a US trade or business must pay withholding tax on the effectively connected taxable income allocable to its foreign partners. Per the [IRS Instructions for Forms 8804, 8805 and 8813](https://www.irs.gov/instructions/i8804), the rates applied on Form 8804 are **37% for ECTI allocable to individual foreign partners** and **21% for ECTI allocable to corporate foreign partners**.

That withholding is reported on:

- **Form 8804** — the partnership's annual withholding return
- **Form 8805** — a statement to each foreign partner, attached to Form 8804
- **Form 8813** — the quarterly payment voucher

**Each foreign partner's own return.** A foreign partner allocated effectively connected income generally files Form 1040-NR or Form 1120-F and claims credit for the tax withheld, as shown on their Form 8805.

Note the asymmetry with a disregarded entity: the Form 5472 world has a large fixed penalty and no tax. The partnership world has real cash withholding at 37% and quarterly payment obligations, but no equivalent $25,000 information-return penalty on the main return. Neither is obviously lighter — they are different kinds of burden.

If your LLC has no effectively connected income — the common position for owners running an online business entirely from abroad — the § 1446 withholding machinery generally does not engage, but Form 1065 with K-1s and K-2/K-3 is still due. Whether income is effectively connected is the pivotal question; see [does a foreign-owned LLC pay US tax](/blog/does-foreign-owned-llc-pay-us-tax).

## When does a multi-member LLC still file Form 5472?

Three structures put you back in scope.

**1. The LLC elected to be taxed as a corporation.** If you filed Form 8832 (or Form 2553 for S corporation status, which non-resident aliens generally cannot hold) and the resulting corporation is at least 25% foreign-owned, it is a reporting corporation. It files a real Form 1120 with tax computed — not a pro forma cover — with Form 5472 attached for each foreign related party. This is the most common route back.

**2. The "two members" are not really two owners.** If both members are entities that are themselves disregarded as separate from the same foreign person, the LLC may still have a single owner for federal tax purposes, and remain a foreign-owned disregarded entity. This arises with layered structures set up by formation agents, and it is a determination to get in writing from an adviser rather than to assume.

**3. A corporation in your group is 25% foreign-owned.** Form 5472 applies to any 25%-foreign-owned domestic corporation, whether or not an LLC is involved. If your structure includes a US corporation with a foreign shareholder above that threshold, that corporation has its own Form 5472 obligation for each foreign related party it transacted with. Our [multiple related parties guide](/blog/multiple-related-parties-form-5472) covers the one-form-per-related-party rule.

The penalty for getting scope wrong in the direction of not filing is **$25,000 per form, per year** under IRC § 6038A(d), as set out in the [IRS Instructions for Form 5472](https://www.irs.gov/instructions/i5472).

## What if you filed the wrong form?

Two directions, two different fixes.

**You filed Form 5472 but the LLC was a partnership.** You filed something that was not required, and did not file Form 1065 that was. The Form 1065 late-filing penalty is assessed per partner per month, so it grows with time and partner count. File the missing Form 1065 with a reasonable cause statement as soon as possible. The unnecessary Form 5472 causes no penalty in itself.

**You filed Form 1065 but the LLC was a single-member disregarded entity.** Form 5472 was required for every year with a reportable transaction, and $25,000 per year has been accruing. File the delinquent Form 5472 packages with a reasonable cause statement, and expect that the reasonable cause argument may not stop the initial assessment — the IRS states that penalties may be assessed during processing without considering an attached reasonable cause statement. Our [late filing guide](/blog/form-5472-filed-late-never-filed) and [penalty notice guide](/blog/form-5472-penalty-notice-what-to-do) cover both stages.

In both directions the mistake compounds annually, so the year you notice is the cheapest year to fix it.

## How to confirm your classification

Before choosing a form, confirm these four things against documents rather than memory:

1. **Read the operating agreement and the state filing.** How many members are actually admitted, and from what date?
2. **Check whether Form 8832 or 2553 was ever filed.** Formation agents sometimes file an election as part of a package without the owner registering what it did.
3. **Trace the members up.** If a member is itself an LLC or a foreign entity, determine whether it is disregarded and to whom.
4. **Check the EIN application.** What entity type was declared on Form SS-4? An inconsistency between the SS-4 and how you are filing is a common source of IRS correspondence.

If steps 2 or 3 produce anything unexpected, that is the point to bring in a tax adviser. Entity classification is one of the few areas where a wrong answer quietly generates penalties in a form you never looked at.

## If you are a single-member LLC after all

Most people who arrive at this question turn out to be exactly what they thought: one foreign owner, one LLC, disregarded entity, Form 5472 due every year there was money moving between them.

[Form5472 Prep](/) prepares that package — Form 5472, the pro forma Form 1120 stamped "Foreign-owned U.S. DE", and the Part V supporting statement — has it reviewed by a tax accountant who holds an IRS Preparer Tax Identification Number (PTIN), and faxes it to the IRS Ogden PIN Unit, returning the timestamped confirmation receipt as proof of filing. For missed years without an IRS penalty notice, we include a reasonable-cause statement. To see what the finished package looks like, read the [Form 5472 example](/form-5472-example).

**{{price.standard}}** standard (5-7 business days), **{{price.express}}** express (ready to sign in under 3 days), **+{{price.additionalYear}}** per additional past tax year. IRS fax delivery included.

We handle single-member foreign-owned disregarded entities. We do not prepare Form 1065 partnership returns — if your LLC is a partnership, you need a CPA or enrolled agent who does. We are not a CPA firm and do not give tax advice.

[Start your filing](/start) — about 15 minutes.

## Frequently asked questions

### Does a multi-member LLC file Form 5472?

Generally no. A multi-member LLC is a partnership by default and files Form 1065. Form 5472 applies to foreign-owned single-member disregarded entities and to 25%-foreign-owned corporations, including an LLC that elected corporate treatment.

### My LLC has two foreign members — what do we file?

Form 1065 with a Schedule K-1 for each member, plus Schedules K-2 and K-3. If the partnership has effectively connected income, add Forms 8804, 8805 and 8813 and withhold at 37% for individual foreign partners or 21% for corporate ones.

### When is Form 1065 due?

15 March for a calendar-year partnership, extendable six months to 15 September with Form 7004. That is a month earlier than the 15 April Form 5472 deadline, which catches out owners who switched structures.

### Does adding a second member remove my Form 5472 obligation?

Going forward, generally yes — the entity becomes a partnership. But Form 5472 remains due for every earlier year in which the LLC was a foreign-owned disregarded entity with reportable transactions, and possibly for the pre-conversion part of the transition year.

### Can my spouse be the second member without changing the classification?

For a domestic LLC owned by two people, yes it changes the classification — two members is a partnership. The community-property exception that lets some married couples treat an LLC as disregarded is a US state-law concept and does not apply to non-US resident couples.

### What if my LLC elected to be taxed as a corporation?

Then it files a real Form 1120 with tax computed, and if it is at least 25% foreign-owned it also files Form 5472 for each foreign related party — not the pro forma cover used by disregarded entities.

---

Count the members, check whether an election was ever filed, then pick the form. Getting that order wrong is what generates penalties in a return you never knew existed.

[File your Form 5472](/start), or start with [what Form 5472 is and who files it](/blog/what-is-form-5472).
