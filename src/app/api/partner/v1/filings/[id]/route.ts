import { PATCH as saveDraft } from "@/app/api/filings/[id]/route";
import { apiFiling, callRoute, clientEmailFrom, ownFiling, partnerApi, readDraftFields } from "@/lib/partner/api";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const GET = partnerApi("GET /filings/:id", async (ctx) => apiFiling(await ownFiling(ctx)));

export const PATCH = partnerApi("PATCH /filings/:id", async (ctx) => {
  const { id } = await ownFiling(ctx);
  const { clientEmail, fields } = await readDraftFields(ctx.req);
  const email = clientEmail === undefined ? {} : { email: clientEmailFrom(clientEmail, ctx.partner) };
  const { warnings } = await (await callRoute(ctx, id, "PATCH", saveDraft, { ...fields, ...email })).json();
  return { ...apiFiling(await ownFiling(ctx)), warnings };
});
