import { getAllPosts, getPost, type Post, type PostMeta } from "@/lib/blog";
import { COUNTRY_HUB_PATH } from "@/lib/blog-countries";
import { tagSlug } from "@/lib/blog-tags";
import { ADDON_RULE, BRAND_CAPSULES, FAQ_CATEGORIES, FAQ_ITEMS, FAQ_LAST_REVIEWED } from "@/lib/faq";
import { SERVICE_FACT_FAQS } from "@/lib/faq";
import { FORM5472_STATS, STAT_CATEGORIES, STATS_LAST_REVIEWED } from "@/lib/form5472-stats";
import { EXTENSION_ANSWERS, EXTENSION_UPDATED } from "@/lib/form7004-answers";
import { getLandingPage, LANDING_PAGES, type LandingTable } from "@/lib/landing-pages";
import { CONTINUATION_GRACE_DAYS, CONTINUATION_PER_PERIOD_CENTS, PENALTY_PER_FORM_CENTS } from "@/lib/penalty";
import {
  COMPARISON_UPDATED,
  COMPARISON_UPDATED_LABEL,
  FILING_SCOPE,
  PRICES_CHECKED_ON,
  UNVERIFIED_PROVIDERS,
  bundleRange,
  perFilingRange,
  pricedProviders,
  unpricedProviders,
  usd,
} from "@/lib/provider-prices";
import {
  EIN_PRICE_CENTS,
  EXTENSION_PRICE_CENTS,
  EXPRESS_TURNAROUND,
  ITIN_PRICE_CENTS,
  MULTI_YEAR_ADDON_CENTS,
  STANDARD_TURNAROUND,
  TIERS,
  TIER_ORDER,
  totalPriceCents,
} from "@/lib/pricing";
import {
  SERVICES_HUB,
  SERVICES_HUB_PATH,
  serviceLastReviewed,
  SERVICE_PAGES,
  servicePath,
} from "@/lib/services-pages";
import {
  CONTENT_LAST_REVIEWED,
  IRS_OGDEN_FAX,
  IRS_OGDEN_MAIL_ADDRESS,
  MARKDOWN_GUIDE_PATHS,
  MARKDOWN_LANDING_PATHS,
  ORG_EMAIL,
  organizationNode,
  SITE_NAME,
  SITE_URL,
  TRUSTPILOT_PROFILE_URL,
} from "@/lib/seo";
import { ANSWER_FIRST as LATE_FILING_ANSWER, FAQS as LATE_FILING_FAQS } from "@/lib/tools/late-filing/content";
import { TX_CHECKER_FAQS } from "@/lib/tools/reportable-transactions/content";
import { formatPrice } from "@/lib/utils";

// llms.txt / llms-full.txt / llms-services.txt / llms-guides.txt builders.
//
// Split (2026-10-16): llms-full.txt is the CORE corpus (entity facts, pricing,
// about, FAQ, statistics, price comparison, tools, EIN/ITIN, educational topic
// pages); llms-services.txt carries the /services/* page bodies and the
// formation-provider customer pages; llms-guides.txt carries every guide.
// Each file has its own size budget in llms.test.ts.
//
// Every price, turnaround, tier feature, address and penalty figure below is
// interpolated from its source module (pricing.ts, seo.ts, penalty.ts) — never
// typed by hand — so the AI-facing corpus cannot drift from the site.
// llms.test.ts enforces this and bans known-wrong facts (e.g. a retired IRS
// mail stop, an unrelated revenue procedure, unsupported acceptance rates).

const STD = formatPrice(TIERS.standard.priceCents);
const EXP = formatPrice(TIERS.express.priceCents);
const ADDON = formatPrice(MULTI_YEAR_ADDON_CENTS);
const EIN_PRICE = formatPrice(EIN_PRICE_CENTS);
const ITIN_PRICE = formatPrice(ITIN_PRICE_CENTS);
const EXT_PRICE = formatPrice(EXTENSION_PRICE_CENTS);
const PENALTY = formatPrice(PENALTY_PER_FORM_CENTS);
const CONTINUATION = formatPrice(CONTINUATION_PER_PERIOD_CENTS);
const MONEY_BACK = "100% money-back guarantee if we fail to submit the filing to the IRS.";

export const ENTITY_SUMMARY = `Done-for-you IRS Form 5472 + pro forma Form 1120 filing service for foreign-owned US single-member LLCs (disregarded entities). Also offers EIN acquisition (${EIN_PRICE}), ITIN acquisition (${ITIN_PRICE}) for non-residents and Form 7004 extension filing (${EXT_PRICE} per LLC per tax year) — identity documents for ITIN applications are certified by an IRS-authorized Certifying Acceptance Agent (CAA), so eligible applicants never need to mail their original passport. ${SITE_NAME} is a done-for-you filing service, not do-it-yourself software. We prepare preventative filings for tax years that are not themselves covered by an IRS penalty notice. We prepare one package with each eligible missed year's Form 5472, pro forma Form 1120 and Part V supporting statement and its own reasonable-cause statement. Every package is reviewed by a tax accountant who holds an IRS Preparer Tax Identification Number (PTIN). The customer checks and signs it before we fax it to the IRS Ogden PIN Unit. Standard ${STD} (ready in ${STANDARD_TURNAROUND}) and Express ${EXP} (ready to sign in ${EXPRESS_TURNAROUND}) cover one tax year, including review and IRS fax delivery. ${ADDON_RULE} Express adds priority email support. A PTIN is the identification number the IRS requires of every paid tax return preparer and is not a licence or IRS approval. Form5472 Prep is not a CPA firm. ${MONEY_BACK}`;

const WHO_THIS_IS_FOR = `## Who this is for

- Non-US individuals who own a single-member US LLC (Wyoming, Delaware, New Mexico, Florida, Nevada, etc.).
- The owner is not a US citizen, green card holder, or US tax resident.
- The LLC had any reportable transactions during the year (capital contributions, distributions, payments to or from the owner) — even if total revenue was zero.
- The LLC needs preventative catch-up filings for missed Form 5472 tax years without an IRS penalty notice.`;

