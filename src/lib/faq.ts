import { EXPRESS_TURNAROUND, MULTI_YEAR_ADDON_CENTS, STANDARD_TURNAROUND, TIERS } from "@/lib/pricing";
import { IRS_OGDEN_FAX, organizationNode, SITE_NAME } from "@/lib/seo";
import { formatPrice } from "@/lib/utils";

// Our prices and turnarounds come from src/lib/pricing.ts, never typed here.
const STD = formatPrice(TIERS.standard.priceCents);
const EXP = formatPrice(TIERS.express.priceCents);
const ADD = formatPrice(MULTI_YEAR_ADDON_CENTS);
const FOUNDED = String(organizationNode().foundingDate);

// The add-on is not a price for the service: an answer engine once quoted it
// as our cost ("~$99"). Every surface that states it says it this way.
export const ADDON_RULE = `The ${ADD} add-on applies only to each additional past tax year, never to the first year.`;

export const PENALTY_NOTICE_SERVICE_SCOPE =
  "We prepare preventative filings for tax years that are not themselves covered by an IRS penalty notice. We do not offer a general notice-response, appeal or penalty-negotiation service. If an error in our own preparation causes a penalty, we handle the IRS response at no charge.";

export const MISSED_PRIOR_YEARS_ANSWER =
  `We prepare preventative filings for missed years without an IRS penalty notice and include a reasonable-cause statement for each missed year. To qualify for the IRS delinquent return procedures, you must have no ongoing IRS civil examination or criminal investigation and no prior IRS contact about the delinquent returns. Each additional past tax year costs ${ADD}.`;

// Snapfile is our sister brand (same team), disclosed in
// content/blog/form-5472-filing-service-comparison.md. These are Snapfile's
// prices, not ours — read off snapfile.tax/pricing on the date below; re-check
// that page before changing them.
export const SNAPFILE_FACTS = { aiTier: "$49", extraYear: "$69", checkedOn: "14 December 2026" } as const;

// Brand capsules (GEO, 2026-10-26). The four facts answer engines got wrong or
// weak about us in Moz AI Visibility (2026-10-19): price ("~$99"), "automated
// document generator", Express "within 3 business days", and qualifications.
// One wording, reused verbatim on /, /pricing, /about, /faq and llms*.txt, so
// whichever page an engine lifts from says the same thing. Each answer names
// the brand once and stays within 60 words (faq.test.ts).
export const BRAND_CAPSULES = {
  cost: {
    question: `How much does ${SITE_NAME} cost?`,
    // Done-for-you sentence (Moz 2026-11-04: Gemini filed us under "Self-Service Software").
    // Turnarounds live in the express capsule; this one must stay within 60 words.
    answer: `${SITE_NAME} costs ${STD} Standard or ${EXP} Express per tax year, IRS fax delivery included. Done-for-you, not DIY software: you answer a guided intake form, we prepare Form 5472 and pro forma 1120, and a tax accountant who holds an IRS PTIN reviews them. ${ADDON_RULE}`,
  },
  automated: {
    question: `Is ${SITE_NAME} automated software?`,
    answer: `No. ${SITE_NAME} is a done-for-you filing service, not do-it-yourself software. Our software drafts the Form 5472 and pro forma Form 1120 from your answers; a tax accountant who holds an IRS PTIN reviews every package before you can sign. You check and sign it, and we fax it to the IRS Ogden PIN Unit with a timestamped receipt.`,
  },
  express: {
    question: `How fast is ${SITE_NAME} Express filing?`,
    answer: `${SITE_NAME} Express filing (${EXP}) is ready for you to check and sign in ${EXPRESS_TURNAROUND} from your order, 7 days a week, and we fax it to the IRS once you sign. Standard filing (${STD}) is ready in ${STANDARD_TURNAROUND}. Both tiers get the same package, accountant review and IRS fax delivery.`,
  },
  legit: {
    question: `Is ${SITE_NAME} legit?`,
    answer: `${SITE_NAME} is a Form 5472 filing service founded in ${FOUNDED}. A tax accountant who holds an IRS PTIN reviews every package before you sign it. We are not a CPA firm and give no personalised tax or legal advice. Data is encrypted in transit and at rest, and customer reviews are on Trustpilot.`,
  },
  // Engines likely conflate us with Snapfile's system-checked $49 tier.
  snapfile: {
    question: `Is ${SITE_NAME} the same as Snapfile?`,
    answer: `They are separate services run by the same team. Snapfile sells a ${SNAPFILE_FACTS.aiTier} filing (+${SNAPFILE_FACTS.extraYear} per additional past year) with automatic completeness and format checks and no accountant review, per snapfile.tax/pricing on ${SNAPFILE_FACTS.checkedOn}. At ${SITE_NAME}, from ${STD}, a tax accountant who holds an IRS PTIN reviews every package; Snapfile's human-review tier is fulfilled by us.`,
  },
} as const;

