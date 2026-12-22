import fs from "node:fs/promises";
import path from "node:path";
import matter from "gray-matter";
import readingTime from "reading-time";
import type { Post as PostRow } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { dbConnectivityErrorCode, withDbRetry } from "@/lib/dbRetry";
import { PriceTokenError, renderPriceTokens } from "@/lib/blog-price-tokens";

// Hybrid blog: markdown files on disk + a Postgres `Post` table.
//
// Files — drop a .md file in /content/blog/ with frontmatter:
//
//   ---
//   title: "Your post title"
//   description: "1–2 sentence summary used as meta description + index card"
//   date: 2026-05-19
//   publishAt: "2026-05-19T09:00:00-04:00"
//   author: "form5472 team"
//   tags: ["form-5472", "diirsp"]
//   draft: false
//   ---
//
//   # Heading
//   Markdown body here.
//
// File name (without .md) becomes the URL slug.
//
// Scheduling: a future `publishAt` keeps the post off every public surface
// until that instant (ISR picks it up within 60s; the daily
// /api/cron/blog-release job refreshes listings and pings IndexNow). To drip a
// batch one-a-day at 09:00 London, write `publishAt: auto` and run
// `npm run blog:schedule` (see src/lib/blogSchedule.ts). Never commit an
// unresolved `auto` — the content guard in blogSchedule.test.ts fails on it.
//
// Database — everything published from /admin/posts lands in the `Post` table,
// because Vercel's runtime filesystem is read-only (writing a .md there throws
// EROFS). For any given slug a non-deleted DB row WINS over the file, and a row
// with `deleted: true` is a tombstone that hides the file. The reads below fall
// back to files-only if the database is unreachable, so a DB blip can never
// take the public blog down.
//
// Prices — posts never hard-code our own prices; they write tokens such as
// {{price.standard}} (see src/lib/blog-price-tokens.ts). The PUBLIC readers
// below (getAllPosts, getPost) render them from src/lib/pricing.ts, so the
// post page, RSS, llms.txt, meta descriptions and FAQ JSON-LD all get live
// figures. The admin reader (getPostIncludingDraft) and the write paths keep
// the raw tokens, so editing or renaming a post never bakes a price in.

const BLOG_DIR = path.join(process.cwd(), "content", "blog");

export type PostFrontmatter = {
  title: string;
  description: string;
  // Optional search-snippet overrides (file posts only). `seoTitle` is used for
  // <title> only — the H1, og:title, JSON-LD headline and llms.txt keep
  // `title`. Set it when `title` is over 60 chars; start it with the same
  // primary keyword. `seoDescription` (<= 160 chars) likewise replaces only
  // <meta name="description">; og/JSON-LD/llms.txt keep `description`.
  seoTitle?: string;
  seoDescription?: string;
  date: string;
  // Optional ISO-8601 instant used for timed publishing. `date` remains the
  // human-facing publication date.
  publishAt?: string;
  // Optional last-updated date (YYYY-MM-DD). Feeds Article `dateModified` and a
  // visible "Last updated" line — bump it whenever a post is refreshed. Falls
  // back to `date` when absent.
  updated?: string;
  author?: string;
  tags?: string[];
  draft?: boolean;
};

export type PostMeta = PostFrontmatter & {
  slug: string;
  readingMinutes: number;
  image: string;
  imageAlt: string;
};

export type Post = PostMeta & {
  body: string;
};

async function listFiles(): Promise<string[]> {
  try {
    const all = await fs.readdir(BLOG_DIR);
    return all.filter((f) => f.endsWith(".md"));
  } catch (err) {
    // Folder doesn't exist yet — return empty list rather than crashing.
    if (err instanceof Error && (err as NodeJS.ErrnoException).code === "ENOENT") return [];
    throw err;
  }
}

async function readFile(slug: string): Promise<Post | null> {
  const filePath = path.join(BLOG_DIR, `${slug}.md`);
  let raw: string;
  try {
    raw = await fs.readFile(filePath, "utf8");
  } catch {
    return null;
  }
  const parsed = matter(raw);
  // gray-matter parses an unquoted YAML `date:` into a JS Date, not a string —
  // so type that one field as `unknown` and normalise it below. The rest of the
  // frontmatter keeps its declared string/array types for the checks here.
  const fm = parsed.data as Partial<Omit<PostFrontmatter, "date" | "publishAt" | "updated">> & {
    date?: unknown;
    publishAt?: unknown;
    updated?: unknown;
  };
  if (!fm.title || !fm.date || !fm.description) {
    throw new Error(`Post ${slug}.md missing required frontmatter (title/date/description)`);
  }
  // gray-matter parses YAML dates as JS Date objects; normalise to YYYY-MM-DD.
  const normDate = (v: unknown): string =>
    v instanceof Date ? v.toISOString().slice(0, 10) : String(v).slice(0, 10);
  return {
    slug,
    title: fm.title,
    description: fm.description,
    seoTitle: fm.seoTitle || undefined,
    seoDescription: fm.seoDescription || undefined,
    date: normDate(fm.date),
    publishAt: fm.publishAt
      ? fm.publishAt instanceof Date
        ? fm.publishAt.toISOString()
        : String(fm.publishAt)
      : undefined,
    updated: fm.updated ? normDate(fm.updated) : undefined,
    author: fm.author,
    tags: fm.tags ?? [],
    draft: fm.draft ?? false,
    readingMinutes: Math.max(1, Math.round(readingTime(parsed.content).minutes)),
    image: `/blog/${slug}.webp`,
    imageAlt: artworkAlt(slug, fm.title),
    body: parsed.content,
  };
}

