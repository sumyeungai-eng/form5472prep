import { GET as faxReceipt } from "@/app/api/filings/[id]/fax-receipt/route";
import { GET as faxedPdf } from "@/app/api/filings/[id]/faxed-pdf/route";
import { ApiProblem, apiStatus, callRoute, ownFiling, partnerApi } from "@/lib/partner/api";
import { testPdf } from "@/lib/partner/testMode";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const GET = partnerApi("GET /filings/:id/documents/:document", async (ctx) => {
  const { document } = ctx.params;
  if (document !== "faxed-pdf" && document !== "fax-receipt") throw new ApiProblem(404, "No such document.");
  const filing = await ownFiling(ctx);
  if (ctx.test) {
    if (apiStatus(filing) !== "confirmed") throw new ApiProblem(404, "This document is not available yet.");
    return testPdf();
  }
  return callRoute(ctx, filing.id, "GET", document === "faxed-pdf" ? faxedPdf : faxReceipt);
});
