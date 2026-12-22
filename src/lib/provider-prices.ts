// ─────────────────────────────────────────────────────────────────────────────
// PROVIDER PRICES — data behind /compare/form-5472-filing-services.
//
// Evidence: docs/reviews/2027-refresh/price-check-2026-12-22.md (re-check of
// docs/seo/form5472-price-survey-2026-10-15.md). Every competitor
// figure and quote below was copied from that survey, which records the exact
// wording on each provider's OWN page on PRICES_CHECKED_ON. Rules:
//   - Only numbers from the survey's main table / evidence quotes. No review
//     blogs, search snippets or other providers' comparison tables.
//   - `sourceQuote` is verbatim from the survey (≤ 25 words); the test checks
//     it is a substring of the survey file.
//   - Our own row is built from src/lib/pricing.ts. Never hardcode our prices.
//   - Say "not published" where a page is silent. Never say a provider "does
//     not offer" something unless its page says so.
//   - Snapfile is excluded on purpose: it is ours (same team; disclosed in
//     content/blog/form-5472-filing-service-comparison.md and on snapfile.tax).
// To refresh: re-run the survey, write a new dated survey file, update the
// rows and PRICES_CHECKED_ON in the same commit.
// ─────────────────────────────────────────────────────────────────────────────
import {
  EXPRESS_TURNAROUND,
  MULTI_YEAR_ADDON_CENTS,
  STANDARD_TURNAROUND,
  TIERS,
} from "@/lib/pricing";
import { SITE_NAME, SITE_URL } from "@/lib/seo";

export const PRICES_CHECKED_ON = "2026-12-22";
export const PRICES_CHECKED_ON_LABEL = "22 December 2026";
// An editorial addition does not change the date of the provider checks.
export const COMPARISON_HUB_REVIEWED = "2026-12-22";
export const COMPARISON_UPDATED = "2026-12-22";
export const COMPARISON_UPDATED_LABEL = "22 December 2026";
export const PRICE_SURVEY_FILE = "docs/reviews/2027-refresh/price-check-2026-12-22.md";

/** How each provider describes itself (per the survey), not our judgement. */
export type ProviderKind =
  | "software you complete yourself"
  | "done-for-you filing service"
  | "CPA firm"
  | "formation-provider annual bundle"
  // Used only where a formation product's published inclusions do not list
  // Form 5472 at all (Stripe Atlas).
  | "formation provider";

export type LateYearPricing = {
  /** Published price of the first late year. */
  firstYearUsd: number;
  /** Published price of each further late year. */
  eachAdditionalUsd: number;
  /** What the per-year figure covers for late years, per the provider's page. */
  note: string;
};

export type ProviderPrice = {
  id: string;
  name: string;
  siteUrl: string;
  isOurs: boolean;
  kind: ProviderKind;
  /** Who prepares or reviews, as the provider's own page states it. */
  reviewNote: string;
  /** Operator, only where the provider's own page names it. */
  operatorNote?: string;
  /** Headline one-year price (USD) used for sorting; null = not published. */
  oneYearPriceUsd: number | null;
  /**
   * Set only when the provider's own page announces a future price and the row
   * shows it: the date it takes effect, e.g. "16 October 2026".
   */
  priceFromLabel?: string;
  priceNote: string;
  billing: string;
  extraYearNote: string;
  filingMethodNote: string;
  turnaroundNote: string;
  /** Per-year prices for late years, only where the provider publishes them. */
  lateYears?: LateYearPricing;
  sourceUrl: string;
  sourceQuote: string;
  checkedOn: string;
};

/** "$49.99", "$149", "$1,500". */
export function usd(amount: number): string {
  const cents = Math.round(amount * 100);
  const whole = cents % 100 === 0;
  return `$${(cents / 100).toLocaleString("en-US", {
    minimumFractionDigits: whole ? 0 : 2,
    maximumFractionDigits: whole ? 0 : 2,
  })}`;
}

function ourFeature(pattern: RegExp): string {
  const found = TIERS.standard.features.find((f) => pattern.test(f));
  if (!found) {
    throw new Error(`provider-prices: no TIERS.standard feature matches ${pattern} (src/lib/pricing.ts changed?)`);
  }
  return found;
}

const OUR_STANDARD_USD = TIERS.standard.priceCents / 100;
const OUR_EXPRESS_USD = TIERS.express.priceCents / 100;
const OUR_EXTRA_YEAR_USD = MULTI_YEAR_ADDON_CENTS / 100;