const ARTWORK_ALTS: Record<string, string> = {
  "is-form5472-prep-legit":
    "A filing sheet with person, document, number and tick icons illustrates checking whether Form5472 Prep is legitimate",
  "best-form-5472-filing-service-2027":
    "A filing sheet beside a checklist with three items ticked illustrates choosing a Form 5472 filing service",
  "form-5472-by-country-of-residence":
    "A globe beside a routing table illustrates what the owner's country of residence changes on Form 5472",
  "form-5472-penalty-and-late-filing-guide":
    "An IRS notice beside a branching decision list illustrates routing a late Form 5472 by situation",
  "pay-form-5472-penalty-from-abroad":
    "A payment figure beside a globe illustrates paying an IRS penalty from outside the United States",
  "form-5472-for-online-sellers-and-creators":
    "Stacked revenue records beside a ledger illustrate Form 5472 sorted by how an LLC earns",
  "new-york-llc-foreign-owner-tax-filing":
    "A state filing notice beside a dated fee line illustrates New York requirements for a foreign-owned LLC",
  "foreign-owned-llc-state-requirements":
    "A ticked list beside annual fee figures illustrates what an LLC's state changes each year",
  "form-5472-penalty-appeal-after-denial":
    "A refused claim beside a second submission illustrates escalating a denied penalty decision",
  "owner-died-who-files-form-5472":
    "An ownership record passing to a second holder illustrates who files Form 5472 after the owner dies",
  "firpta-foreign-owned-llc-property-sale":
    "A property transfer beside a withholding figure illustrates FIRPTA when a US property is sold",
  "form-8833-treaty-disclosure-foreign-llc":
    "A treaty document beside a disclosure form illustrates when a treaty position must be reported",
  "is-it-safe-to-use-an-ein-service":
    "An identity document and an SS-4 application beside a ticked checklist illustrate what an EIN service collects and what happens to it",
  "form-1120x-foreign-owned-llc":
    "A filed return beside a corrected copy with its changed lines marked illustrates amending a pro forma Form 1120 and its Form 5472",
  "form-7004-line-by-line-foreign-owned-llc":
    "A blank extension form with marked lines and a signing pen illustrates completing Form 7004 line by line",
  "form-5472-first-time-penalty-abatement":
    "An IRS notice beside a penalty figure illustrates testing whether first-time abatement reaches a Form 5472 penalty",
  "form-5472-extension-vs-late-filing":
    "Two dated columns beside a cost figure compare requesting an extension with filing Form 5472 late",
  "form-5472-no-ein-yet-what-to-do":
    "An empty employer identification number field beside a clock illustrates a filing deadline arriving before the EIN",
  "foreign-llc-year-end-checklist-2026":
    "A December calendar beside a ticked checklist illustrates year-end tasks for a foreign-owned US LLC",
  "1099-nec-deadline-2027-foreign-llc":
    "A January calendar beside a contractor payment record illustrates the information-return deadline",
  "form-5472-records-to-gather-before-filing":
    "Bank statements and a ledger beside a ticked list illustrate the records gathered before a Form 5472 is prepared",
  "w-8ben-e-for-foreign-owned-llc":
    "A withholding certificate with its name, classification and reference lines marked illustrates completing Form W-8BEN-E",
  "delaware-llc-annual-tax-2027":
    "A dated Delaware tax notice beside an annual amount illustrates the yearly LLC tax and its due date",
  "us-sales-tax-vs-vat-foreign-owned-llc":
    "A globe between a state sales-tax line and a VAT line illustrates two different consumption-tax systems",
  "form-5472-filing-service-comparison": "Three price columns and a review symbol compare Form 5472 filing services by cost and who checks the filing",
  "form-5472-deadline-tomorrow-urgent-filing": "A calendar and a signing pen illustrate preparing a Form 5472 package against a 48-hour deadline",
  "foreign-owned-llc-company-car-deduction": "A company car beside a ledger illustrates separating vehicle costs from foreign-owner transactions",
  "business-car-mileage-vs-actual-2026": "A car and dated route beside a ledger illustrate comparing mileage with actual vehicle costs",
  "electric-company-car-llc-tax-2026": "An electric car at a charging point beside a ledger illustrates separate purchase-credit and expense reviews",
  "uk-company-car-vat-buy-lease-electric": "A car and VAT invoice beside a ledger illustrate reviewing UK purchase, lease and charging costs",
  "form-5472-software-turbotax-taxact-hr-block": "Two document folders and a warning mark illustrate checking tax software against the Form 5472 fax-only rule",
  "form-966-closing-foreign-owned-llc": "A marked closing notice with document, calendar and pen icons illustrates the final Form 5472 year instead of Form 966",
  "form-5472-affiliate-marketers-content-sites": "Stacked payout records illustrate which affiliate and ad revenue movements reach Form 5472",
  "form-5472-app-developers-app-store-google-play": "Two store payout columns illustrate an app developer's LLC revenue and owner transfers",
  "form-5472-kdp-authors-royalties": "Royalty statements and a signing pen illustrate an author's separate US filing obligations",
  "form-5472-irs-notice-numbers-decoder": "A notice and calendar illustrate decoding an IRS letter number and its stated deadline",
  "foreign-owned-llc-hiring-us-employees-contractors": "Worker and document symbols illustrate which paperwork hiring in the US triggers",
  "form-5472-newsletter-membership-creators": "Subscription cards and a calendar illustrate recurring revenue against reportable owner transfers",
  "form-5472-vs-fbar-vs-form-8938": "Three document columns compare Form 5472, the FBAR and Form 8938",
  "single-member-to-multi-member-llc-what-changes": "Two owner symbols beside filing documents illustrate an LLC becoming multi-member",
  "reinstate-dissolved-llc-catch-up-form-5472": "A lapsed certificate beside federal filings illustrates state reinstatement and federal catch-up",
  "foreign-owned-llc-irs-records-request-6038a-3": "Ledger pages and supporting documents illustrate the records Form 5472 filings must evidence",
  "lisbon-digital-nomad-us-llc-accountant-handoff": "Lisbon editorial illustration with two document folders for the Portuguese and U.S. accountant handoff",
  "bangkok-digital-nomad-llc-transfer-remittance-records": "Bangkok editorial illustration with linked document stacks for LLC transfers and personal remittance records",
  "mexico-city-digital-nomad-us-llc-work-location-log": "Mexico City editorial illustration with a globe and calendar icons for a physical work-location log",
  "tbilisi-digital-nomad-georgian-ie-us-llc-records": "Tbilisi editorial illustration with separate folders for individual entrepreneur and U.S. LLC records",
  "chiang-mai-digital-nomad-llc-coworking-owner-paid-costs": "Chiang Mai editorial illustration with a checklist for owner-paid costs and reimbursement evidence",
  "buenos-aires-digital-nomad-llc-usd-ars-reconciliation": "Buenos Aires editorial illustration with a corrected ledger for reconciling dollar and peso records",
  "dubai-digital-nomad-us-llc-corporate-tax-review-pack": "Dubai editorial illustration with document stacks separating individual and LLC tax review records",
  "kuala-lumpur-digital-nomad-cross-year-tax-records": "Kuala Lumpur editorial illustration with a calendar for a travel log spanning two tax years",
  "medellin-digital-nomad-rolling-365-day-tax-log": "Medellín editorial illustration with a calendar for tracking presence over a rolling 365-day period",
  "barcelona-digital-nomad-visa-us-llc-tax-election": "Barcelona editorial illustration with an identity card and documents for separate visa and tax reviews",
  "foreign-owned-us-llc-fbar": "A globe beside account records illustrates the location and ownership questions in an LLC's FBAR review",
  "us-llc-paying-foreign-contractors-tax-forms": "Two document folders distinguish contractor records from separate LLC reporting obligations",
  "itin-nonresident-spouse-joint-return-w7": "Paired document stacks and identity symbols illustrate assembling a spouse's W-7 and joint-return package",
  "form-5472-owner-becomes-us-tax-resident": "A calendar and international identity symbols illustrate reviewing the year an LLC owner's tax residency changes",
  "form-5472-irs-receipt-confirmation-status": "A fax terminal, transmission slip and separate archive folder illustrate sending a filing versus later IRS processing",
  "form-5472-line-1c-total-assets": "A ledger, coins, laptop and inventory boxes illustrate total business assets beyond a bank balance",
  "form-5472-pro-forma-1120-signature": "A pen on a blank document beside a scanner and tablet distinguishes signing and transmission methods",
  "form-5472-ein-pending-deadline": "A clock beside an application envelope and blank identity card illustrates a filing deadline while an EIN is pending",
  "form-5472-1099-k-foreign-owned-llc": "Payment records and separate coin groups illustrate gross receipts, fees, net deposits and an owner transfer",
  "form-5472-outstanding-owner-loan-no-transfers": "An unchanged stack of coins on a ledger bridging two archive trays illustrates a loan balance carried into another year",
  "form-5472-cash-accrual-year-end-cutoff": "An invoice and payment token on adjacent calendars illustrate a charge and payment falling in different years",
  "form-5472-nonresident-spouse-joint-return-election": "Two sculpted figures beside wedding rings and a shared document folder illustrate a couple's joint tax election",
  "irsn-vs-itin-rejected-w7": "A translucent processing slip and a solid identity card illustrate the distinction between an IRSN and an ITIN",
  "tax-extension-without-itin": "An envelope beside a clock and a separate blank identity card illustrates requesting an extension before an ITIN arrives",
  "form-5472-crypto-owner-transfers": "Owner and company wallets connected above a ledger to illustrate tracing digital-asset transfers",
  "form-5472-llc-pays-personal-expenses": "Business receipts and personal purchases separated into two trays beside a company payment card",
  "ein-address-change-form-8822-b": "Business correspondence moving between mailboxes while the company and its identifier stay the same",
  "itin-name-change-marriage-passport": "Previous and current identity records connected by a supporting legal-name-change document",
  "itin-without-passport-alternative-documents": "A passport and an alternative pair of identity documents arranged as separate application routes",
  "itin-application-checklist-nonresidents": "An organized ITIN application checklist with international identity and document folders",
  "itin-cost-irs-fee-caa-service": "A balance scale comparing application costs with professional document assistance",
  "itin-processing-time-status-delays": "An hourglass, blank calendar, and queued folders representing ITIN processing time",
  "itin-caa-vs-mail-vs-tac": "Three ITIN application routes represented by an adviser, mailed envelope, and office appointment",
  "itin-nonresident-rental-property": "A U.S. rental property model with keys and an international owner's tax-identification file",
  "ein-application-checklist-foreign-owned-llc": "Formation, ownership, address, and application folders arranged as an EIN readiness checklist",
  "ein-cost-irs-free-vs-service": "Two EIN application workstations comparing direct filing with managed preparation",
  "ein-processing-time-international-applicants": "Phone, fax, mail, and a clock representing international EIN processing routes",
  "ein-responsible-party-foreign-owned-llc": "A foreign LLC owner controlling the entity records while an adviser assists",
  "new-ein-llc-ownership-structure-change": "Blank entity blocks branching into alternative structures for a new-EIN decision",
  "form-5472-partner-program-how-it-works": "Partner professionals coordinating multiple client filing folders through one shared dashboard",
  "white-label-form-5472-filing-accounting-firms": "An accounting firm handing a client file into a discreet white-label preparation workflow",
  "form-5472-partner-program-company-formation-agents": "A newly formed LLC file moving from company setup into annual federal compliance",
  "form-5472-partner-program-registered-agents": "State correspondence and federal filing records organized into separate compliance paths",
  "form-5472-white-label-vs-standard-partner": "Two partner delivery paths—standard and white-label—leading to one specialist filing workflow",
  "form-5472-cost": "Form 5472 paperwork, a calculator, and an approval marker on a tidy desk",
  "form-5472-extension": "A calendar, clock, and document envelope illustrating a filing extension",
  "amazon-fba-foreign-sellers-form-5472": "An ecommerce workspace with parcels, a laptop, and U.S. business paperwork",
  "form-5472-canada-residents-us-llc": "Canadian and U.S. business paperwork connected across a professional desk",
  "form-5472-diy-vs-preparer": "A side-by-side comparison of DIY tax paperwork and a professionally reviewed file",
  "form-5472-dormant-llc-no-income": "A quiet business ledger and tax file for a dormant LLC",
  "form-5472-filed-late-never-filed": "Late paperwork being organized into a complete filing folder",
  "form-5472-india-residents-us-llc": "India-based owner paperwork connected to a U.S. LLC filing",
  "form-5472-uk-residents-us-llc": "UK and U.S. business documents arranged for a Form 5472 filing",
  "what-is-form-5472": "A Form 5472 document linking a U.S. company with its foreign owner",
  "form-5472-reportable-transactions-examples": "A foreign-owned LLC ledger separating related-party transactions from ordinary business activity",
  "stripe-paypal-wise-form-5472": "Payment cards, a phone, and a transaction ledger representing Stripe, PayPal, and Wise activity",
  "form-5472-saas-founders": "A SaaS founder reviewing U.S. LLC tax records beside a laptop with an analytics dashboard",
  "first-year-form-5472-new-llc": "A newly formed U.S. LLC filing folder with a calendar and startup records",
  "form-5472-owner-loans-contributions-reimbursements": "Owner funding and reimbursement records organized around a U.S. LLC ledger",
  "itin-required-form-5472": "Foreign owner identification documents beside Form 5472 and an EIN confirmation",
  "form-5472-recordkeeping-checklist": "An organized Form 5472 recordkeeping system with statements, receipts, and a checklist",
  "form-5472-ftin-reference-id-foreign-address": "Foreign tax identification and address details being entered into U.S. filing paperwork",
  "multiple-related-parties-form-5472": "Multiple related-party folders connected to one U.S. reporting entity",
  "final-form-5472-closing-foreign-owned-llc": "A final Form 5472 file beside LLC closure documents and a completed calendar",
  "form-5472-penalty-notice-what-to-do": "An IRS civil penalty notice on a desk beside a reasonable cause response letter and filing records",
  "foreign-owned-llc-filing-requirements-checklist": "A compliance checklist of the federal and state filings a foreign-owned U.S. LLC completes each year",
  "does-foreign-owned-llc-pay-us-tax": "A non-resident owner reviewing U.S. tax rules for a foreign-owned LLC beside an income analysis",
  "how-to-fill-out-form-5472": "A blank Form 5472 and pro forma Form 1120 being completed part by part on a tidy desk",
  "form-5472-deadline-2026": "A wall calendar marking the April and October Form 5472 filing deadlines beside a filing package",
  "wyoming-llc-foreign-owner-tax-filing": "Wyoming LLC state paperwork arranged beside a federal Form 5472 filing folder",
  "ein-for-foreign-owned-llc-without-ssn": "A completed Form SS-4 and EIN confirmation letter for a foreign-owned U.S. LLC",
  "multi-member-llc-form-5472-or-1065": "Two partner files beside a Form 1065 partnership return and a Form 5472, showing which return applies",
  "form-5472-uae-dubai-residents-us-llc": "United Arab Emirates and U.S. business documents arranged for a Form 5472 filing",
  "amended-form-5472-correcting-errors": "A corrected Form 5472 package with an amended cover sheet and an explanation statement",
  "form-5472-us-real-estate-foreign-investor": "U.S. rental property documents and a Form 5472 filing folder arranged for a foreign investor",
  "form-5472-vs-form-5471": "Two IRS information returns side by side, showing which one a foreign-owned LLC files",
  "form-5472-statute-of-limitations": "A calendar and clock beside unfiled Form 5472 years, illustrating an open assessment window",
  "new-mexico-llc-foreign-owner-tax-filing": "New Mexico LLC state paperwork beside a federal Form 5472 filing folder",
  "nevada-llc-foreign-owner-tax-filing": "Nevada LLC annual list and business licence paperwork beside a Form 5472 filing folder",
  "form-5472-hong-kong-residents-us-llc": "Hong Kong and U.S. business documents arranged for a Form 5472 filing",
  "form-5472-pakistan-residents-us-llc": "Pakistan and U.S. business documents arranged for a Form 5472 filing",
  "form-5472-mexico-residents-us-llc": "Mexico and U.S. business documents arranged for a Form 5472 filing",
  "form-5472-part-v-statement-example": "An annotated Part V supporting statement attached to Form 5472 on a tidy desk",
  "form-5472-shopify-dropshipping-foreign-owner": "An ecommerce storefront dashboard beside a payout ledger and Form 5472 paperwork",
  "form-5472-china-residents-us-llc": "China and U.S. business documents arranged for a Form 5472 filing",
  "form-5472-brazil-residents-us-llc": "Brazil and U.S. business documents arranged for a Form 5472 filing",
  "form-5472-nigeria-residents-us-llc": "Nigeria and U.S. business documents arranged for a Form 5472 filing",
  "llc-vs-c-corp-non-resident-founders": "Two entity structures compared side by side for a non-resident founder",
  "us-bank-account-foreign-owned-llc": "A U.S. business bank card and EIN letter beside LLC formation paperwork",
  "w8ben-vs-w9-foreign-owned-llc": "Two IRS withholding certificates compared, showing which one a foreign owner signs",
  "form-5472-youtube-creators-influencers": "A creator's studio desk with a revenue dashboard beside Form 5472 paperwork",
  "form-5472-etsy-print-on-demand-sellers": "A print-on-demand seller's order ledger beside U.S. LLC filing paperwork",
  "form-8832-election-foreign-owned-llc": "An entity classification election form beside a corporate tax return and LLC records",
  "form-5472-airbnb-short-term-rental-host": "A short-term rental host's booking calendar beside payout records and Form 5472 paperwork",
  "ein-application-rejected-reference-number-101": "A stopped EIN application notice beside a Form SS-4 being corrected for resubmission",
  "lost-ein-147c-letter-replacement": "An IRS EIN verification letter replacing a lost CP 575 confirmation notice",
  "how-to-fill-out-form-ss-4-foreign-owned-llc": "A Form SS-4 being completed line by line for a foreign-owned U.S. LLC",
  "ein-for-stripe-amazon-paypal-seller-account": "A payment-platform onboarding screen beside an EIN confirmation letter and LLC paperwork",
  "ein-third-party-designee-apply-on-your-behalf": "A Form SS-4 third-party designee authorisation beside an EIN confirmation letter",
  "how-to-fill-out-form-w-7-nonresident-llc-owner": "A Form W-7 ITIN application being completed line by line beside a passport and a U.S. tax return",
  "itin-renewal-expired-itin-what-to-do": "A calendar marking a three-year gap beside an ITIN renewal application and identity documents",
  "itin-application-rejected-cp567-cp566": "An IRS ITIN rejection notice beside a corrected Form W-7 and certified identity documents",
  "when-nonresident-actually-needs-itin": "Two paths compared, showing when a non-resident needs an ITIN and when a foreign tax ID suffices",
  "itin-refund-30-percent-withholding-1042-s": "A Form 1042-S withholding statement beside a Form 1040-NR refund claim and an ITIN application",
  "boi-reporting-foreign-owned-us-llc-2026": "A beneficial ownership report marked no longer required beside a U.S. LLC's formation documents",
  "registered-agent-foreign-owned-llc": "A registered agent's in-state address card beside a foreign owner's LLC paperwork",
  "single-member-llc-operating-agreement-foreign-owner": "A single-member LLC operating agreement being signed beside capital contribution records",
  "certificate-of-good-standing-foreign-owned-llc": "A state certificate of good standing beside an LLC's annual report checklist",
  "sales-tax-nexus-foreign-owned-llc": "A map of U.S. states beside an ecommerce seller's sales ledger and tax permit application",
  "offer-form-5472-filing-as-a-service": "A service card beside client records illustrates packaging Form 5472 preparation as a firm's own offering",
  "file-form-5472-for-multiple-clients": "Stacked client files beside a calendar illustrate running many Form 5472 filings through one season",
  "form-5472-in-house-vs-outsourced-firm": "A divided panel weighs preparing Form 5472 inside a firm against sending it to a specialist",
  "form-5472-client-intake-checklist-for-firms": "A checklist and signing pen illustrate the client information a firm collects before preparing Form 5472",
  "file-form-5472-for-clients-without-being-a-cpa": "Identity and document symbols illustrate which preparer roles may file a client's Form 5472",
  "form-5472-thailand-residents-us-llc": "Thai and U.S. filing documents beside a globe illustrate a Thailand-based owner's Form 5472 package",
  "form-5472-indonesia-bali-residents-us-llc": "Indonesian and U.S. records beside a globe illustrate a Bali-based owner's Form 5472 filing",
  "form-5472-vietnam-residents-us-llc": "Vietnamese and U.S. documents beside a globe illustrate a Vietnam-based owner's Form 5472 filing",
  "form-5472-portugal-residents-us-llc": "Portuguese and U.S. tax documents beside a globe illustrate a Portugal-based owner's Form 5472 filing",
  "form-5472-digital-nomad-us-llc": "A globe, a calendar and filing documents illustrate a travelling owner's annual Form 5472 obligation",
  "form-5472-philippines-residents-us-llc": "Philippine and U.S. filing documents beside a globe illustrate a Philippines-based owner's Form 5472 package",
  "form-5472-malaysia-residents-us-llc": "Malaysian and U.S. records beside a globe illustrate a Malaysia-based owner's Form 5472 filing",
  "form-5472-georgia-country-residents-us-llc": "Georgian and U.S. documents beside a globe illustrate a Tbilisi-based owner's Form 5472 filing",
  "form-5472-colombia-residents-us-llc": "Colombian and U.S. records beside a globe illustrate a Medellín-based owner's Form 5472 filing",
  "form-5472-estonia-residents-us-llc": "An identity card and U.S. filing documents beside a globe illustrate an e-Resident's separate Form 5472 obligation",
  "us-llc-tax-free-digital-nomads-myth": "A globe and a correction mark illustrate separating tax-free claims from a US LLC's real filing duties",
  "stripe-atlas-doola-firstbase-form-5472": "A checklist and calendar illustrate confirming who files Form 5472 after an online LLC formation",
  "form-5472-freelancers-upwork-fiverr-us-llc": "Stacked client records illustrate a freelancer's US LLC payouts and owner transfers for Form 5472",
  "wyoming-vs-new-mexico-vs-delaware-llc-digital-nomads": "A divided panel compares annual state filings for Wyoming, New Mexico and Delaware LLCs",
  "us-llc-vs-estonia-ou-vs-uae-company-digital-nomads": "A divided panel compares the yearly filing burden of a US LLC, an Estonian company and a UAE company",
  "form-5472-turkey-residents-us-llc": "Turkish and U.S. filing documents beside a globe illustrate a Türkiye-based owner's Form 5472 package",
  "form-5472-hungary-residents-us-llc": "A notice and paired documents illustrate filing Form 5472 after the US-Hungary tax treaty ended",
  "form-5472-costa-rica-residents-us-llc": "Costa Rican and U.S. records beside a globe illustrate a Costa Rica-based owner's Form 5472 filing",
  "form-5472-argentina-residents-us-llc": "Argentine and U.S. documents beside a globe illustrate a Buenos Aires-based owner's Form 5472 filing",
  "form-5472-south-korea-residents-us-llc": "Korean and U.S. filing documents beside a globe illustrate a Korea-based owner's Form 5472 package",
  "form-5472-croatia-residents-us-llc": "Croatian and U.S. records beside a globe illustrate a Croatia-based owner's Form 5472 filing",
  "form-5472-taiwan-residents-us-llc": "Taiwanese and U.S. documents beside a globe illustrate a Taiwan-based owner's Form 5472 filing",
  "pay-yourself-from-us-llc-non-resident": "A payment card and ledger lines illustrate how an owner's withdrawals from a US LLC are reported",
  "form-5472-from-mercury-wise-relay-statements": "Stacked bank statements and a ledger illustrate building Form 5472 totals from account exports",
  "form-5472-coaches-consultants-course-creators": "A checklist and client records illustrate a coach's US LLC payouts and owner transfers for Form 5472",
  "form-5472-australia-residents-us-llc": "An Australian owner reviewing U.S. LLC tax records in an international workspace",
  "form-5472-germany-residents-us-llc": "A German owner organizing U.S. LLC filing records and cross-border transactions",
  "form-5472-france-residents-us-llc": "A French owner preparing U.S. LLC tax paperwork beside euro and dollar records",
  "form-5472-singapore-residents-us-llc": "A Singapore owner reviewing a U.S. LLC filing package in a modern office",
  "form-5472-netherlands-residents-us-llc": "A Dutch owner organizing cross-border U.S. LLC filing records",
  "delaware-llc-foreign-owner-tax-filing": "A Delaware LLC compliance file with an annual-tax calendar and U.S. filing records",
  "california-llc-foreign-owner-tax-filing": "California LLC state and federal filing records arranged on a professional desk",
  "florida-llc-foreign-owner-tax-filing": "A Florida LLC annual-report calendar beside a federal tax filing folder",
  "texas-llc-foreign-owner-tax-filing": "A Texas LLC public-information report and federal compliance records",
  "form-5472-reasonable-cause-letter": "A detailed reasonable cause letter organized with a timeline and supporting exhibits",
  "how-to-fax-form-5472-irs": "A complete Form 5472 package moving through a secure fax workflow",
  "pro-forma-form-1120-foreign-owned-llc": "A pro forma Form 1120 and Form 5472 assembled as one filing package",
  "form-5472-currency-conversion-exchange-rates": "A foreign-currency ledger being converted into documented U.S. dollar totals",
  "form-5472-foreign-corporate-owner": "A foreign parent-company folder connected to its U.S. LLC filing records",
  "form-5472-change-of-ownership": "Two owners documenting the transfer of a U.S. LLC interest",
  "form-5472-spain-residents-us-llc": "A Spain-based owner organizing U.S. LLC tax records and euro-to-dollar transactions",
  "form-5472-italy-residents-us-llc": "An Italy-based owner reviewing U.S. LLC filing records in a refined international workspace",
  "form-5472-switzerland-residents-us-llc": "A Swiss owner checking a U.S. LLC filing package and cross-border transaction ledger",
  "form-5472-japan-residents-us-llc": "A Japan-based founder preparing U.S. LLC tax records and yen-to-dollar transactions",
  "form-5472-new-zealand-residents-us-llc": "A New Zealand owner reviewing a U.S. LLC filing package in an Auckland workspace",
  "form-5472-formation-costs-registered-agent-fees": "Formation receipts and registered-agent fees organized into a Form 5472 workpaper",
  "form-5472-customer-payments-foreign-source-income": "Separate customer and foreign-owner ledgers showing which transactions belong on Form 5472",
  "form-5472-no-us-bank-account": "Foreign-account records and owner-paid LLC costs arranged for a Form 5472 filing",
  "form-5472-lines-1f-1g-1h-total-value": "Three related-party ledgers reconciled to Form 5472 gross transaction totals",
  "form-5472-business-address-owner-address": "An LLC filing package routed between principal-office and foreign-owner address records",
  "form-5472-vs-1040-nr": "Two separate tax filing folders and an international decision path comparing entity reporting with owner income tax",
  "form-5472-vs-1120-f": "A streamlined information-return file and a larger foreign-corporation return binder at a filing decision point",
  "form-5472-multiple-llcs-one-owner": "Three separate LLC filing workstations connected to one foreign owner",
  "form-5472-short-tax-year": "A new LLC filing folder beside a short year-end calendar and clock",
  "form-5472-related-party-services-management-fees": "Two related-party business files connected by a cross-border service-payment workflow",
  "form-5472-noncash-property-transfers": "Business equipment and property moving into a foreign-owned LLC filing folder",
  "form-5472-royalties-license-fees-intellectual-property": "Intellectual-property drawings and licensing files connected between related-party ledgers",
  "form-5472-reasonable-estimates-small-amounts": "A calculator, receipts, and ledger organized to support Form 5472 estimates",
  "washington-llc-foreign-owner-tax-filing": "Washington State compliance folders beside a Seattle and evergreen landscape",
  "oregon-llc-foreign-owner-tax-filing": "Oregon compliance folders beside the coast, forests, and state silhouette",
  "form-5472-small-corporation-reasonable-cause": "A notice and a signed statement illustrate a small foreign-owned LLC's reasonable cause case for a late Form 5472",
  "foreign-owned-llc-compliance-calendar-2027": "A 2027 calendar with a marked deadline illustrates a foreign-owned LLC's federal and state filing dates",
  "llc-annual-report-late-fees-by-state": "A late-fee notice beside a calendar illustrates the penalties for a missed state LLC annual report",
  "form-5472-family-members-related-parties": "Two linked folders illustrate family members treated as separate related parties on Form 5472",
  "irs-official-exchange-rate-form-5472": "Stacked rate tables beside a globe illustrate comparing IRS, Treasury and Federal Reserve exchange rates",
};

