// Shared SEO/AEO/GEO primitives. Import from here instead of re-declaring
// site facts in each page so schema, metadata and llms.txt never drift.
import type { Metadata } from "next";
import { env } from "@/lib/env";

export const SITE_NAME = "Form5472 Prep";
export const SITE_URL = env.appUrl; // always the www form
// IRS Ogden PIN Unit fax line for Form 5472 — NOT our phone; never emit as Organization.telephone
export const IRS_OGDEN_FAX = "+1-855-887-7737";
// IRS Ogden PIN Unit mailing address for a foreign-owned US DE's Form 5472 +
// pro forma 1120, exactly as the IRS Instructions for Form 5472 give it.
export const IRS_OGDEN_MAIL_ADDRESS =
  "Internal Revenue Service, 1973 Rulon White Blvd, M/S 6112, Attn: PIN Unit, Ogden, UT 84201";
export const ORG_EMAIL = "support@form5472prep.com";
export const TRUSTPILOT_PROFILE_URL = "https://www.trustpilot.com/review/form5472prep.com";
export const LINKEDIN_PAGE_URL = "https://www.linkedin.com/company/form5472-prep/";
// Organization `sameAs`: ONLY profiles we actually control and that resolve
// publicly. Adding one is a one-line change — append its canonical URL here
// (e.g. an X profile or Crunchbase organization page)
// once the owner has created it. Never add a placeholder or a profile we do
// not own; search/answer engines use these links to confirm who we are.
export const ORG_SAME_AS: readonly string[] = [TRUSTPILOT_PROFILE_URL, LINKEDIN_PAGE_URL];

// Organization logo for Google's logo/knowledge-panel feature. Google requires
// a crawlable RASTER image (PNG/JPG/WebP/GIF, at least 112x112) — an SVG is
// ignored — so the schema points at this 512x512 PNG while the UI keeps
// public/logo-mark.svg. Regenerate after any change to logo-mark.svg:
//   node -e "require('sharp')('public/logo-mark.svg',{density:576}).resize(512,512,{fit:'contain',background:'#ffffff'}).flatten({background:'#ffffff'}).png({compressionLevel:9}).toFile('public/logo-mark-512.png')"
export const ORG_LOGO_PATH = "/logo-mark-512.png";
export const ORG_LOGO_SIZE = 512;

// Where our customers are. The filing is a US federal return, but the people
// who buy it are non-US owners of US LLCs living anywhere in the world, so a
// "United States" areaServed told engines the opposite of the truth. Use this
// constant for the Organization AND every Service node so they never drift.
export const AREA_SERVED = { "@type": "Place", name: "Worldwide" } as const;

// The ONE Organization entity. Search/answer engines consolidate entities by
// @id, so every page must either embed organizationNode() (which carries this
// id) or reference it as ORG_REF — never an anonymous inline Organization and
// never a differently-spelled id (e.g. `${SITE_URL}#organization`, no slash).
export const ORG_ID = `${SITE_URL}/#organization`;
export const ORG_REF = { "@id": ORG_ID } as const;
export const WEBSITE_ID = `${SITE_URL}/#website`;
export const FILING_SERVICE_ID = `${SITE_URL}/services/form-5472-filing-service#service`;

// Only reviewed guides with a public Markdown document in llms.ts.
export const MARKDOWN_LANDING_PATHS = ["/form-5472-instructions", "/form-5472-example", "/form-5472-penalty"];
export const MARKDOWN_GUIDE_PATHS = [...MARKDOWN_LANDING_PATHS, "/form-5472-statistics", "/form-7004-extension"];

// Date the evergreen service pages (home, pricing, EIN, ITIN, partners,
// about) and the programmatic landing pages were last reviewed for accuracy.
// Bump this whenever pricing/process copy changes. Blog posts carry their own
// `updated:` frontmatter and must NOT use this constant.
export const CONTENT_LAST_REVIEWED = "2026-08-16";

export const DEFAULT_OG_IMAGE = { url: "/opengraph-image", width: 1200, height: 630 };

