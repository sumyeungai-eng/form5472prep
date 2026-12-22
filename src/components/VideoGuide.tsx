"use client";

import Image from "next/image";
import { Play } from "lucide-react";
import { useEffect, useRef, useState } from "react";
// Type-only: a value import would ship every transcript in the client bundle.
import type { Video } from "@/lib/videos";

const clock = (s: number) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;

const focusOnMount = (el: HTMLIFrameElement | null) => el?.focus({ preventScroll: true });

export function startFromQuery(search: string, durationSeconds: number): number | null {
  const t = new URLSearchParams(search).get("t");
  return t && /^\d+$/.test(t) && Number(t) < durationSeconds ? Number(t) : null;
}

export function VideoGuide({ video }: { video: Video }) {
  // null = not playing, so nothing is requested from YouTube. `run` restarts the
  // player when the same chapter is chosen again.
  const [player, setPlayer] = useState<{ start: number; run: number } | null>(null);
  const [linkedStart, setLinkedStart] = useState(0);
  const box = useRef<HTMLDivElement>(null);

  const play = (seconds: number) => {
    setPlayer((p) => ({ start: seconds, run: (p?.run ?? 0) + 1 }));
    box.current?.scrollIntoView({ block: "nearest" });
  };

  // ?t=<seconds> is read on the client so the page stays static. It only sets
  // where Play starts: YouTube is never contacted before a click.
  useEffect(() => {
    const seconds = startFromQuery(window.location.search, video.durationSeconds);
    if (seconds === null) return;
    setLinkedStart(seconds);
    box.current?.scrollIntoView({ block: "center" });
  }, [video.durationSeconds]);

  return (
    <section aria-labelledby="video-guide" className="not-prose my-8">
      <h2 id="video-guide" className="scroll-mt-20 font-serif text-2xl font-semibold tracking-tight text-ink">
        Watch: {video.title}
      </h2>
      <div ref={box} className="relative mt-4 aspect-video overflow-hidden rounded-lg bg-ink">
        {player === null ? (
          <button
            type="button"
            onClick={() => play(linkedStart)}
            aria-label={`Play video: ${video.title}${linkedStart ? ` from ${clock(linkedStart)}` : ""}`}
            className="group absolute inset-0 h-full w-full"
          >
            <Image src={`/videos/${video.slug}.jpg`} alt="" fill sizes="(min-width: 768px) 720px, 100vw" className="object-cover" />
            <span className="absolute left-1/2 top-1/2 flex h-16 w-16 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full bg-ink/80 text-white transition group-hover:bg-accent">
              <Play aria-hidden className="h-7 w-7" />
            </span>
          </button>
        ) : (
          <iframe
            key={player.run}
            ref={focusOnMount}
            src={`https://www.youtube-nocookie.com/embed/${video.youtubeId}?autoplay=1${player.start ? `&start=${player.start}` : ""}`}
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
            {chapter.onScreen && (
              <p className="mt-1 text-sm leading-relaxed text-slate-700">On screen: {chapter.onScreen}</p>
            )}
          </div>
        ))}
      </details>
    </section>
  );
}
