import { z } from "zod";
import { fail, withAdminAuth } from "@/lib/admin/api";
import { prisma } from "@/lib/prisma";
import { getPdf } from "@/lib/storage";
import { pdfIsWebAdminOnly } from "@/lib/admin/v1Filing";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// receipt = the IRS fax transmission receipt (faxConfirmationKey). It prints
// return data (LLC, EIN, owner name), so the SSN rule below applies to it too.
const kindSchema = z.enum(["generated", "signed", "faxed", "receipt"]).default("generated");

export const GET = withAdminAuth(async (req, { params }) => {
  const url = new URL(req.url);
  const parsed = kindSchema.safeParse(url.searchParams.get("kind") ?? undefined);
  if (!parsed.success) {
    return fail(
      400,
      "invalid_request",
      "kind must be generated, signed, faxed, or receipt",
    );
  }

  const filing = await prisma.filing.findUnique({
    where: { id: params.id },
    select: {
      generatedPdfKey: true,
      signedPdfKey: true,
      faxedPdfKey: true,
      faxConfirmationKey: true,
      ownerSsnLast4: true,
    },
  });
  if (!filing) {
    return fail(404, "not_found", "Filing not found");
  }
  // A package for an owner with an SSN on file prints the full number on
  // lines 4b(1)/8b(1). The v1 (iOS) API only ever sees the SSN masked (SSN
  // capture spec S3), so such PDFs are opened on the admin website instead.
  if (pdfIsWebAdminOnly(filing)) {
    return fail(
      403,
      "web_admin_only",
      "This package shows the owner's SSN. Open it on the admin website.",
    );
  }

  const kind = parsed.data;
  const key = kind === "generated"
    ? filing.generatedPdfKey
    : kind === "signed"
      ? filing.signedPdfKey
      : kind === "faxed"
        ? filing.faxedPdfKey
        : filing.faxConfirmationKey;
  if (!key) {
    return fail(
      404,
      "pdf_not_found",
      `No ${kind} PDF on file for this filing`,
    );
  }

  const bytes = await getPdf(key);
  return new Response(Buffer.from(bytes), {
    headers: {
      "Content-Type": "application/pdf",
      "Content-Disposition": `inline; filename="${params.id}-${kind}.pdf"`,
      "Cache-Control": "no-store",
    },
  });
});
