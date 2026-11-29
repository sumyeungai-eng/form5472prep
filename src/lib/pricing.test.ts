import { describe, expect, it } from "vitest";
import { getTiersForSource, isTier, resolveTier, TIER_ORDER, tierLabel, totalPriceCents, partnerDiscountCents, partnerTotalPriceCents, PARTNER_DISCOUNT_PER_ITEM_CENTS, EXTENSION_PRICE_CENTS, EIN_PRICE_CENTS, ITIN_PRICE_CENTS } from "./pricing";

describe("plans after the 24-Hour option was withdrawn (2026-10-10)", () => {
  it("offers only Standard and Express", () => {
    expect(TIER_ORDER).toEqual(["standard", "express"]);
    expect(isTier("priority")).toBe(false);
  });

  it("prices and labels a leftover 24-Hour draft as a retired plan at the Standard price", () => {
    expect(resolveTier("priority")).toMatchObject({ tier: "standard", isLegacy: true });
    expect(tierLabel("priority")).toBe("24-Hour filing (retired plan)");
    expect(totalPriceCents("priority", 1)).toBe(totalPriceCents("standard", 1));
  });

  it("labels Express orders properly in display lookups", () => {
    const lookup = getTiersForSource(null);
    expect(lookup.express.label).toBe("Express filing");
    expect(lookup.priority.label).toBe("24-Hour filing (retired plan)");
  });
});

describe("partner pricing (owner decision 2026-11-29)", () => {
  it.each([
    [1, 5000, 9900, 14900],
    [2, 10000, 14800, 19800],
    [3, 15000, 19700, 24700],
  ])("discounts each of %i years", (years, discount, standard, express) => {
    expect(PARTNER_DISCOUNT_PER_ITEM_CENTS).toBe(5000);
    expect(partnerDiscountCents(years)).toBe(discount);
    expect(partnerTotalPriceCents("standard", years)).toBe(standard);
    expect(partnerTotalPriceCents("express", years)).toBe(express);
    expect(totalPriceCents("standard", years)).toBe(14900 + 9900 * (years - 1));
    expect(totalPriceCents("express", years)).toBe(19900 + 9900 * (years - 1));
  });

  it.each([0, -1])("defaults %i years to one discounted item", (years) => {
    expect(partnerDiscountCents(years)).toBe(5000);
    expect(partnerTotalPriceCents("standard", years)).toBe(9900);
  });

  it("never makes test orders negative or changes standalone product prices", () => {
    expect(partnerTotalPriceCents("test", 1)).toBe(0);
    expect(partnerTotalPriceCents("test", 3)).toBe(0);
    expect(EXTENSION_PRICE_CENTS).toBe(1900);
    expect(EIN_PRICE_CENTS).toBe(14900);
    expect(ITIN_PRICE_CENTS).toBe(34900);
  });
});
