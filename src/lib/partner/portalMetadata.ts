import type { Metadata } from "next";

// Replaces every root-layout metadata field that names us (title template,
// description with our price, application/author/publisher, Open Graph,
// Twitter, RSS link, manifest, site verification) on partner portal pages.
// metadataBase is the host the client is on, so file-based URLs (og:image,
// icons) resolve there, where the host rewrite answers them with a 404.
export function portalMetadata(name: string, origin: string): Metadata {
  const description = `Complete and sign your filing with ${name}.`;
  return {
    metadataBase: new URL(origin),
    title: { absolute: name },
    description,
    applicationName: name,
    authors: [{ name }],
    creator: name,
    publisher: name,
    openGraph: { type: "website", siteName: name, title: name, description },
    twitter: { card: "summary", title: name, description },
    alternates: {},
    manifest: null,
    verification: {},
    category: null,
    robots: { index: false, follow: false },
  };
}