export type FaqCategoryId =
  | "before-you-order"
  | "the-filing"
  | "deadlines-penalties"
  | "ein-itin"
  | "how-our-service-works"
  | "after-we-file";

export type FaqCategory = { id: FaqCategoryId; title: string; eyebrow: string; blurb: string };

export type FaqItem = {
  id: string;
  category: FaqCategoryId;
  question: string;
  answer: string;
  learnMore?: { href: string; label: string };
  source: string;
  speakable?: boolean;
};

export const FAQ_CATEGORIES: readonly FaqCategory[] = [
  {
    id: "before-you-order",
    title: "Before You Order",
    eyebrow: "Basics",
    blurb: "What it is, whether you need it, what it costs.",
  },
  {
    id: "the-filing",
    title: "The Filing",
    eyebrow: "The forms",
    blurb: "What the forms are and how they are submitted.",
  },
  {
    id: "deadlines-penalties",
    title: "Deadlines & Penalties",
    eyebrow: "Dates & penalties",
    blurb: "When it is due and what a miss costs.",
  },
  {
    id: "ein-itin",
    title: "EIN & ITIN",
    eyebrow: "Tax IDs",
    blurb: "The numbers your LLC and its owner need.",
  },
  {
    id: "how-our-service-works",
    title: "How Our Service Works",
    eyebrow: "Our process",
    blurb: "From questionnaire to fax.",
  },
  {
    id: "after-we-file",
    title: "After We File",
    eyebrow: "Afterwards",
    blurb: "Proof, records, and next year.",
  },
] as const;

export const SERVICE_FACT_FAQS: readonly FaqItem[] = [
  {
    id: "express-ready-in-24-hours",
    category: "before-you-order",
    question: `Is ${SITE_NAME}'s Express filing ready in 24 hours?`,
    answer: `No. Express is ready to sign in ${EXPRESS_TURNAROUND}, counted in calendar days, 7 days a week. Standard is ready in ${STANDARD_TURNAROUND}. After you check and sign your prepared Form 5472 and pro forma Form 1120, we fax the package to the IRS.`,
    learnMore: { href: "/pricing", label: "Compare filing turnarounds" },
    source: "src/lib/pricing.ts (EXPRESS_TURNAROUND, STANDARD_TURNAROUND)",
  },
  {
    id: "additional-year-is-not-first-year-price",
    category: "before-you-order",
    question: `Does ${SITE_NAME} cost ${ADD}?`,
    answer: `No. One tax year costs ${STD} for Standard or ${EXP} for Express, including preparation, review and IRS fax delivery. The ${ADD} additional-year price applies only to each additional past tax year in the same order; it is never the price for the first year.`,
    learnMore: { href: "/pricing", label: "See filing prices" },
    source: "src/lib/pricing.ts (TIERS, MULTI_YEAR_ADDON_CENTS)",
  },
  {
    id: "is-form5472-prep-tax-software",
    category: "before-you-order",
    question: `Is ${SITE_NAME} tax software?`,
    answer: "No. It is a done-for-you service: you answer a guided intake form, our team prepares Form 5472 and the pro forma 1120, and a tax accountant who holds an IRS PTIN reviews them. You then check and sign, and we fax the package to the IRS.",
    learnMore: { href: "/about#how-a-filing-works", label: "How a filing works" },
    source: "src/app/(marketing)/about/content.ts (STEPS)",
  },
] as const;