function artworkAlt(slug: string, title: string): string {
  return ARTWORK_ALTS[slug] ?? `Editorial illustration for ${title}`;
}

// ---- Database-backed posts ----

// Shape a DB row like a file-backed post. Derived fields (readingMinutes,
// image, imageAlt) go through the exact same helpers `readFile` uses so a
// DB post and a file post are indistinguishable downstream.
function fromRow(row: PostRow): Post {
  return {
    slug: row.slug,
    title: row.title,
    description: row.description,
    date: row.date,
    publishAt: row.publishAt ?? undefined,
    updated: row.updated ?? undefined,
    author: row.author ?? undefined,
    tags: row.tags,
    draft: row.draft,
    readingMinutes: Math.max(1, Math.round(readingTime(row.body).minutes)),
    image: `/blog/${row.slug}.webp`,
    imageAlt: artworkAlt(row.slug, row.title),
    body: row.body,
  };
}

// Every DB row, tombstones included — callers need the `deleted` flag to know
// which file-backed slugs to hide. Returns null (not []) when the database is
// unreachable, so callers can tell "no rows" apart from "no database" and
// degrade to files only instead of silently dropping published posts.
function logDbFallback(error: unknown, op: "findMany" | "findUnique", slug?: string) {
  const code = dbConnectivityErrorCode(error);
  const safeSlug = slug && slug.length <= 80 && SLUG_RE.test(slug) ? slug : "none";
  if (code) {
    console.warn(`[blog] db-fallback code=${code} op=${op} slug=${safeSlug}`);
  } else {
    console.error(`[blog] unexpected database error op=${op} slug=${safeSlug}`, error);
  }
}

