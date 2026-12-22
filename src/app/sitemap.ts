import { MARKETING_LOCALES_INDEXABLE, MARKETING_LOCALES, LOCALIZED_MARKETING_PATHS, localizedPath } from "@/i18n/marketing/config";
import { marketingLanguageAlternates } from "@/i18n/marketing/languageAlternates";
import type { MetadataRoute } from "next";
import { FAQ_LAST_REVIEWED } from "@/lib/faq";
import { ABOUT_LAST_REVIEWED } from "./(marketing)/about/content";
import { EXTENSION_UPDATED } from "@/lib/form7004-answers";
import { DATA_RETENTION_LAST_UPDATED, SECURITY_LAST_UPDATED } from "@/app/md/policy-dates";
import { env } from "@/lib/env";
import { getAllPosts } from "@/lib/blog";
import { buildTagIndex, isIndexableHub, tagHref } from "@/lib/blog-tags";
import { COUNTRY_HUB_PATH, isCountryHubPost } from "@/lib/blog-countries";
import { LANDING_PAGES } from "@/lib/landing-pages";
import { COMPARISON_HUB_REVIEWED, COMPARISON_UPDATED } from "@/lib/provider-prices";
import { CONTENT_LAST_REVIEWED } from "@/lib/seo";
import { LAST_REVIEWED_ISO as DEADLINE_REVIEWED } from "@/lib/tools/deadline/sources";
import { LAST_REVIEWED_ISO as FILING_CHECKER_REVIEWED } from "@/lib/tools/filing-checker/sources";
import { LAST_REVIEWED_ISO as LATE_FILING_REVIEWED } from "@/lib/tools/late-filing/sources";
import { LAST_REVIEWED_ISO as PENALTY_REVIEWED } from "@/lib/tools/penalty/sources";
import { TX_CHECKER_LAST_REVIEWED } from "@/lib/tools/reportable-transactions/sources";
import { LAST_REVIEWED as STATE_FEES_REVIEWED } from "@/lib/tools/state-fees/data";
import { serviceSitemapEntries } from "@/lib/services-pages";
import { getReleasedVideos } from "@/lib/videos";

// ISR: the post list comes partly from the database, so the sitemap has to
// refresh between deploys as admins publish.
export const revalidate = 60;

// Real last-modified dates for static pages. The sitemap used to stamp every
// URL with the build time, which tells crawlers nothing (crawl 2026-10-01).
// Bump a page's date here ONLY when its visible content really changes.
// Tool pages read the "last reviewed" constant their page already displays.
const STATIC_PAGE_UPDATED: Record<string, string> = {
  "/": "2026-12-13",
  "/pricing": "2026-12-12",
  "/faq": FAQ_LAST_REVIEWED,
  "/ein": "2026-09-14",
  "/itin": "2026-09-14",
  "/form-7004-extension": EXTENSION_UPDATED,
  "/partners": "2026-09-18",
  "/contact": "2026-09-21",
  "/about": ABOUT_LAST_REVIEWED,
  "/editorial-policy": "2026-09-21",
  "/terms": "2026-09-21",
  "/privacy": "2026-12-22",
  "/cookies": "2026-09-21",
  "/data-retention": DATA_RETENTION_LAST_UPDATED,
  "/security": SECURITY_LAST_UPDATED,
  // New hub pages, written 2026-10-04.
  "/press": "2026-10-04",
  "/compare": COMPARISON_HUB_REVIEWED,
  // Statistics page; mirrors STATS_LAST_REVIEWED in src/lib/form5472-stats.ts.
  "/form-5472-statistics": "2026-10-05",
  "/compare/form-5472-filing-services": COMPARISON_UPDATED,
};