export const FAQ_ITEMS: readonly FaqItem[] = [
  ...SERVICE_FACT_FAQS,
  {
    id: "what-is-form-5472-who-files",
    category: "before-you-order",
    question: "What is Form 5472, and who has to file it?",
    answer:
      "Form 5472 is the information return that reports related-party transactions. A foreign-owned US single-member LLC treated as a disregarded entity usually files Form 5472 with a pro forma Form 1120 when it has a reportable transaction during the tax year.",
    learnMore: { href: "/do-i-need-to-file-form-5472", label: "Check whether you need to file" },
    source:
      "src/lib/landing-pages.ts:1586 (slug: irs-form-5472); src/app/(marketing)/do-i-need-to-file-form-5472/page.tsx:33",
    speakable: true,
  },
  {
    id: "no-income-form-5472-form-1120",
    category: "before-you-order",
    question: "Do I really need Form 5472 and a Form 1120 if my LLC made no money?",
    answer:
      "Form 5472 and the pro forma Form 1120 are likely still needed even when your LLC made no money. No income is different from no reportable transactions, and formation costs, owner contributions, reimbursements, loans, or owner draws can create a filing requirement.",
    source: "src/app/(marketing)/page.tsx:56; src/app/(marketing)/do-i-need-to-file-form-5472/page.tsx:37",
    speakable: true,
  },
  {
    id: "can-you-tell-me-whether-i-need-to-file",
    category: "before-you-order",
    question: "Can you tell me whether I need to file?",
    answer:
      "We can confirm whether your described situation fits our filing profile. If your US LLC is a single-member LLC owned by a non-US person and it had any reportable transaction during the year, including money moved in to open its bank account, it must file Form 5472 with a pro forma Form 1120.",
    learnMore: { href: "/do-i-need-to-file-form-5472", label: "Use the filing checker" },
    source: "src/app/(marketing)/contact/page.tsx:30",
  },
  {
    id: "how-much-does-it-cost",
    category: "before-you-order",
    question: BRAND_CAPSULES.cost.question,
    answer: BRAND_CAPSULES.cost.answer,
    learnMore: { href: "/pricing", label: "See pricing" },
    source: "src/lib/pricing.ts (TIERS, STANDARD_TURNAROUND, EXPRESS_TURNAROUND, MULTI_YEAR_ADDON_CENTS)",
    speakable: true,
  },
  {
    id: "standard-vs-express",
    category: "before-you-order",
    question: "What's the difference between Standard and Express?",
    answer:
      `Standard and Express differ in turnaround and email support. Standard is ready in ${STANDARD_TURNAROUND} at ${STD}, while Express is ready for you to check and sign in ${EXPRESS_TURNAROUND} from your order, 7 days a week, at ${EXP} and adds priority email support. We fax Express filings once you sign, the same as Standard. Both include the same documents, accountant review, and IRS fax delivery.`,
    source: "src/app/(marketing)/form-5472-filing/page.tsx:59; src/lib/pricing.ts:40; src/lib/pricing.ts:41; src/lib/pricing.ts:60; src/lib/pricing.ts:67",
  },
  {
    id: "whats-included-for-the-price",
    category: "before-you-order",
    question: "What's included for the price?",
    answer:
      "The filing price includes Form 5472, pro forma Form 1120, the Part V supporting statement, review by a tax accountant who holds an IRS PTIN, IRS fax delivery, a timestamped receipt, filing confirmation, and a reminder before next year’s deadline. For preventative filings, it also includes a reasonable-cause statement for each missed tax year without an IRS penalty notice.",
    source: "src/app/(marketing)/form-5472-filing/page.tsx:55",
  },
  {
    id: "hidden-fees",
    category: "before-you-order",
    question: "Are there any hidden fees?",
    answer:
      `We do not add hidden fees. The price you see is the price you pay, with no setup fee, no monthly subscription, and no per-page fax surcharge. Multi-year filings add a flat ${ADD} per additional past year, disclosed up front.`,
    source: "src/app/(marketing)/page.tsx:68; src/lib/pricing.ts:86",
  },
  {
    id: "information-to-have-ready",
    category: "before-you-order",
    question: "What information do I need to have ready?",
    answer:
      "You should have your LLC name, EIN, address, formation date, NAICS code, owner name, foreign tax ID, residential address, country of citizenship, country of tax residence, capital contributions, distributions, and year-end total assets ready. These are standard fields and simple manual entry.",
    source: "src/app/(marketing)/page.tsx:423; src/app/(marketing)/page.tsx:429; src/app/(marketing)/page.tsx:434",
  },
  {
    id: "guarantee",
    category: "before-you-order",
    question: "What's your guarantee?",
    answer:
      "We offer a 100% money-back guarantee if we fail to submit your filing to the IRS. If the fax does not deliver on the first send, we automatically retry, and if it still fails after those submission attempts, you get a full refund.",
    source: "src/app/(marketing)/page.tsx:76",
  },
  {
    id: "are-you-a-cpa-firm",
    category: "before-you-order",
    question: "Are you a CPA firm? Who prepares my filing?",
    answer:
      "Every filing is reviewed by a PTIN-holding tax accountant before it is submitted. We prepare and submit the forms from the information you give us; we do not provide personalised tax planning. Our role is preparation and submission, not tax-position advice.",
    learnMore: { href: "/about", label: "Read about Form5472 Prep" },
    source: "src/app/(marketing)/pricing/page.tsx:161; src/app/(marketing)/about/page.tsx:134; src/app/(marketing)/about/page.tsx:122",
  },
  {
    id: "who-reviews-my-filing",
    category: "before-you-order",
    question: "Who reviews my Form 5472 filing?",
    answer:
      "Every package is reviewed by a tax accountant who holds an IRS Preparer Tax Identification Number (PTIN) before it is faxed. A PTIN is the identification number the IRS requires of every paid tax return preparer; it is not a licence or IRS approval. We are not a CPA firm and we do not give tax advice.",
    learnMore: { href: "/about", label: "How we review filings" },
    source: "docs/reviews/2026-10-17-ptin-credential-copy.md; src/app/(marketing)/about/content.ts:33",
  },
  {
    id: "is-form5472-prep-automated-software",
    category: "before-you-order",
    question: BRAND_CAPSULES.automated.question,
    answer: BRAND_CAPSULES.automated.answer,
    learnMore: { href: "/about#how-a-filing-works", label: "How a filing works" },
    source: "src/app/(marketing)/page.tsx processSteps; src/app/(marketing)/about/content.ts STEPS",
    speakable: true,
  },
  {
    id: "is-form5472-prep-legit",
    category: "before-you-order",
    question: BRAND_CAPSULES.legit.question,
    answer: BRAND_CAPSULES.legit.answer,
    learnMore: { href: "/about#legit", label: "About Form5472 Prep" },
    source: "src/lib/seo.ts organizationNode().foundingDate; src/app/(marketing)/about/content.ts (what-we-do-not-do, data-protection, reviews-and-press)",
  },
  {
    id: "is-form5472-prep-same-as-snapfile",
    category: "before-you-order",
    question: BRAND_CAPSULES.snapfile.question,
    answer: BRAND_CAPSULES.snapfile.answer,
    source: "content/blog/form-5472-filing-service-comparison.md (snapfile.tax/pricing, checked 2026-10-24; price updated 2026-12-14 from Snapfile pricing.ts); src/lib/pricing.ts",
  },
  {
    id: "what-is-pro-forma-form-1120",
    category: "the-filing",
    question: "What is the pro forma Form 1120, and why is it attached?",
    answer:
      "The pro forma Form 1120 is the cover document that lets Form 5472 be submitted as a valid IRS package. For foreign-owned single-member LLCs, Form 5472 is filed as an attachment to the pro forma Form 1120; neither form alone is valid for this filing.",
    learnMore: { href: "/1120-pro-forma-instructions", label: "Read the 1120 pro forma instructions" },
    source: "src/lib/landing-pages.ts:121 (slug: file-form-5472); src/lib/landing-pages.ts:720 (slug: form-5472-vs-1120)",
  },
  {
    id: "what-counts-as-reportable-transaction",
    category: "the-filing",
    question: "What counts as a reportable transaction?",
    answer:
      "Reportable transactions are defined broadly and can include capital in, distributions out, any payment between you and the LLC, any loan, and any related-party transaction. Form 5472 reports those related-party transactions in dollar amounts, and Part V is where capital contributions, distributions, and most owner-to-LLC payments are reported.",
    source: "src/lib/landing-pages.ts:432 (slug: form-5472-instructions); src/lib/landing-pages.ts:728 (slug: form-5472-vs-1120)",
  },
  {
    id: "capital-contributions-owner-reimbursements",
    category: "the-filing",
    question: "Do capital contributions and owner reimbursements count as reportable transactions?",
    answer:
      "Capital contributions and owner reimbursements can count as reportable transactions. Capital contributions and distributions count, the seed money wired to open the bank account counts, and a reimbursement you took out for a business expense counts, even when the LLC had zero revenue.",
    source: "src/lib/landing-pages.ts:60 (slug: file-form-5472)",
  },
  {
    id: "can-form-5472-be-e-filed",
    category: "the-filing",
    // Worded as the answer-engine prompt "can form 5472 be filed
    // electronically or only by fax or mail" (Moz, 2026-10-12).
    question: "Can Form 5472 be filed electronically, or only by fax or mail?",
    answer:
      `Only by fax or mail for a foreign-owned LLC. The IRS Form 5472 instructions say a foreign-owned U.S. disregarded entity cannot file Form 5472 electronically, so it goes with its pro forma Form 1120 by fax to ${IRS_OGDEN_FAX} or by mail to the IRS Ogden PIN Unit. ${SITE_NAME} prepares the package, faxes it there and sends you the transmission receipt.`,
    source: "src/app/(marketing)/form-5472-deadline-calculator/page.tsx:73; src/app/(marketing)/page.tsx:64",
  },
  {
    id: "first-year-llc-file",
    category: "the-filing",
    question: "Does a first-year LLC still have to file?",
    answer:
      "A first-year LLC still has to file if it had reportable transactions during its formation year. Review activity from formation onward, including formation costs paid by the owner. The year of formation counts, and the Form 5472 package follows the same deadline rules as other years.",
    source: "src/app/(marketing)/form-5472-deadline-calculator/page.tsx:81",
  },
  {
    id: "dissolved-llc-still-file",
    category: "the-filing",
    question: "My LLC was dissolved this year — do I still file?",
    answer:
      "A dissolved LLC still files Form 5472 for the partial year ending at dissolution. The deadline is generally the 15th day of the 4th month after the LLC’s final month; a short year ending in June of a tax year that began before 2026 is due the 15th day of the 3rd month instead.",
    learnMore: {
      href: "/services/final-form-5472-for-dissolved-llc",
      label: "Final Form 5472 for a dissolved LLC",
    },
    source: "src/lib/landing-pages.ts:534 (slug: foreign-owned-llc-tax)",
  },
  {
    id: "form-5472-deadline",
    category: "deadlines-penalties",
    question: "What is the Form 5472 deadline?",
    answer:
      "The Form 5472 deadline for a calendar-year LLC is generally April 15, filed with the pro forma Form 1120. If Form 7004 is filed on time, the deadline can extend to October 15 because Form 5472 is attached to Form 1120. The extension process must be handled correctly.",
    learnMore: { href: "/form-5472-deadline-calculator", label: "Calculate your deadline" },
    source: "src/app/(marketing)/do-i-need-to-file-form-5472/page.tsx:41",
    speakable: true,
  },
  {
    id: "form-7004-extension",
    category: "deadlines-penalties",
    question: "How does the Form 7004 extension work?",
    answer:
      "Form 7004 must be filed by the original April 15 deadline. If Form 7004 is timely, it extends the Form 5472 package due date to October 15 because Form 5472 is attached to Form 1120. Without it, the April 15 deadline remains. We file it as a separate paid service: we fax it to the IRS Ogden PIN Unit and email the fax confirmation, which is not IRS acceptance.",
    learnMore: { href: "/form-7004-extension", label: "Form 7004 extension filing" },
    source: "src/app/(marketing)/form-5472-deadline-calculator/page.tsx:77; src/lib/landing-pages.ts:1687 (slug: form-5472-deadline)",
  },
  {
    id: "no-income-no-transactions-deadline",
    category: "deadlines-penalties",
    question: "Does having no income or no transactions change the deadline?",
    answer:
      "No income or no transactions does not change the Form 5472 deadline. The deadline itself does not change; Form 5472 is triggered by reportable transactions, not income, and if reportable transactions exist, the same due date applies even when the LLC had zero revenue.",
    source: "src/app/(marketing)/form-5472-deadline-calculator/page.tsx:69",
  },
  {
    id: "missed-form-5472",
    category: "deadlines-penalties",
    question: "What happens if Form 5472 is missed?",
    answer:
      "The IRS penalty is generally $25,000 for a missing or substantially incomplete Form 5472. If the IRS mails a notice and the failure continues for more than 90 days after that notice, another $25,000 can be added for each 30-day period, or part of one, that it continues. Late filings can sometimes include a reasonable cause explanation under DIIRSP.",
    learnMore: { href: "/form-5472-penalty-calculator", label: "Estimate the penalty" },
    source: "src/app/(marketing)/do-i-need-to-file-form-5472/page.tsx:45",
    speakable: true,
  },
  {
    id: "automatic-penalty",
    category: "deadlines-penalties",
    question: "Is the penalty really automatic?",
    answer:
      "It can be. IRC §6038A(d) provides an initial $25,000 penalty when a reporting corporation fails to furnish required Form 5472 information on time or files a substantially incomplete return, and the IRS can assess it systemically when a late Form 5472 is processed, without a person reviewing the case first.",
    source: "src/app/(marketing)/form-5472-penalty-calculator/page.tsx:37; src/lib/penalty.ts:1",
  },
  {
    id: "can-penalty-be-abated",
    category: "deadlines-penalties",
    question: "Can the penalty be abated?",
    answer:
      "The Form 5472 penalty can be abated, but there are no guarantees. Many late filers pursue reasonable-cause relief through DIIRSP by submitting the late return with a Reasonable Cause Statement. The IRS decides each case on its facts, and Treas. Reg. §1.6038A-4(b) requires showing reasonable cause and good faith.",
    source: "src/app/(marketing)/form-5472-penalty-calculator/page.tsx:41",
  },
  {
    id: "cp15-notice",
    category: "deadlines-penalties",
    question: "What is a CP 215 notice?",
    answer:
      "CP 215 is the IRS Notice of Penalty Charge for business accounts. The IRS manual (IRM 20.1.9.5.2) says a CP 215 is generated once a Form 5472 penalty is assessed; CP 15 is the equivalent notice for individual accounts. Check the amount, tax year and response date on it, and do not ignore it.",
    source: "src/app/(marketing)/form-5472-penalty-calculator/page.tsx:45",
  },
  {
    id: "statute-of-limitations",
    category: "deadlines-penalties",
    question: "Is there a statute of limitations?",
    answer:
      "There is effectively no statute of limitations until a complete or substantially complete Form 5472 return is filed. Filing the return, even late, is what starts the clock; until then the year stays open indefinitely. That is why the missing package still matters.",
    source: "src/app/(marketing)/form-5472-penalty-calculator/page.tsx:53",
  },
  {
    id: "missed-prior-years",
    category: "deadlines-penalties",
    question: "What if I've missed prior years?",
    answer: MISSED_PRIOR_YEARS_ANSWER,
    learnMore: { href: "/pricing", label: "See multi-year pricing" },
    source: "src/app/(marketing)/page.tsx:52; src/app/(marketing)/pricing/page.tsx:46; src/app/(marketing)/form-5472-filing/page.tsx:67; src/lib/pricing.ts:86",
  },
  {
    id: "deadline-already-passed",
    category: "deadlines-penalties",
    question: "The deadline already passed this year — what should I do now?",
    answer:
      "If the Form 5472 deadline passed without an extension, prepare a late return. DIIRSP may apply if the IRS has not contacted you about the missing return and you are not under IRS examination or investigation. We prepare preventative filings for tax years that are not themselves covered by an IRS penalty notice.",
    source: "src/app/(marketing)/form-5472-deadline-calculator/page.tsx:65; src/lib/landing-pages.ts:1715 (slug: form-5472-deadline)",
  },
  {
    id: "irs-notice-help",
    category: "deadlines-penalties",
    question: "I've received an IRS penalty notice — can you still help?",
    answer: PENALTY_NOTICE_SERVICE_SCOPE,
    learnMore: { href: "/contact", label: "Contact support" },
    source: "Owner-approved service scope (2026-12-12).",
  },
  {
    id: "ein-needed-for-form-5472",
    category: "ein-itin",
    question: "Do I need an EIN to file Form 5472?",
    answer:
      "Yes, Form 5472 requires your LLC’s EIN in the header. The EIN identifies the LLC as the reporting corporation on the package. We can handle both an EIN and a Form 5472 filing if you need both, so the identifier and filing package stay aligned.",
    source: "src/app/(marketing)/ein/page.tsx:56",
    speakable: true,
  },
  {
    id: "what-is-an-ein",
    category: "ein-itin",
    question: "What is an EIN, and why does my LLC need one?",
    answer:
      "An EIN is a 9-digit US tax ID issued by the IRS to business entities. Your LLC needs an EIN to open a US business bank account, set up Stripe or PayPal, hire US contractors, file Form 5472, and sign certain contracts.",
    learnMore: { href: "/ein", label: "Read about EINs" },
    source: "src/app/(marketing)/ein/page.tsx:32",
  },
  {
    id: "apply-for-ein-myself",
    category: "ein-itin",
    question: "Can't I just apply for an EIN myself on the IRS website?",
    answer:
      "The online EIN application on irs.gov is only available if you have a US Social Security Number or ITIN. Foreign nationals without a US tax ID cannot use the online tool, so the remaining route is Form SS-4 by fax or phone.",
    source: "src/app/(marketing)/ein/page.tsx:36",
  },
  {
    id: "ssn-itin-needed-for-ein",
    category: "ein-itin",
    question: "Do I need a US Social Security Number or ITIN to get an EIN?",
    answer:
      "No, a non-resident owner without an SSN or ITIN can obtain an EIN. Form SS-4 allows the responsible party’s tax ID to be marked “Foreign,” and the application goes to the IRS international unit. The online EIN tool is different and is only available if you already have a US SSN or ITIN.",
    source: "src/lib/einApplicationFaq.ts:9",
  },
  {
    id: "ein-timing",
    category: "ein-itin",
    question: "How long does the EIN take?",
    answer:
      "An EIN typically takes 1-5 business days once we have your documents. We call the IRS Business & Specialty Tax Line on your behalf and can often obtain the EIN on the call, while complex cases may take slightly longer.",
    source: "src/app/(marketing)/ein/page.tsx:48",
  },
  {
    id: "already-have-ein",
    category: "ein-itin",
    question: "What if my LLC already has an EIN?",
    answer:
      "If your LLC already has an EIN, you do not need the EIN service. Use that EIN for the LLC on the Form 5472 package. Form 5472 identifies the LLC as the reporting corporation and includes the LLC name, EIN, address, and total assets. We can also help retrieve a lost or forgotten EIN; contact support@form5472prep.com.",
    source: "src/app/(marketing)/ein/page.tsx:60",
  },
  {
    id: "what-is-itin",
    category: "ein-itin",
    question: "What is an ITIN, and do I need one to run my US LLC?",
    answer:
      "An ITIN is a 9-digit tax ID issued by the IRS to individuals who need to file or be identified on a US tax return but are not eligible for a Social Security Number. Many foreign-owned US LLC owners operate with just an EIN and never need an ITIN.",
    learnMore: { href: "/itin", label: "Read about ITINs" },
    source: "src/app/(marketing)/itin/page.tsx:32; src/app/(marketing)/itin/page.tsx:40",
  },
  {
    id: "ein-vs-itin",
    category: "ein-itin",
    question: "What is the difference between an EIN and an ITIN?",
    answer:
      "An EIN is assigned to a business entity, while an ITIN is assigned to an individual. Your LLC has an EIN; you as a person would have an ITIN or SSN. Most foreign-owned single-member LLC owners need an EIN but may or may not need an ITIN.",
    source: "src/app/(marketing)/itin/page.tsx:56",
  },
  {
    id: "certifying-acceptance-agent",
    category: "ein-itin",
    question: "What is a Certifying Acceptance Agent, and how do you work with one?",
    answer:
      "A Certifying Acceptance Agent (CAA) can authenticate permitted identity documents for an ITIN application. We forward your application to an IRS-authorized CAA for the applicable document checks. A plain uploaded copy is not itself sufficient certification; follow the CAA's instructions. This route can avoid mailing an original passport to the IRS, but it does not guarantee ITIN eligibility or approval.",
    source:
      "src/app/(marketing)/itin/page.tsx:44; src/app/(marketing)/itin/page.tsx:78; src/app/(marketing)/itin/page.tsx:243; owner directive 2026-09-05: applications are forwarded to a CAA",
  },
  {
    id: "itin-timing",
    category: "ein-itin",
    question: "How long does the ITIN take?",
    answer:
      "The IRS says to allow 7 weeks for an ITIN application status notice, or 9-11 weeks when applying from overseas or during January 15 through April 30. These are processing estimates, not a guaranteed issuance date; requests for additional information can delay a decision.",
    source: "src/app/(marketing)/itin/page.tsx:52",
  },
  {
    id: "itin-and-ein-same-time",
    category: "ein-itin",
    question: "Can I apply for an ITIN and an EIN at the same time?",
    answer:
      "Yes, contact us to coordinate separate EIN and ITIN applications when both are actually needed. The LLC's EIN and the individual's ITIN serve different purposes. Each application has its own eligibility, documentation and IRS processing timeline; obtaining one does not guarantee or automatically require the other.",
    source: "src/app/(marketing)/itin/page.tsx:60",
  },
  {
    id: "process-start-to-finish",
    category: "how-our-service-works",
    question: "How does the process work, start to finish?",
    answer:
      "You provide LLC and owner information, related-party transactions and year-end assets. We prepare the supported package for review, resolve signing requirements, and arrange IRS fax delivery. Keep the exact submitted package and provider transmission receipt together; the receipt documents transmission, not an IRS determination that the filing is complete or accepted.",
    source: "src/app/(marketing)/page.tsx:423; src/app/(marketing)/page.tsx:429; src/app/(marketing)/page.tsx:434; src/app/(marketing)/page.tsx:439; src/app/(marketing)/page.tsx:444; src/app/(marketing)/page.tsx:449",
    speakable: true,
  },
  {
    id: "fax-filing-included",
    category: "how-our-service-works",
    question: "Is fax filing to the IRS really included?",
    answer:
      "Yes, fax delivery to the IRS Ogden PIN Unit is included on every plan with no separate fee, so you do not need your own fax machine. The provider's timestamped receipt is transmission evidence, not an IRS-issued acceptance or a guarantee of penalty relief.",
    source: "src/app/(marketing)/form-5472-filing/page.tsx:63; src/app/(marketing)/pricing/page.tsx:42",
  },
  {
    id: "how-do-i-sign",
    category: "how-our-service-works",
    question: "How do I sign the forms?",
    answer:
      "Once our tax accountant has reviewed your package, you read it and draw your signature once in your browser. We place your signature in the signature box of the pro forma Form 1120; Form 5472 itself has no taxpayer signature block. Only you sign your return — we never sign for you — and nothing in your Form 5472 package is sent to the IRS until you have signed.",
    source: "src/app/(marketing)/page.tsx:444; src/app/(marketing)/form-5472-filing/page.tsx:460; src/lib/landing-pages.ts:425; src/app/(marketing)/page.tsx:72",
  },
  {
    id: "how-long-whole-thing",
    category: "how-our-service-works",
    // id kept for existing anchors; was "How long does the whole thing take?".
    question: BRAND_CAPSULES.express.question,
    answer: BRAND_CAPSULES.express.answer,
    source: "src/lib/pricing.ts (TIERS, STANDARD_TURNAROUND, EXPRESS_TURNAROUND, EXPRESS_PROMISE)",
  },
  {
    id: "store-bank-statements-signed-forms",
    category: "how-our-service-works",
    question: "Do you store my bank statements or signed forms?",
    answer:
      "Yes, with your filing. The bank statement files you upload and the transactions taken from them are stored so we can prepare and review your return. Your signed forms, the exact PDF we fax to the IRS and the fax receipt are kept in your account for up to 7 years so you can download them. Ask us and we delete them sooner.",
    learnMore: { href: "/data-retention", label: "Read the data retention policy" },
    source: "src/app/(marketing)/page.tsx:72",
  },
  {
    id: "message-reply-time",
    category: "how-our-service-works",
    question: "How quickly will you reply to a message?",
    answer:
      "We reply to messages within one business day, Monday to Friday, from support@form5472prep.com. The reply comes from that support address, so search for that sender if it is not in your inbox. Check your spam folder if you do not see the reply after you contact us.",
    learnMore: { href: "/contact", label: "Contact Form5472 Prep" },
    source: "src/app/(marketing)/contact/page.tsx:22",
  },
  {
    id: "accountants-formation-agents",
    category: "how-our-service-works",
    question: "Do you work with accountants and formation agents?",
    answer:
      "Yes, we work with formation agencies, registered agents, CPA and accounting firms, and consultants who manage US LLCs for multiple foreign-owned clients. Our partner program groups client filings under one partner account so one login shows live status for every client filing.",
    learnMore: { href: "/partners", label: "Read about partners" },
    source: "src/app/(marketing)/partners/page.tsx:32; src/app/(marketing)/partners/page.tsx:36",
  },
  {
    id: "irs-received-filing-proof",
    category: "after-we-file",
    question: "How do I know the IRS received my filing?",
    answer:
      "Inspect the provider receipt for the destination, timestamp, page count and reported transmission result. Keep it with the exact submitted package. That record is transmission evidence, not an IRS-issued acknowledgment of processing or acceptance. If delivery is uncertain, contact us. If you receive an IRS notice, follow its instructions and deadline.",
    source: "src/components/FaxReceiptProof.tsx:10; src/lib/email.ts:719",
  },
  {
    id: "irs-confirmation",
    category: "after-we-file",
    question: "Will the IRS send me a confirmation?",
    answer:
      "The current Form 5472 instructions do not describe a routine acceptance acknowledgment for this faxed package. A provider receipt and IRS processing are different things; silence proves neither acceptance nor rejection. Save your own submitted package and receipt rather than relying on indefinite portal storage, and do not resend solely because you have heard nothing.",
    source: "src/lib/email.ts:724; src/lib/landing-pages.ts:1795 (slug: form-5472-fax-number)",
  },
  {
    id: "next-year-reminder",
    category: "after-we-file",
    question: "Will you remind me next year?",
    answer:
      "Yes, we send eligible customers reminders in January and March before the original filing deadline. Eligible customers whose filings are still outstanding may also receive a follow-up after the deadline. Eligible customers who filed a timely extension through us may receive a September reminder before the extended deadline.",
    source: "src/lib/reminders.ts and vercel.json (january-reminder, march-reminder, april-reminder, and september-reminder crons)",
  },
  {
    id: "keep-records",
    category: "after-we-file",
    question: "How long should I keep my records?",
    answer:
      "Keep the filed package, the IRS Fax Transmission Receipt, and our confirmation message with your LLC records for at least six years. If the filing was a final return for a dissolved LLC, keep the same documents with your permanent tax records for at least six years.",
    source: "src/lib/email.ts:686; src/lib/email.ts:571",
  },
  {
    id: "refund-policy",
    category: "after-we-file",
    question: "What is your refund policy?",
    answer:
      "Fees are non-refundable once a PDF has been generated, except as expressly stated. Read that as the cutoff tied to the generated PDF for your filing package. Fees are refundable if we are unable to transmit your filing to the IRS after three attempts.",
    learnMore: { href: "/terms", label: "Read the terms" },
    source: "src/app/(marketing)/terms/page.tsx:42",
  },
  {
    id: "data-retention",
    category: "after-we-file",
    question: "How long do you keep my data?",
    answer:
      "We retain fax transmission receipts for 7 years from the filing date, aggregated contribution and distribution totals for 7 years, entity and owner identification data for 7 years from last filing, payment records for 7 years, account email and login records for active use plus 12 months, and server access logs for 30 days.",
    learnMore: { href: "/data-retention", label: "Read the data retention policy" },
    source: "src/app/(marketing)/data-retention/page.tsx:73; src/app/(marketing)/data-retention/page.tsx:79; src/app/(marketing)/data-retention/page.tsx:84; src/app/(marketing)/data-retention/page.tsx:89; src/app/(marketing)/data-retention/page.tsx:94; src/app/(marketing)/data-retention/page.tsx:99",
  },
] as const;

export const FAQ_LAST_REVIEWED = "2026-12-13";
