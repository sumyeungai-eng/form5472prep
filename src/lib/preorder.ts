import { LATEST_FORM_1120_YEAR } from "@/lib/form1120Years";
import { EXTRA_YEAR_OR_AMENDMENT_CENTS, isTestTier } from "@/lib/pricing";
import { storedDateOnly } from "@/lib/schemas";
import { formatPrice } from "@/lib/utils";

type FinalReturnFacts = { isFinalReturn?: boolean | null; dissolvedAt?: Date | string | null };
type PreorderFiling = FinalReturnFacts & { taxYears: number[]; partnerId?: string | null };
type PaidFiling = PreorderFiling & { prepaidPaymentRef?: string | null; prepaidTaxYear?: number | null };

// One wording for every surface, so a late IRS release needs one edit.
export const preorderEmailPromise = (year: number) =>
  `We'll email you in January, once the IRS releases the ${year} Form 1120, to confirm your final figures.`;
export const preorderFinishNow = (year: number, isFinalReturn = false) =>
  `If your LLC closed before 31 December ${year}, ${isFinalReturn ? "" : "tick final return and "}add the closing date to finish now.`;
export const preorderIntro = (year: number, isFinalReturn = false) =>
  `Pre-order: pay now to reserve your ${year} filing. ${preorderEmailPromise(year)} Then we prepare your return, you sign, and we fax it.${isFinalReturn ? ` ${preorderFinishNow(year, true)}` : ""}`;
export const preorderMixedNotice = (year: number, filing: Pick<PaidFiling, "isFinalReturn" | "prepaidPaymentRef" | "prepaidTaxYear">) =>
  `We can't prepare ${year} until the IRS releases the ${year} Form 1120. ${filing.prepaidPaymentRef
    ? `Keep only the year you paid for${filing.prepaidTaxYear ? ` (${filing.prepaidTaxYear})` : ""} and remove the others.`
    : `Remove ${year} and ${filing.isFinalReturn
      ? `add it later for ${formatPrice(EXTRA_YEAR_OR_AMENDMENT_CENTS)} at /pay/additional-year`
      : "order it separately at /start"}. ${preorderFinishNow(year, !!filing.isFinalReturn)}`}`;

/** Written in the FilingChangeLog reason at payment, so the ready-email job knows the year was not open yet. */
export const preorderLogMarker = (year: number) => `${year} Form 1120 not out when paid`;
/** The earliest year that cannot be prepared yet. */
export const firstPreorderYear = (now = new Date()) => Math.min(LATEST_FORM_1120_YEAR + 1, now.getUTCFullYear());

/**
 * True when the year needs a full-year Form 1120 that cannot be prepared yet.
 * An LLC formed in that year and still open counts too: the generator could use the
 * earlier form for a short first year, but the year has not ended, and waiting for the
 * year's own form afterwards is simpler and safer.
 */
export function isPreorderYear(year: number, facts: FinalReturnFacts = {}, now = new Date()): boolean {
  // Only a saved short-year date lets the generator use the earlier form.
  const dissolved = facts.isFinalReturn ? storedDateOnly(facts.dissolvedAt) : null;
  if (dissolved && dissolved >= `${year}-01-01` && dissolved < `${year}-12-31`) return false;
  return year >= firstPreorderYear(now);
}

/** Finished years must not wait for a pre-order, so picking one kind of year replaces the other. */
export function toggleTaxYear(years: number[], year: number, checked: boolean, isPreorder: (year: number) => boolean): number[] {
  return checked
    ? [...years.filter((other) => isPreorder(other) === isPreorder(year)), year].sort((a, b) => a - b)
    : years.filter((other) => other !== year);
}

/** An unpaid order is a pre-order only if every year is; a mixed one is paid as a normal order. */
export function isPreorderOrder(filing: PreorderFiling & { tier?: string | null }, now = new Date()): boolean {
  return !filing.partnerId && !isTestTier(filing.tier) && filing.taxYears.length > 0 &&
    filing.taxYears.every((year) => isPreorderYear(year, filing, now));
}

/** The unavailable year in an order that also has finished years, or null. */
export function mixedPreorderYear(filing: PreorderFiling & { tier?: string | null }, now = new Date()): number | null {
  if (filing.partnerId || isTestTier(filing.tier)) return null;
  const waiting = filing.taxYears.filter((year) => isPreorderYear(year, filing, now));
  return waiting.length && waiting.length < filing.taxYears.length ? Math.max(...waiting) : null;
}

/** What to tell a partner whose draft has a year that cannot be prepared yet, or null. Partners have no pre-orders, so they pay once the year opens. */
export function partnerWaitMessage(filing: PreorderFiling & { tier?: string | null }, now = new Date()): string | null {
  if (!filing.partnerId || isTestTier(filing.tier)) return null;
  const waiting = filing.taxYears.filter((year) => isPreorderYear(year, filing, now));
  if (!waiting.length) return null;
  const year = Math.max(...waiting);
  return `Tax year ${year} can't be paid for yet. We can prepare it once the IRS releases the ${year} Form 1120, expected in January ${year + 1}. Nothing was charged and the draft is saved.${
    waiting.length < filing.taxYears.length ? ` To pay for the other years now, remove ${year} and order it separately later.` : ""} ${preorderFinishNow(year, !!filing.isFinalReturn)}`;
}

/** The years a paid draft is for: the paid year until the customer picks others. */
function paidDraftYears(filing: Pick<PaidFiling, "taxYears" | "prepaidTaxYear">): number[] {
  return filing.taxYears.length || filing.prepaidTaxYear == null ? filing.taxYears : [filing.prepaidTaxYear];
}

/** The year an already-paid draft must wait for before it can be submitted, or null. */
export function heldPreorderYear(filing: PaidFiling, now = new Date()): number | null {
  if (!filing.prepaidPaymentRef || filing.partnerId) return null;
  const years = paidDraftYears(filing);
  const waiting = years.filter((year) => isPreorderYear(year, filing, now));
  if (!waiting.length || (waiting.length < years.length && !waiting.includes(filing.prepaidTaxYear!))) return null;
  return Math.max(...waiting);
}

/** True when "your return is ready to finish" is a true email for this year: it is in the draft and nothing holds the draft. */
export function preorderReadyFor(filing: PaidFiling, year: number, now = new Date()): boolean {
  return filing.taxYears.includes(year) && heldPreorderYear(filing, now) === null;
}

/** What to tell the customer when a paid draft cannot be submitted yet, or null when it can. */
export function preorderHeldMessage(filing: PaidFiling, now = new Date()): string | null {
  const year = heldPreorderYear(filing, now);
  return year === null ? null
    : `Your ${year} pre-order is paid. ${preorderEmailPromise(year)} There is nothing more to pay.${filing.isFinalReturn ? ` ${preorderFinishNow(year, true)}` : ""}`;
}

/** Paid on the $99 /pay/additional-year page (always copied from a source filing), not a pre-order paid at checkout. */
export function isExtraYearPrepayment(filing: { prepaidSourceFilingId?: string | null }): boolean {
  return filing.prepaidSourceFilingId != null;
}

/** Admin label for a paid draft that has not been submitted. */
export function prepaidLabel(filing: PaidFiling & { prepaidSourceFilingId?: string | null }): string {
  const held = heldPreorderYear(filing);
  return held !== null || !isExtraYearPrepayment(filing) ? `Pre-order ${held ?? filing.prepaidTaxYear ?? ""}`.trim() : "Prepaid";
}
