import { readdirSync } from "node:fs";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { form1120PaidPreparerFieldMaps } from "@/lib/pdf/fieldMaps";
import { form1120MapForRevision } from "@/lib/pdf/generatePackage";
import { maxSelectableTaxYear, selectableTaxYears } from "@/lib/schemas";
import { firstPreorderYear, heldPreorderYear, isPreorderOrder, isPreorderYear, mixedPreorderYear, partnerWaitMessage, preorderHeldMessage, preorderMixedNotice, prepaidLabel, toggleTaxYear } from "./preorder";

const years = vi.hoisted(() => ({ latest: 2025 }));
vi.mock("@/lib/form1120Years", () => ({ get LATEST_FORM_1120_YEAR() { return years.latest; }, PREORDER_TAX_YEAR: 2026 }));
beforeEach(() => { years.latest = 2025; });

const december = new Date("2026-12-22T12:00:00Z");
const january = new Date("2027-01-10T12:00:00Z");
const final = (dissolvedAt: string | null) => ({ isFinalReturn: true, dissolvedAt });

it("LATEST_FORM_1120_YEAR is the newest shipped form that also has both field maps", async () => {
  const { LATEST_FORM_1120_YEAR } = await vi.importActual<typeof import("./form1120Years")>("./form1120Years");
  const mapped = readdirSync("public/forms")
    .flatMap((file) => file.match(/^f1120--(\d{4})\.pdf$/)?.[1] ?? []).map(Number)
    .filter((year) => year in form1120PaidPreparerFieldMaps)
    .filter((year) => { try { return !!form1120MapForRevision(year); } catch { return false; } });
  expect(LATEST_FORM_1120_YEAR).toBe(Math.max(...mapped));
});

describe("isPreorderYear", () => {
  it.each([
    ["2025, open LLC", 2025, {}, december, false],
    ["2026, open LLC (also one formed in 2026)", 2026, {}, december, true],
    ["2026 in January, form not out", 2026, {}, january, true],
    ["short final year", 2026, final("2026-10-01"), december, false],
    ["final return without a date", 2026, final(null), december, true],
    ["finished year, final return without a date", 2025, final(null), december, false],
    ["dissolved on 31 December", 2026, final("2026-12-31"), january, true],
    ["dissolved in an earlier year", 2026, final("2025-06-01"), december, true],
    ["date kept after final return was unticked", 2026, { isFinalReturn: false, dissolvedAt: "2026-10-01" }, december, true],
  ])("%s", (_label, year, facts, now, expected) => {
    expect(isPreorderYear(year, facts, now)).toBe(expected);
  });

  it("opens after the bump, but never before the year has ended", () => {
    years.latest = 2026;
    expect(isPreorderYear(2026, {}, january)).toBe(false);
    expect(isPreorderYear(2026, {}, new Date("2026-12-31T23:59:59Z"))).toBe(true);
  });
});

it("treats only an all-pre-order, non-partner, non-test order as a pre-order", () => {
  const order = { taxYears: [2026], tier: "standard" };
  expect(isPreorderOrder(order, december)).toBe(true);
  for (const change of [{ taxYears: [] }, { taxYears: [2025] }, { taxYears: [2025, 2026] }, { partnerId: "p1" }, { tier: "test" }]) {
    expect(isPreorderOrder({ ...order, ...change }, december)).toBe(false);
  }
});

it("holds a paid draft until its year opens or it becomes a short final return", () => {
  const paid = { prepaidPaymentRef: "pi_1", prepaidTaxYear: 2026, taxYears: [2026] };
  expect(heldPreorderYear(paid, december)).toBe(2026);
  expect(heldPreorderYear({ ...paid, taxYears: [] }, december)).toBe(2026);
  expect(heldPreorderYear({ ...paid, taxYears: [2025, 2026] }, december)).toBe(2026);
  expect(heldPreorderYear({ ...paid, ...final(null) }, december)).toBe(2026);
  expect(heldPreorderYear({ ...paid, ...final("2026-12-31") }, january)).toBe(2026);
  expect(heldPreorderYear({ ...paid, ...final("2026-10-01") }, december)).toBeNull();
  expect(heldPreorderYear({ ...paid, taxYears: [2025] }, december)).toBeNull();
  expect(heldPreorderYear({ ...paid, prepaidTaxYear: 2025, taxYears: [2025, 2026] }, december)).toBeNull();
  expect(heldPreorderYear({ ...paid, partnerId: "p1" }, december)).toBeNull();
  expect(heldPreorderYear({ ...paid, prepaidPaymentRef: null }, december)).toBeNull();
  years.latest = 2026;
  expect(heldPreorderYear(paid, january)).toBeNull();
});