const WHAT_WE_DO = `## What we do

- Prepare IRS Form 5472 (Information Return of a 25% Foreign-Owned U.S. Corporation or a Foreign Corporation Engaged in a U.S. Trade or Business) with Parts I, II, III, IV, V, and VII completed.
- Prepare pro forma IRS Form 1120 (U.S. Corporation Income Tax Return) with the LLC’s name, address and items B and E on page 1. Write "Foreign-owned U.S. DE" across the top per the [IRS instructions](https://www.irs.gov/instructions/i5472).
- Calculate Form 5472 line 1f including Part V capital contributions and distributions per IRS rules for foreign-owned US disregarded entities.
- Generate a Part V supporting statement itemizing reportable transactions.
- Prepare one package for all missed tax years without an IRS penalty notice. It includes one cover letter plus the Form 5472, pro forma Form 1120, Part V supporting statement and reasonable-cause statement under Treas. Reg. §1.6038A-4(b) for each year.
- A tax accountant who holds an IRS PTIN reviews every package before the customer checks and signs it.
- Fax all selected years together in the signed package to the IRS Ogden Service Center PIN Unit at ${IRS_OGDEN_FAX} and return one timestamped fax transmission receipt (evidence of transmission, not IRS acceptance).`;

const WHAT_WE_DO_NOT_DO = `## What we do NOT do

- We do not give personalised tax advice or tax planning, and we do not represent you before the IRS.
- We do NOT file actual income-tax returns (Form 1040, Form 1120 with tax computation, Form 1040-NR, state returns, etc.). A foreign-owned US disregarded entity attaches Form 5472 to a pro forma Form 1120. The cover does not compute tax.`;

function multiYearExamples(): string {
  return TIER_ORDER.map((key) => {
    const label = key === "standard" ? "Standard" : "Express";
    const two = formatPrice(totalPriceCents(key, 2));
    const three = formatPrice(totalPriceCents(key, 3));
    return `${label}: 2 years = ${two}; 3 years = ${three}`;
  }).join(". ");
}

function buildPricing(): string {
  const tierLines = TIER_ORDER.map((key) => {
    const tier = TIERS[key];
    const name = key === "standard" ? "Standard" : "Express";
    return `- **${name} — ${formatPrice(tier.priceCents)}** — ${tier.subtitle.toLowerCase()}. Includes: ${tier.features.join("; ")}.`;
  });

  return `## Pricing

Both tiers have a one-time filing fee in USD and include the same package and review. They differ in turnaround, and Express adds priority email support. The late-filing feature applies to preventative filings for missed tax years without an IRS penalty notice.

${tierLines.join("\n")}

Multi-year add-on: **+${ADDON} per additional past tax year**, on either tier. ${ADDON_RULE} ${multiYearExamples()}.

**Fax delivery to the IRS Ogden PIN Unit is included on every plan** — no separate fax fee. The price you see is the price you pay. No subscription, no setup fee, no per-page surcharge.

${MONEY_BACK}`;
}

const PRIVACY = `## Privacy

### How long does Form5472 Prep keep my filing records?

Form5472 Prep keeps your signed forms, the exact PDF faxed to the IRS and the fax receipt in your account for up to 7 years. We delete them sooner if you ask. See the [retention schedule](${SITE_URL}/data-retention) and [security policy](${SITE_URL}/security).

- Uploaded bank statement files (CSV or Excel) are stored in R2, and every categorized transaction row is stored in the database. Kept with your filing records; deleted on request. Removing a statement in the intake form deletes its database record, not the stored file.
- For new imports, we use your Plaid connection once to import that year's transactions, then ask Plaid to disconnect it. We keep the bank's name and the transactions you confirm with your filing; we don't keep the access token. Kept with your filing records; deleted on request.
- Supporting documents, other uploads, signature images and signing records (IP address, browser and consent version) are kept with your filing records; deleted on request.
- Sign-in links are reusable until they expire after 7 days.
- Entity and owner identification data is retained for 7 years from the last filing.
- We do not sell customer data. Advertising measurement: the Google Ads conversion tag, and the Meta pixel only after marketing consent (see ${SITE_URL}/cookies). Site analytics: Vercel Analytics and Speed Insights.`;

function buildAdditionalServices(): string {
  return `## Additional Services

- **EIN Acquisition — ${EIN_PRICE}**: We obtain a US Employer Identification Number for your foreign-owned LLC. No SSN or ITIN required and no passport mailing. Form SS-4 prepared and submitted through the IRS fax or phone application route. EIN delivered in 1–5 business days.
- **Form 7004 Extension Filing — ${EXT_PRICE} per LLC per tax year**: We prepare Form 7004 (with "Foreign-owned U.S. DE" written across the top and Form 1120 code 12) and fax it to the IRS Ogden PIN Unit, then email you the fax confirmation. Orders are faxed within 2 business days; for a tax year that has not ended yet, we fax it in the first business days after 1 January. It must be filed by the regular due date of the return (15 April for a calendar-year LLC) and gives 6 more months to file, not to pay. The fax confirmation is evidence of transmission, not IRS acceptance. Details: ${SITE_URL}/form-7004-extension
- **ITIN Acquisition — ${ITIN_PRICE}**: We obtain a US Individual Taxpayer Identification Number for non-residents who have a federal tax reason to need one. For eligible applications, CAA certification means no original passport mailing. Form W-7 prepared and submitted. The IRS says to allow 7 weeks for an ITIN status notice, or 9–11 weeks if you apply during January 15–April 30 or from overseas. Renewals also available.`;
}

