import { domainProof } from "@/lib/partner/branding";

export const dynamic = "force-dynamic";

// "Check connection" on /partner/branding reads this through the partner's own
// address (see portalDomainConnected).
export function GET(req: Request) {
  return new Response(domainProof(req.headers.get("host") ?? ""), {
    headers: { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store", "x-robots-tag": "noindex" },
  });
}