const OURS: ProviderPrice = {
  id: "form5472prep",
  name: SITE_NAME,
  siteUrl: SITE_URL,
  isOurs: true,
  kind: "done-for-you filing service",
  reviewNote: ourFeature(/^Reviewed by/i),
  oneYearPriceUsd: OUR_STANDARD_USD,
  priceNote: `${usd(OUR_STANDARD_USD)} Standard / ${usd(OUR_EXPRESS_USD)} Express`,
  billing: "One-off",
  extraYearNote: `+${usd(OUR_EXTRA_YEAR_USD)} per additional past year, either tier`,
  filingMethodNote: `${ourFeature(/fax delivery/i)} (included)`,
  turnaroundNote: `Standard ${STANDARD_TURNAROUND}; Express ready to sign in ${EXPRESS_TURNAROUND}`,
  lateYears: {
    firstYearUsd: OUR_STANDARD_USD,
    eachAdditionalUsd: OUR_EXTRA_YEAR_USD,
    note: `${ourFeature(/reasonable-cause/i)} included`,
  },
  sourceUrl: `${SITE_URL}/pricing`,
  sourceQuote: `${TIERS.standard.label} ${usd(OUR_STANDARD_USD)}, ${TIERS.express.label} ${usd(OUR_EXPRESS_USD)}`,
  checkedOn: PRICES_CHECKED_ON,
};

