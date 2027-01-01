import type { Prisma } from "@prisma/client";

export const PREORDER_WHERE = {
  status: "DRAFT",
  prepaidPaymentRef: { not: null },
  stripePaymentId: null,
} satisfies Prisma.FilingWhereInput;

export function isPreorderRow(f: {
  status: string;
  prepaidPaymentRef: string | null;
  stripePaymentId: string | null;
}): boolean {
  return f.status === "DRAFT" && f.prepaidPaymentRef !== null && f.stripePaymentId === null;
}

export const SECTION_WHERE = {
  preorders: PREORDER_WHERE,
  // A paid order that staff set back to DRAFT keeps its Stripe id: it is not "never paid".
  drafts: { status: "DRAFT", prepaidPaymentRef: null, stripePaymentId: null },
} satisfies Record<string, Prisma.FilingWhereInput>;

export type FilingSection = keyof typeof SECTION_WHERE | null;

export function filingSection(params: {
  preorder?: string;
  status?: string;
  paid?: string;
  hidden?: string;
  queue?: string;
}): FilingSection {
  if (params.preorder === "1") return "preorders";
  if (params.paid === "1" || params.hidden === "1" || params.queue === "1") return null;
  return params.status?.toUpperCase() === "DRAFT" ? "drafts" : null;
}
