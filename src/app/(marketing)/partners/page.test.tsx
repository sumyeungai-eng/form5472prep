import { describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { MULTI_YEAR_ADDON_CENTS, PARTNER_DISCOUNT_PER_ITEM_CENTS, partnerTotalPriceCents } from "@/lib/pricing";
import { formatPrice } from "@/lib/utils";
import PartnersPage from "./page";

vi.mock("./PartnerApplyForm", () => ({ PartnerApplyForm: () => null }));
vi.mock("@/components/PartnerScreenshots", () => ({ PartnerScreenshots: () => null }));

describe("partner marketing prices", () => {
  it("shows partner prices derived from pricing constants and matching structured cost", () => {
    const html = renderToStaticMarkup(<PartnersPage />);
    for (const amount of [partnerTotalPriceCents("standard", 1), partnerTotalPriceCents("express", 1), MULTI_YEAR_ADDON_CENTS - PARTNER_DISCOUNT_PER_ITEM_CENTS]) {
      expect(html).toContain(formatPrice(amount));
    }
    expect(html).toContain("Standard $99");
    expect(html).toContain("Express $149");
    expect(html).toContain("Each extra past year $49");
    expect(html).toContain('"value":"99"');
    expect(html).toContain("fax included");
    expect(html).toContain("Pay per filing — no platform fee");
    expect(html).toContain("tax accountant who holds an IRS PTIN");
    expect(html).not.toMatch(/volume pricing|same pric(?:es|ing) as direct|filed in \d/i);
  });
});
