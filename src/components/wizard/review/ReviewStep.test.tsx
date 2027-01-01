import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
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

const handoff = vi.hoisted(() => ({ sent: false }));
vi.mock("react", async (original) => {
  const react = await original<typeof import("react")>();
  return {
    ...react,
    useState: (initial: unknown) => react.useState(
      handoff.sent && initial && typeof initial === "object" && "status" in initial && initial.status === "idle"
        ? { ...initial, status: "sent" }
        : initial,
    ),
  };
});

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
  afterEach(() => { handoff.sent = false; });

  function renderAs(viewer: "retail" | "partner" | "client", clientReturnUrl?: string | null) {
    return renderToStaticMarkup(
      <ReviewStep
        filing={{ ...baseFiling, clientReturnUrl }}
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

  it("shows a same-tab return link only after the client has sent the draft", () => {
    const url = "https://firm.example.com/orders#/done";
    expect(renderAs("client", url)).not.toContain("Back to Acme Tax");
    handoff.sent = true;
    const html = renderAs("client", url);
    expect(html).toContain("Sent.");
    expect(html).not.toContain("You can close this page");
    const link = html.match(/<a [^>]+>Back to Acme Tax<\/a>/)?.[0];
    expect(link).toContain(`href="${url}"`);
    expect(link).not.toContain("target=");
    expect(renderAs("partner", url)).not.toContain("Back to Acme Tax");
    expect(renderAs("retail", url)).not.toContain("Back to Acme Tax");
  });

  it.each([null, "http://firm.example.com/", "javascript:alert(1)"])("shows no return link for %s", (url) => {
    handoff.sent = true;
    const html = renderAs("client", url);
    expect(html).toContain("You can close this page");
    expect(html).not.toContain("Back to Acme Tax");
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

  it("makes the partner wait to pay for a year that can't be prepared yet, without telling the client", () => {
    const filing = { ...baseFiling, partnerId: "p1", taxYears: [2100] };
    const review = (viewer: "partner" | "client") => renderToStaticMarkup(<ReviewStep filing={filing} viewer={viewer} onBack={() => {}} onPay={async () => {}} onSelectTier={async () => {}} saving={false} />);
    const html = review("partner");
    expect(html).toContain("Tax year 2100 can&#x27;t be paid for yet.");
    expect(html.match(/<button[^>]*>(?:(?!<\/button>).)*Pay \$/)?.[0]).toMatch(/ disabled=""/);
    expect(review("client")).not.toContain("be paid for yet");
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

describe("2026 pre-order", () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-22T12:00:00Z"));
  });
  afterEach(() => vi.useRealTimers());
  const paid = { ...baseFiling, taxYears: [2026], prepaidPaymentRef: "pi_1", prepaidTaxYear: 2026, prepaidAmountCents: 14900 };
  const submitButton = (html: string) => html.match(/<button[^>]*>(?:(?!<\/button>).)*Submit my return/)?.[0] ?? "";

  it("explains the pre-order before payment, at the normal price", () => {
    const html = render({ ...baseFiling, taxYears: [2026] });
    expect(html).toContain("Pre-order: pay now to reserve your 2026 filing.");
    expect(html).toContain("starting when you submit your final figures");
    expect(html).toContain("Pay $149.00 securely");
    expect(render({ ...baseFiling, taxYears: [2025, 2026] })).not.toContain("Pre-order");
  });

  const finishNow = "If your LLC closed before 31 December 2026, add the closing date to finish now.";
  it("tells a closing LLC without a date how to finish now, before and after payment", () => {
    for (const filing of [{ ...baseFiling, taxYears: [2026] }, paid]) {
      expect(render(filing)).not.toContain(finishNow);
      expect(render({ ...filing, isFinalReturn: true })).toContain(finishNow);
    }
  });

  it("explains mixed years without blocking payment", () => {
    const mixed = { ...baseFiling, taxYears: [2025, 2026], isFinalReturn: true };
    const html = render(mixed);
    expect(html).toContain("Remove 2026 and add it later for $99 at /pay/additional-year.");
    expect(html.match(/<button[^>]*>(?:(?!<\/button>).)*Pay \$/)?.[0]).not.toMatch(/ disabled=""/);
    expect(render({ ...mixed, dissolvedAt: "2026-10-01" })).not.toContain("Remove 2026");
  });

  it.each([2025, 2026])("tells a mixed draft paid for %s to keep only that year, not to buy 2026 again", (prepaidTaxYear) => {
    const html = render({ ...paid, taxYears: [2025, 2026], prepaidTaxYear });
    expect(html).toContain(`Keep only the year you paid for (${prepaidTaxYear}) and remove the others.`);
    expect(html).not.toMatch(/add it later|\$99|additional-year/);
  });

  it("disables submit with the reason while the year is not open", () => {
    const html = render(paid);
    expect(html).toContain("Pre-order paid");
    expect(html).toContain('id="preorder-held"');
    expect(submitButton(html)).toMatch(/ disabled=""/);
  });

  it.each([
    ["a short final return", { isFinalReturn: true, dissolvedAt: "2026-10-01" }],
    ["finished years", { taxYears: [2025] }],
  ])("enables submit for %s", (_label, change) => {
    const html = render({ ...paid, ...change });
    expect(html).toContain("Already paid");
    expect(submitButton(html)).not.toMatch(/ disabled=""/);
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