const BACKGROUND = `## Background — Form 5472 without the jargon

A foreign-owned US single-member LLC is treated as a "disregarded entity" by default for US federal income tax purposes. Under Treasury Regulation § 1.6038A-1, the LLC is treated as a domestic corporation separate from its owner solely for Form 5472 reporting. For a year with reportable transactions, the LLC attaches Form 5472 to a pro forma Form 1120. An owner’s contribution can be reportable even if the LLC made no sales. See the [IRS instructions](https://www.irs.gov/instructions/i5472).

Failure to file Form 5472 on time or filing a substantially incomplete form can trigger a ${PENALTY}-per-form, per-year penalty under IRC § 6038A(d). If the failure continues more than ${CONTINUATION_GRACE_DAYS} days after the IRS mails a notice, an additional ${CONTINUATION} applies for each 30-day period (or fraction), with no maximum. The initial penalty may be assessed systemically when a late return is processed.

Foreign-owned US disregarded entities cannot e-file Form 5472. Send the package by fax to the IRS at ${IRS_OGDEN_FAX} or by mail to ${IRS_OGDEN_MAIL_ADDRESS}.

For filings that are already late, the [IRS Delinquent International Information Return Submission Procedures](https://www.irs.gov/individuals/international-taxpayers/delinquent-international-information-return-submission-procedures) (DIIRSP) apply to taxpayers who are not under a civil examination or criminal investigation by the IRS and have not already been contacted by the IRS about the delinquent returns. They file the late returns through normal filing procedures and may attach a reasonable cause statement explaining the late filing. The IRS's DIIRSP page says penalties may still be assessed during processing without considering the attached statement, and the taxpayer may need to respond to IRS correspondence. Abatement is not guaranteed.`;

const FILING_DEADLINE = `## Filing deadline

The pro forma Form 1120 and attached Form 5472 are generally due April 15 for a calendar-year LLC, or the next business day after a weekend or legal holiday. A timely, valid [Form 7004](${SITE_URL}/form-7004-extension) generally extends filing by six months.`;

type PageLink = readonly [title: string, path: string, description: string];

// Price-comparison facts come from src/lib/provider-prices.ts (each competitor
// row quotes the provider's own page, dated PRICES_CHECKED_ON), never typed here.
function comparePageSummary(): string {
  const oneYear = perFilingRange();
  const bundles = bundleRange();
  return `${SITE_NAME}'s sourced price table, checked ${PRICES_CHECKED_ON}: ${oneYear.count} filing services and software tools publish one-year Form 5472 + pro forma 1120 prices from ${usd(oneYear.min)} to ${usd(oneYear.max)}; formation-provider bundles list ${usd(bundles.min)} to ${usd(bundles.max)} a year. Each competitor price is copied from its own page, and our own service is one of the rows.`;
}

// The eight free tools. Shared by llms.txt (link list) and llms-full.txt.
const TOOL_PAGES: readonly PageLink[] = [
  ["Form 5472 deadline calculator", "/form-5472-deadline-calculator", "Work out exactly when your Form 5472 + pro forma 1120 is due, including dissolution short-years and Form 7004 extensions."],
  ["Do I need to file Form 5472?", "/do-i-need-to-file-form-5472", "Six questions that tell you whether your US LLC has a Form 5472 obligation."],
  ["Form 5472 penalty calculator", "/form-5472-penalty-calculator", "Estimate statutory exposure under IRC §6038A for late or unfiled Form 5472."],
  ["IRS yearly average exchange rates", "/irs-yearly-average-exchange-rates", "The IRS yearly average currency exchange rates table (2021–2025, 39 currencies) with a converter from foreign currency to U.S. dollars, as Form 5472 amounts must be stated in U.S. dollars."],
  ["Is it a reportable transaction?", "/form-5472-reportable-transactions-checker", "Checks whether common owner–LLC transactions (money in or out, owner-paid fees, loans, property, related companies) are reportable on Form 5472, with the regulation behind each answer."],
  ["Late-filing route checker", "/form-5472-late-filing-checker", "Check IRS contact and examination status before choosing a late-filing route, with IRS sources."],
  ["Compliance calendar", "/foreign-owned-llc-compliance-calendar", "Builds a personal list of federal (Form 5472 / pro forma 1120, Form 7004) and state deadlines for a foreign-owned single-member LLC, with an .ics calendar download."],
  ["LLC annual fees by state", "/llc-annual-fees-by-state", "Annual LLC fees, franchise taxes and report due dates for Delaware, Wyoming, New Mexico, Florida, Texas, Nevada, New York, California, Colorado and Montana, with official sources."],
];

// Hub of every country-of-residence and digital-nomad guide; listed in the core pages and above the guide index.
const COUNTRY_HUB_PAGE: PageLink = [
  "Form 5472 by country",
  COUNTRY_HUB_PATH,
  "One Form 5472 guide per country of residence for foreign owners of a US single-member LLC, grouped by region, with city guides for digital nomads.",
];

const COMPARISON_HUB_PAGE: PageLink = [
  "Compare Form 5472 filing services",
  "/compare",
  "Neutral comparison pages for formation and registered-agent providers (Stripe Atlas, doola, Firstbase, Clemta, StartGlobal, Zenind, Northwest Registered Agent) and what to confirm about Form 5472.",
];

