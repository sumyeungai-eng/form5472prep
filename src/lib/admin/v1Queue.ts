import type { FilingStatus } from "@prisma/client";
import { refaxDecision } from "@/lib/admin/filingActions";
import { dueAt, dueLabel, isNotReleased, showsDueChip, TURN_LABELS, turnOf, type Turn } from "@/lib/admin/reviewQueue";

// Review queue rows for GET /api/admin/v1/filings?queue=1. Kept out of the
// route file, which may only export handlers.
export type V1QueueFields = {
  queueGroup: { key: Turn; label: string; hint: string };
  dueAt: string | null;
  dueLabel: string;
  overdue: boolean;
  showDue: boolean;
  notReleased: boolean;
  expressChip: boolean;
};

// The same turn, due clock and chips the web list (src/app/admin/filings/page.tsx)
// computes for each row.
export function v1QueueFields(
  f: {
    status: FilingStatus;
    tier: string;
    paidAt: Date | null;
    reviewApprovedAt: Date | null;
    signedAt: Date | null;
    signedPdfKey: string | null;
    faxJobId: string | null;
    faxStatus: string | null;
    updatedAt: Date;
  },
  now: Date,
): V1QueueFields {
  const turn = turnOf(f, refaxDecision(f, now).kind === "allowed");
  const due = dueAt(f);
  const label = dueLabel(due, now);
  return {
    queueGroup: { key: turn, label: TURN_LABELS[turn].title, hint: TURN_LABELS[turn].hint },
    dueAt: due ? due.toISOString() : null,
    dueLabel: label.text,
    overdue: label.overdue,
    showDue: showsDueChip(f),
    notReleased: isNotReleased(f),
    expressChip: f.tier === "express" && f.status !== "DRAFT" && !f.reviewApprovedAt,
  };
}
