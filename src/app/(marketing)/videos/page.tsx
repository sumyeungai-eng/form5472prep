import type { Metadata } from "next";
import Image from "next/image";
import Link from "next/link";
import { ChevronRight } from "lucide-react";
import { JsonLd } from "@/components/JsonLd";
import { ORG_REF, SITE_NAME, SITE_URL, breadcrumbList, organizationDocument, pageMeta } from "@/lib/seo";
import { seoTitle } from "@/lib/seo-title";
import { getReleasedVideos } from "@/lib/videos";

// /videos: hub of the watch pages. A video joins the list by itself once its
// uploadDate has passed, so the page refreshes hourly like the guides.
export const revalidate = 3600;

const PATH = "/videos";
const H1 = "Form 5472 video guides";
const DESCRIPTION =
  "Short videos on Form 5472 for foreign owners of a US single-member LLC, each with key points, chapters and the full transcript.";

export const metadata: Metadata = {
  title: seoTitle("Form 5472 Video Guides"),
  description: DESCRIPTION,
  ...pageMeta({ title: H1, description: DESCRIPTION, path: PATH }),
};

export default function VideosPage() {
  const videos = getReleasedVideos();
  const collection = {
    "@context": "https://schema.org",
    "@type": "CollectionPage",
    name: H1,
    description: DESCRIPTION,
    url: `${SITE_URL}${PATH}`,
    inLanguage: "en-US",
    isPartOf: { "@type": "WebSite", name: SITE_NAME, url: SITE_URL },
    publisher: ORG_REF,
    mainEntity: {
      "@type": "ItemList",
      itemListElement: videos.map((v, i) => ({
        "@type": "ListItem",
        position: i + 1,
        name: v.title,
        url: `${SITE_URL}${PATH}/${v.slug}`,
      })),
    },
  };

  return (
    <>
      <JsonLd data={organizationDocument()} />
      <JsonLd data={collection} />
      <JsonLd data={breadcrumbList([{ name: "Home", path: "/" }, { name: "Videos", path: PATH }])} />

      <section className="bg-ink text-white">
        <div className="mx-auto max-w-4xl px-4 pb-12 pt-10 sm:px-6">
          <nav aria-label="Breadcrumb" className="text-xs text-slate-400">
            <ol className="flex flex-wrap items-center gap-1">
              <li><Link href="/" className="hover:text-white">Home</Link></li>
              <li aria-hidden><ChevronRight className="h-3 w-3" /></li>
              <li className="text-slate-300" aria-current="page">Videos</li>
            </ol>
          </nav>
          <h1 className="mt-6 font-serif text-3xl font-semibold leading-[1.1] tracking-tight text-balance sm:text-4xl lg:text-5xl">
            {H1}
          </h1>
          <p className="lead mt-5 max-w-3xl text-lg leading-relaxed text-slate-300">{DESCRIPTION}</p>
        </div>
      </section>

      <div className="bg-white">
        <div className="mx-auto max-w-4xl px-4 py-14 sm:px-6">
          <ul className="grid gap-6 sm:grid-cols-2">
            {videos.map((v) => (
              <li key={v.slug}>
                <Link
                  href={`${PATH}/${v.slug}`}
                  className="group block h-full overflow-hidden rounded-lg border border-slate-200 bg-white transition-all duration-200 hover:-translate-y-0.5 hover:border-accent hover:shadow-lg hover:shadow-accent/10"
                >
                  <div className="relative aspect-video bg-ink">
                    <Image src={`/videos/${v.slug}.jpg`} alt="" fill sizes="(min-width: 640px) 420px, 100vw" className="object-cover" />
                  </div>
                  <div className="p-5">
                    <h2 className="font-medium text-slate-900 group-hover:text-accent">{v.title}</h2>
                    <p className="mt-1.5 text-xs text-slate-500">{Math.round(v.durationSeconds / 60)} min video</p>
                    <p className="mt-1.5 text-sm text-slate-600">{v.description}</p>
                  </div>
                </Link>
              </li>
            ))}
          </ul>
          <p className="mt-10 text-xs text-slate-500">General information, not tax advice.</p>
        </div>
      </div>
    </>
  );
}