it("names the year that is waiting, and tells a closing LLC how to finish now", () => {
  const changed = { prepaidPaymentRef: "pi_1", prepaidTaxYear: 2025, taxYears: [2026] };
  expect(preorderHeldMessage(changed, december)).toContain("Your 2026 pre-order is paid.");
  expect(preorderHeldMessage(changed, december)).not.toMatch(/2025|closed before/);
  expect(preorderHeldMessage({ ...changed, ...final(null) }, december))
    .toContain("If your LLC closed before 31 December 2026, add the closing date to finish now.");
  expect(preorderHeldMessage({ ...changed, taxYears: [2025] }, december)).toBeNull();
});

it("finds the unavailable year only in an order that also has finished years", () => {
  const order = { taxYears: [2025, 2026], ...final(null) };
  expect(mixedPreorderYear(order, december)).toBe(2026);
  expect(mixedPreorderYear({ ...order, ...final("2026-12-31") }, january)).toBe(2026);
  for (const change of [final("2026-10-01"), { taxYears: [2026] }, { taxYears: [2025] }, { taxYears: [] }, { partnerId: "p1" }, { tier: "test" }]) {
    expect(mixedPreorderYear({ ...order, ...change }, december)).toBeNull();
  }
  expect(preorderMixedNotice(2026, { isFinalReturn: true })).toMatch(/Remove 2026 and add it later for \$99 .*closed before 31 December 2026, add the closing date/);
  const open = preorderMixedNotice(2026, { isFinalReturn: false });
  expect(open).toContain("Remove 2026 and order it separately at /start.");
  expect(open).not.toContain("$99");
});

it("moves the first pre-order year on only when the form is out and the year has ended", () => {
  expect(firstPreorderYear(december)).toBe(2026);
  expect(firstPreorderYear(january)).toBe(2026);
  years.latest = 2026;
  expect(firstPreorderYear(new Date("2026-12-31"))).toBe(2026);
  expect(firstPreorderYear(january)).toBe(2027);
});

it("replaces finished years with a pre-order year and the reverse, but not on a final return", () => {
  const preorder = (year: number) => isPreorderYear(year, {}, december);
  expect(toggleTaxYear([2024, 2025], 2026, true, preorder)).toEqual([2026]);
  expect(toggleTaxYear([2026], 2025, true, preorder)).toEqual([2025]);
  expect(toggleTaxYear([2025], 2024, true, preorder)).toEqual([2024, 2025]);
  expect(toggleTaxYear([2025, 2026], 2026, false, preorder)).toEqual([2025]);
  expect(toggleTaxYear([2025], 2026, true, () => false)).toEqual([2025, 2026]);
});

it("labels prepaid drafts for staff", () => {
  const paid = { prepaidPaymentRef: "pi_1", prepaidTaxYear: 2026, taxYears: [2026] };
  expect(prepaidLabel(paid)).toBe("Pre-order 2026");
  expect(prepaidLabel({ ...paid, prepaidSourceFilingId: "s1" })).toBe("Pre-order 2026");
  expect(prepaidLabel({ ...paid, prepaidTaxYear: 2025, taxYears: [2025], prepaidSourceFilingId: "s1" })).toBe("Prepaid");
  expect(prepaidLabel({ ...paid, prepaidTaxYear: 2025, prepaidSourceFilingId: "s1" })).toBe("Pre-order 2026");
});

it("adds the pre-order year to the picker, except for partner filings", () => {
  expect(maxSelectableTaxYear(false, december)).toBe(2026);
  expect(maxSelectableTaxYear(false, december, false)).toBe(2025);
  expect(maxSelectableTaxYear(false, new Date("2028-02-01"))).toBe(2027);
  expect(selectableTaxYears(false, "2026-04-10", december)).toEqual([2026]);
  expect(selectableTaxYears(false, "2026-04-10", december, false)).toEqual([]);
});

it("makes a partner wait only for a year that cannot be prepared yet", () => {
  const draft = { partnerId: "p1", tier: "standard", taxYears: [2026] };
  expect(partnerWaitMessage(draft, january)).toMatch(/^Tax year 2026 can't be paid for yet\./);
  expect(partnerWaitMessage(draft, january)).toContain("expected in January 2027");
  expect(partnerWaitMessage(draft, january)).not.toContain("remove 2026");
  expect(partnerWaitMessage({ ...draft, taxYears: [2025, 2026] }, january)).toContain("remove 2026");
  for (const change of [{ taxYears: [2025] }, { taxYears: [] }, { partnerId: null }, { tier: "test" }, final("2026-10-01")]) {
    expect(partnerWaitMessage({ ...draft, ...change }, january)).toBeNull();
  }
  years.latest = 2026;
  expect(partnerWaitMessage(draft, january)).toBeNull();
});
