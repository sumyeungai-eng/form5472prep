import { randomUUID } from "node:crypto";
import type { Prisma } from "@prisma/client";
import { copyReturnIdentity } from "@/lib/admin/linkedReturn";
import { logFilingChange } from "@/lib/admin/mutations";
import { maskSsn } from "@/lib/crypto/ssn";
import { OWNER_SSN_CHANGE_FIELD } from "@/lib/ownerSsn";
import { firstPreorderYear, preorderLogMarker } from "@/lib/preorder";
import { prisma } from "@/lib/prisma";
import { checkoutEmailSchema } from "@/lib/schemas";
import { ownsLease, TaskError, type LeasedTask } from "@/lib/outbox/lease";
import { paymentAlert } from "@/lib/outbox/tasks";
import { PAID_FILING_STATUSES } from "@/lib/admin/traffic";

export type ExtraPaymentPayload = {
  paymentRef: string;
  sessionId: string;
  customerEmail: string | null;
  llcName: string;
  taxYear: number;
  amountCents: number;
  livemode: boolean;
};

export type PrefillOutcome =
  | { outcome: "created" | "exists"; filingId: string }
  | { outcome: "no_account" | "no_llc_match" | "multiple_llcs" | "partner_order" | "no_email" | "year_already_filed" };

export function normalizeLlcName(name: string | null): string {
  return (name ?? "").toLowerCase().replace(/&/g, " and ")
    .replace(new RegExp("[^\\p{L}\\p{N}\\s]", "gu"), "").replace(/\s+/g, " ").trim()
    .replace(/(?:^| )(?:llc|l l c|limited liability company)$/, "").trim();
}

export const INHERITED_SSN_OWNER_FIELDS = ["ownerName", "ownerItin", "ownerFtin"] as const;

export function hasInheritedSsn(filing: {
  prepaidSourceFilingId: string | null;
  ownerSsnCiphertext: string | null;
  prepaidAt: Date | null;
  ownerSsnSubmittedAt: Date | null;
  ownerSsnConfirmedAt: Date | null;
}): boolean {
  return filing.prepaidSourceFilingId != null && filing.ownerSsnCiphertext != null &&
    filing.ownerSsnConfirmedAt == null &&
    (filing.prepaidAt == null || filing.ownerSsnSubmittedAt == null || filing.ownerSsnSubmittedAt <= filing.prepaidAt);
}

export const CLEARED_INHERITED_SSN = {
  ownerSsnCiphertext: null, ownerSsnLast4: null,
  ownerSsnSubmittedAt: null, ownerSsnSubmittedBy: null,
};

export const NO_PACKAGE_ARTIFACTS = {
  generatedPdfKey: null, reviewApprovedPdfKey: null, signedPdfKey: null, faxedPdfKey: null,
};

export async function logInheritedSsnClear(
  tx: Prisma.TransactionClient, filingId: string, source: "admin" | "customer", adminId: string | null, reason: string,
) {
  await logFilingChange({
    tx, filingId, adminId, source, field: OWNER_SSN_CHANGE_FIELD,
    before: { ssn: "•••-••-••••" }, after: { ssn: null }, reason,
  });
}

// Call while holding the filing row lock, before applying the owner edit.
export async function clearInheritedSsnOnOwnerChange(
  tx: Prisma.TransactionClient,
  filingId: string,
  updates: Record<string, unknown>,
  source: "admin" | "customer",
  adminId: string | null = null,
): Promise<"unchanged" | "blocked" | "cleared"> {
  const current = await tx.filing.findUnique({
    where: { id: filingId },
    select: {
      prepaidSourceFilingId: true, prepaidAt: true, ownerSsnSubmittedAt: true, ownerSsnConfirmedAt: true,
      ownerName: true, ownerItin: true, ownerFtin: true, ownerSsnCiphertext: true,
      status: true, generatedPdfKey: true, reviewApprovedPdfKey: true, signedPdfKey: true, faxedPdfKey: true,
    },
  });
  if (!current || !hasInheritedSsn(current)) return "unchanged";
  const normalize = (field: typeof INHERITED_SSN_OWNER_FIELDS[number], value: unknown) => {
    if (typeof value !== "string") return "";
    return field === "ownerName" ? value.normalize("NFKC").trim().replace(/\s+/g, " ").toLowerCase() : value.trim();
  };
  const changed = INHERITED_SSN_OWNER_FIELDS.some((field) =>
    normalize(field, updates[field]) !== "" && normalize(field, updates[field]) !== normalize(field, current[field]),
  );
  if (!changed) return "unchanged";
  const blocked = current.status !== "DRAFT" ||
    current.generatedPdfKey != null || current.reviewApprovedPdfKey != null ||
    current.signedPdfKey != null || current.faxedPdfKey != null;
  if (!blocked) {
    Object.assign(updates, CLEARED_INHERITED_SSN);
    await logInheritedSsnClear(tx, filingId, source, adminId, "Cleared inherited SSN after owner identity changed");
  }
  if (source === "customer") {
    const alert = paymentAlert(`filing:${filingId}`, { filingId }, blocked ? "prepaid_ssn_owner_changed" : "prepaid_ssn_cleared");
    // Each committed blocked owner edit needs its own notification.
    if (blocked) alert.dedupeKey += `:${randomUUID()}`;
    await tx.outboxTask.createMany({
      data: [alert],
      skipDuplicates: true,
    });
  }
  return blocked ? "blocked" : "cleared";
}

