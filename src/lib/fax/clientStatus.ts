export const FAX_IN_PROGRESS_STATUSES = ["FAXED", "FAILED"] as const;

export function clientFaxStatus(status: string): "in_progress" | "delivered" | null {
  if (status === "CONFIRMED") return "delivered";
  if (FAX_IN_PROGRESS_STATUSES.some((candidate) => candidate === status)) return "in_progress";
  return null;
}

// Preserve the existing filing status values at client boundaries.
export function clientFilingStatus(status: string): string {
  return clientFaxStatus(status) === "in_progress" ? "FAXED" : status;
}