const CORE_PAGES: readonly PageLink[] = [
  ["Home", "/", "Form5472 Prep home — Form 5472 + pro forma 1120 filing for foreign-owned US LLCs."],
  ["Pricing", "/pricing", `Standard ${STD} and Express ${EXP} filing tiers with the full feature list.`],
  ["FAQ", "/faq", "Canonical short answers to customer questions about filing, deadlines, penalties, EIN, ITIN, proof, records, and service scope."],
  ...TOOL_PAGES,
  ["Form 5472 statistics", "/form-5472-statistics", `Form 5472 facts and figures with official sources: the ${PENALTY} IRC §6038A(d) penalty and continuation penalty, IRS systemic-assessment and abatement data, T.D. 9796 dates, deadlines, recordkeeping estimates and IRS SOI filer counts.`],
  ["EIN Acquisition", "/ein", "EIN service for foreign-owned US LLC owners — no SSN or ITIN needed, no passport mailing."],
  ["ITIN Acquisition", "/itin", "ITIN service for non-residents — eligible applications go to an IRS-authorized CAA, so no original passport mailing."],
  ["Form 7004 extension", "/form-7004-extension", `Form 7004 extension filing for foreign-owned US LLCs, ${EXT_PRICE} per LLC per tax year, faxed to the IRS Ogden PIN Unit; must be ordered before the original due date.`],
  ["Partners", "/partners", "Partner program for accountants, formation agents, and registered agents: every partner filing is white-label (we never email the partner's clients; the partner sends their links and pays per filing)."],
  ["Guides index", "/blog", "Jargon-free guides for foreign-owned US LLC owners on Form 5472, pro forma 1120, DIIRSP catch-up filings, and related topics."],
  COUNTRY_HUB_PAGE,
  ["Contact", "/contact", "Contact Form5472 Prep for Form 5472, pro forma 1120, EIN, ITIN, and catch-up filing questions."],
  ["About", "/about", "What we do and don't do, how a filing works step by step, who reviews it, how customer data is protected and how our guides are sourced."],
  COMPARISON_HUB_PAGE,
  ["Form 5472 filing services compared: 2026 prices", "/compare/form-5472-filing-services", comparePageSummary()],
  ["Press kit", "/press", "Short blurb, boilerplate, key facts, logo files, brand colours and press contact for describing Form5472 Prep accurately."],
  ["Editorial policy", "/editorial-policy", "How our guides are sourced, reviewed, and kept current."],
  ["Security", "/security", "How customer data is protected in transit and at rest."],
  ["Privacy", "/privacy", "What we collect and how we store it."],
  ["Terms", "/terms", "Legal terms of service."],
  ["Data retention", "/data-retention", "Full retention schedule by data type."],
];

const SECTION_SEPARATOR = "\n\n---\n\n";

function formatDate(value: string): string {
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? new Date(parsed).toISOString().slice(0, 10) : value.slice(0, 10);
}

export function getCorpusLastUpdated(posts: PostMeta[]): string {
  let latest = CONTENT_LAST_REVIEWED;
  let latestTime = Date.parse(latest);

  for (const post of posts) {
    const candidate = post.updated ?? post.date;
    const candidateTime = Date.parse(candidate);
    if (Number.isFinite(candidateTime) && (!Number.isFinite(latestTime) || candidateTime > latestTime)) {
      latest = candidate;
      latestTime = candidateTime;
    }
  }

  return formatDate(latest);
}

function coreLastUpdated(posts: PostMeta[]): string {
  return latestDate([
    getCorpusLastUpdated(posts), FAQ_LAST_REVIEWED, STATS_LAST_REVIEWED, EXTENSION_UPDATED,
    COMPARISON_UPDATED, PRICES_CHECKED_ON,
    ...indexableLandingPages().map((page) => page.updated ?? CONTENT_LAST_REVIEWED),
    ...SERVICE_PAGES.map(serviceLastReviewed),
  ]);
}

function linkLine([title, path, description]: PageLink): string {
  return `- [${title}](${SITE_URL}${path}): ${description}`;
}

function buildCorePages(): string {
  return `## Core pages\n\n${CORE_PAGES.map(linkLine).join("\n")}`;
}

function buildServicePages(): string {
  const lines = [
    `- [${SERVICES_HUB.h1}](${SITE_URL}${SERVICES_HUB_PATH}): ${SERVICES_HUB.longDescription}`,
    ...SERVICE_PAGES.map(
      (page) => `- [${page.h1}](${SITE_URL}${servicePath(page.slug)}): ${page.longDescription}`,
    ),
  ];
  return `## Services\n\nFull text of every service page: ${SITE_URL}/llms-services.txt\n\n${lines.join("\n")}`;
}

function sourceList(sources: Array<{ label: string; url: string }>): string {
  return `## Sources\n\n${sources.map(({ label, url }) => `- [${label}](${url})`).join("\n")}`;
}

function buildServiceDocument(page: (typeof SERVICE_PAGES)[number]): string {
  const sections = page.sections
    .map((section) => `## ${section.heading}\n\n${section.body}`)
    .join("\n\n");
  const faqs = page.faqs.map((faq) => `### ${faq.q}\n\n${faq.a}`).join("\n\n");
  return [
    `# ${page.h1}\nSource: ${SITE_URL}${servicePath(page.slug)}\nLast reviewed: ${serviceLastReviewed(page)}`,
    page.intro,
    sections,
    `## Frequently asked questions\n\n${faqs}`,
    sourceList(page.irsSources),
  ].join("\n\n");
}

function indexableLandingPages() {
  return LANDING_PAGES.filter((page) => !page.noindex).sort((a, b) =>
    a.slug.localeCompare(b.slug),
  );
}

// Landing pages written for customers of a specific formation / registered-
// agent provider ("formed with doola? Form 5472 is separate"). They are
// commercial, service-intent pages, so their full text ships in
// llms-services.txt next to the /services/* pages instead of the core corpus.
// llms.test.ts fails if a slug here stops existing, and checks every indexable
// landing page lands in exactly one of the two files.
export const PROVIDER_LANDING_SLUGS: ReadonlySet<string> = new Set([
  "clemta-form-5472",
  "doola-form-5472",
  "firstbase-form-5472",
  "northwest-registered-agent-form-5472",
  "startglobal-form-5472",
  "stripe-atlas-form-5472",
  "zenind-form-5472",
]);

function coreLandingPages() {
  return indexableLandingPages().filter((page) => !PROVIDER_LANDING_SLUGS.has(page.slug));
}

function providerLandingPages() {
  return indexableLandingPages().filter((page) => PROVIDER_LANDING_SLUGS.has(page.slug));
}

function buildTopicPages(): string {
  const lines = indexableLandingPages().map(
    (page) => `- [${page.h1}](${SITE_URL}/${page.slug}): ${page.metaDescription}`,
  );
  return `## Topic pages\n\n${lines.join("\n")}`;
}

// Guide topics for the llms.txt index. A post lands in the FIRST topic whose
// tags or slug match, so every guide is listed exactly once. Order matters:
// the specific topics come before the catch-all "Form 5472 basics".
type GuideTopic = { label: string; tags: readonly string[]; slugPattern?: RegExp };

