import { describe, expect, it, vi } from "vitest";
import { POSTS_PER_PAGE } from "@/lib/blog-pagination";

const { getAllPosts } = vi.hoisted(() => ({ getAllPosts: vi.fn() }));
vi.mock("@/lib/blog", () => ({
  getAllPosts,
  slugify: (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, ""),
}));

const gate = vi.hoisted(() => ({ enabled: false }));
vi.mock("@/i18n/marketing/config", async (original) => {
  const actual = await original<typeof import("@/i18n/marketing/config")>();
  return { ...actual, get MARKETING_LOCALES_INDEXABLE() { return gate.enabled; } };
});
import sitemap from "./sitemap";

const fakePosts = (tag: string, n: number) =>
  Array.from({ length: n }, (_, i) => ({ slug: `${tag}-${i}`, tags: [tag], title: `${tag} ${i}`, date: "2026-10-01" }));

// 2026-10-26: listing pages 2+ are noindex,follow, so the sitemap advertises
// only page 1 of /blog and of each indexable, non-duplicate topic hub.
describe("sitemap listing pages", () => {
  it("lists page 1 of the blog and of indexable hubs only", async () => {
    getAllPosts.mockResolvedValue([
      ...fakePosts("form-5472", POSTS_PER_PAGE * 3),
      ...fakePosts("itin", 15),
      ...fakePosts("form-w-7", 14),
      ...fakePosts("thin", 3),
    ]);
    const urls = (await sitemap()).map((entry) => new URL(entry.url).pathname);
    expect(urls.filter((u) => u.includes("/page/"))).toEqual([]);
    expect(urls).toContain("/blog");
    expect(urls).toContain("/blog/topics/form-5472");
    expect(urls).toContain("/blog/topics/itin");
    expect(urls).not.toContain("/blog/topics/form-w-7");
    expect(urls).not.toContain("/blog/topics/thin");
    expect(urls).toContain("/blog/form-5472-0");
  });
});

describe("sitemap Form 7004 service", () => {
  it("lists the landing page with its date, never the noindex apply page", async () => {
    getAllPosts.mockResolvedValue([]);
    const rows = await sitemap();
    const row = rows.find((r) => new URL(r.url).pathname === "/form-7004-extension");
    expect(row).toBeDefined();
    expect(new Date(row!.lastModified as Date | string).toISOString().slice(0, 10)).toBe("2026-12-13");
    expect(rows.some((r) => r.url.includes("/form-7004-extension/apply"))).toBe(false);
  });
});

describe("sitemap static page dates", () => {
  it.each([
    ["/", "2026-12-28"],
    ["/compare/form-5472-filing-services", "2026-12-22"],
    ["/compare", "2026-12-22"],
    ["/about", "2026-12-28"],
    ["/faq", "2026-12-28"],
    ["/security", "2026-11-24"],
    ["/privacy", "2026-12-28"],
    ["/terms", "2026-12-28"],
    ["/press", "2026-12-28"],
    ["/diirsp", "2026-12-28"],
    ["/late-form-5472", "2026-12-28"],
    ["/form-5472-germany", "2026-12-28"],
    ["/form-5472-uae", "2026-12-28"],
    ["/form-5472-reasonable-cause-statement", "2026-12-28"],
    ["/form-5472-penalty", "2026-12-22"],
    ["/services/form-5472-filing-for-dormant-llc", "2026-12-22"],
    ["/data-retention", "2026-11-24"],
  ])("uses the published page date for %s", async (path, date) => {
    getAllPosts.mockResolvedValue([]);
    const row = (await sitemap()).find((entry) => new URL(entry.url).pathname === path);
    expect(row?.lastModified).toEqual(new Date(date));
  });
});

describe("sitemap country hub", () => {
  it("lists /form-5472-by-country dated by the newest country guide", async () => {
    getAllPosts.mockResolvedValue([
      { slug: "form-5472-spain-residents-us-llc", tags: [], title: "Spain", date: "2026-08-25" },
      { slug: "form-5472-vietnam-residents-us-llc", tags: [], title: "Vietnam", date: "2026-09-18" },
      { slug: "form-5472-cost", tags: [], title: "Cost", date: "2026-10-20" },
    ]);
    const row = (await sitemap()).find((r) => new URL(r.url).pathname === "/form-5472-by-country");
    expect(row).toBeDefined();
    expect(new Date(row!.lastModified as Date | string).toISOString().slice(0, 10)).toBe("2026-09-18");
  });
});

describe("sitemap video pages", () => {
  it("lists the hub and released watch pages only, dated by release", async () => {
    vi.useFakeTimers();
    try {
      vi.setSystemTime(new Date("2026-12-30T00:00:00Z"));
      getAllPosts.mockResolvedValue([]);
      const rows = (await sitemap()).filter((r) => new URL(r.url).pathname.startsWith("/videos"));
      expect(rows.map((r) => [new URL(r.url).pathname, (r.lastModified as Date).toISOString()])).toEqual([
        ["/videos", "2026-12-29T14:00:00.000Z"],
        ["/videos/form-5472-penalty", "2026-12-29T14:00:00.000Z"],
        ["/videos/how-to-file-form-5472", "2026-12-22T14:10:27.000Z"],
        ["/videos/late-form-5472-past-years", "2026-12-22T14:09:57.000Z"],
      ]);
    } finally { vi.useRealTimers(); }
  });
});

describe("marketing indexing gate", () => {
  it.each([false, true])("indexable=%s", async (enabled) => {
    gate.enabled = enabled;
    try {
      getAllPosts.mockResolvedValue([]);
      const rows = await sitemap();
      const translated = rows.filter(row => /^\/(de|zh-hans)(\/|$)/.test(new URL(row.url).pathname));
      expect(translated).toHaveLength(enabled ? 10 : 0);
      for (const path of ["/", "/pricing", "/services", "/faq", "/form-5472-penalty-calculator"]) {
        const row = rows.find(row => new URL(row.url).pathname === path)!;
        expect(!!row.alternates?.languages).toBe(enabled);
      }
      for (const row of translated) expect(Object.keys(row.alternates!.languages!).sort()).toEqual(["de", "en", "x-default", "zh-Hans"]);
    } finally { gate.enabled = false; }
  });
});

// Keep translated behavior covered while the production switch is disabled.
vi.mock("@/config/i18n-switch.mjs", async original => ({
  ...await original<typeof import("@/config/i18n-switch.mjs")>(), I18N_ENABLED: true,
}));