const COMPETITORS: ProviderPrice[] = [
  {
    id: "edetax",
    name: "Edetax",
    siteUrl: "https://edetax.com",
    isOurs: false,
    kind: "software you complete yourself",
    reviewNote: 'Describes itself as "filing software, not a CPA firm or tax advisory"',
    oneYearPriceUsd: 79.99,
    priceNote: "$79.99 per filing",
    billing: "One-off, per filing",
    extraYearNote: "$79.99 per past year, back to 2017, reasonable-cause statement included",
    filingMethodNote: "Direct fax to the IRS with confirmation (included)",
    turnaroundNote: "Not published (about 10 minutes of your time)",
    lateYears: { firstYearUsd: 79.99, eachAdditionalUsd: 79.99, note: "Reasonable-cause statement included" },
    sourceUrl: "https://edetax.com/pricing",
    sourceQuote: "Late filing costs $79.99 per tax year, for any year back to 2017.",
    checkedOn: PRICES_CHECKED_ON,
  },
  {
    id: "form5472-io",
    name: "form5472.io",
    siteUrl: "https://form5472.io",
    isOurs: false,
    kind: "software you complete yourself",
    reviewNote: 'Describes itself as a "Document preparation tool, not a CPA or tax advisory service"',
    oneYearPriceUsd: 147,
    priceNote: "$147 Starter plan (1 LLC); optional IRS fax +$7.99",
    billing: "One-off",
    extraYearNote: "Not published (late filing listed as supported)",
    filingMethodNote:
      "You download and mail the PDFs, or a $7.99 fax add-on under which its team reviews the filing and faxes it; fax is included in the $197 Business plan (2 LLCs)",
    turnaroundNote: "Not published",
    sourceUrl: "https://form5472.io/pricing",
    sourceQuote: "Starter For one US LLC $147USD · one-time",
    checkedOn: PRICES_CHECKED_ON,
  },
  {
    id: "simple5472",
    name: "Simple5472",
    siteUrl: "https://simple5472.com",
    isOurs: false,
    kind: "software you complete yourself",
    reviewNote: 'Describes itself as "self-service document-preparation software", not a CPA firm or paid tax return preparer',
    oneYearPriceUsd: 149,
    priceNote: "$149 if you mail the signed return yourself; $199 with IRS fax delivery (tax year 2025)",
    billing: "One-off",
    extraYearNote:
      "Late years: $179 for one, $329 for two, $499 flat for three or more if you mail them; fax adds $50. Includes a reasonable-cause statement you write with its builder",
    filingMethodNote: "You mail the signed PDF yourself, or the $199 bundle includes IRS fax transmission",
    turnaroundNote: "Not published (about 15 minutes of your time)",
    sourceUrl: "https://simple5472.com/pricing",
    sourceQuote: "DIY · Mail yourself $149 one-time Save $49 Bundle · We fax it $199 $248 separately",
    checkedOn: PRICES_CHECKED_ON,
  },
  {
    id: "5472direct",
    name: "5472Direct",
    siteUrl: "https://www.5472direct.com",
    isOurs: false,
    kind: "done-for-you filing service",
    reviewNote: 'Reviewed by hand and signed by its founder, "US Tax Professional and IRS PTIN holder"',
    oneYearPriceUsd: 199,
    priceNote:
      "$199 with IRS fax; $149 if you send the reviewed filing yourself. Accepts tax years 2023 to 2025 for now; tax year 2026 opens after the IRS publishes its final forms",
    billing: "One-off",
    extraYearNote: "Each further filing paid for before 1 January 2028: $149 faxed or $99 self-sent",
    filingMethodNote: "Fax with a dated receipt in the $199 price; at $149 you fax or mail it yourself",
    turnaroundNote: "No fixed promise; states that in the 2026 season half of filings were reviewed within 3 hours and 72% within 12",
    lateYears: {
      firstYearUsd: 199,
      eachAdditionalUsd: 149,
      note: "Faxed, reasonable-cause statement included; $347 for three if you send them yourself",
    },
    sourceUrl: "https://www.5472direct.com/pricing",
    sourceQuote: "$199 reviewed by hand and faxed to the IRS, with the receipt, or $149 if you send it yourself.",
    checkedOn: PRICES_CHECKED_ON,
  },
  {
    id: "form5472-tax",
    name: "form5472.tax",
    siteUrl: "https://form5472.tax",
    isOurs: false,
    kind: "done-for-you filing service",
    reviewNote: 'Describes the filing as "CPA-reviewed"',
    oneYearPriceUsd: 299,
    priceNote: "$299 flat",
    billing: "One-off",
    extraYearNote: "$299 per unfiled year",
    filingMethodNote: "By fax or certified mail, with written confirmation",
    turnaroundNote: '"Filed in 7 days"',
    lateYears: {
      firstYearUsd: 299,
      eachAdditionalUsd: 299,
      note: 'Provider states "Three missed years cost $897"',
    },
    sourceUrl: "https://form5472.tax/pricing/",
    sourceQuote: "Form 5472 filing costs a flat $299 at form5472.tax",
    checkedOn: PRICES_CHECKED_ON,
  },
  {
    id: "form5472-ai",
    name: "Form5472.ai",
    siteUrl: "https://form5472.ai",
    isOurs: false,
    kind: "done-for-you filing service",
    reviewNote: "States that a named licensed CPA reviews the filing",
    operatorNote: 'Site states it is "part of TAXUSA GROUP"',
    oneYearPriceUsd: 299,
    priceNote:
      '$299 for an "eligible straightforward" single-member LLC; "$399+" for reportable transactions, multi-member LLCs, C corporations and late filings',
    billing: "One-off",
    extraYearNote: 'Not published (late filings start at "$399+")',
    filingMethodNote: '"IRS submission with written transmission confirmation"; method not stated',
    turnaroundNote: "Not published",
    sourceUrl: "https://form5472.ai/pricing",
    sourceQuote: "Form 5472 cost is $299 for an eligible straightforward foreign-owned single-member LLC filing.",
    checkedOn: PRICES_CHECKED_ON,
  },
  {
    id: "laramie-ledger",
    name: "Laramie Ledger Tax",
    siteUrl: "https://laramieledgertax.com",
    isOurs: false,
    kind: "done-for-you filing service",
    reviewNote: 'Prepared and signed by "a professional tax preparer"',
    oneYearPriceUsd: 349,
    priceNote: "$349 per return",
    billing: "One-off",
    extraYearNote: "$449 per past-due tax year, reasonable-cause statement included",
    filingMethodNote: "By mail or fax to the IRS in Ogden, Utah",
    turnaroundNote: "Within 5 business days of complete documents; 48-hour express +$149",
    lateYears: { firstYearUsd: 449, eachAdditionalUsd: 449, note: "Reasonable-cause statement included" },
    sourceUrl: "https://laramieledgertax.com/pricing/",
    sourceQuote:
      "Form 5472 + 1120 Annual information return, prepared and signed by a professional tax preparer, filed by mail/fax Foreign-owned U.S. LLC (incl. dormant) $349",
    checkedOn: PRICES_CHECKED_ON,
  },
  {
    id: "form5472-online",
    name: "Form5472.online",
    siteUrl: "https://www.form5472.online",
    isOurs: false,
    kind: "done-for-you filing service",
    reviewNote: 'Includes "licensed CPA preparation and signature"',
    operatorNote: 'Site states it is operated by "TAX USA (WEB 3.0) LTD, a subsidiary of TAX USA, Inc."',
    oneYearPriceUsd: 399,
    priceNote:
      "$399 + $49 IRS fax add-on = $448 (no income or expenses); $547 if the LLC had income or expenses",
    billing: "One-off",
    extraYearNote:
      "Late year: $947 (no activity) or $1,046 (active) per year, including a $499 penalty-removal letter and the $49 fax",
    filingMethodNote: "IRS fax is a +$49 add-on; without it you submit the return yourself",
    turnaroundNote:
      "10 business days (pricing page; the product page says 15). Expedited +$199, required within 15 days of the deadline: 3 business days on the pricing page, 3-5 on the product page. Rush +$299, listed as both 24 and 24-48 hours; same day +$399",
    lateYears: {
      firstYearUsd: 947,
      eachAdditionalUsd: 947,
      note: "$399 filing + $499 penalty-removal letter + $49 fax, per year (LLC with no activity)",
    },
    sourceUrl: "https://www.form5472.online/pricing",
    sourceQuote:
      "$448 all-in for a non-active company: $399 preparation plus $49 IRS fax submission with proof of filing.",
    checkedOn: PRICES_CHECKED_ON,
  },
  {
    id: "taxhub",
    name: "Taxhub",
    siteUrl: "https://gettaxhub.com",
    isOurs: false,
    kind: "done-for-you filing service",
    reviewNote: 'States "A CPA prepares Form 5472 and the pro-forma Form 1120"',
    oneYearPriceUsd: 469,
    priceNote: "$469 flat",
    billing: "One-year retainer (includes CPA consultation and state reporting if required)",
    extraYearNote: "Not published",
    filingMethodNote: 'Not stated: "method depends on entity type"',
    turnaroundNote: '"Fast turnaround" (no number published)',
    sourceUrl: "https://gettaxhub.com/form-5472-global-tax-filing/",
    sourceQuote: "We handle it end-to-end for $469 — from anywhere in the world.",
    checkedOn: PRICES_CHECKED_ON,
  },
  {
    id: "tax-usa-net",
    name: "tax-usa.net",
    siteUrl: "https://www.tax-usa.net",
    isOurs: false,
    kind: "done-for-you filing service",
    reviewNote: 'States "A licensed CPA signs"',
    oneYearPriceUsd: 599,
    priceNote:
      "$599 per year (company with no income or expenses); an active company also needs its $599-a-year bookkeeping service, $1,198 in total",
    billing: "Per year",
    extraYearNote: "Not published as a filing price; penalty removal +$499 per year",
    filingMethodNote: '"We file with the IRS"; method not stated',
    turnaroundNote: "10 business days; 3 business days +$199; 24-48 hours +$399",
    sourceUrl: "https://www.tax-usa.net/tax-filing-non-us-residents",
    sourceQuote: "Single-Member LLC: $599/year (Form 5472 + pro-forma 1120).",
    checkedOn: PRICES_CHECKED_ON,
  },
  {
    id: "hiltzik-cpa",
    name: "Hiltzik CPA",
    siteUrl: "https://hiltzikcpa.com",
    isOurs: false,
    kind: "CPA firm",
    reviewNote: 'Includes "CPA review of the filing package"',
    oneYearPriceUsd: 599,
    priceNote: "$599 current-year filing",
    billing: "One-off per filing year (scope and fee confirmed by email; a call is optional)",
    extraYearNote: "$700 per delinquent year, reasonable-cause statement included",
    filingMethodNote: "You receive proof of transmission; method not stated",
    turnaroundNote: "Not published",
    lateYears: { firstYearUsd: 700, eachAdditionalUsd: 700, note: "Reasonable-cause statement included" },
    sourceUrl: "https://hiltzikcpa.com/form-5472-filing-service/",
    sourceQuote:
      "Current-year filing: $599. One Form 5472 and the pro forma Form 1120, filed on time or on a timely extension.",
    checkedOn: PRICES_CHECKED_ON,
  },
  {
    id: "firstbase",
    name: "Firstbase",
    siteUrl: "https://www.firstbase.io",
    isOurs: false,
    kind: "formation-provider annual bundle",
    reviewNote: '"Full-service process by dedicated tax experts"',
    oneYearPriceUsd: 899,
    priceNote:
      "$899 a year: Tax Filing package for a non-US-owned single-member LLC (lists Forms 5472, pro forma Form 1120, 1099s and an extension)",
    billing: "Annual package",
    extraYearNote: "Not published",
    filingMethodNote: "Not published",
    turnaroundNote: "Not published",
    sourceUrl: "https://www.firstbase.io/tax-software",
    sourceQuote:
      "For Single-Member LLC owned by a non-US citizen or resident * Catch up bookkeeping available as an add-on $899.00 Annually · Per package",
    checkedOn: PRICES_CHECKED_ON,
  },
  {
    id: "doola",
    name: "doola",
    siteUrl: "https://www.doola.com",
    isOurs: false,
    kind: "formation-provider annual bundle",
    reviewNote: 'Pricing page: "our in-house tax and CPA teams"',
    oneYearPriceUsd: 1500,
    priceNote:
      "$1,500 a year for Annual IRS Tax Filing (help center price list); the Tax and Compliance plan, which its help center says includes Form 5472, is $1,999 a year plus state fees",
    billing: "Annual",
    extraYearNote: "Not published",
    filingMethodNote: "Help center: these forms are submitted by mail or fax",
    turnaroundNote: "Not published",
    sourceUrl: "https://help.doola.com/subscription-and-add-on-service-pricing",
    sourceQuote: "Annual IRS Tax Filing $1500 Annually",
    checkedOn: PRICES_CHECKED_ON,
  },
  // ── No published Form 5472 price (shown in the "not published" list) ──
  {
    id: "clemta",
    name: "Clemta",
    siteUrl: "https://clemta.com",
    isOurs: false,
    kind: "formation-provider annual bundle",
    reviewNote: 'Describes itself as "a software-enabled document filing and compliance support service"',
    oneYearPriceUsd: null,
    priceNote:
      'No Form 5472 price published. The Pro plan ($1,068 a year, billed annually, plus state fee) includes "Federal Tax Filing"; Form 5472 is not named on its pricing or federal tax filing pages.',
    billing: "Annual plan",
    extraYearNote: "Not published",
    filingMethodNote: "Not published",
    turnaroundNote: "Not published",
    sourceUrl: "https://clemta.com/pricing",
    sourceQuote: "Yearly state reports and IRS federal tax filings for business",
    checkedOn: PRICES_CHECKED_ON,
  },
  {
    id: "startglobal",
    name: "StartGlobal",
    siteUrl: "https://startglobal.co",
    isOurs: false,
    kind: "formation-provider annual bundle",
    reviewNote: '"A tax preparer builds your return from your books"',
    oneYearPriceUsd: null,
    priceNote:
      'No standalone price published: federal tax filing is "priced by your revenue". The $149-a-month Managed LLC plan ($1,788 over 12 months) includes it, with Form 5472 and the pro forma Form 1120 for an owner outside the US.',
    billing: "Per service or monthly plan",
    extraYearNote: "Not published",
    filingMethodNote: "Not published",
    turnaroundNote: "Not published",
    sourceUrl: "https://startglobal.co/pricing/",
    sourceQuote: "Annual federal tax filing, priced by your revenue.",
    checkedOn: PRICES_CHECKED_ON,
  },
  {
    id: "stripe-atlas",
    name: "Stripe Atlas",
    siteUrl: "https://stripe.com/atlas",
    isOurs: false,
    kind: "formation provider",
    reviewNote: "Not applicable",
    oneYearPriceUsd: null,
    priceNote:
      "Not listed. Atlas's published inclusions for its $500 one-time setup do not list Form 5472 preparation or filing.",
    billing: "$500 one-time setup; registered agent $100 a year after the first year",
    extraYearNote: "Not applicable",
    filingMethodNote: "Not applicable",
    turnaroundNote: "Not applicable",
    sourceUrl: "https://stripe.com/atlas",
    sourceQuote:
      "Atlas costs US$500, including Delaware filing fees and your first year of registered agent service.",
    checkedOn: PRICES_CHECKED_ON,
  },
];

