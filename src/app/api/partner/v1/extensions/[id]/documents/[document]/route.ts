import { extensionFaxedKey } from "@/lib/fax/extension";
import { ApiProblem } from "@/lib/partner/api";
import { extensionApi, ownExtension } from "@/lib/partner/extensions";
import { getPdf } from "@/lib/storage";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const GET = extensionApi("GET /extensions/:id/documents/:document", async (ctx) => {
  const { document } = ctx.params;
  if (document !== "form-7004" && document !== "fax-receipt") throw new ApiProblem(404, "No such document.");
  const app = await ownExtension(ctx);
  const key = document === "form-7004" ? extensionFaxedKey(app.id) : app.faxConfirmationKey;
  if (!app.faxDeliveredAt || !key) throw new ApiProblem(404, "This document is not available yet.");
  return new Response(Buffer.from(await getPdf(key)), {
    headers: {
      "Content-Type": "application/pdf",
      "Content-Disposition": `attachment; filename="${document}-${app.taxYear ?? "order"}.pdf"`,
      "Cache-Control": "private, no-store",
    },
  });
});
