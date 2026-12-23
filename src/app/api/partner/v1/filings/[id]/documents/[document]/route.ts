import { GET as faxReceipt } from "@/app/api/filings/[id]/fax-receipt/route";
import { GET as faxedPdf } from "@/app/api/filings/[id]/faxed-pdf/route";
import { ApiProblem, callRoute, ownFiling, partnerApi } from "@/lib/partner/api";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const GET = partnerApi("GET /filings/:id/documents/:document", async (ctx) => {
  const { document } = ctx.params;
  if (document !== "faxed-pdf" && document !== "fax-receipt") throw new ApiProblem(404, "No such document.");
  const { id } = await ownFiling(ctx);
  return callRoute(ctx, id, "GET", document === "faxed-pdf" ? faxedPdf : faxReceipt);
});
