"use client";

import Image from "next/image";
import Link from "next/link";
import { Play } from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";
// Type-only: a value import would ship every transcript in the client bundle.
import type { Video } from "@/lib/videos";
import { startFromQuery } from "@/lib/videoStart";

const clock = (s: number) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;

const focusOnMount = (el: HTMLIFrameElement | null) => el?.focus({ preventScroll: true });

/**
 * Guide pages embed it as a section behind a poster. A watch page (/videos/<slug>)
 * passes `children` to show between the player and the chapters: its H1 already names
 * the video, its transcript is open, and its iframe is in the server HTML, because
 * Google does not index a video that loads only on a click. The privacy page describes both.
 * Its `initialStart` is ?t= read on the server, so the player loads once, at that second.
 */
export function VideoGuide({ video, initialStart = 0, children }: { video: Video; initialStart?: number; children?: ReactNode }) {
  const watchPage = children !== undefined;
  // null = nothing chosen yet: a guide has asked nothing of YouTube, a watch page shows
  // the idle player. `run` restarts it when the same chapter is chosen again.
  const [player, setPlayer] = useState<{ start: number; run: number } | null>(null);
  const [linkedStart, setLinkedStart] = useState(initialStart);
  const box = useRef<HTMLDivElement>(null);

  const play = (seconds: number) => {
    setPlayer((p) => ({ start: seconds, run: (p?.run ?? 0) + 1 }));
    box.current?.scrollIntoView({ block: "nearest" });
  };

  // Guides read ?t=<seconds> on the client so the page stays static. It only sets
  // where Play starts: YouTube is never contacted before a click.
  useEffect(() => {
    if (watchPage) return;
    const seconds = startFromQuery(new URLSearchParams(window.location.search).get("t"), video.durationSeconds);
    if (seconds === null) return;
    setLinkedStart(seconds);
    box.current?.scrollIntoView({ block: "center" });
  }, [video.durationSeconds, watchPage]);

  const start = player?.start ?? linkedStart;
  const embedQuery = [player && "autoplay=1", start && `start=${start}`].filter(Boolean).join("&");

  const transcript = video.chapters.map((chapter) => (
    <div key={chapter.start} className="mt-4">
      <h3 className="font-semibold text-ink">{chapter.title}</h3>
      <p className="mt-1 text-sm leading-relaxed text-slate-700">{chapter.transcript}</p>
      {chapter.onScreen && (
        <p className="mt-1 text-sm leading-relaxed text-slate-700">On screen: {chapter.onScreen}</p>
      )}
    </div>
  ));

  return (
    <section
      {...(watchPage ? { "aria-label": "Video" } : { "aria-labelledby": "video-guide" })}
      className={watchPage ? undefined : "not-prose my-8"}
    >
      {!watchPage && (
        <h2 id="video-guide" className="scroll-mt-20 font-serif text-2xl font-semibold tracking-tight text-ink">
          Watch: {video.title}
        </h2>
      )}
      <div ref={box} className={`relative ${watchPage ? "" : "mt-4 "}aspect-video overflow-hidden rounded-lg bg-ink`}>
        {player === null && !watchPage ? (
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
            // A new element per run: changing src in place would add a Back-button step.
            key={player?.run ?? 0}
            ref={player ? focusOnMount : undefined}
            src={`https://www.youtube-nocookie.com/embed/${video.youtubeId}${embedQuery && `?${embedQuery}`}`}
            title={video.title}
            allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share"
            allowFullScreen
            className="absolute inset-0 h-full w-full border-0"
          />
        )}
      </div>

      {children}

      {watchPage && <h2 className="mt-10 font-serif text-2xl font-semibold tracking-tight text-ink">Chapters</h2>}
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

      {watchPage ? (
        <>
          <h2 className="mt-10 font-serif text-2xl font-semibold tracking-tight text-ink">Transcript</h2>
          {transcript}
        </>
      ) : (
        <>
          <p className="mt-4 text-sm">
            <Link href={`/videos/${video.slug}`} className="font-medium text-accent underline-offset-4 hover:underline">
              Open this video on its own page
            </Link>
          </p>
          <details className="mt-5 rounded-lg border border-slate-200 bg-slate-50 p-5">
            <summary className="cursor-pointer text-sm font-semibold text-ink">Video transcript</summary>
            {transcript}
          </details>
        </>
      )}
    </section>
  );
}
