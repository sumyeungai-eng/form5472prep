import { PATCH as saveDraft } from "@/app/api/filings/[id]/route";
import { apiFiling, ApiProblem, apiStatus, callRoute, clientEmailFrom, ownFiling, partnerApi, readDraftFields } from "@/lib/partner/api";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const GET = partnerApi("GET /filings/:id", async (ctx) => apiFiling(await ownFiling(ctx)));

export const PATCH = partnerApi("PATCH /filings/:id", async (ctx) => {
  const filing = await ownFiling(ctx);
  const { id } = filing;
  // Underneath, a test filing is always a draft.
  if (ctx.test && apiStatus(filing) !== "draft") throw new ApiProblem(409, "Filing is locked");
  const { clientEmail, fields } = await readDraftFields(ctx.req);
  const email = clientEmail === undefined ? {} : { email: clientEmailFrom(clientEmail, ctx) };
  const { warnings } = await (await callRoute(ctx, id, "PATCH", saveDraft, { ...fields, ...email })).json();
  return { ...apiFiling(await ownFiling(ctx)), warnings };
});
