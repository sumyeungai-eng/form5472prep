import { describe, expect, it, vi } from "vitest";
import { getPathMatch } from "next/dist/shared/lib/router/utils/path-match";
import { prepareDestination } from "next/dist/shared/lib/router/utils/prepare-destination";
import { renderToStaticMarkup } from "react-dom/server";
import nextConfig from "../../next.config.mjs";
import DataRetentionPage from "@/app/(marketing)/data-retention/page";
import { GET } from "@/app/md/[...path]/route";
import { getAllPosts } from "@/lib/blog";
import { TIER_ORDER, TIERS } from "@/lib/pricing";
import { SITE_URL } from "@/lib/seo";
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
    "/admin.md", "/dashboard.md", "/filings/123.md", "/api/checkout.md",
    "/partner.md", "/start.md", "/sign-in.md", "/contact.md", "/does-not-exist.md",
    "/blog.md", "/blog/does-not-exist.md", "/services/does-not-exist.md", "/blog/../pricing.md",
    "/blog/markdown-test-draft.md", "/blog/markdown-test-future-schedule.md",
    "/blog/markdown-test-future-date.md",
  ])("returns 404 for %s", async (path) => {
    expect((await requestMarkdown(path)).status).toBe(404);
  });
});