// Share only concurrent reads. Never cache a failed read or keep DB edits stale.
let listing: Promise<PostRow[] | null> | undefined;
const bySlugInFlight = new Map<string, Promise<PostRow | null | undefined>>();
const retryOptions = { shouldRetry: (error: unknown) => !!dbConnectivityErrorCode(error) };

function listRows() {
  return listing ??= loadRows().finally(() => { listing = undefined; });
}

async function loadRows(): Promise<PostRow[] | null> {
  try {
    return await withDbRetry(() => prisma.post.findMany(), retryOptions);
  } catch (err) {
    logDbFallback(err, "findMany");
    return null;
  }
}

function readRow(slug: string) {
  const prior = bySlugInFlight.get(slug);
  if (prior) return prior;
  const reading = loadRow(slug).finally(() => { bySlugInFlight.delete(slug); });
  bySlugInFlight.set(slug, reading);
  return reading;
}

async function loadRow(slug: string): Promise<PostRow | null | undefined> {
  try {
    return await withDbRetry(() => prisma.post.findUnique({ where: { slug } }), retryOptions);
  } catch (err) {
    logDbFallback(err, "findUnique", slug);
    // `undefined` = couldn't ask; `null` = asked, no such row.
    return undefined;
  }
}

// Render price tokens in every reader-visible text field. Derived fields
// (readingMinutes, imageAlt) are recomputed from the rendered text. Throws on
// an unknown or malformed token — a raw token must never reach a reader.
function withPrices(post: Post): Post {
  const where = `blog post "${post.slug}"`;
  const render = (text: string) => renderPriceTokens(text, where);
  const title = render(post.title);
  const body = render(post.body);
  return {
    ...post,
    title,
    description: render(post.description),
    seoTitle: post.seoTitle ? render(post.seoTitle) : undefined,
    seoDescription: post.seoDescription ? render(post.seoDescription) : undefined,
    readingMinutes: Math.max(1, Math.round(readingTime(body).minutes)),
    imageAlt: artworkAlt(post.slug, title),
    body,
  };
}