export type PageMetaInput = {
  title: string;
  description: string;
  path: string;
  type?: "website" | "article";
  image?: string;
  alt?: string;
  languages?: Record<string, string>;
  robots?: Metadata["robots"];
  ogLocale?: string;
  publishedTime?: string;
  modifiedTime?: string;
};

// Per-page OpenGraph block. Next.js does NOT deep-merge a page's `openGraph`
// with the root layout's, so every page that sets its own must re-supply
// type + images or they vanish (confirmed live 2026-08-16: og:image missing
// on 8/12 pages). Use this everywhere instead of hand-writing the object.
export function pageOpenGraph(input: {
  title: string;
  description: string;
  path: string; // "/pricing"
  type?: "website" | "article";
  images?: Array<{ url: string; width?: number; height?: number; alt?: string }>;
}): NonNullable<Metadata["openGraph"]> {
  return {
    type: input.type ?? "website",
    siteName: SITE_NAME,
    locale: "en_US",
    title: input.title,
    description: input.description,
    url: input.path,
    images: input.images ?? [DEFAULT_OG_IMAGE],
  };
}

// Page-level metadata helper. Next.js does NOT deep-merge `alternates` from
// the root layout into a page that sets its own `alternates` — the page's
// object wins wholesale, which is why the layout's RSS link
// (src/app/layout.tsx:43-46) never renders. Every page-level `alternates`
// must therefore carry `types` itself.
export function pageMeta(input: PageMetaInput): Metadata {
  const canonical = `${SITE_URL}${input.path}`;
  const type = input.type ?? "website";
  const image = input.image ?? `${SITE_URL}${DEFAULT_OG_IMAGE.url}`;
  const alt = input.alt ?? SITE_NAME;
  const articleDates =
    type === "article"
      ? {
          publishedTime: input.publishedTime,
          modifiedTime: input.modifiedTime,
        }
      : {};
  const hasMarkdown =
    ["/", "/pricing", "/faq", "/about", "/compare", "/compare/form-5472-filing-services"].includes(input.path) ||
    MARKDOWN_GUIDE_PATHS.includes(input.path) ||
    /^\/services\/[a-z0-9-]+$/.test(input.path) ||
    (/^\/blog\/[a-z0-9-]+$/.test(input.path) && Date.parse(input.publishedTime ?? "") <= Date.now());

  return {
    alternates: {
      canonical,
      ...(input.languages ? { languages: input.languages } : {}),
      types: {
        "application/rss+xml": `${SITE_URL}/feed.xml`,
        ...(hasMarkdown ? { "text/markdown": `${SITE_URL}${input.path === "/" ? "/index" : input.path}.md` } : {}),
      },
    },
    ...(input.robots ? { robots: input.robots } : {}),
    openGraph: {
      type,
      siteName: SITE_NAME,
      locale: input.ogLocale ?? "en_US",
      title: input.title,
      description: input.description,
      url: canonical,
      images: [{ url: image, width: DEFAULT_OG_IMAGE.width, height: DEFAULT_OG_IMAGE.height, alt }],
      ...articleDates,
    },
    twitter: {
      card: "summary_large_image",
      title: input.title,
      description: input.description,
      images: [image],
    },
  };
}

// BreadcrumbList JSON-LD. `items` are ordered root→leaf; paths are relative.
export function breadcrumbList(items: Array<{ name: string; path: string }>) {
  return {
    "@context": "https://schema.org",
    "@type": "BreadcrumbList",
    itemListElement: items.map((it, i) => ({
      "@type": "ListItem",
      position: i + 1,
      name: it.name,
      item: `${SITE_URL}${it.path}`,
    })),
  };
}

export type HowToStepInput = { name: string; text: string; anchor: string; image?: string };

