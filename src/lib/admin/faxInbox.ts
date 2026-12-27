import type { Prisma } from "@prisma/client";
import { formatFaxNumber, linkData, type FaxLinkTarget } from "@/lib/inboundFax";
import { prisma } from "@/lib/prisma";
import { pdfIsWebAdminOnly } from "@/lib/admin/v1Filing";

// Shared logic for the received-faxes inbox: the web pages (/admin/faxes),
// the cookie routes (/api/admin/faxes/**) and the bearer v1 API
// (/api/admin/v1/faxes/**) all call these.

export type FaxView = "unread" | "all" | "archived";

export function isFaxView(value: unknown): value is FaxView {
  return value === "unread" || value === "all" || value === "archived";
}

export function faxViewWhere(view: FaxView): Prisma.ReceivedFaxWhereInput {
  return view === "archived"
    ? { archivedAt: { not: null } }
    : view === "unread"
      ? { readAt: null, archivedAt: null }
      : {};
}

// ---- PATCH { action } ------------------------------------------------------

export type FaxActionResult =
  | { ok: true }
  | {
      ok: false;
      status: number;
      error: "not found" | "invalid action" | "note too long" | "record not found" | "web admin only";
    };

export type ApplyFaxActionOptions = {
  // v1 (bearer) only: refuse a `link` action while the fax PDF is currently
  // web-admin-only, so the same session cannot lift the privacy gate by
  // relinking. The cookie web route leaves this off.
  refuseLinkWhenWebOnly?: boolean;
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function parseTarget(value: unknown): FaxLinkTarget | undefined {
  if (value === null) return null;
  if (!isRecord(value)) return undefined;
  if (
    (value.type === "ein" || value.type === "itin" || value.type === "filing") &&
    typeof value.id === "string" &&
    value.id.trim().length > 0
  ) {
    return { type: value.type, id: value.id };
  }
  return undefined;
}

async function targetExists(target: Exclude<FaxLinkTarget, null>): Promise<boolean> {
  if (target.type === "ein") {
    const found = await prisma.einApplication.findUnique({ where: { id: target.id }, select: { id: true } });
    return !!found;
  }
  if (target.type === "itin") {
    const found = await prisma.itinApplication.findUnique({ where: { id: target.id }, select: { id: true } });
    return !!found;
  }
  const found = await prisma.filing.findUnique({ where: { id: target.id }, select: { id: true } });
  return !!found;
}

// read / unread / archive / unarchive / note { note } / link { target }
// (target null = unlink). `readBody` is called only after the fax is found,
// so a missing fax is a 404 even with a malformed body (web route order).
export async function applyFaxAction(
  id: string,
  readBody: () => Promise<unknown>,
  options: ApplyFaxActionOptions = {},
): Promise<FaxActionResult> {
  const fax = await prisma.receivedFax.findUnique({
    where: { id },
    select: {
      id: true,
      filing: { select: { ownerSsnLast4: true } },
      einApplication: { select: { responsiblePartyTin: true } },
    },
  });
  if (!fax) return { ok: false, status: 404, error: "not found" };

  let body: unknown;
  try {
    body = await readBody();
  } catch {
    return { ok: false, status: 400, error: "invalid action" };
  }
  if (!isRecord(body) || typeof body.action !== "string") {
    return { ok: false, status: 400, error: "invalid action" };
  }

  if (body.action === "read") {
    await prisma.receivedFax.update({ where: { id }, data: { readAt: new Date() } });
    return { ok: true };
  }
  if (body.action === "unread") {
    await prisma.receivedFax.update({ where: { id }, data: { readAt: null } });
    return { ok: true };
  }
  if (body.action === "archive") {
    await prisma.receivedFax.update({ where: { id }, data: { archivedAt: new Date() } });
    return { ok: true };
  }
  if (body.action === "unarchive") {
    await prisma.receivedFax.update({ where: { id }, data: { archivedAt: null } });
    return { ok: true };
  }
  if (body.action === "note") {
    if (typeof body.note !== "string") return { ok: false, status: 400, error: "invalid action" };
    const note = body.note.trim();
    if (note.length > 1000) return { ok: false, status: 400, error: "note too long" };
    await prisma.receivedFax.update({ where: { id }, data: { note: note.length > 0 ? note : null } });
    return { ok: true };
  }
  if (body.action === "link") {
    if (options.refuseLinkWhenWebOnly && faxPdfIsWebAdminOnly(fax)) {
      return { ok: false, status: 403, error: "web admin only" };
    }
    const target = parseTarget(body.target);
    if (target === undefined) return { ok: false, status: 400, error: "invalid action" };
    if (target !== null) {
      const found = await targetExists(target);
      if (!found) return { ok: false, status: 404, error: "record not found" };
    }
    await prisma.receivedFax.update({ where: { id }, data: linkData(target) });
    return { ok: true };
  }

  return { ok: false, status: 400, error: "invalid action" };
}

// ---- link-target search ------------------------------------------------------

export type FaxLinkSearchResult = {
  type: "ein" | "itin" | "filing";
  id: string;
  label: string;
  sublabel: string;
};

// [] for a query shorter than 2 or longer than 100 characters.
export async function faxLinkSearch(rawQuery: string | null | undefined): Promise<FaxLinkSearchResult[]> {
  const q = rawQuery?.trim() ?? "";
  if (q.length < 2 || q.length > 100) return [];

  const [ein, itin, filing] = await Promise.all([
    prisma.einApplication.findMany({
      where: {
        OR: [
          { email: { contains: q, mode: "insensitive" } },
          { fullName: { contains: q, mode: "insensitive" } },
          { llcName: { contains: q, mode: "insensitive" } },
          { id: { contains: q, mode: "insensitive" } },
        ],
      },
      orderBy: { createdAt: "desc" },
      take: 5,
      select: { id: true, email: true, fullName: true, llcName: true, status: true },
    }),
    prisma.itinApplication.findMany({
      where: {
        OR: [
          { email: { contains: q, mode: "insensitive" } },
          { fullName: { contains: q, mode: "insensitive" } },
          { id: { contains: q, mode: "insensitive" } },
        ],
      },
      orderBy: { createdAt: "desc" },
      take: 5,
      select: { id: true, email: true, fullName: true, status: true },
    }),
    prisma.filing.findMany({
      where: {
        testStatus: null,
        OR: [
          { id: { contains: q, mode: "insensitive" } },
          { user: { email: { contains: q, mode: "insensitive" } } },
          { llcName: { contains: q, mode: "insensitive" } },
        ],
      },
      orderBy: { updatedAt: "desc" },
      take: 5,
      select: { id: true, llcName: true, status: true, user: { select: { email: true } } },
    }),
  ]);

  return [
    ...ein.map((app) => ({
      type: "ein" as const,
      id: app.id,
      label: app.fullName || app.llcName,
      sublabel: `EIN - ${app.email} - ${app.status}`,
    })),
    ...itin.map((app) => ({
      type: "itin" as const,
      id: app.id,
      label: app.fullName,
      sublabel: `ITIN - ${app.email} - ${app.status}`,
    })),
    ...filing.map((row) => ({
      type: "filing" as const,
      id: row.id,
      label: row.llcName || "(untitled filing)",
      sublabel: `Form 5472 - ${row.user?.email ?? "no account"} - ${row.status}`,
    })),
  ];
}

// ---- current link (detail page + v1) -----------------------------------------

export const FAX_LINK_INCLUDE = {
  filing: { select: { id: true, llcName: true, status: true, ownerSsnLast4: true, user: { select: { email: true } } } },
  einApplication: { select: { id: true, fullName: true, llcName: true, email: true, status: true, responsiblePartyTin: true } },
  itinApplication: { select: { id: true, fullName: true, email: true, status: true } },
} satisfies Prisma.ReceivedFaxInclude;

export type CurrentFaxLinkValue = FaxLinkSearchResult | null;

export function currentFaxLink(fax: {
  filing: { id: string; llcName: string | null; status: string; user: { email: string } | null } | null;
  einApplication: { id: string; fullName: string; llcName: string; email: string; status: string } | null;
  itinApplication: { id: string; fullName: string; email: string; status: string } | null;
}): CurrentFaxLinkValue {
  if (fax.einApplication) {
    return {
      type: "ein",
      id: fax.einApplication.id,
      label: fax.einApplication.fullName || fax.einApplication.llcName,
      sublabel: `EIN - ${fax.einApplication.email} - ${fax.einApplication.status}`,
    };
  }
  if (fax.itinApplication) {
    return {
      type: "itin",
      id: fax.itinApplication.id,
      label: fax.itinApplication.fullName,
      sublabel: `ITIN - ${fax.itinApplication.email} - ${fax.itinApplication.status}`,
    };
  }
  if (fax.filing) {
    return {
      type: "filing",
      id: fax.filing.id,
      label: fax.filing.llcName ?? "(untitled filing)",
      sublabel: `Form 5472 - ${fax.filing.user?.email ?? "no account"} - ${fax.filing.status}`,
    };
  }
  return null;
}

// ---- v1 serialisation ------------------------------------------------------------

type FaxWithLinks = Prisma.ReceivedFaxGetPayload<{ include: typeof FAX_LINK_INCLUDE }>;

// A received fax linked to a filing whose owner has an SSN on file, or to an
// EIN application with a responsible-party TIN on file, is opened on the admin
// website only (same predicate as the v1 filing PDFs): IRS correspondence
// about that person may print the number. ITIN-linked and unlinked faxes are
// available in the app.
export function faxPdfIsWebAdminOnly(fax: {
  filing: { ownerSsnLast4: string | null } | null;
  einApplication?: { responsiblePartyTin: string | null } | null;
}): boolean {
  if (fax.filing && pdfIsWebAdminOnly(fax.filing)) return true;
  return !!fax.einApplication?.responsiblePartyTin?.trim();
}

export function v1FaxRow(fax: FaxWithLinks) {
  return {
    id: fax.id,
    receivedAt: fax.receivedAt.toISOString(),
    fromNumber: fax.fromNumber ?? null,
    fromDisplay: formatFaxNumber(fax.fromNumber ?? null),
    toNumber: fax.toNumber ?? null,
    pageCount: fax.pageCount ?? null,
    unread: !fax.readAt,
    archived: !!fax.archivedAt,
    readAt: fax.readAt?.toISOString() ?? null,
    archivedAt: fax.archivedAt?.toISOString() ?? null,
    note: fax.note ?? null,
    hasPdf: !!fax.pdfKey,
    downloadFailed: !!fax.downloadError && !fax.pdfKey,
    pdfAccess: !fax.pdfKey ? ("none" as const) : faxPdfIsWebAdminOnly(fax) ? ("web_only" as const) : ("app" as const),
    link: currentFaxLink(fax),
  };
}

export function v1FaxDetail(fax: FaxWithLinks) {
  return {
    ...v1FaxRow(fax),
    telnyxFaxId: fax.telnyxFaxId,
    downloadError: fax.downloadError ?? null,
    pdfBytes: fax.pdfBytes ?? null,
    createdAt: fax.createdAt.toISOString(),
  };
}
