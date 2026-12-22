import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { VideoGuide } from "@/components/VideoGuide";
import { startFromQuery } from "@/lib/videoStart";
import { getReleasedVideos, getVideoBySlug, getVideoForPath, VIDEOS, videoJsonLd } from "@/lib/videos";

const published = VIDEOS[0];

describe("videos data", () => {
  it("has ten distinct pages with ordered chapters and transcripts", () => {
    expect(new Set(VIDEOS.map((v) => v.path)).size).toBe(10);
    for (const v of VIDEOS) {
      const starts = v.chapters.map((c) => c.start);
      expect(starts[0]).toBe(0);
      expect(starts).toEqual([...starts].sort((a, b) => a - b));
      expect(starts.at(-1)).toBeLessThan(v.durationSeconds);
      expect(v.chapters.every((c) => c.title && c.transcript)).toBe(true);
    }
  });

  it("shows a video only from its time-zoned release time", () => {
    expect(new Set(VIDEOS.map((v) => v.youtubeId)).size).toBe(10);
    for (const v of VIDEOS) {
      expect(v.youtubeId).toMatch(/^[\w-]{11}$/);
      expect(v.uploadDate).toMatch(/T\d\d:\d\d:\d\d(Z|[+-]\d\d:\d\d)$/);
      const release = Date.parse(v.uploadDate);
      expect(getVideoForPath(v.path, release - 1)).toBeNull();
      expect(getVideoForPath(v.path, release)).toBe(v);
      expect(getVideoBySlug(v.slug, release - 1)).toBeNull();
      expect(getVideoBySlug(v.slug, release)).toBe(v);
    }
    expect(getVideoBySlug("no-such-video", Infinity)).toBeNull();
  });

  it("lists only released videos, newest first", () => {
    const slugs = (iso: string) => getReleasedVideos(Date.parse(iso)).map((v) => v.slug);
    expect(slugs("2026-12-22T14:00:00Z")).toEqual([]);
    expect(slugs("2026-12-30T00:00:00Z")).toEqual(["form-5472-penalty", "how-to-file-form-5472", "late-form-5472-past-years"]);
    expect(getReleasedVideos(Infinity)).toHaveLength(10);
  });

  it("has 3 to 5 key points per video that keep to the copy rules", () => {
    for (const v of VIDEOS) {
      expect(v.keyPoints.length, v.slug).toBeGreaterThanOrEqual(3);
      expect(v.keyPoints.length, v.slug).toBeLessThanOrEqual(5);
      expect(v.keyPoints.join(" "), v.slug).not.toMatch(/licensed|IRS-approved|wizard|guarantee|\bCPA\b|filed in \d/i);
      // Every dollar figure must be one the video itself states.
      const amounts = (text: string) => text.match(/\$\d[\d,]*(?:\.\d+)?(?: (?:million|billion))?/g)?.map((a) => a.replace(/,$/, "")) ?? [];
      const said = amounts(v.chapters.map((c) => `${c.transcript} ${c.onScreen ?? ""}`).join(" "));
      for (const amount of amounts(v.keyPoints.join(" "))) expect(said, v.slug).toContain(amount);
    }
  });

  it("builds VideoObject clips that cover the whole video", () => {
    const ld = videoJsonLd(published);
    expect(ld.duration).toBe("PT5M19S");
    expect(ld.hasPart.at(-1)!.endOffset).toBe(319);
    expect(ld.hasPart[1].url).toMatch(/\/file-form-5472\?t=20$/);
    expect(ld).not.toHaveProperty("contentUrl");
  });

  it("points @id and clips at the page the markup is on, the guide by default", () => {
    for (const v of VIDEOS) {
      for (const [ld, path] of [[videoJsonLd(v), v.path], [videoJsonLd(v, `/videos/${v.slug}`), `/videos/${v.slug}`]] as const) {
        expect(new URL(ld["@id"]).pathname).toBe(path);
        expect(ld.hasPart.map((clip) => [clip.startOffset, new URL(clip.url).pathname, new URL(clip.url).search])).toEqual(
          v.chapters.map((c) => [c.start, path, `?t=${c.start}`]),
        );
      }
    }
  });
});

describe("VideoGuide", () => {
  it("server-renders the transcript and nothing from YouTube", () => {
    const html = renderToStaticMarkup(<VideoGuide video={published} />);
    expect(html).toContain("Who signs the forms?");
    expect(html).toContain("Keep proof you sent it on time.");
    expect(html).toContain('aria-label="Play video:');
    expect(html).toContain('<details');
    expect(html).toContain('href="/videos/how-to-file-form-5472"');
    expect(html).not.toMatch(/youtube|<iframe/i);
  });

  it("accepts only in-range whole seconds from ?t=", () => {
    expect(startFromQuery("20", 319)).toBe(20);
    expect(startFromQuery("0", 319)).toBe(0);
    for (const t of [null, undefined, "", "-1", "1.5", "319", ["20", "30"]]) expect(startFromQuery(t, 319)).toBeNull();
  });
});
