// Helpers for the v1 (iOS) filing API. Kept out of route files, which may
// only export handlers.

// A package for an owner with an SSN on file prints the full number on lines
// 4b(1)/8b(1), so the v1 PDF route refuses it (403 web_admin_only) and the
// detail route reports pdfAccess "web_only". One predicate for both.
export function pdfIsWebAdminOnly(filing: { ownerSsnLast4: string | null | undefined }): boolean {
  return !!filing.ownerSsnLast4;
}

export type V1PreflightIssue = { code: string; severity: "failure" | "warning"; message: string };
export type V1Preflight = {
  status: string | null;
  checkedAt: string | null;
  overriddenAt: string | null;
  overrideReason: string | null;
  failures: V1PreflightIssue[];
};

// Stored issues are { id, message } (src/lib/pdf/preflight.ts). Anything else
// — missing, not an array, malformed items — is skipped, never thrown.
function parseIssues(raw: unknown, severity: V1PreflightIssue["severity"]): V1PreflightIssue[] {
  let value = raw;
  if (typeof value === "string") {
    try {
      value = JSON.parse(value);
    } catch {
      return [];
    }
  }
  if (!Array.isArray(value)) return [];
  const out: V1PreflightIssue[] = [];
  for (const item of value) {
    if (!item || typeof item !== "object") continue;
    const record = item as Record<string, unknown>;
    const message = typeof record.message === "string" ? record.message : null;
    if (message === null) continue;
    const code =
      typeof record.id === "string" && record.id
        ? record.id
        : typeof record.code === "string" && record.code
          ? record.code
          : "unknown";
    out.push({ code, severity, message });
  }
  return out;
}

function isoOrNull(value: unknown): string | null {
  return value instanceof Date && !Number.isNaN(value.getTime()) ? value.toISOString() : null;
}

// Built ONLY from the persisted preflight* columns; pre-flight is never run
// here. null when the filing has never been checked.
export function persistedPreflight(filing: {
  preflightStatus: string | null;
  preflightFailures: unknown;
  preflightWarnings: unknown;
  preflightCheckedAt: Date | null;
  preflightOverrideAt: Date | null;
  preflightOverrideReason: string | null;
}): V1Preflight | null {
  try {
    if (!filing.preflightStatus && !filing.preflightCheckedAt) return null;
    return {
      status: typeof filing.preflightStatus === "string" ? filing.preflightStatus : null,
      checkedAt: isoOrNull(filing.preflightCheckedAt),
      overriddenAt: isoOrNull(filing.preflightOverrideAt),
      overrideReason: typeof filing.preflightOverrideReason === "string" ? filing.preflightOverrideReason : null,
      failures: [
        ...parseIssues(filing.preflightFailures, "failure"),
        ...parseIssues(filing.preflightWarnings, "warning"),
      ],
    };
  } catch {
    return null;
  }
}
