"use client";

import Image from "next/image";
import { Play } from "lucide-react";
import { useEffect, useRef, useState } from "react";
// Type-only: a value import would ship every transcript in the client bundle.
import type { PublishedVideo } from "@/lib/videos";

const clock = (s: number) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;

export function startFromQuery(search: string, durationSeconds: number): number | null {
  const t = new URLSearchParams(search).get("t");
  return t && /^\d+$/.test(t) && Number(t) < durationSeconds ? Number(t) : null;
}

export function VideoGuide({ video }: { video: PublishedVideo }) {
  // null = not playing, so nothing is requested from YouTube.
  const [start, setStart] = useState<number | null>(null);
  const box = useRef<HTMLDivElement>(null);

  const play = (seconds: number) => {
    setStart(seconds);
    box.current?.scrollIntoView({ block: "nearest" });
  };

  // ?t=<seconds> is read on the client so the page stays static.
  useEffect(() => {
    const seconds = startFromQuery(window.location.search, video.durationSeconds);
    if (seconds !== null) play(seconds);
  }, [video.durationSeconds]);

  return (
    <section aria-labelledby="video-guide" className="not-prose my-8">
      <h2 id="video-guide" className="scroll-mt-20 font-serif text-2xl font-semibold tracking-tight text-ink">
        Watch: {video.title}
      </h2>
      <div ref={box} className="relative mt-4 aspect-video overflow-hidden rounded-lg bg-ink">
        {start === null ? (
          <button
            type="button"
            onClick={() => play(0)}
            aria-label={`Play video: ${video.title}`}
            className="group absolute inset-0 h-full w-full"
          >
            <Image src={`/videos/${video.slug}.jpg`} alt="" fill sizes="(min-width: 768px) 720px, 100vw" className="object-cover" />
            <span className="absolute left-1/2 top-1/2 flex h-16 w-16 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full bg-ink/80 text-white transition group-hover:bg-accent">
              <Play aria-hidden className="h-7 w-7" />
            </span>
          </button>
        ) : (
          <iframe
            key={start}
            src={`https://www.youtube-nocookie.com/embed/${video.youtubeId}?autoplay=1${start ? `&start=${start}` : ""}`}
            title={video.title}
            allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share"
            allowFullScreen
            className="absolute inset-0 h-full w-full border-0"
          />
        )}
      </div>

      <ul className="mt-4 space-y-1.5 text-sm">
        {video.chapters.map((chapter) => (
          <li key={chapter.start}>
            <button type="button" onClick={() => play(chapter.start)} className="flex gap-3 text-left text-slate-700 hover:text-accent">
              <span className="w-10 shrink-0 tabular-nums text-slate-500">{clock(chapter.start)}</span>
              {chapter.title}
            </button>
          </li>
        ))}
      </ul>

      <details className="mt-5 rounded-lg border border-slate-200 bg-slate-50 p-5">
        <summary className="cursor-pointer text-sm font-semibold text-ink">Video transcript</summary>
        {video.chapters.map((chapter) => (
          <div key={chapter.start} className="mt-4">
            <h3 className="font-semibold text-ink">{chapter.title}</h3>
            <p className="mt-1 text-sm leading-relaxed text-slate-700">{chapter.transcript}</p>
          </div>
        ))}
      </details>
    </section>
  );
}
