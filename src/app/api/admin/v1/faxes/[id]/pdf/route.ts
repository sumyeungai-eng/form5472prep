import { fail, withAdminAuth } from "@/lib/admin/api";
import { faxPdfIsWebAdminOnly } from "@/lib/admin/faxInbox";
import { prisma } from "@/lib/prisma";
import { get } from "@/lib/storage";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const GET = withAdminAuth(async (_req, { params }) => {
  const fax = await prisma.receivedFax.findUnique({
    where: { id: params.id },
    select: {
      id: true,
      pdfKey: true,
      filing: { select: { ownerSsnLast4: true } },
      einApplication: { select: { responsiblePartyTin: true } },
    },
  });
  if (!fax) return fail(404, "not_found", "Fax not found");
  // Same rule as /api/admin/v1/filings/[id]/pdf: anything tied to an owner
  // with an SSN or EIN responsible-party TIN on file is opened on the admin website only.
  if (faxPdfIsWebAdminOnly(fax)) {
    return fail(
      403,
      "web_admin_only",
      "This fax is linked to a record with a taxpayer number on file. Open it on the admin website.",
    );
  }
  if (!fax.pdfKey) return fail(404, "pdf_not_found", "No PDF on file for this fax");

  const bytes = await get(fax.pdfKey);
  return new Response(Buffer.from(bytes), {
    headers: {
      "Content-Type": "application/pdf",
      "Content-Disposition": `inline; filename="fax-${fax.id}.pdf"`,
      "Cache-Control": "no-store",
    },
  });
});
