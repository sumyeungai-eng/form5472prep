import { apiExtension, extensionApi, ownExtension } from "@/lib/partner/extensions";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const GET = extensionApi("GET /extensions/:id", async (ctx) => apiExtension(await ownExtension(ctx)));
