import { buildI18nRedirects } from "./src/config/i18n-switch.mjs";
import createNextIntlPlugin from "next-intl/plugin";
const withNextIntl = createNextIntlPlugin("./src/i18n/request.ts");

// Partner clients' portal domain (same parsing as src/lib/partner/portalHost.ts).
// On that host only the invite, intake and sign pages (plus /api, /_next and
// /portal/*) exist; everything else, robots/sitemap/feeds included, is a
// neutral 404 so the domain never shows or links to the main site.
const PORTAL_HOSTNAME = (process.env.NEXT_PUBLIC_PARTNER_PORTAL_HOST || "").trim().toLowerCase().split(":")[0];
const onPortal = PORTAL_HOSTNAME ? [{ type: "host", value: PORTAL_HOSTNAME.replace(/\./g, "\\.") }] : null;

/** @type {import('next').NextConfig} */
const nextConfig = {
  experimental: {
    outputFileTracingIncludes: { "/md/\\[\\.\\.\\.path\\]": ["./content/blog/*.md"] },
  },
  async rewrites() {
    return {
      beforeFiles: [
        ...(onPortal ? [
          { source: "/robots.txt", has: onPortal, destination: "/portal/robots" },
          {
            source: "/:path((?!invite/|filings/[^/]+/(?:edit|sign)$|api/|_next/|__nextjs|portal/).*)",
            has: onPortal,
            destination: "/portal/not-found",
          },
        ] : []),
        { source: "/md/:path*", destination: "/md/not-found" },
      ],
      afterFiles: [
        { source: "/:path*.md", destination: "/md/:path*" },
      ],
    };
  },
  async redirects() {
    return [
      // Let the Markdown handler return 404 for localized paths.
      ...buildI18nRedirects().map(({ source, ...redirect }) => ({
        ...redirect,
        source: source.replace("/:path*", "/:path((?!.*\\.md/?$)[^/]+)*"),
      })),
      // 2026-11-03: November blog slugs shortened to the 75-char URL limit (blog-slug-length.test.ts).
      { source: "/blog/form-1120x-foreign-owned-llc-amended-return", destination: "/blog/form-1120x-foreign-owned-llc", permanent: true },
      { source: "/blog/delaware-llc-annual-tax-2027-foreign-owner", destination: "/blog/delaware-llc-annual-tax-2027", permanent: true },
      { source: "/blog/foreign-owned-llc-1099-nec-deadline-january-2027", destination: "/blog/1099-nec-deadline-2027-foreign-llc", permanent: true },
      { source: "/blog/foreign-owned-llc-year-end-checklist-december-2026", destination: "/blog/foreign-llc-year-end-checklist-2026", permanent: true },
      { source: "/blog/form-5472-extension-vs-late-filing-which-is-cheaper", destination: "/blog/form-5472-extension-vs-late-filing", permanent: true },
      { source: "/blog/how-to-fill-out-w-8ben-e-foreign-owned-llc", destination: "/blog/w-8ben-e-for-foreign-owned-llc", permanent: true },
      // Service-page slugs renamed on 2026-10-01 so the URL holds the keyword
      // in typed word order (Moz "keyword in URL" factor).
      {
        source: "/services/dormant-llc-form-5472-filing",
        destination: "/services/form-5472-filing-for-dormant-llc",
        permanent: true,
      },
      {
        source: "/services/final-form-5472-dissolved-llc",
        destination: "/services/final-form-5472-for-dissolved-llc",
        permanent: true,
      },
      {
        source: "/form-5472-50-off",
        destination: "/form-5472-filing",
        permanent: true,
      },
      // Tag-slug aliases — keep in sync with TAG_SLUG_ALIASES in
      // src/lib/blog-tags.ts (the variant slug no longer renders its own page).
      {
        source: "/blog/topics/nonresident",
        destination: "/blog/topics/non-resident",
        permanent: true,
      },
      {
        source: "/blog/topics/digital-nomads",
        destination: "/blog/topics/digital-nomad",
        permanent: true,
      },
    ];
  },
  async headers() {
    return [
      {
        // Every path EXCEPT /embed/*. Next.js merges matching header entries
        // and a same-key later entry does not reliably replace
        // X-Frame-Options, so the framing-locked rule must not match /embed at all.
        source: "/((?!embed(?:/|$)).*)",
        headers: [
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
          { key: "X-Content-Type-Options", value: "nosniff" },
          // SAMEORIGIN, not DENY: /admin/filings/[id]/place-signature previews the
          // signed PDF in a same-origin <iframe>; DENY made Chrome show
          // "www.form5472prep.com refused to connect" inside it. Third-party framing
          // stays blocked by both headers.
          { key: "X-Frame-Options", value: "SAMEORIGIN" },
          { key: "Content-Security-Policy", value: "frame-ancestors 'self'" },
        ],
      },
      {
        // The embeddable free tools (src/app/embed) exist to be iframed by
        // third-party sites. No X-Frame-Options here (it has no "allow any
        // origin" value); CSP frame-ancestors * governs. Nothing else is framable.
        source: "/embed/:path*",
        headers: [
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "Content-Security-Policy", value: "frame-ancestors *" },
        ],
      },
      {
        // RSC (Flight) payloads share each page's URL but carry no HTML
        // <link rel=canonical>; Google folded them into duplicate clusters with
        // other Next.js sites and picked those as canonical for 11 pages (Search
        // Console 2026-10-26). Vercel serves them as prerendered .rsc files that
        // never reach middleware, so the header lives here. Only `RSC: 1`
        // requests match; normal HTML responses are untouched.
        source: "/:path*",
        has: [{ type: "header", key: "rsc", value: "1" }],
        headers: [{ key: "X-Robots-Tag", value: "noindex" }],
      },
      ...(onPortal
        ? [{ source: "/:path*", has: onPortal, headers: [{ key: "X-Robots-Tag", value: "noindex, nofollow" }] }]
        : []),
    ];
  },
};

export default withNextIntl(nextConfig);
