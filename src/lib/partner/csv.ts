import type { Prisma } from "@prisma/client";
import { apiFiling, findApiFilings } from "./api";

const COLUMNS = [
  "id", "status", "llcName", "llcEin", "clientEmail", "ownerName", "taxYears", "tier", "priceUsd",
  "paidAt", "signedAt", "faxedAt", "createdAt", "updatedAt", "dashboardUrl",
] as const;

function cell(value: unknown): string {
  let text = value instanceof Date ? value.toISOString() : Array.isArray(value) ? value.join(" ") : String(value ?? "");
  // A spreadsheet would run these as a formula, and clients type some of this text.
  if (/^[=+\-@\t\r\n\uFF1D\uFF0B\uFF0D\uFF20]/.test(text)) text = `'${text}`;
  return /^'|[",\r\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
}

/** A partner's filings, newest first, for a spreadsheet. Never the SSN, not even its last 4 digits. */
export async function filingsCsv(where: Prisma.FilingWhereInput): Promise<Response> {
  const filings = await findApiFilings({ where, orderBy: { createdAt: "desc" } });
  const rows = filings.map((f) => {
    const filing = apiFiling(f);
    const row = { ...filing, priceUsd: (filing.priceCents / 100).toFixed(2) };
    return COLUMNS.map((column) => cell(row[column])).join(",");
  });
  // The mark at the start makes Excel read accents correctly.
  return new Response("\uFEFF" + [COLUMNS.join(","), ...rows].join("\r\n") + "\r\n", {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="filings-${new Date().toISOString().slice(0, 10)}.csv"`,
      "Cache-Control": "private, no-store",
    },
  });
}
