import { ApiProblem, readObject } from "@/lib/partner/api";
import { payExtension } from "@/lib/partner/card";
import { apiExtension, extensionApi, extensionStatus, ownExtension } from "@/lib/partner/extensions";
import { rateLimit } from "@/lib/rateLimit";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

// Charges the partner's saved card. Repeating it never charges twice.
export const POST = extensionApi("POST /extensions/:id/submit", async (ctx) => {
  const started = performance.now();
  const app = await ownExtension(ctx);
  const { priceCents } = await readObject(ctx.req);
  if (extensionStatus(app) !== "draft") {
    if (!app.stripePaymentId) throw new ApiProblem(409, "This order was cancelled before it was paid. Start a new one.");
    return apiExtension(app);
  }
  if (!(await rateLimit("partner-submit", app.id, 10, 60 * 60)).ok) {
    throw new ApiProblem(429, "Too many tries for this order. Wait an hour, or pay for it on the dashboard.");
  }
  await payExtension(ctx.partner, app, priceCents, started);
  return apiExtension(await ownExtension(ctx));
});