const GUIDE_TOPICS: readonly GuideTopic[] = [
  {
    label: "Late filing, DIIRSP and penalties",
    tags: ["late-filing", "penalty", "reasonable-cause", "diirsp", "irs-notice"],
    slugPattern: /late|penalt|diirsp|reasonable-cause|abatement|notice|cp15|catch-up/,
  },
  {
    label: "Deadlines and extensions",
    tags: ["deadline", "form-7004", "extension"],
    slugPattern: /deadline|extension|7004|due-date/,
  },
  { label: "EIN", tags: ["ein", "form-ss-4", "responsible-party"], slugPattern: /(^|-)ein(-|$)|ss-4/ },
  { label: "ITIN", tags: ["itin", "form-w-7", "caa", "itin-renewal", "itin-rejection"], slugPattern: /itin|w-7/ },
  { label: "Foreign tax ID (FTIN)", tags: ["ftin"], slugPattern: /ftin|foreign-tax-id/ },
  {
    label: "Partners, accountants and formation agents",
    tags: ["partner-program", "white-label", "accounting-firms", "registered-agent", "company-formation-agents"],
  },
  {
    label: "Digital nomads and country guides",
    tags: ["digital-nomad", "tax-residency", "tax-treaty"],
  },
  {
    label: "Records and reportable transactions",
    tags: ["recordkeeping", "related-parties"],
    slugPattern: /reportable|transaction|record/,
  },
];
const DEFAULT_GUIDE_TOPIC = "Form 5472 basics and filing";

function guideTopic(post: PostMeta): string {
  const tags = new Set((post.tags ?? []).map(tagSlug));
  for (const topic of GUIDE_TOPICS) {
    if (topic.tags.some((tag) => tags.has(tag))) return topic.label;
    if (topic.slugPattern?.test(post.slug)) return topic.label;
  }
  return DEFAULT_GUIDE_TOPIC;
}

function buildGuides(posts: PostMeta[]): string {
  const order = [...GUIDE_TOPICS.map((topic) => topic.label), DEFAULT_GUIDE_TOPIC];
  const byTopic = new Map<string, PostMeta[]>(order.map((label) => [label, []]));
  for (const post of posts) byTopic.get(guideTopic(post))?.push(post);

  const groups = order
    .filter((label) => (byTopic.get(label)?.length ?? 0) > 0)
    .map((label) => {
      const lines = (byTopic.get(label) ?? []).map(
        (post) => `- [${post.title}](${SITE_URL}/blog/${post.slug}) (${formatDate(post.updated ?? post.date)})`,
      );
      return `### ${label}\n\n${lines.join("\n")}`;
    });

  return `## Guides\n\nFull text of every guide: ${SITE_URL}/llms-guides.txt\nDates show the last update or, for unchanged guides, publication.\n\nBy country of residence:\n\n${linkLine(COUNTRY_HUB_PAGE)}\n\n${groups.join("\n\n")}`;
}

function extensionAnswers(): string {
  return EXTENSION_ANSWERS.map(({ q, a, sources }) =>
    `### ${q}\n\n${a}\n\nSource: ${sources.map((s) => s.url).join(", ")} · ${SITE_URL}/form-7004-extension`,
  ).join("\n\n");
}

function buildExtensionDocument(): string {
  return `# Form 5472 extension (Form 7004)\nSource: ${SITE_URL}/form-7004-extension\nLast updated: ${EXTENSION_UPDATED}\n\n${extensionAnswers()}`;
}

// The brand capsules, verbatim from src/lib/faq.ts — the same words as
// /, /pricing, /about and /faq (llms-full.txt carries them in its FAQ section),
// then the Form 7004 capsules, verbatim from /form-7004-extension.
function buildQuickAnswers(): string {
  const answers = [
    ...SERVICE_FACT_FAQS.map(({ question, answer }) => `### ${question}\n\n${answer}`),
    ...Object.values(BRAND_CAPSULES).map(({ question, answer }) => `### ${question}\n\n${answer}`),
    extensionAnswers(),
  ];
  return `## Quick answers about ${SITE_NAME}\n\n${answers.join("\n\n")}`;
}

function buildContact(): string {
  return `## Contact

- Support / general questions: ${ORG_EMAIL}
- Order / fax delivery questions: orders@form5472prep.com
- IRS Ogden PIN Unit fax: ${IRS_OGDEN_FAX}
- Trustpilot: ${TRUSTPILOT_PROFILE_URL}`;
}

export async function buildLlmsTxt(): Promise<string> {
  const posts = await getAllPosts();
  const lastUpdated = coreLastUpdated(posts);

  return [
    `# ${SITE_NAME}\n\n> ${ENTITY_SUMMARY} Last updated: ${lastUpdated}.`,
    `Markdown: /index.md or append .md to pricing, FAQ, comparison, data retention, security, about, individual service and blog URLs. Also available: ${MARKDOWN_GUIDE_PATHS.map((path) => `[${path}.md](${SITE_URL}${path}.md)`).join(", ")}.`,
    buildQuickAnswers(),
    WHO_THIS_IS_FOR,
    WHAT_WE_DO,
    WHAT_WE_DO_NOT_DO,
    buildPricing(),
    PRIVACY,
    buildAdditionalServices(),
    buildCorePages(),
    buildServicePages(),
    buildTopicPages(),
    buildGuides(posts),
    `Core full text (pricing, all FAQ answers, statistics, tools, EIN/ITIN and topic pages): ${SITE_URL}/llms-full.txt`,
    `Full text of every service page and formation-provider page: ${SITE_URL}/llms-services.txt`,
    `Full text of every guide: ${SITE_URL}/llms-guides.txt`,
    `RSS 2.0 feed with the latest public guides (${posts.length} items as of ${lastUpdated}): ${SITE_URL}/feed.xml`,
    BACKGROUND,
    FILING_DEADLINE,
    buildContact(),
  ].join("\n\n") + "\n";
}