// Admin listings (includeDrafts) must keep working when one post has a bad
// token — that page is where the admin fixes it — so they fall back to the raw
// text for that post. Public listings never do: they throw.
function withPricesOrRaw(post: Post): Post {
  try {
    return withPrices(post);
  } catch (err) {
    if (err instanceof PriceTokenError) return post;
    throw err;
  }
}

export async function getAllPosts(opts?: { includeDrafts?: boolean }): Promise<PostMeta[]> {
  const files = await listFiles();
  const [filePosts, rows] = await Promise.all([
    Promise.all(files.map((f) => readFile(f.replace(/\.md$/, "")))),
    listRows(),
  ]);

  // Files first, then let the DB overwrite (published) or remove (tombstoned)
  // matching slugs. A Map keyed by slug gives the dedupe for free.
  const bySlug = new Map<string, Post>();
  for (const post of filePosts) {
    if (post) bySlug.set(post.slug, post);
  }
  for (const row of rows ?? []) {
    if (row.deleted) bySlug.delete(row.slug);
    else bySlug.set(row.slug, fromRow(row));
  }

  return Array.from(bySlug.values())
    .filter((p) => opts?.includeDrafts || isPubliclyAvailable(p))
    .map(opts?.includeDrafts ? withPricesOrRaw : withPrices)
    .map(({ body: _body, ...meta }) => meta)
    .sort(
      (a, b) =>
        new Date(b.publishAt ?? b.date).getTime() -
        new Date(a.publishAt ?? a.date).getTime(),
    );
}

