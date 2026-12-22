import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { startFromQuery, VideoGuide } from "@/components/VideoGuide";
import { getVideoForPath, VIDEOS, videoJsonLd } from "@/lib/videos";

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
    }
  });

  it("builds VideoObject clips that cover the whole video", () => {
    const ld = videoJsonLd(published);
    expect(ld.duration).toBe("PT5M19S");
    expect(ld.hasPart.at(-1)!.endOffset).toBe(319);
    expect(ld.hasPart[1].url).toMatch(/\/file-form-5472\?t=20$/);
    expect(ld).not.toHaveProperty("contentUrl");
  });
});

describe("VideoGuide", () => {
  it("server-renders the transcript and nothing from YouTube", () => {
    const html = renderToStaticMarkup(<VideoGuide video={published} />);
    expect(html).toContain("Who signs the forms?");
    expect(html).toContain("Keep proof you sent it on time.");
    expect(html).toContain('aria-label="Play video:');
    expect(html).not.toMatch(/youtube|<iframe/i);
  });

  it("accepts only in-range whole seconds from ?t=", () => {
    expect(startFromQuery("?t=20", 319)).toBe(20);
    expect(startFromQuery("?t=0", 319)).toBe(0);
    for (const q of ["", "?t=", "?t=-1", "?t=1.5", "?t=319"]) expect(startFromQuery(q, 319)).toBeNull();
  });
});
