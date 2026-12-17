import { afterEach, describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import {
  MULTI_YEAR_ADDON_CENTS,
  PROMO_SOURCES,
  TIERS,
  TIER_ORDER,
  isTestTier,
  multiYearAddonCents,
  promoDiscountCents,
  promoTotalCents,
  tierInfo,
  totalPriceCents,
  partnerTotalPriceCents,
} from "@/lib/pricing";
import { formatUsd } from "@/lib/utils";
import { ReviewStep, type ReviewStepFiling } from "./ReviewStep";
import { sharedTierFeatures, tierOnlyFeatures } from "./tierFeatures";

const baseFiling: ReviewStepFiling = {
  id: "filing_test",
  email: "owner@example.com",
  llcName: "Harbour Light Trading LLC",
  llcEin: "12-3456789",
  llcAddress: "1 Main St",
  llcCity: "Sheridan",
  llcState: "WY",
  llcZip: "82801",
  ownerName: "Jane Owner",
  ownerFtin: "AB1234567",
  taxYears: [2025],
  isDiirsp: false,
  extensionFiled: null,
  reasonableCauseNarrative: null,
  tier: "standard",
  funnelSource: null,
};

function render(filing: ReviewStepFiling): string {
  return renderToStaticMarkup(
    <ReviewStep
      filing={filing}
      onBack={() => {}}
      onPay={async () => {}}
      onSelectTier={async () => {}}
      saving={false}
    />,
  );
}

// What /api/checkout charges, restated from the route's own arithmetic:
// tier base + multi-year add-on, minus the server-side promo discount. The
// admin test tier never reaches Stripe (the route short-circuits it to a $0
// paid order), so nothing is charged for it.
function checkoutChargeCents(filing: ReviewStepFiling): number {
  if (isTestTier(filing.tier)) return 0;
  const yearCount = filing.taxYears.length || 1;
  const expectedTotalCents = tierInfo(filing.tier).priceCents + multiYearAddonCents(yearCount);
  return expectedTotalCents - promoDiscountCents(filing.funnelSource, expectedTotalCents);
}

// What FilingWizard reports to ad platforms as the checkout value.
function analyticsAmountCents(filing: ReviewStepFiling): number {
  return promoTotalCents(filing.funnelSource, totalPriceCents(filing.tier, filing.taxYears.length || 1));
}

describe("ReviewStep pay button quotes exactly what checkout charges", () => {
  const cases: { name: string; tier: string | null; taxYears: number[] }[] = [
    { name: "standard, 1 year", tier: "standard", taxYears: [2025] },
    { name: "standard, 3 years", tier: "standard", taxYears: [2023, 2024, 2025] },
    { name: "express, 1 year", tier: "express", taxYears: [2025] },
    { name: "express, 2 years", tier: "express", taxYears: [2024, 2025] },
    { name: "legacy rush tier, 2 years", tier: "rush", taxYears: [2024, 2025] },
    { name: "no tier stored, no years yet", tier: null, taxYears: [] },
    { name: "admin $0 test tier, 3 years", tier: "test", taxYears: [2023, 2024, 2025] },
  ];

  for (const c of cases) {
    it(c.name, () => {
      const filing = { ...baseFiling, tier: c.tier, taxYears: c.taxYears };
      const charged = checkoutChargeCents(filing);
      expect(analyticsAmountCents(filing)).toBe(charged);
      const html = render(filing);
      expect(html).toContain(`Pay ${formatUsd(charged)} securely`);
      // Fax is bundled on every tier: shown as an included line, never priced.
      expect(html).toContain("IRS fax delivery");
      expect(html).toContain("Included");
      const extraYears = Math.max(0, (c.taxYears.length || 1) - 1);
      if (extraYears > 0 && c.tier !== "test") {
        expect(html).toContain(`${extraYears} × ${formatUsd(MULTI_YEAR_ADDON_CENTS)}`);
      }
    });
  }

  describe("with a promotion source active", () => {
    const promoSource = "__review_step_test_promo__";
    afterEach(() => {
      (PROMO_SOURCES as Set<string>).delete(promoSource);
    });

    it("strikes the list total and charges the discounted amount", () => {
      (PROMO_SOURCES as Set<string>).add(promoSource);
      const filing = { ...baseFiling, tier: "express", taxYears: [2024, 2025], funnelSource: promoSource };
      const listTotal = totalPriceCents("express", 2);
      const charged = checkoutChargeCents(filing);
      expect(charged).toBeLessThan(listTotal);
      expect(analyticsAmountCents(filing)).toBe(charged);
      const html = render(filing);
      expect(html).toContain(`Pay ${formatUsd(charged)} securely`);
      expect(html).toContain(formatUsd(listTotal));
    });
  });

  it("hides the tier chooser on an admin test filing", () => {
    expect(render({ ...baseFiling, tier: "test" })).not.toContain('role="radiogroup"');
    expect(render(baseFiling)).toContain('role="radiogroup"');
  });
});

describe("tier feature split", () => {
  it("shows every listed feature exactly once and invents none", () => {
    const shared = sharedTierFeatures();
    expect(shared.length).toBeGreaterThan(0);
    for (const key of TIER_ORDER) {
      const own = tierOnlyFeatures(key);
      expect(new Set([...shared, ...own])).toEqual(new Set(TIERS[key].features));
      expect(own.some((f) => shared.includes(f))).toBe(false);
    }
  });
});

describe("ReviewStep reasonable-cause row", () => {
  it("shows per-year answers instead of 'missing' for a late filing", () => {
    const html = render({
      ...baseFiling,
      taxYears: [2024, 2025],
      isDiirsp: true,
      yearData: [
        { taxYear: 2025, rcsWhyMissed: "The Owner was not aware of the requirement." },
        { taxYear: 2024, rcsWhyMissed: "The Owner was not aware of the requirement." },
      ],
    });
    expect(html).toContain("Answered for 2024, 2025");
    expect(html).not.toContain(">missing<");
  });

  it("still flags a late filing with no answers at all", () => {
    const html = render({ ...baseFiling, isDiirsp: true, yearData: [] });
    expect(html).toContain("missing");
  });
});

describe("ReviewStep viewer modes", () => {
  function renderAs(viewer: "retail" | "partner" | "client") {
    return renderToStaticMarkup(
      <ReviewStep
        filing={baseFiling}
        onBack={() => {}}
        onPay={async () => {}}
        onSelectTier={async () => {}}
        saving={false}
        viewer={viewer}
        partnerName="Acme Tax"
      />,
    );
  }

  it("client view shows no price, tiers, email field or Pay button, only the hand-off", () => {
    const html = renderAs("client");
    expect(html).not.toContain("$");
    expect(html).not.toMatch(/Pay\b/);
    expect(html).not.toContain("Choose your turnaround");
    expect(html).not.toContain("Order summary");
    expect(html).not.toContain('type="email"');
    expect(html).toContain("That&#x27;s everything");
    expect(html).toContain("Finish and send to Acme Tax");
  });

  it("partner view keeps the Pay button but has no email input", () => {
    const html = renderAs("partner");
    expect(html).toContain("securely");
    expect(html).toContain("The receipt goes to your partner account email.");
    expect(html).not.toContain('type="email"');
  });

  it("retail view still has the email input", () => {
    expect(renderAs("retail")).toContain('type="email"');
  });
});

describe("partner review prices", () => {
  it.each(["standard", "express"])("shows %s partner prices for 1–3 years", (tier) => {
    for (const years of [1, 2, 3]) {
      const filing = { ...baseFiling, partnerId: "p1", tier, taxYears: Array.from({ length: years }, (_, i) => 2025 - i) };
      const html = renderToStaticMarkup(<ReviewStep filing={filing} viewer="partner" onBack={() => {}} onPay={async () => {}} onSelectTier={async () => {}} saving={false} />);
      expect(html).toContain(`Pay ${formatUsd(partnerTotalPriceCents(tier, years))} securely`);
      expect(html).toContain(formatUsd(partnerTotalPriceCents("standard", 1)));
      expect(html).toContain(formatUsd(partnerTotalPriceCents("express", 1)));
      if (years > 1) expect(html).toContain(`${years - 1} × $49.00`);
      expect(html).not.toContain("$199.00");
      expect(html).not.toContain("$50 launch promotion");
    }
  });

  it("does not stack the active $50 promotion on partner prices", () => {
    const source = "__partner_review_promo__";
    (PROMO_SOURCES as Set<string>).add(source);
    try {
      expect(render({ ...baseFiling, partnerId: "p1", funnelSource: source, taxYears: [2024, 2025] })).toContain("Pay $148.00 securely");
    } finally {
      (PROMO_SOURCES as Set<string>).delete(source);
    }
  });

  it("keeps client review free of prices and payment buttons", () => {
    const html = renderToStaticMarkup(<ReviewStep filing={{ ...baseFiling, partnerId: "p1" }} viewer="client" onBack={() => {}} onPay={async () => {}} onSelectTier={async () => {}} saving={false} />);
    expect(html).not.toContain("$99");
    expect(html).not.toContain("$149");
    expect(html).not.toContain("Pay ");
  });

  it("keeps partner test orders at $0", () => {
    expect(render({ ...baseFiling, partnerId: "p1", tier: "test", taxYears: [2023, 2024, 2025] })).toContain("Pay $0.00 securely");
  });
});

it("shows only the already-paid message and submit button for prepaid drafts", () => {
  const html = render({ ...baseFiling, taxYears: [2024, 2025], prepaidPaymentRef: "pi_extra", prepaidTaxYear: 2025, prepaidAmountCents: 8750 });
  expect(html).toContain("Already paid");
  expect(html).toContain("$87.50");
  expect(html).toContain("receipt to your account email");
  expect(html).not.toContain('type="email"');
  expect(html).toContain("Submit my return");
  expect(html).not.toMatch(/role="radiogroup"|\$149|\$99\.00|\$248|Pay .* securely/);
});
