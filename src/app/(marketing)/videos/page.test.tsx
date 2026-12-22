import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { getLandingPage } from "@/lib/landing-pages";
import { DESCRIPTION_MAX_LENGTH, TITLE_MAX_LENGTH } from "@/lib/seo-title";
import { VIDEOS } from "@/lib/videos";
import VideosPage, { revalidate } from "./page";
import VideoPage, { dynamic, generateMetadata } from "./[slug]/page";

const LIVE = "form-5472-penalty";
const UNRELEASED = "common-form-5472-mistakes"; // 31 Dec 2026

beforeAll(() => { vi.useFakeTimers(); vi.setSystemTime(new Date("2026-12-30T00:00:00Z")); });
afterAll(() => vi.useRealTimers());

const videoLinks = (html: string) => Array.from(html.matchAll(/href="\/videos\/([^"]+)"/g), (m) => m[1]);
// Every video not public at the fixed clock, by slug and by title.
const expectNothingUnreleased = (html: string) => {
  const unreleased = VIDEOS.filter((v) => ![LIVE, "how-to-file-form-5472", "late-form-5472-past-years"].includes(v.slug));
  expect(unreleased).toHaveLength(7);
  for (const v of unreleased) {
    expect(html).not.toContain(`/videos/${v.slug}`);
    expect(html).not.toContain(renderToStaticMarkup(<>{v.title}</>));
    expect(html).not.toContain(v.title);
  }
};
const render = (slug: string, t?: string | string[]) => renderToStaticMarkup(VideoPage({ params: { slug }, searchParams: { t } }));
const jsonLd = (html: string) =>
  Array.from(html.matchAll(/<script type="application\/ld\+json">(.*?)<\/script>/g), (m) => JSON.parse(m[1]));

describe("/videos/<slug>", () => {
  it("is a real 404 for unreleased and unknown slugs, never a cached one", () => {
    for (const slug of [UNRELEASED, "no-such-video"]) {
      expect(() => render(slug)).toThrow("NEXT_NOT_FOUND");
      expect(generateMetadata({ params: { slug } })).toEqual({});
    }
    // With ISR, a 404 fetched before release kept its status afterwards (seen on Next 14.2.35).
    expect(dynamic).toBe("force-dynamic");
  });

  it("puts the player straight after the H1, then key points, chapters and an open transcript", () => {
    const html = render(LIVE);
    const video = VIDEOS.find((v) => v.slug === LIVE)!;
    const order = ["</h1><section", '<iframe', ">Key points<", ">Chapters<", ">Transcript<", "Read the full written guide", "/start?src=video-form-5472-penalty", ">More videos<"].map((s) => html.indexOf(s));
    expect(order).not.toContain(-1);
    expect(order).toEqual([...order].sort((a, b) => a - b));
    expect(html).toContain(video.chapters[1].transcript);
    expect(html).toContain('href="/form-5472-penalty"');
    expect(html).not.toContain("<details");
  });

  it("has the idle YouTube player in the server HTML, at the JSON-LD embedUrl", () => {
    const html = render(LIVE);
    const iframes = html.match(/<iframe[^>]*>/g) ?? [];
    expect(iframes).toHaveLength(1);
    // The bare embed URL: no autoplay and no start time.
    expect(iframes[0]).toContain(' src="https://www.youtube-nocookie.com/embed/F-WUP8lXKws"');
    expect(jsonLd(html)[0].embedUrl).toBe("https://www.youtube-nocookie.com/embed/F-WUP8lXKws");
    expect(iframes[0]).toContain(' title="Form 5472 Penalty');
    expect(iframes[0]).not.toContain("loading=");
  });

  it("starts the server-rendered player at a valid ?t= and ignores any other", () => {
    const srcs = (t: string | string[]) => Array.from(render(LIVE, t).matchAll(/<iframe[^>]* src="([^"]*)"/g), (m) => m[1]);
    const base = "https://www.youtube-nocookie.com/embed/F-WUP8lXKws";
    expect(srcs("20")).toEqual([`${base}?start=20`]);
    for (const t of ["", "abc", "-1", "1.5", "99999", ["20", "30"]]) expect(srcs(t)).toEqual([base]);
  });

  it("links only to the other released videos", () => {
    for (const [slug, others] of [
      [LIVE, ["how-to-file-form-5472", "late-form-5472-past-years"]],
      ["how-to-file-form-5472", [LIVE, "late-form-5472-past-years"]],
      ["late-form-5472-past-years", [LIVE, "how-to-file-form-5472"]],
    ] as const) {
      const html = render(slug);
      expect(videoLinks(html)).toEqual(others);
      expectNothingUnreleased(html);
    }
  });

  it("has one VideoObject on its own URL plus the breadcrumb", () => {
    const data = jsonLd(render(LIVE));
    expect(data.map((d) => d["@type"])).toEqual(["VideoObject", "BreadcrumbList"]);
    expect(data[0]["@id"]).toMatch(/\/videos\/form-5472-penalty#video$/);
    expect(data[0].hasPart[1].url).toMatch(/\/videos\/form-5472-penalty\?t=25$/);
  });

  it("gives every video its own title and description within the limits", () => {
    vi.setSystemTime(new Date("2027-02-01T00:00:00Z"));
    const metas = VIDEOS.map((v) => generateMetadata({ params: { slug: v.slug } }));
    vi.setSystemTime(new Date("2026-12-30T00:00:00Z"));
    const titles = metas.map((m) => (m.title as { absolute: string }).absolute);
    expect(new Set(titles).size).toBe(10);
    expect(new Set(metas.map((m) => m.description)).size).toBe(10);
    metas.forEach((m, i) => {
      expect(titles[i]).toMatch(/^Video: /);
      expect(titles[i].length).toBeLessThanOrEqual(TITLE_MAX_LENGTH);
      expect(m.description!.length).toBeLessThanOrEqual(DESCRIPTION_MAX_LENGTH);
      expect(m.description).not.toBe(getLandingPage(VIDEOS[i].path.slice(1))?.metaDescription);
      expect(m.alternates?.canonical).toMatch(new RegExp(`/videos/${VIDEOS[i].slug}$`));
      expect(m.openGraph).toMatchObject({ type: "video.other", images: [{ width: 1280, height: 720 }] });
    });
  });
});

describe("/videos", () => {
  it("lists released videos only, with no VideoObject", () => {
    const html = renderToStaticMarkup(VideosPage());
    expect(videoLinks(html)).toEqual([LIVE, "how-to-file-form-5472", "late-form-5472-past-years"]);
    expectNothingUnreleased(html);
    expect(html).not.toContain("VideoObject");
    expect(revalidate).toBe(3600);
    const list = jsonLd(html).find((d) => d["@type"] === "CollectionPage");
    expect(list.mainEntity.itemListElement).toHaveLength(3);
  });
});