export const PROVIDER_PRICES: readonly ProviderPrice[] = [OURS, ...COMPETITORS];

function surveyedPrice(id: "doola" | "firstbase"): string {
  const price = PROVIDER_PRICES.find((row) => row.id === id)?.oneYearPriceUsd;
  if (price == null) throw new Error(`provider-prices: no published price for ${id}`);
  return usd(price);
}

export const FILING_SCOPE = {
  question: "How do doola and Firstbase compare if I only need Form 5472?",
  answer: `In our ${PRICES_CHECKED_ON_LABEL} survey, doola listed Annual IRS Tax Filing at ${surveyedPrice("doola")} a year. Firstbase listed a Tax Filing package at ${surveyedPrice("firstbase")} a year that also covers Forms 1099 and an extension. For Form 5472 and the pro forma Form 1120 alone, Form5472 Prep offers one-time preparation, review by a tax accountant who holds an IRS PTIN and IRS fax delivery.`,
};

/**
 * Providers whose checked page gives no Form 5472 price or quote we can cite,
 * so nothing about them is stated beyond what the note says. Kept out of
 * PROVIDER_PRICES because there is no price quote.
 */
export const UNVERIFIED_PROVIDERS = [
  {
    name: "Northwest Registered Agent",
    siteUrl: "https://www.northwestregisteredagent.com",
    note: "Its Form 5472 page is an informational article that lists no Form 5472 price or filing service, so no price or scope is listed.",
    checkedOn: PRICES_CHECKED_ON,
  },
] as const;

