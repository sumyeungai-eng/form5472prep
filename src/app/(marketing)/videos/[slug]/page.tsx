import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowRight, ChevronRight } from "lucide-react";
import { Button } from "@/components/ui/button";
import { JsonLd } from "@/components/JsonLd";
import { VideoGuide } from "@/components/VideoGuide";
import { SITE_URL, breadcrumbList, pageMeta } from "@/lib/seo";
import { TITLE_MAX_LENGTH, seoTitle } from "@/lib/seo-title";
import { getReleasedVideos, getVideoBySlug, videoJsonLd } from "@/lib/videos";
import { startFromQuery } from "@/lib/videoStart";

// /videos/<slug>: the watch page. The video must stay the main content, above
// the fold: Google shows video features only for pages like that.
// Not ISR on purpose: Next 14 can keep a cached 404 status after release, even once
// it has regenerated the HTML. Rendering per request turns the 404 into a 200 on time.
export const dynamic = "force-dynamic";

type Props = { params: { slug: string } };

/** "Video: ..." keeps it apart from the guide in results; shortened at the brackets, then the colon, to fit. */
function metaTitle(title: string): string {
  const options = [title, title.replace(/ \(.*\)$/, ""), title.split(": ")[0]].map((t) => `Video: ${t}`);
  return options.find((t) => t.length <= TITLE_MAX_LENGTH) ?? options[2];
}

export function generateMetadata({ params }: Props): Metadata {
  const video = getVideoBySlug(params.slug);
  if (!video) return {};
  const title = metaTitle(video.title);
  const meta = pageMeta({
    title,
    description: video.description,
    path: `/videos/${video.slug}`,
    image: `${SITE_URL}/videos/${video.slug}.jpg`,
    alt: video.title,
  });
  return {
    ...meta,
    title: seoTitle(title),
    description: video.description,
    openGraph: {
      ...meta.openGraph,
      type: "video.other",
      images: [{ url: `${SITE_URL}/videos/${video.slug}.jpg`, width: 1280, height: 720, alt: video.title }],
    },
  };
}

export default function VideoPage({ params, searchParams }: Props & { searchParams: { t?: string | string[] } }) {
  const video = getVideoBySlug(params.slug);
  if (!video) notFound();
  const path = `/videos/${video.slug}`;
  const others = getReleasedVideos().filter((v) => v.slug !== video.slug).slice(0, 3);

  return (
    <>
      <JsonLd data={{ "@context": "https://schema.org", ...videoJsonLd(video, path) }} />
      <JsonLd
        data={breadcrumbList([
          { name: "Home", path: "/" },
          { name: "Videos", path: "/videos" },
          { name: video.title, path },
        ])}
      />

      <article className="bg-white">
        <div className="mx-auto max-w-4xl px-4 pb-14 pt-5 sm:px-6">
          <nav aria-label="Breadcrumb" className="text-xs text-slate-500">
            <ol className="flex flex-wrap items-center gap-1">
              <li><Link href="/" className="hover:text-ink">Home</Link></li>
              <li aria-hidden><ChevronRight className="h-3 w-3" /></li>
              <li><Link href="/videos" className="hover:text-ink">Videos</Link></li>
              <li aria-hidden><ChevronRight className="h-3 w-3" /></li>
              <li className="text-slate-700" aria-current="page">{video.title}</li>
            </ol>
          </nav>
          <h1 className="mb-4 mt-3 font-serif text-2xl font-semibold leading-tight tracking-tight text-balance text-ink sm:text-3xl">
            {video.title}
          </h1>

          <VideoGuide video={video} initialStart={startFromQuery(searchParams.t, video.durationSeconds) ?? 0}>
            <p className="mt-6 text-lg leading-relaxed text-slate-700">{video.description}</p>
            <h2 className="mt-8 font-serif text-2xl font-semibold tracking-tight text-ink">Key points</h2>
            <ul className="mt-4 list-disc space-y-2 pl-5 leading-relaxed text-slate-700 marker:text-accent">
              {video.keyPoints.map((point) => <li key={point}>{point}</li>)}
            </ul>
          </VideoGuide>

          <p className="mt-10 text-slate-700">
            Want more detail?{" "}
            <Link href={video.path} className="font-medium text-accent underline underline-offset-4">
              Read the full written guide
            </Link>
          </p>
          <p className="mt-4 text-xs text-slate-500">General information, not tax advice.</p>
        </div>
      </article>

      <section className="border-y border-paper-edge bg-paper">
        <div className="mx-auto max-w-3xl px-4 py-14 text-center sm:px-6">
          <h2 className="font-serif text-2xl font-semibold text-ink sm:text-3xl">Start your Form 5472 filing</h2>
          <p className="mx-auto mt-3 max-w-xl text-slate-600">
            A tax accountant who holds an IRS PTIN reviews every filing. You check it and sign it, then we fax it to
            the IRS.
          </p>
          <Link href={`/start?src=video-${video.slug}`} className="group mt-7 inline-block">
            <Button size="lg" className="shadow-md shadow-accent/20 transition-all duration-200 hover:-translate-y-0.5">
              Start your filing
              <ArrowRight className="ml-2 h-4 w-4 transition-transform duration-200 group-hover:translate-x-1" />
            </Button>
          </Link>
        </div>
      </section>

      {others.length > 0 && (
        <section aria-labelledby="more-videos" className="bg-white">
          <div className="mx-auto max-w-4xl px-4 py-14 sm:px-6">
            <h2 id="more-videos" className="font-serif text-2xl font-semibold tracking-tight text-ink">More videos</h2>
            <ul className="mt-4 space-y-2">
              {others.map((v) => (
                <li key={v.slug}>
                  <Link href={`/videos/${v.slug}`} className="font-medium text-accent underline-offset-4 hover:underline">
                    {v.title}
                  </Link>
                </li>
              ))}
            </ul>
          </div>
        </section>
      )}
    </>
  );
}