// HowTo JSON-LD. `url` is the absolute page URL and each step's `anchor`
// must resolve to an on-page heading id so answer engines can deep-link to the
// exact visible instruction they quote.
export function howTo(input: {
  name: string;
  description: string;
  url: string;
  totalTime?: string;
  steps: HowToStepInput[];
  tools?: string[];
  supplies?: string[];
  estimatedCost?: { currency: string; value: string };
}): object {
  return {
    "@context": "https://schema.org",
    "@type": "HowTo",
    name: input.name,
    description: input.description,
    ...(input.totalTime ? { totalTime: input.totalTime } : {}),
    ...(input.estimatedCost
      ? {
          estimatedCost: {
            "@type": "MonetaryAmount",
            currency: input.estimatedCost.currency,
            value: input.estimatedCost.value,
          },
        }
      : {}),
    ...(input.tools && input.tools.length > 0
      ? { tool: input.tools.map((name) => ({ "@type": "HowToTool", name })) }
      : {}),
    ...(input.supplies && input.supplies.length > 0
      ? { supply: input.supplies.map((name) => ({ "@type": "HowToSupply", name })) }
      : {}),
    step: input.steps.map((step, i) => ({
      "@type": "HowToStep",
      name: step.name,
      text: step.text,
      url: `${input.url}${step.anchor}`,
      position: i + 1,
      ...(step.image ? { image: step.image } : {}),
    })),
  };
}

// Canonical Organization node reused by every page's schema (and by llms.txt).
// Organization is enriched for knowledge-panel + E-E-A-T signals. knowsAbout
// is the key field for AI engines deciding whether to cite us as a topical
// source on a Form 5472 / DIIRSP question. These fields were lost and restored
// on 2026-09-11; keep them here so nobody prunes them again.
export function organizationNode(extra: Record<string, unknown> = {}) {
  return {
    "@type": "Organization",
    "@id": ORG_ID,
    name: SITE_NAME,
    alternateName: ["Form5472Prep", "Form 5472 Prep", "form5472prep.com"],
    // No `legalName` on purpose: "Form5472 Prep" is the brand, not a verified
    // registered entity name, and a wrong legalName is a trust signal against
    // us. TODO(owner-gated): add `legalName` with the exact registered name of
    // the operating company once the owner supplies it.
    url: SITE_URL,
    logo: {
      "@type": "ImageObject",
      "@id": `${SITE_URL}/#logo`,
      url: `${SITE_URL}${ORG_LOGO_PATH}`,
      contentUrl: `${SITE_URL}${ORG_LOGO_PATH}`,
      width: ORG_LOGO_SIZE,
      height: ORG_LOGO_SIZE,
      caption: SITE_NAME,
    },
    description:
      "Done-for-you IRS Form 5472 + pro forma Form 1120 filing for foreign-owned US single-member LLCs. Every package is reviewed by a tax accountant who holds an IRS Preparer Tax Identification Number (PTIN) before fax delivery to the IRS Ogden PIN Unit.",
    foundingDate: "2025",
    areaServed: AREA_SERVED,
    knowsAbout: [
      "IRS Form 5472",
      "IRS Form 1120 (pro forma)",
      "Foreign-owned US single-member LLC tax compliance",
      "DIIRSP — Delinquent International Information Return Submission Procedure",
      "IRC § 6038A reportable transactions",
      "Treasury Regulation § 1.6038A-1",
      "$25,000 IRS information-return penalty abatement",
    ],
    slogan: "Flat-rate Form 5472 filing. No hidden fees.",
    email: ORG_EMAIL,
    sameAs: [...ORG_SAME_AS],
    contactPoint: [
      {
        "@type": "ContactPoint",
        contactType: "customer support",
        email: ORG_EMAIL,
        availableLanguage: ["en"],
      },
      {
        "@type": "ContactPoint",
        contactType: "billing support",
        email: ORG_EMAIL,
        availableLanguage: ["en"],
      },
    ],
    ...extra,
  };
}

// Full Organization node as a standalone JSON-LD document. Render it once per
// page (<JsonLd data={organizationDocument()} />) and reference it everywhere
// else on the page with ORG_REF.
export function organizationDocument() {
  return { "@context": "https://schema.org", ...organizationNode() };
}

// Speakable spec for answer engines / voice: point at the H1 and the
// direct-answer lead. Pages must render elements matching these selectors.
export const SPEAKABLE = {
  "@type": "SpeakableSpecification",
  cssSelector: ["h1", "[data-speakable]"],
};