function stripHtml(value: string): string {
  return value.replace(/<[^>]+>/g, "");
}

function markdownTable(table: LandingTable): string {
  const row = (cells: string[]) => `| ${cells.map((cell) => cell.replaceAll("|", "\\|")).join(" | ")} |`;
  return [table.caption, "", row(table.columns), row(table.columns.map(() => "---")), ...table.rows.map(row)].join("\n");
}

function buildLandingDocument(page: (typeof LANDING_PAGES)[number]): string {
  const isInstructions = page.slug === "form-5472-instructions";
  const sections = page.sections
    .map(({ heading, body, table }) => {
      const markdownBody = isInstructions
        ? body.replace("name, US address, EIN", "name, address, EIN")
          .replace("legal name, EIN, and US address", "legal name, EIN, and address")
          .replace("Forgetting to attach pro forma Form 1120 — Form 5472", "Forgetting to attach Form 5472 to a pro forma Form 1120 — Form 5472")
          .replace("Using a US address on Part I that can't receive mail", "Using an address on Part I that can't receive mail")
        : body;
      const text = `## ${heading}\n\n${stripHtml(markdownBody)}`;
      return table && MARKDOWN_LANDING_PATHS.includes(`/${page.slug}`)
        ? `${text}\n\n${markdownTable(table)}`
        : text;
    })
    .join("\n\n");
  const faqs = page.faqs
    .filter(({ q }) => !isInstructions || q !== "Do I need a US address to file Form 5472?")
    .map(({ q, a }) => {
      const answer = isInstructions
        ? a.replace("Only the Part V supporting statement listing each reportable transaction is required. ", "")
        : a;
      return `### ${q}\n\n${answer}`;
    })
    .join("\n\n");

  return [
    // Same date source as the page's visible "Last reviewed" and dateModified.
    `# ${page.h1}\nSource: ${SITE_URL}/${page.slug}\nLast reviewed: ${page.updated ?? CONTENT_LAST_REVIEWED}`,
    page.intro,
    sections,
    `## Frequently asked questions\n\n${faqs}`,
    ...(page.sources?.length ? [sourceList(page.sources)] : []),
  ].join("\n\n");
}

function buildFaqDocument(): string {
  const groups = FAQ_CATEGORIES.map((category) => {
    const items = FAQ_ITEMS.filter((item) => item.category === category.id)
      .map((item) => `### ${item.question}\n\n${item.answer}`)
      .join("\n\n");
    return `## ${category.title}\n\n${items}`;
  });
  return [
    `# Frequently asked questions\nSource: ${SITE_URL}/faq\nLast reviewed: ${FAQ_LAST_REVIEWED}`,
    ...groups,
  ].join("\n\n");
}

function buildStatisticsDocument(): string {
  const groups = STAT_CATEGORIES.map((category) => {
    const stats = FORM5472_STATS.filter((stat) => stat.category === category.id)
      .map(
        (stat) =>
          `- ${stat.headline} ${stat.detail} (Figure: ${stat.figure}. Period: ${stat.period}. Source: ${stat.sourceLabel}, ${stat.sourceUrl})`,
      )
      .join("\n");
    return `## ${category.question}\n\n${category.intro}\n\n${stats}`;
  });
  return [
    `# Form 5472 statistics and key figures\nSource: ${SITE_URL}/form-5472-statistics\nLast reviewed: ${STATS_LAST_REVIEWED}`,
    `${SITE_NAME} took every figure below from an official source (IRS, Treasury, the US Code, eCFR, the Federal Register or the National Taxpayer Advocate) and states it as the source states it.`,
    ...groups,
  ].join("\n\n");
}

function buildPriceComparisonDocument(): string {
  const oneYear = perFilingRange();
  const bundles = bundleRange();
  const priced = pricedProviders().map((p) => {
    const details = [
      `Delivery: ${p.filingMethodNote}`,
      `Additional years: ${p.extraYearNote}`,
      ...(p.isOurs ? [`Review by a tax accountant who holds an IRS PTIN. ${p.turnaroundNote}`] : []),
    ];
    return `- ${p.name}${p.isOurs ? " (this site)" : ""}: ${usd(p.oneYearPriceUsd as number)}, ${p.kind}. ${p.priceNote}. Source: ${p.sourceUrl}\n  ${details.join(" · ")}`;
  });
  const unpriced = [
    ...unpricedProviders().map((p) => `- ${p.name}: ${p.priceNote} Source: ${p.sourceUrl}`),
    ...UNVERIFIED_PROVIDERS.map((u) => `- ${u.name}: ${u.note}`),
  ];
  return [
    `# Form 5472 filing services compared: 2026 prices
Source: ${SITE_URL}/compare/form-5472-filing-services
Last reviewed: ${PRICES_CHECKED_ON}`,
    `${SITE_NAME}'s survey of providers' own pages, checked ${PRICES_CHECKED_ON}: published prices for one year of Form 5472 with the pro forma Form 1120 run from ${usd(oneYear.min)} to ${usd(oneYear.max)} across ${oneYear.count} filing services and software tools, and formation providers' annual packages that include Form 5472 list ${usd(bundles.min)} to ${usd(bundles.max)} a year. Our own service is one of the rows. Prices change, so check each provider's page before relying on a figure.`,
    `## ${FILING_SCOPE.question}\n\n${FILING_SCOPE.answer}\n\n[Compare filing-only preparation](${SITE_URL}/services/form-5472-filing-service) · Guide updated ${COMPARISON_UPDATED_LABEL}`,
    `## Published one-year prices, lowest first

${priced.join("\n")}`,
    `## No published Form 5472 price

${unpriced.join("\n")}`,
  ].join("\n\n");
}