/** Ascending by one-year price, nulls last; ties keep their data order. */
export function sortByOneYearPrice<T extends Pick<ProviderPrice, "oneYearPriceUsd">>(list: readonly T[]): T[] {
  return list
    .map((p, i) => ({ p, i }))
    .sort((a, b) => {
      const x = a.p.oneYearPriceUsd;
      const y = b.p.oneYearPriceUsd;
      if (x === null && y === null) return a.i - b.i;
      if (x === null) return 1;
      if (y === null) return -1;
      return x - y || a.i - b.i;
    })
    .map(({ p }) => p);
}

const isBundle = (p: ProviderPrice) => p.kind === "formation-provider annual bundle";

/** Rows with a published one-year price, cheapest first (the main table). */
export function pricedProviders(): ProviderPrice[] {
  return sortByOneYearPrice(PROVIDER_PRICES.filter((p) => p.oneYearPriceUsd !== null));
}

/** Rows with no published Form 5472 price. */
export function unpricedProviders(): ProviderPrice[] {
  return PROVIDER_PRICES.filter((p) => p.oneYearPriceUsd === null);
}

export type PriceRange = { min: number; max: number; count: number };

function rangeOf(list: readonly ProviderPrice[]): PriceRange {
  const prices = list.map((p) => p.oneYearPriceUsd).filter((n): n is number => n !== null);
  if (prices.length === 0) throw new Error("provider-prices: empty price range");
  return { min: Math.min(...prices), max: Math.max(...prices), count: prices.length };
}

