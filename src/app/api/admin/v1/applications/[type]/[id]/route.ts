import { EinStatus, ItinStatus } from "@prisma/client";
import { z } from "zod";
import { fail, ok, withAdminAuth } from "@/lib/admin/api";
import { isExtensionStatus } from "@/lib/form7004";
import { prisma } from "@/lib/prisma";
import {
  einRow,
  einRowSelect,
  extensionRow,
  extensionRowSelect,
  itinRow,
  itinRowSelect,
} from "../../rows";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const typeSchema = z.enum(["ein", "itin", "extension"]);
const bodySchema = z.object({
  status: z.string().optional(),
  adminNotes: z.string().optional(),
  ein: z.string().optional(),
  itin: z.string().optional(),
}).strict();

function isNotFoundError(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    error.code === "P2025"
  );
}

export const PATCH = withAdminAuth(async (req, { principal, params }) => {
  if (principal.adminId === null) {
    return fail(
      403,
      "identity_required",
      "This action requires a personal admin account. Sign in with a magic link.",
    );
  }

  const parsedType = typeSchema.safeParse(params.type);
  if (!parsedType.success) {
    return fail(400, "invalid_type", "Application type must be ein, itin or extension");
  }

  const body = await req.json().catch(() => null);
  const parsedBody = bodySchema.safeParse(body);
  if (!parsedBody.success) {
    return fail(400, "invalid_request", "The application update request is invalid");
  }

  if (parsedType.data === "ein") {
    if ("itin" in parsedBody.data) {
      return fail(400, "invalid_request", "itin is not valid for an EIN application");
    }
    const parsedStatus = parsedBody.data.status === undefined
      ? null
      : z.enum(EinStatus).safeParse(parsedBody.data.status);
    if (parsedStatus && !parsedStatus.success) {
      return fail(400, "invalid_status", "Invalid EIN application status");
    }

    try {
      const application = await prisma.einApplication.update({
        where: { id: params.id },
        data: {
          ...(parsedStatus?.success ? { status: parsedStatus.data } : {}),
          ...(parsedBody.data.adminNotes !== undefined
            ? { adminNotes: parsedBody.data.adminNotes || null }
            : {}),
          ...(parsedBody.data.ein !== undefined
            ? { ein: parsedBody.data.ein || null }
            : {}),
        },
        select: einRowSelect,
      });
      // Full list-row shape (a superset of the old {id,status,adminNotes,ein}).
      return ok(einRow(application));
    } catch (error) {
      if (isNotFoundError(error)) {
        return fail(404, "not_found", "EIN application not found");
      }
      throw error;
    }
  }

  if (parsedType.data === "extension") {
    // Form 7004 orders: status + adminNotes only. Printed fields (ein, names,
    // address, tax year) are edited on the web, which guards an in-flight fax
    // and clears the generated form; this route never touches them.
    if ("ein" in parsedBody.data || "itin" in parsedBody.data) {
      return fail(400, "invalid_request", "Only status and adminNotes can be changed on an extension order");
    }
    const nextStatus = parsedBody.data.status;
    if (nextStatus !== undefined && !isExtensionStatus(nextStatus)) {
      return fail(400, "invalid_status", "Invalid extension order status");
    }

    try {
      const application = await prisma.extensionApplication.update({
        where: { id: params.id },
        data: {
          ...(nextStatus !== undefined ? { status: nextStatus } : {}),
          // Same normalisation as the web route (/api/admin/applications/extension/[id]).
          ...(parsedBody.data.adminNotes !== undefined
            ? { adminNotes: parsedBody.data.adminNotes.trim().slice(0, 5000) || null }
            : {}),
        },
        select: extensionRowSelect,
      });
      return ok(extensionRow(application));
    } catch (error) {
      if (isNotFoundError(error)) {
        return fail(404, "not_found", "Extension order not found");
      }
      throw error;
    }
  }

  if ("ein" in parsedBody.data) {
    return fail(400, "invalid_request", "ein is not valid for an ITIN application");
  }
  const parsedStatus = parsedBody.data.status === undefined
    ? null
    : z.enum(ItinStatus).safeParse(parsedBody.data.status);
  if (parsedStatus && !parsedStatus.success) {
    return fail(400, "invalid_status", "Invalid ITIN application status");
  }

  try {
    const application = await prisma.itinApplication.update({
      where: { id: params.id },
      data: {
        ...(parsedStatus?.success ? { status: parsedStatus.data } : {}),
        ...(parsedBody.data.adminNotes !== undefined
          ? { adminNotes: parsedBody.data.adminNotes || null }
          : {}),
        ...(parsedBody.data.itin !== undefined
          ? { itin: parsedBody.data.itin || null }
          : {}),
      },
      select: itinRowSelect,
    });
    // Full list-row shape (a superset of the old {id,status,adminNotes,itin}).
    return ok(itinRow(application));
  } catch (error) {
    if (isNotFoundError(error)) {
      return fail(404, "not_found", "ITIN application not found");
    }
    throw error;
  }
});
