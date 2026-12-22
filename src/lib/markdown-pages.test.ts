import { describe, expect, it, vi } from "vitest";
import { getPathMatch } from "next/dist/shared/lib/router/utils/path-match";
import { prepareDestination } from "next/dist/shared/lib/router/utils/prepare-destination";
import { renderToStaticMarkup } from "react-dom/server";
import nextConfig from "../../next.config.mjs";
import ComparisonPage from "@/app/(marketing)/compare/form-5472-filing-services/page";
import DataRetentionPage from "@/app/(marketing)/data-retention/page";
import { GET } from "@/app/md/[...path]/route";
import { getAllPosts } from "@/lib/blog";
import { EXTENSION_ANSWERS } from "@/lib/form7004-answers";
import { FORM5472_STATS } from "@/lib/form5472-stats";
import { LANDING_PAGES } from "@/lib/landing-pages";
import { COMPARISON_UPDATED, FILING_SCOPE, PRICES_CHECKED_ON, pricedProviders } from "@/lib/provider-prices";
import { TIER_ORDER, TIERS } from "@/lib/pricing";
import { MARKDOWN_GUIDE_PATHS, SITE_URL, pageMeta } from "@/lib/seo";
import { SERVICE_PAGES, servicePath } from "@/lib/services-pages";
import { formatPrice } from "@/lib/utils";

vi.mock("@/lib/prisma", () => ({
  prisma: {
    post: {
      findMany: async () => [],
      findUnique: async ({ where: { slug } }: { where: { slug: string } }) => {
        const variants: Record<string, { draft?: boolean; date?: string; publishAt?: string }> = {
          "markdown-test-published": {},
          "markdown-test-draft": { draft: true },
          "markdown-test-future-schedule": { publishAt: "2099-01-01T09:00:00Z" },
          "markdown-test-future-date": { date: "2099-01-01" },
        };
        if (!Object.hasOwn(variants, slug)) return null;
        return {
          slug,
          title: "Markdown test post",
          description: "Test post description",
          body: "Standard costs {{price.standard}}.",
          date: "2020-01-01",
          draft: false,
          tags: [],
          ...variants[slug],
        };
      },
    },
  },
}));

function requestMarkdown(path: string) {
  return GET(new Request(`${SITE_URL}${path}`), {
    params: { path: path.slice(1, -3).split("/") },
  });
}

describe("public Markdown rewrite", () => {
  it.each([
    ["/pricing.md", "/md/pricing"],
    ["/compare/form-5472-filing-services.md", "/md/compare/form-5472-filing-services"],
    ["/api-guide.md", "/md/api-guide"],
    ["/api/admin/posts/x.md", undefined],
    ["/admin/filings/x.md", undefined],
    ["/portal/invite/x.md", undefined],
    ["/admin.md", undefined],
    ["/portal.md/", undefined],
  ])("maps %s to %s", async (path, expected) => {
    const rewrites = await nextConfig.rewrites?.();
    if (!rewrites || Array.isArray(rewrites)) throw new Error("Expected grouped rewrites in Next config");
    const rule = rewrites.afterFiles.find(({ source }) => getPathMatch(source)(path));
    const params = rule && getPathMatch(rule.source)(path);
    const destination = rule && params && prepareDestination({
      destination: rule.destination,
      params,
      query: {},
      appendParamsToQuery: false,
    });
    expect(destination && destination.parsedDestination.pathname).toBe(expected);
  });
});