/** One-off / per-filing services (everything priced that is not an annual bundle). */
export function perFilingRange(): PriceRange {
  return rangeOf(pricedProviders().filter((p) => !isBundle(p)));
}

/** Formation providers' annual tax-filing packages. */
export function bundleRange(): PriceRange {
  return rangeOf(pricedProviders().filter(isBundle));
}

/** Per-filing range for a set of kinds (e.g. software only). */
export function rangeForKinds(kinds: readonly ProviderKind[]): PriceRange {
  return rangeOf(pricedProviders().filter((p) => kinds.includes(p.kind)));
}

/** Our arithmetic: three late years filed together from published per-year prices. */
export function threeLateYearsUsd(p: ProviderPrice): number | null {
  if (!p.lateYears) return null;
  const cents = Math.round(p.lateYears.firstYearUsd * 100) + 2 * Math.round(p.lateYears.eachAdditionalUsd * 100);
  return cents / 100;
}

/** How the three-year figure was derived, e.g. "3 × $49.99" or "$149 + 2 × $99". */
export function threeLateYearsFormula(p: ProviderPrice): string | null {
  if (!p.lateYears) return null;
  const { firstYearUsd, eachAdditionalUsd } = p.lateYears;
  return firstYearUsd === eachAdditionalUsd
    ? `3 × ${usd(firstYearUsd)}`
    : `${usd(firstYearUsd)} + 2 × ${usd(eachAdditionalUsd)}`;
}

/** Rows with published late-year prices, cheapest three-year total first. */
export function lateYearProviders(): ProviderPrice[] {
  return PROVIDER_PRICES.filter((p) => p.lateYears).sort(
    (a, b) => (threeLateYearsUsd(a) ?? 0) - (threeLateYearsUsd(b) ?? 0),
  );
}

/** Competitor source pages, deduped, for Article.citation. */
export function providerSourceUrls(): string[] {
  return Array.from(new Set(PROVIDER_PRICES.filter((p) => !p.isOurs).map((p) => p.sourceUrl)));
}