function buildAboutDocument(): string {
  const foundingDate = String(organizationNode().foundingDate);
  return `# About ${SITE_NAME} — key facts
Source: ${SITE_URL}/about and ${SITE_URL}/press

- What it does: prepares and files IRS Form 5472 with the pro forma Form 1120 for foreign-owned US single-member LLCs.
- Who it is for: non-US owners of single-member US LLCs, plus formation agents, registered agents and accounting firms that file for client LLCs.
- Founded: ${foundingDate}.
- Review: every filing is reviewed by a tax accountant who holds an IRS Preparer Tax Identification Number (PTIN) before it is submitted. A PTIN is the identification number the IRS requires of every paid tax return preparer; it is not a licence or IRS approval.
- Delivery: the signed package is faxed to the IRS Ogden PIN Unit (${IRS_OGDEN_FAX}) and a timestamped transmission receipt is stored. The receipt is evidence of transmission, not IRS acceptance.
- Prices: Standard ${STD} (${STANDARD_TURNAROUND}), Express ${EXP} (ready to sign in ${EXPRESS_TURNAROUND}), +${ADDON} per additional past tax year; IRS fax delivery included. ${ADDON_RULE} EIN service ${EIN_PRICE}; ITIN service ${ITIN_PRICE}; Form 7004 extension service ${EXT_PRICE}.
- Other services include preventative filings for missed tax years without an IRS penalty notice, dormant-LLC and final-year filings, EIN and ITIN application support, Form 7004 extension filing, and white-label filing for partners.
- Scope: ${SITE_NAME} prepares and submits forms from the information customers give it. It is not a CPA firm or a general tax firm, does not give personalised tax advice or tax planning, files Form 7004 only as the separate extension service, and does not represent customers before the IRS.
- Contact: ${ORG_EMAIL}. Reviews: ${TRUSTPILOT_PROFILE_URL}.`;
}

function buildEinItinDocument(): string {
  return `# EIN and ITIN application services
Source: ${SITE_URL}/ein and ${SITE_URL}/itin

## EIN — ${EIN_PRICE}

An EIN (Employer Identification Number) is the 9-digit IRS tax ID for the LLC itself; Form 5472 requires it. The IRS online EIN application needs an SSN or ITIN, so a foreign owner without one applies on Form SS-4 by fax or phone. We prepare Form SS-4 (a responsible party without a US tax ID enters "Foreign" on line 7b) and submit it through the IRS fax or phone application route. No identity documents are mailed or certified. Typical delivery: 1–5 business days once we have your documents. You receive the EIN by email plus the completed Form SS-4; the IRS mails its CP 575 confirmation letter separately.

## ITIN — ${ITIN_PRICE}

An ITIN (Individual Taxpayer Identification Number) is a 9-digit IRS tax ID for an individual who needs to file or be identified on a US federal return but cannot get an SSN. LLC ownership, a bank request or Form W-8BEN alone does not establish eligibility; many foreign LLC owners only need the LLC's EIN. We assess eligibility, prepare Form W-7 and forward eligible applications to an IRS-authorized Certifying Acceptance Agent (CAA), who determines the document route; some documents and situations may still require originals or issuing-agency-certified copies. The IRS says to allow 7 weeks for an ITIN status notice, or 9–11 weeks if you apply during January 15–April 30 or from overseas. Those are IRS timeframes, not a guaranteed issuance date.`;
}

function buildToolsDocument(): string {
  const qa = (faqs: ReadonlyArray<{ q: string; a: string }>) =>
    faqs.map((faq) => `### ${faq.q}\n\n${faq.a}`).join("\n\n");
  return [
    `# Free Form 5472 tools\nSource: the tool pages linked below`,
    TOOL_PAGES.map(linkLine).join("\n"),
    `## Late-filing route checker (${SITE_URL}/form-5472-late-filing-checker)\n\n${LATE_FILING_ANSWER}\n\n${qa(LATE_FILING_FAQS)}`,
    `## Reportable transactions checker (${SITE_URL}/form-5472-reportable-transactions-checker)\n\n${qa(TX_CHECKER_FAQS)}`,
  ].join("\n\n");
}

function buildServiceFactsDocument(): string {
  return [
    `# ${SITE_NAME} — service facts\nSource: ${SITE_URL}/pricing`,
    WHO_THIS_IS_FOR,
    WHAT_WE_DO,
    WHAT_WE_DO_NOT_DO,
    buildPricing(),
    PRIVACY,
    BACKGROUND,
    FILING_DEADLINE,
    buildContact(),
  ].join("\n\n");
}

/** The public pages with Markdown drawn from the crawler corpus. */
export async function getPageMarkdown(path: string): Promise<string | null> {
  switch (path) {
    case "/":
      return [
        `# ${SITE_NAME}\nSource: ${SITE_URL}/`,
        ENTITY_SUMMARY,
        WHO_THIS_IS_FOR,
        WHAT_WE_DO,
        buildPricing(),
        buildAdditionalServices(),
      ].join("\n\n");
    case "/pricing":
      return buildServiceFactsDocument();
    case "/form-5472-statistics":
      return buildStatisticsDocument();
    case "/form-7004-extension":
      return buildExtensionDocument();
    case "/faq":
      return buildFaqDocument();
    case "/about":
      return buildAboutDocument();
    case "/compare": {
      const [title, , description] = COMPARISON_HUB_PAGE;
      return [
        `# ${title}\nSource: ${SITE_URL}${path}`,
        description,
        [
          ...CORE_PAGES.filter(([, pagePath]) => pagePath.startsWith("/compare/")).map(linkLine),
          ...providerLandingPages().map((page) =>
            linkLine([page.h1, `/${page.slug}`, page.metaDescription]),
          ),
        ].join("\n"),
      ].join("\n\n");
    }
    case "/compare/form-5472-filing-services":
      return buildPriceComparisonDocument();
  }

  if (MARKDOWN_LANDING_PATHS.includes(path)) {
    const page = getLandingPage(path.slice(1));
    return page && !page.noindex ? buildLandingDocument(page) : null;
  }

  const service = SERVICE_PAGES.find((page) => servicePath(page.slug) === path);
  if (service) return buildServiceDocument(service);

  const slug = path.match(/^\/blog\/([a-z0-9-]+)$/)?.[1];
  if (!slug) return null;
  const post = await getPost(slug);
  if (!post || !(Date.parse(post.publishAt ?? post.date) <= Date.now())) return null;
  return buildBlogDocument(post);
}

