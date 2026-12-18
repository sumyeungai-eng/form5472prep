import { randomBytes } from "node:crypto";
import { sendAdminTelegram } from "@/lib/telegram";
import { notifyOnce } from "@/lib/opsWindow";

const EMAIL_IN_MESSAGE = new RegExp(
  "[\\p{L}\\p{N}.!#$%&'*+/=?^_`{|}~-]+@[\\p{L}\\p{N}.-]*[\\p{L}\\p{N}]",
  "gu",
);

export function newOpsReference(): string {
  return randomBytes(4).toString("hex");
}

export function logOpsIssue(name: string, fields: Record<string, unknown>): void {
  console.warn(`[ops] ${name} ${JSON.stringify(fields)}`);
}

export function opsErrorClass(error: unknown): string {
  return error instanceof Error ? error.constructor.name || "Error" : typeof error;
}

export function redactOpsMessage(value: string): string {
  // Decode escaped email addresses even when another part of the message has a malformed escape.
  const decoded = value.replace(/(?:%[0-9a-f]{2})+/gi, (part) => {
    try { return decodeURIComponent(part); } catch { return part; }
  });
  return decoded
    .replace(EMAIL_IN_MESSAGE, "[email]")
    .replace(/https?:\/\/[^\s]+/gi, "[url]")
    .replace(/\b(?:\d{2}-\d{7}|\d{3}-\d{2}-\d{4}|\d{9})\b/g, "[tax-id]")
    .replace(/\s+/g, " ")
    .slice(0, 200);
}

export function isOpsIdentifier(value: string): boolean {
  return /^[A-Za-z0-9_-]{1,128}$/.test(value);
}

export function numericErrorDigest(digest: unknown): string | undefined {
  return typeof digest === "string" && /^\d{1,20}$/.test(digest) ? digest : undefined;
}

type ClientRouteFamily = "filings" | "admin" | "partner" | "dashboard" | "applications" | "file" | "portal" | "start" | "sign-in" | "pay" | "invite" | "other";

export function clientRouteFamily(path: string): ClientRouteFamily {
  const segment = path.split(/[/?#]/, 2)[1];
  switch (segment) {
    case "start":
    case "sign-in":
    case "pay":
    case "invite":
    case "filings":
    case "admin":
    case "partner":
    case "dashboard":
    case "applications":
    case "file":
    case "portal":
      return segment;
    default:
      return "other";
  }
}

export async function alertClientErrorBurst(reference: string, count: number, families: ClientRouteFamily[]) {
  return sendAdminTelegram([
    "Browser errors — Form5472 Prep",
    `Reports: ${count >= 100 ? "100+" : count}`,
    `Route families: ${families.join(", ")}`,
    `Ref: ${reference}`,
    "Check server logs for details.",
  ]);
}

export async function alertServerError({ path, digest, message, identifiers }: {
  path: string;
  digest?: string;
  message?: string;
  identifiers?: { itemId?: string; filingId?: string };
}): Promise<void> {
  try {
    const pathname = new URL(path, "https://internal.invalid").pathname;
    const key = digest ? `digest:${digest}` : `path:${pathname}:${redactOpsMessage(message ?? "").slice(0, 80)}`;
    const reference = newOpsReference();
    const event = digest === "plaid-item-remove-failed" || digest === "plaid-connection-persist-failed"
      ? digest : "application-error";
    const safeIdentifiers: Record<string, string> = {};
    for (const label of ["filingId", "itemId"] as const) {
      const id = identifiers?.[label];
      if (id && isOpsIdentifier(id)) safeIdentifiers[label] = id;
    }
    const lines = [
      "Application error — Form5472 Prep",
      `Event: ${event}`,
      `Ref: ${reference}`,
      "Check server logs for details.",
    ];
    for (const [label, id] of Object.entries(safeIdentifiers)) lines.push(`${label}: ${id}`);
    const alert = await notifyOnce(JSON.stringify(["server", key, safeIdentifiers]), 1, () => sendAdminTelegram(lines));
    logOpsIssue("server-error", { reference, event, digest: numericErrorDigest(digest), identifiers: safeIdentifiers,
      deduped: alert === "deduped", ...(alert === "delivery-failed" ? { alert } : {}) });
  } catch {
    // Monitoring must never turn an application error into another failure.
  }
}
