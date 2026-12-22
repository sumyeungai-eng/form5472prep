import { prisma } from "@/lib/prisma";
import { get } from "@/lib/storage";
import { LOGO_TYPES } from "@/lib/partner/branding";

export const runtime = "nodejs";

// Public: a partner's logo, shown on their clients' pages.
export async function GET(_req: Request, { params }: { params: { partnerId: string } }) {
  const partner = await prisma.partner.findUnique({ where: { id: params.partnerId }, select: { logoKey: true } });
  const type = LOGO_TYPES[partner?.logoKey?.split(".").pop() as keyof typeof LOGO_TYPES];
  if (!partner?.logoKey || !type) return new Response(null, { status: 404 });
  try {
    return new Response(Buffer.from(await get(partner.logoKey)), {
      headers: { "content-type": type, "x-content-type-options": "nosniff", "cache-control": "public, max-age=86400" },
    });
  } catch (err) {
    console.error("[portal/logo] could not read the logo", err);
    return new Response(null, { status: 404 });
  }
}