const TOOL_PAGE_REVIEWED: Record<string, string> = {
  "/form-5472-deadline-calculator": DEADLINE_REVIEWED,
  "/do-i-need-to-file-form-5472": FILING_CHECKER_REVIEWED,
  "/form-5472-penalty-calculator": PENALTY_REVIEWED,
  // Mirrors PAGE_LAST_REVIEWED in irs-yearly-average-exchange-rates/page.tsx.
  "/irs-yearly-average-exchange-rates": "2026-09-29",
  "/form-5472-reportable-transactions-checker": TX_CHECKER_LAST_REVIEWED,
  "/form-5472-late-filing-checker": LATE_FILING_REVIEWED,
  "/foreign-owned-llc-compliance-calendar": STATE_FEES_REVIEWED,
  "/llc-annual-fees-by-state": STATE_FEES_REVIEWED,
};

function day(value: string | undefined): Date | undefined {
  if (!value) return undefined;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? undefined : date;
}

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const base = env.appUrl;
  const posts = await getAllPosts();
  const postDate = (p: (typeof posts)[number]) => day(p.updated ?? p.publishAt ?? p.date);
  const newestPost = posts
    .map(postDate)
    .filter((d): d is Date => !!d)
    .sort((a, b) => b.getTime() - a.getTime())[0];

  const at = (path: string) => day(STATIC_PAGE_UPDATED[path] ?? TOOL_PAGE_REVIEWED[path]);

  // NOTE: /start and /sign-in are intentionally omitted — /start is noindex
  // (paid-funnel entry) and /sign-in is a login page; neither should be
  // advertised to crawlers via the sitemap.
  const staticUrls: MetadataRoute.Sitemap = [
    { url: `${base}/`, lastModified: at("/"), changeFrequency: "weekly", priority: 1.0 },
    { url: `${base}/pricing`, lastModified: at("/pricing"), changeFrequency: "weekly", priority: 0.9 },
    { url: `${base}/faq`, lastModified: at("/faq"), changeFrequency: "monthly", priority: 0.7 },
    ...Object.keys(TOOL_PAGE_REVIEWED).map((path) => ({
      url: `${base}${path}`,
      lastModified: at(path),
      changeFrequency: "monthly" as const,
      priority: 0.8,
    })),
    { url: `${base}/ein`, lastModified: at("/ein"), changeFrequency: "monthly", priority: 0.9 },
    { url: `${base}/itin`, lastModified: at("/itin"), changeFrequency: "monthly", priority: 0.9 },
    { url: `${base}/form-7004-extension`, lastModified: at("/form-7004-extension"), changeFrequency: "monthly", priority: 0.9 },
    { url: `${base}/partners`, lastModified: at("/partners"), changeFrequency: "monthly", priority: 0.7 },
    { url: `${base}/blog`, lastModified: newestPost, changeFrequency: "weekly", priority: 0.8 },
    { url: `${base}/blog/topics`, lastModified: newestPost, changeFrequency: "weekly", priority: 0.5 },
    // Country hub: lastmod = newest country/city guide it lists.
    {
      url: `${base}${COUNTRY_HUB_PATH}`,
      lastModified: posts
        .filter((p) => isCountryHubPost(p.slug))
        .map(postDate)
        .filter((d): d is Date => !!d)
        .sort((a, b) => b.getTime() - a.getTime())[0],
      changeFrequency: "weekly",
      priority: 0.7,
    },
    { url: `${base}/contact`, lastModified: at("/contact"), changeFrequency: "monthly", priority: 0.5 },
    { url: `${base}/about`, lastModified: at("/about"), changeFrequency: "monthly", priority: 0.5 },
    { url: `${base}/editorial-policy`, lastModified: at("/editorial-policy"), changeFrequency: "yearly", priority: 0.3 },
    { url: `${base}/terms`, lastModified: at("/terms"), changeFrequency: "yearly", priority: 0.3 },
    { url: `${base}/privacy`, lastModified: at("/privacy"), changeFrequency: "yearly", priority: 0.3 },
    { url: `${base}/cookies`, lastModified: at("/cookies"), changeFrequency: "yearly", priority: 0.3 },
    { url: `${base}/data-retention`, lastModified: at("/data-retention"), changeFrequency: "yearly", priority: 0.3 },
    { url: `${base}/security`, lastModified: at("/security"), changeFrequency: "yearly", priority: 0.3 },
    { url: `${base}/compare`, lastModified: at("/compare"), changeFrequency: "monthly", priority: 0.7 },
    { url: `${base}/press`, lastModified: at("/press"), changeFrequency: "yearly", priority: 0.4 },
    { url: `${base}/form-5472-statistics`, lastModified: at("/form-5472-statistics"), changeFrequency: "monthly", priority: 0.7 },
    {
      url: `${base}/compare/form-5472-filing-services`,
      lastModified: at("/compare/form-5472-filing-services"),
      changeFrequency: "monthly",
      priority: 0.7,
    },
    // Service pages: written 2026-10-01; bump this date only on real edits.
    ...serviceSitemapEntries(base, new Date("2026-10-01T00:00:00Z")),
  ];

  const postUrls: MetadataRoute.Sitemap = posts.map((p) => ({
    url: `${base}/blog/${p.slug}`,
    lastModified: postDate(p),
    changeFrequency: "yearly",
    priority: 0.6,
  }));

  // Only page 1 of the blog index (/blog, listed above) and of each indexable
  // topic hub is in the sitemap. Pages 2+ are noindex,follow (2026-10-26), and
  // thin or near-duplicate hubs are noindex (isIndexableHub), so none of them
  // is advertised here. lastmod = newest post in the topic.
  const newest = (list: (typeof posts)[number][]) =>
    list
      .map(postDate)
      .filter((d): d is Date => !!d)
      .sort((a, b) => b.getTime() - a.getTime())[0];
  const tagUrls: MetadataRoute.Sitemap = buildTagIndex(posts)
    .filter(isIndexableHub)
    .map((entry) => ({
      url: `${base}${tagHref(entry.tag)}`,
      lastModified: newest(entry.posts),
      changeFrequency: "weekly" as const,
      priority: 0.5,
    }));

  // SEO landing pages — high priority since these target the highest-intent
  // queries. Noindex pages (paid-ad landings) are excluded so Google doesn't
  // discover them via the sitemap. lastmod = the page's own `updated` date,
  // else the shared CONTENT_LAST_REVIEWED date for evergreen pages.
  const landingUrls: MetadataRoute.Sitemap = LANDING_PAGES
    .filter((p) => !p.noindex)
    .map((p) => ({
      url: `${base}/${p.slug}`,
      lastModified: day(p.updated ?? CONTENT_LAST_REVIEWED),
      changeFrequency: "monthly",
      priority: 0.9,
    }));

  // Watch pages 404 until their video is public, so only released ones are listed.
  const videos = getReleasedVideos();
  const videoUrls: MetadataRoute.Sitemap = [
    { url: `${base}/videos`, lastModified: day(videos[0]?.uploadDate), changeFrequency: "weekly", priority: 0.6 },
    ...videos.map((v) => ({
      url: `${base}/videos/${v.slug}`,
      lastModified: day(v.uploadDate),
      changeFrequency: "yearly" as const,
      priority: 0.6,
    })),
  ];

  const urls = [...staticUrls, ...landingUrls, ...videoUrls, ...postUrls, ...tagUrls];
  if (!MARKETING_LOCALES_INDEXABLE) return urls;
  for (const path of LOCALIZED_MARKETING_PATHS) {
    const languages = marketingLanguageAlternates(path)!;
    const english = urls.find(entry => entry.url === `${base}${path}`);
    if (english) english.alternates = { languages };
    for (const locale of MARKETING_LOCALES) {
      urls.push({ url: `${base}${localizedPath(locale, path)}`, lastModified: english?.lastModified, alternates: { languages } });
    }
  }
  return urls;
}