describe("public Markdown pages", () => {
  it("serves the pricing tiers with the public Markdown headers", async () => {
    const response = await requestMarkdown("/pricing.md");
    expect(response.status).toBe(200);
    expect(response.headers.get("Content-Type")).toBe("text/markdown; charset=utf-8");
    expect(response.headers.get("X-Robots-Tag")).toBe("noindex");
    expect(response.headers.get("Cache-Control")).toBe("public, max-age=0, must-revalidate");
    const markdown = await response.text();
    for (const tier of TIER_ORDER) {
      expect(markdown).toContain(formatPrice(TIERS[tier].priceCents));
    }
  });

  it("serves each public page and live file-backed post without raw price tokens", async () => {
    const posts = await getAllPosts();
    const paths = [
      ...MARKDOWN_GUIDE_PATHS,
      "/index", "/pricing", "/faq", "/about", "/compare",
      "/compare/form-5472-filing-services", "/data-retention", "/security",
      ...SERVICE_PAGES.map((page) => servicePath(page.slug)),
      ...posts
        .filter((post) => Date.parse(post.publishAt ?? post.date) <= Date.now())
        .map((post) => `/blog/${post.slug}`),
      "/blog/markdown-test-published",
    ];
    await Promise.all(paths.map(async (path) => {
      const response = await requestMarkdown(`${path}.md`);
      expect(response.status, path).toBe(200);
      const markdown = await response.text();
      expect(markdown, path).toContain(`Source: ${SITE_URL}${path === "/index" ? "/" : path}`);
      expect(markdown, path).not.toContain("{{price.");
    }));
  });

  it.each(MARKDOWN_GUIDE_PATHS)("discovers %s from canonical HTML and keeps its alternate noindex", async (path) => {
    const { alternates } = pageMeta({ path, title: "", description: "" });
    expect(alternates?.canonical).toBe(SITE_URL + path);
    expect(alternates?.types?.["text/markdown"]).toBe(`${SITE_URL}${path}.md`);
    const response = await requestMarkdown(`${path}.md`);
    expect(response.headers.get("X-Robots-Tag")).toBe("noindex");
    const text = await response.text();
    const guide = LANDING_PAGES.find((page) => `/${page.slug}` === path);
    if (guide) {
      expect(guide.noindex).toBeFalsy();
      for (const source of guide.sources ?? []) expect(text).toContain(source.url ?? source.label);
      for (const { table } of guide.sections) {
        if (!table) continue;
        expect(text).toContain(table.caption);
        for (const row of [table.columns, ...table.rows]) expect(text).toContain(`| ${row.join(" | ")} |`);
      }
    } else if (path === "/form-7004-extension") {
      for (const { q, a, sources } of EXTENSION_ANSWERS) {
        expect(text).toContain(`### ${q}\n\n${a}`);
        for (const source of sources) expect(text).toContain(source.url);
      }
    } else {
      for (const stat of FORM5472_STATS) {
        expect(text).toContain(stat.sourceUrl);
        expect(text).toContain(stat.period);
      }
    }
  });

  it("retains links on service pages and distinguishes provider checks from service scope", async () => {
    for (const service of SERVICE_PAGES) {
      const text = await (await requestMarkdown(`${servicePath(service.slug)}.md`)).text();
      for (const source of service.irsSources) expect(text).toContain(source.url);
      for (const section of service.sections) expect(text).toContain(section.body);
    }
    const text = await (await requestMarkdown("/compare/form-5472-filing-services.md")).text();
    const html = renderToStaticMarkup(ComparisonPage());
    expect(html).toContain(FILING_SCOPE.answer);
    expect(html).toContain(`"dateModified":"${COMPARISON_UPDATED}"`);
    expect(html).toContain(`dateTime="${PRICES_CHECKED_ON}"`);
    expect(text).toContain(FILING_SCOPE.answer);
    expect(text).toContain(`Last reviewed: ${PRICES_CHECKED_ON}`);
    for (const provider of pricedProviders()) {
      expect(text).toContain(provider.filingMethodNote);
      expect(text).toContain(provider.extraYearNote);
      if (!provider.isOurs) {
        const host = new URL(provider.siteUrl).hostname.replace(/^www\./, "").replaceAll(".", "\\.");
        for (const output of [text, html]) expect(output).not.toMatch(new RegExp(`//([\\w-]+\\.)*${host}`));
      }
    }
  });

  it("uses the public blog reader to resolve prices for database posts", async () => {
    const response = await requestMarkdown("/blog/markdown-test-published.md");
    expect(await response.text()).toContain(`Standard costs ${formatPrice(TIERS.standard.priceCents)}.`);
  });

  it("keeps retention table headers and policy links", async () => {
    const retention = await requestMarkdown("/data-retention.md");
    const markdown = await retention.text();
    expect(markdown).toContain("| Data type | Lifetime | What happens |\n| --- | --- | --- |");
    expect(markdown).toContain("Last updated: 2026-11-24");
    expect(markdown).toContain("Removing a statement in the intake form deletes its database record");
    const security = await requestMarkdown("/security.md");
    expect(await security.text()).toContain(`[Data Retention Policy](${SITE_URL}/data-retention)`);
  });

  it("uses the visible retention date in JSON-LD", () => {
    const html = renderToStaticMarkup(DataRetentionPage());
    expect(html).toContain("Last updated: 2026-11-24");
    expect(html).toContain('"dateModified":"2026-11-24"');
  });

  it.each([
    "/pro-form-5472.md", "/form-7004-extension/apply.md", "/admin.md", "/dashboard.md", "/filings/123.md", "/api/checkout.md",
    "/partner.md", "/start.md", "/sign-in.md", "/contact.md", "/does-not-exist.md",
    "/blog.md", "/blog/does-not-exist.md", "/services/does-not-exist.md", "/blog/../pricing.md",
    "/blog/markdown-test-draft.md", "/blog/markdown-test-future-schedule.md",
    "/blog/markdown-test-future-date.md",
  ])("returns 404 for %s", async (path) => {
    expect((await requestMarkdown(path)).status).toBe(404);
  });
});