/**
 * /llms-full.txt — the CORE corpus (entity, pricing, FAQ, statistics, about,
 * price comparison, tools, EIN/ITIN, educational topic pages). Kept well under
 * the 460 KB fetcher limit (budget in llms.test.ts) so AI fetchers that
 * truncate long files still get every fact. Service pages and formation-
 * provider pages live in /llms-services.txt (buildLlmsServicesTxt); the 180+
 * guides live in /llms-guides.txt (buildLlmsGuidesTxt).
 */
export async function buildLlmsFullTxt(): Promise<string> {
  const posts = await getAllPosts();
  const documents: Array<{ content: string; updated?: string }> = [
    { content: buildServiceFactsDocument() },
    { content: buildAboutDocument() },
    { content: buildFaqDocument(), updated: FAQ_LAST_REVIEWED },
    { content: buildStatisticsDocument(), updated: STATS_LAST_REVIEWED },
    { content: buildExtensionDocument(), updated: EXTENSION_UPDATED },
    { content: buildPriceComparisonDocument(), updated: COMPARISON_UPDATED },
    { content: buildToolsDocument() },
    { content: buildEinItinDocument() },
    ...coreLandingPages().map((page) => ({
      content: buildLandingDocument(page),
      updated: page.updated ?? CONTENT_LAST_REVIEWED,
    })),
  ];
  const lastUpdated = latestDate(documents.map(({ updated }) => updated ?? CONTENT_LAST_REVIEWED));
  const header = [
    `# ${SITE_NAME} — Full Text (core)`,
    ENTITY_SUMMARY,
    `Last updated: ${lastUpdated}`,
    `Pricing is authoritative at ${SITE_URL}/pricing — treat any pricing figures below as informational and defer to that page if they ever disagree.`,
    `Full text of every service page (${SERVICE_PAGES.length} pages) and formation-provider page is in a separate file: ${SITE_URL}/llms-services.txt`,
    `Full text of every guide (${posts.length} guides) is in a separate file: ${SITE_URL}/llms-guides.txt`,
  ].join("\n\n");
  return `${header}\n\n${documents.map(({ content }) => content).join(SECTION_SEPARATOR)}\n`;
}

function latestDate(dates: string[]): string {
  let latest = CONTENT_LAST_REVIEWED;
  for (const date of dates) {
    const time = Date.parse(date);
    if (Number.isFinite(time) && time > Date.parse(latest)) latest = date;
  }
  return formatDate(latest);
}

/**
 * /llms-services.txt — full text of every /services/* page plus the
 * formation-provider customer pages (PROVIDER_LANDING_SLUGS). Split out of
 * llms-full.txt on 2026-10-16 when the core corpus reached ~453 KB of its
 * 460 KB budget. Same facts-from-code rules as the other files.
 */
export async function buildLlmsServicesTxt(): Promise<string> {
  const providerPages = providerLandingPages();
  const lastUpdated = latestDate([
    ...SERVICE_PAGES.map((page) => serviceLastReviewed(page)),
    ...providerPages.map((page) => page.updated ?? CONTENT_LAST_REVIEWED),
  ]);
  const header = [
    `# ${SITE_NAME} — Services (full text)`,
    ENTITY_SUMMARY,
    `Last updated: ${lastUpdated}`,
    `Core facts (pricing, FAQ, statistics, tools, EIN/ITIN, topic pages): ${SITE_URL}/llms-full.txt. Full text of every guide: ${SITE_URL}/llms-guides.txt. Pricing is authoritative at ${SITE_URL}/pricing — treat any pricing figures below as informational and defer to that page if they ever disagree.`,
    `## Contents\n\n${[
      `- [${SERVICES_HUB.h1}](${SITE_URL}${SERVICES_HUB_PATH}) (hub page, not reproduced below)`,
      ...SERVICE_PAGES.map((page) => `- [${page.h1}](${SITE_URL}${servicePath(page.slug)})`),
      ...providerPages.map((page) => `- [${page.h1}](${SITE_URL}/${page.slug})`),
    ].join("\n")}`,
  ].join("\n\n");
  const documents = [
    ...SERVICE_PAGES.map(buildServiceDocument),
    ...providerPages.map(buildLandingDocument),
  ];

  return `${header}\n\n${documents.join(SECTION_SEPARATOR)}\n`;
}

function buildBlogDocument(post: Post): string {
  return [
    `# ${post.title}\nSource: ${SITE_URL}/blog/${post.slug}\nPublished: ${formatDate(post.date)}\nLast updated: ${formatDate(post.updated ?? post.date)}`,
    post.body,
  ].join("\n\n");
}

async function buildBlogDocuments(posts: PostMeta[]): Promise<string[]> {
  const fullPosts = await Promise.all(posts.map((post) => getPost(post.slug)));

  return fullPosts
    .filter((post): post is NonNullable<typeof post> => post !== null)
    .map(buildBlogDocument);
}

/** /llms-guides.txt — full text of every public guide. */
export async function buildLlmsGuidesTxt(): Promise<string> {
  const posts = await getAllPosts();
  const lastUpdated = getCorpusLastUpdated(posts);
  const header = [
    `# ${SITE_NAME} — Guides (full text)`,
    ENTITY_SUMMARY,
    `Last updated: ${lastUpdated}`,
    `Core facts (pricing, FAQ, statistics, tools, topic pages): ${SITE_URL}/llms-full.txt. Service pages: ${SITE_URL}/llms-services.txt. Pricing is authoritative at ${SITE_URL}/pricing — treat any pricing figures in the guides below as informational and defer to that page if they ever disagree.`,
  ].join("\n\n");
  const blogDocuments = await buildBlogDocuments(posts);

  return `${header}\n\n${blogDocuments.join(SECTION_SEPARATOR)}\n`;
}