export function isPubliclyAvailable(
  post: Pick<PostFrontmatter, "draft" | "publishAt">,
  now = new Date(),
): boolean {
  if (post.draft) return false;
  if (!post.publishAt) return true;
  const release = new Date(post.publishAt).getTime();
  return Number.isFinite(release) && release <= now.getTime();
}

export function blogSlugFromHref(href: string | undefined): string | null {
  if (!href) return null;
  return href.match(/^\/blog\/([a-z0-9-]+)\/?(?:[?#].*)?$/)?.[1] ?? null;
}

// Merged single-post read: DB row wins, tombstone hides the file, and an
// unreachable database falls through to the file.
async function readMerged(slug: string): Promise<Post | null> {
  const row = await readRow(slug);
  if (row === undefined) return readFile(slug); // DB down — file is all we have
  if (row === null) return readFile(slug); // no DB row — file-backed or missing
  if (row.deleted) return null; // tombstoned: the .md file is shadowed
  return fromRow(row);
}

export async function getPost(slug: string): Promise<Post | null> {
  const post = await readMerged(slug);
  if (!post || !isPubliclyAvailable(post)) return null;
  return withPrices(post);
}

export function formatPostDate(iso: string): string {
  return new Date(iso).toLocaleDateString("en-US", {
    year: "numeric",
    month: "long",
    day: "numeric",
  });
}

// Strip the markup that would be noise inside JSON-LD plain text: images and
// links (inline or reference-style) → their text, inline HTML tags, bold/italic
// /strikethrough markers, inline code backticks; then decode the basic entities
// so the text matches what a reader sees.
function stripMarkdown(s: string): string {
  return s
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
    .replace(/\[([^\]]+)\]\[[^\]]*\]/g, "$1")
    .replace(/<\/?[a-zA-Z][^>]*>/g, "")
    .replace(/~~|[*_`]+/g, "")
    .replace(/&nbsp;/g, " ")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, "&")
    .replace(/\s+/g, " ")
    .trim();
}

// The fence character (` or ~) a line opens or closes a fenced code block with.
const fenceChar = (t: string) => t.match(/^(`{3,}|~{3,})/)?.[1][0] ?? null;

// Extract Q&A pairs from a post's "## Frequently asked questions" section so
// they can be emitted as FAQPage JSON-LD. Recognizes both question formats used
// across the blog: `### question` headings and standalone bold lines
// (`**question?**`). Returns [] if the post has no recognizable FAQ section.
export function extractFaqs(body: string): { q: string; a: string }[] {
  const out: { q: string; a: string }[] = [];
  let inFaq = false;
  let q: string | null = null;
  let ans: string[] = [];
  let started = false;
  let done = false;
  const flush = () => {
    const a = stripMarkdown(ans.join(" "));
    if (q && a) out.push({ q: stripMarkdown(q), a });
    q = null;
    ans = [];
    started = false;
    done = false;
  };
  let fence: string | null = null;
  for (const line of body.split("\n")) {
    const t = line.trim();
    const fc = fenceChar(t);
    if (fence) {
      if (fc === fence) fence = null;
      continue; // code is never a heading or an answer
    }
    if (fc) {
      fence = fc;
      if (started) done = true;
      continue;
    }
    const h2 = line.match(/^##\s+(.*)/);
    if (h2) {
      flush();
      inFaq = /frequently asked|faq|common questions/i.test(h2[1]);
      continue;
    }
    if (!inFaq) continue;
    // After H2 handling, a horizontal rule closes FAQ extraction before bold-marker parsing.
    if (/^(-{3,}|\*{3,}|_{3,})$/.test(t)) {
      flush();
      inFaq = false;
      continue;
    }
    const h3 = line.match(/^###\s+(.*)/);
    const bold = t.match(/^\*\*(.+?)\*\*$/); // a whole-line bold question
    if (h3) {
      flush();
      q = h3[1];
    } else if (bold) {
      flush();
      q = bold[1];
    } else if (q && !done) {
      // Intentional trade-off: JSON-LD truncates two-paragraph answers or following bullet lists; rendered content is unaffected.
      if (t === "") {
        if (started) done = true;
      } else {
        started = true;
        ans.push(line);
      }
    }
  }
  flush();
  return out;
}

// Fallback for posts with no FAQ section: each question-form `## ...?` heading
// plus the first paragraph under it (the visible answer) becomes a Q&A pair.
// A first paragraph ending in ":" is a lead-in, so the list right after it
// (first 6 items, joined with "; ") completes the answer. A section whose first
// block is a list, table, code fence or quote, or that has no text before the
// next heading, is skipped.
export function extractQuestionHeadings(body: string): { q: string; a: string }[] {
  const out: { q: string; a: string }[] = [];
  const ITEM = /^([-*+]|\d+[.)])\s+(.*)/;
  let q: string | null = null;
  let ans: string[] = [];
  let items: string[] = [];
  let state: "pending" | "collecting" | "list" | "done" = "pending";
  const lead = () => stripMarkdown(ans.join(" "));
  const flush = () => {
    const list = items
      .slice(0, 6)
      .map((i) => stripMarkdown(i).replace(/[.;,]?\s+(and|or)$/i, "").replace(/[.;,]+$/, "")) // drop list punctuation and a trailing "; and"
      .filter(Boolean);
    const a = lead().endsWith(":") && list.length ? `${lead()} ${list.join("; ")}.` : lead();
    if (q && a) out.push({ q, a });
    q = null;
    ans = [];
    items = [];
    state = "pending";
  };
  let fence: string | null = null;
  for (const line of body.split("\n")) {
    const t = line.trim();
    const fc = fenceChar(t);
    if (fence) {
      if (fc === fence) fence = null;
      continue; // code is never a heading or an answer
    }
    if (fc) {
      fence = fc;
      state = "done"; // a fence ends whatever block was being read
      continue;
    }
    const heading = t.match(/^(#{1,6})\s+(.*)/);
    if (heading || /^(-{3,}|\*{3,}|_{3,})$/.test(t)) {
      flush();
      const text = heading && heading[1] === "##" ? stripMarkdown(heading[2]) : "";
      if (text.endsWith("?") && !/frequently asked|faq|common questions/i.test(text)) q = text;
      continue;
    }
    if (!q || state === "done") continue;
    const item = line.match(ITEM);
    if (state === "list") {
      if (item) items.push(item[2]);
      else if (t !== "" && /^\s/.test(line) && items.length) {
        if (!ITEM.test(t)) items[items.length - 1] += " " + t; // wrapped item; nested bullets are skipped
      } else if (t !== "") state = "done";
    } else if (t === "") {
      if (state === "collecting") state = lead().endsWith(":") ? "list" : "done";
    } else if (state === "pending" && /^([-*+]\s|\d+[.)]\s|\||```|~~~|>)/.test(t)) {
      ans = [];
      state = "done"; // first block is not a paragraph: no answer for this question
    } else if (state === "collecting" && t.startsWith("|")) {
      state = "done"; // a table row ends the paragraph
    } else if (state === "collecting" && item) {
      state = lead().endsWith(":") ? "list" : "done"; // a list may interrupt a paragraph
      if (state === "list") items.push(item[2]);
    } else {
      state = "collecting";
      ans.push(t);
    }
  }
  flush();
  return out;
}

// Pull the first substantial numbered process from a question-form "How..."
// section. This lets process guides expose matching HowTo schema without
// duplicating step copy in frontmatter or page code.
export function extractHowTo(
  body: string,
): { name: string; steps: { name: string; text: string }[] } | null {
  let name: string | null = null;
  let steps: { name: string; text: string }[] = [];

  const finish = () => (name && steps.length >= 2 ? { name, steps } : null);
  let fence: string | null = null;
  for (const line of body.split("\n")) {
    const fc = fenceChar(line.trim());
    if (fence) {
      if (fc === fence) fence = null;
      continue;
    }
    if (fc) {
      fence = fc;
      continue;
    }
    const h2 = line.match(/^##\s+(.+)/);
    if (h2) {
      const ready = finish();
      if (ready) return ready;
      name = /^How\b/i.test(h2[1]) ? stripMarkdown(h2[1]) : null;
      steps = [];
      continue;
    }
    if (!name) continue;
    const item = line.match(/^\d+\.\s+(.+)/);
    if (!item) continue;
    const text = stripMarkdown(item[1]);
    const firstSentence = text.match(/^(.+?[.!?])(?:\s|$)/)?.[1] ?? text;
    steps.push({ name: firstSentence.replace(/[.!?]$/, ""), text });
  }
  return finish();
}

// ---- Admin write APIs ----

const SLUG_RE = /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/;

function assertValidSlug(slug: string) {
  if (!SLUG_RE.test(slug) || slug.length > 80) {
    throw new Error(
      "Invalid slug. Use lowercase letters, numbers, and hyphens only (1–80 chars).",
    );
  }
}

export function slugify(input: string): string {
  return input
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 80);
}

// Admin read: RAW text, price tokens intact, so the editor round-trips them.
// Never render this to a public page — use getPost.
export async function getPostIncludingDraft(slug: string): Promise<Post | null> {
  return readMerged(slug);
}

// Does content/blog/<slug>.md exist in this deployment? Decides whether a
// delete needs a tombstone row (file present, can't be unlinked at runtime) or
// can just drop the DB row outright.
async function fileExists(slug: string): Promise<boolean> {
  try {
    await fs.access(path.join(BLOG_DIR, `${slug}.md`));
    return true;
  } catch {
    return false;
  }
}

// Frontmatter dates arrive as either "2026-05-19" or a full ISO timestamp;
// store the YYYY-MM-DD form so DB and file posts sort and render identically.
function normDateString(v: string): string {
  return String(v).slice(0, 10);
}

// Publishes to the database, never to disk — the runtime filesystem is
// read-only on Vercel. Upsert by slug, and clear any tombstone so re-creating
// a previously deleted slug works.
/**
 * Every check writePost makes before it touches the database: slug shape,
 * required fields, and price tokens that render (the tokens themselves are
 * stored as written). Throws an admin-readable Error. Call it before any
 * multi-step write so a bad payload fails while nothing has changed yet.
 */
export function validatePostInput(slug: string, fm: PostFrontmatter, body: string): void {
  assertValidSlug(slug);
  if (!fm.title || !fm.description || !fm.date) {
    throw new Error("title, description, and date are required");
  }
  for (const text of [fm.title, fm.description, body]) renderPriceTokens(text, `post "${slug}"`);
}

export async function writePost(
  slug: string,
  fm: PostFrontmatter,
  body: string,
): Promise<void> {
  validatePostInput(slug, fm, body);
  const data = {
    title: fm.title,
    description: fm.description,
    date: normDateString(fm.date),
    publishAt: fm.publishAt || null,
    updated: fm.updated ? normDateString(fm.updated) : null,
    author: fm.author || null,
    tags: fm.tags ?? [],
    draft: !!fm.draft,
    body: body.trim(),
    deleted: false,
  };
  await prisma.post.upsert({
    where: { slug },
    create: { slug, ...data },
    update: data,
  });
}

export async function deletePost(slug: string): Promise<void> {
  assertValidSlug(slug);
  if (await fileExists(slug)) {
    // The .md file ships with the deployment and can't be removed at runtime,
    // so shadow it with a tombstone row instead.
    const tombstone = await readFile(slug);
    await prisma.post.upsert({
      where: { slug },
      create: {
        slug,
        title: tombstone?.title ?? slug,
        description: tombstone?.description ?? "",
        date: tombstone?.date ?? new Date().toISOString().slice(0, 10),
        body: tombstone?.body ?? "",
        deleted: true,
      },
      update: { deleted: true },
    });
    return;
  }
  // DB-only post: nothing on disk to shadow, so drop the row.
  await prisma.post.delete({ where: { slug } });
}

/**
 * Save an edit, optionally under a new slug, without ever leaving a
 * half-renamed post:
 *   1. the whole payload is validated before anything is written;
 *   2. the edited post is written under the NEW slug (the old one untouched);
 *   3. only then is the old slug retired (row deleted, or tombstoned when a
 *      content/blog file backs it);
 *   4. if step 3 fails, the new slug is put back exactly as it was (its prior
 *      row restored, or removed if there was none) and the error rethrown.
 * Same-slug saves are a plain writePost.
 */
export async function updatePost(
  oldSlug: string,
  newSlug: string,
  fm: PostFrontmatter,
  body: string,
): Promise<void> {
  validatePostInput(newSlug, fm, body);
  if (oldSlug === newSlug) return writePost(newSlug, fm, body);
  assertValidSlug(oldSlug);
  // A tombstoned slug reads as "free" but still has a row; remember it so a
  // rollback restores the tombstone instead of deleting it.
  const priorNewRow = await prisma.post.findUnique({ where: { slug: newSlug } });
  await writePost(newSlug, fm, body);
  try {
    await deletePost(oldSlug);
  } catch (err) {
    try {
      if (priorNewRow) {
        const { slug: _slug, createdAt: _createdAt, updatedAt: _updatedAt, ...data } = priorNewRow;
        await prisma.post.update({ where: { slug: newSlug }, data });
      } else {
        await prisma.post.delete({ where: { slug: newSlug } });
      }
    } catch (undoErr) {
      console.error(`[blog] rollback of rename "${oldSlug}" -> "${newSlug}" failed:`, undoErr);
    }
    throw err;
  }
}

export async function renamePost(oldSlug: string, newSlug: string): Promise<void> {
  assertValidSlug(oldSlug);
  assertValidSlug(newSlug);
  if (oldSlug === newSlug) return;
  const current = await readMerged(oldSlug);
  if (!current) throw new Error(`Post "${oldSlug}" not found`);
  // Copy the merged (raw, token-preserving) content to the new slug, then
  // retire the old one — see updatePost for the ordering and rollback.
  await updatePost(
    oldSlug,
    newSlug,
    {
      title: current.title,
      description: current.description,
      date: current.date,
      publishAt: current.publishAt,
      updated: current.updated,
      author: current.author,
      tags: current.tags ?? [],
      draft: current.draft,
    },
    current.body,
  );
}