export async function prefillDraftFromExtraPayment(payload: ExtraPaymentPayload, task: LeasedTask, now: () => Date): Promise<PrefillOutcome> {
  const where = { prepaidPaymentRef: payload.paymentRef };
  const email = checkoutEmailSchema.safeParse(payload.customerEmail);
  if (!email.success) return { outcome: "no_email" };

  // Two distinct payments for the same LLC/year must not both create a draft
  // based on an empty coverage read. Serialization failures retry via outbox.
  try {
    return await prisma.$transaction(async (tx): Promise<PrefillOutcome> => {
      const checkedAt = now();
      const locked = await tx.outboxTask.updateMany({
        where: ownsLease(task, checkedAt),
        data: { updatedAt: checkedAt },
      });
      if (!locked.count) throw new TaskError("lease_expired");
      const existing = await tx.filing.findUnique({ where, select: { id: true } });
      if (existing) return { outcome: "exists", filingId: existing.id };
      const user = await tx.user.findUnique({ where: { email: email.data.toLowerCase() }, select: { id: true } });
      if (!user) return { outcome: "no_account" };
      const candidates = await tx.filing.findMany({
        where: { userId: user.id, status: { notIn: ["DRAFT", "FAILED"] }, supersededAt: null },
        orderBy: [{ paidAt: { sort: "desc", nulls: "last" } }, { createdAt: "desc" }, { id: "desc" }],
      });
      const name = normalizeLlcName(payload.llcName);
      const matches = candidates.filter((filing) => name && normalizeLlcName(filing.llcName) === name);
      const groupKey = (filing: { llcEin: string | null; llcName: string | null }) => {
        const ein = (filing.llcEin ?? "").replace(/\D/g, "");
        return ein ? `ein:${ein}` : `name:${normalizeLlcName(filing.llcName)}`;
      };
      const groups = new Set(matches.map(groupKey));
      if (!groups.size) return { outcome: "no_llc_match" };
      if (groups.size > 1) return { outcome: "multiple_llcs" };
      const source = matches[0];
      // Check the whole matched entity, including prior names with the same EIN.
      const paidForYear = await tx.filing.findMany({
        where: {
          userId: user.id,
          OR: [
            {
              supersededAt: null, taxYears: { has: payload.taxYear },
              OR: [{ status: { in: [...PAID_FILING_STATUSES] } }, { stripePaymentId: { not: null } }, { paidAt: { not: null } }],
            },
            { status: "DRAFT", stripePaymentId: null, prepaidPaymentRef: { not: null }, prepaidTaxYear: payload.taxYear },
          ],
        },
        select: { id: true, status: true, stripePaymentId: true, llcName: true, llcEin: true, prepaidPaymentRef: true, prepaidSourceFilingId: true },
      });
      const samePayment = paidForYear.find((filing) => filing.prepaidPaymentRef === payload.paymentRef);
      if (samePayment) return { outcome: "exists", filingId: samePayment.id };
      const matchedSourceIds = new Set(candidates.filter((filing) => groupKey(filing) === groupKey(source)).map((filing) => filing.id));
      if (paidForYear.some((filing) => groupKey(filing) === groupKey(source) ||
          (filing.status === "DRAFT" && filing.stripePaymentId === null && filing.prepaidPaymentRef !== null &&
            filing.prepaidSourceFilingId && matchedSourceIds.has(filing.prepaidSourceFilingId)))) {
        return { outcome: "year_already_filed" };
      }
      if (source.partnerId) return { outcome: "partner_order" };

      const filing = await tx.filing.create({
        data: {
          ...copyReturnIdentity(source, ["partnerId", "userId"]),
          userId: user.id, status: "DRAFT", tier: "standard", faxService: true,
          taxYears: [payload.taxYear], funnelSource: "extra_payment",
          prepaidPaymentRef: payload.paymentRef, prepaidAmountCents: payload.amountCents,
          prepaidTaxYear: payload.taxYear, prepaidLivemode: payload.livemode, prepaidAt: new Date(),
          prepaidSourceFilingId: source.id,
        },
        select: { id: true },
      });
      const change = {
        filingId: filing.id, adminId: null, source: "system", before: null, tx,
        reason: `Pre-filled from ${source.id} after $99 extra-year payment`,
      };
      await logFilingChange({
        ...change, field: "prepaidPaymentRef",
        // Written for every paid year: the customer can still change the draft to the year that is not open.
        reason: `${change.reason} (${preorderLogMarker(firstPreorderYear(checkedAt))})`,
        after: { paymentRef: payload.paymentRef, copiedFrom: source.id, taxYears: [payload.taxYear] },
      });
      if (source.ownerSsnCiphertext) {
        await logFilingChange({
          ...change, field: OWNER_SSN_CHANGE_FIELD,
          after: { ssn: maskSsn(source.ownerSsnLast4) || null, copiedFrom: source.id },
        });
      }
      return { outcome: "created", filingId: filing.id };
    }, { maxWait: 8_000, timeout: 10_000, isolationLevel: "Serializable" });
  } catch (error) {
    // The competing transaction may have created the same prepaid draft.
    if (typeof error === "object" && error && "code" in error && error.code === "P2002") {
      const raced = await prisma.filing.findUnique({ where, select: { id: true } });
      if (raced) return { outcome: "exists", filingId: raced.id };
    }
    throw error;
  }
}
