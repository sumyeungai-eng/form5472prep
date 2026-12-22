import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FilingWizard, YearsStep } from "./FilingWizard";
import type { ReviewStep } from "./review/ReviewStep";

const checkout = vi.hoisted(() => ({ track: vi.fn(), push: vi.fn(), review: vi.fn() }));
vi.mock("@/lib/analytics/meta", () => ({ fireMetaInitiateCheckout: checkout.track }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: checkout.push }) }));
vi.mock("./review/ReviewStep", () => ({
  ReviewStep: (props: Parameters<typeof ReviewStep>[0]) => {
    checkout.review(props);
    return null;
  },
}));

type StepFiling = Parameters<typeof YearsStep>[0]["filing"];

// Synthetic draft — only the fields the Tax years step reads.
function draft(overrides: Partial<StepFiling>): StepFiling {
  return {
    id: "filing_test",
    taxYears: [],
    isFinalReturn: false,
    dissolvedAt: null,
    dissolutionCertKey: null,
    extensionFiled: null,
    extensionTransmittedAt: null,
    extensionMethod: null,
    extensionDestination: null,
    extensionProofKey: null,
    llcDateIncorporated: null,
    tier: null,
    faxService: true,
    yearData: [],
    ...overrides,
  } as StepFiling;
}

function render(filing: StepFiling) {
  return renderToStaticMarkup(
    <YearsStep filing={filing} onSubmit={async () => {}} onBack={() => {}} onEditFormationDate={() => {}} saving={false} />,
  );
}

it.each([["pi_extra", 0], [null, 1]])("reports Meta checkout only for a charge (%j)", async (prepaidPaymentRef, calls) => {
  checkout.track.mockClear();
  checkout.push.mockClear();
  const fetchMock = vi.fn().mockResolvedValue(Response.json({ url: "/filings/filing_test?paid=1" }));
  vi.stubGlobal("fetch", fetchMock);
  try {
    renderToStaticMarkup(<FilingWizard step="review" filing={draft({ taxYears: [2025], tier: "standard", prepaidPaymentRef })} />);
    const props = checkout.review.mock.lastCall?.[0] as Parameters<typeof ReviewStep>[0];
    await props.onPay("buyer@example.test", true);
    expect(fetchMock).toHaveBeenCalledWith("/api/checkout", expect.objectContaining({
      body: JSON.stringify({ filingId: "filing_test", email: "buyer@example.test", faxService: true, renderedPrepaidRef: prepaidPaymentRef }),
    }));
    expect(checkout.track).toHaveBeenCalledTimes(calls);
    expect(checkout.push).toHaveBeenCalledWith("/filings/filing_test?paid=1");
  } finally {
    vi.unstubAllGlobals();
  }
});

describe("YearsStep year picker", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-10-07T12:00:00Z"));
  });
  afterEach(() => vi.useRealTimers());

  it("explains why there is nothing to pick for a partner's LLC formed this year (customer report 2026-10-07)", () => {
    const html = render(
      draft({
        partnerId: "p1",
        llcDateIncorporated: "2026-04-10T00:00:00.000Z",
        // A 7004 answer saved earlier must not show the extension block for an unfilable year.
        extensionFiled: "yes",
        extensionTransmittedAt: "2026-04-13T00:00:00.000Z",
      }),
    );
    expect(html).toContain("no tax year to file yet");
    expect(html).toContain("April 10, 2026");
    expect(html).toContain("covers 2026");
    expect(html).toContain("January 2027");
    expect(html).toContain("Fix the formation date");
    expect(html).not.toContain("Did you file Form 7004");
    expect(html).not.toContain("timely filing");
    // The final-return route stays available for an LLC closed this year.
    expect(html).toContain("this is its final return");
  });

  it("shows the year buttons and no notice for an LLC formed in an earlier year", () => {
    const html = render(draft({ llcDateIncorporated: "2024-06-01T00:00:00.000Z" }));
    expect(html).not.toContain("no tax year to file yet");
    expect(html).toContain(">2024<");
    expect(html).toContain(">2025<");
    expect(html).toContain(">2026 · Pre-order<");
    // The last completed year stays the default.
    expect(html).toMatch(/checked=""[^>]*\/>2025</);
    expect(html).not.toMatch(/checked=""[^>]*\/>2026/);
    expect(html).toContain("2026 is a separate pre-order. Order your earlier years first, then add 2026 for $99 at /pay/additional-year.");
    expect(html).not.toContain("pay now to reserve");
  });

  it("lets an open LLC formed this year pre-order it", () => {
    const html = render(draft({ llcDateIncorporated: "2026-04-10T00:00:00.000Z", taxYears: [2026] }));
    expect(html).not.toContain("no tax year to file yet");
    expect(html).toContain("Pre-order: pay now to reserve your 2026 filing. We&#x27;ll email you in January");
    expect(html).not.toContain("separate pre-order");
    expect(html).not.toContain("only be filed early as a final return");
  });

  it("does not offer the pre-order year to a partner filing", () => {
    const html = render(draft({ partnerId: "p1", llcDateIncorporated: "2024-06-01T00:00:00.000Z" }));
    expect(html).not.toContain(">2026");
    expect(html).not.toContain("re-order");
  });

  it("unlocks the current year for a final return even when formed this year", () => {
    const html = render(draft({ llcDateIncorporated: "2026-04-10T00:00:00.000Z", isFinalReturn: true }));
    expect(html).not.toContain("no tax year to file yet");
    expect(html).toContain(">2026 · Pre-order<");
    expect(render(draft({ isFinalReturn: true, dissolvedAt: "2026-09-01T00:00:00.000Z", taxYears: [2026] }))).toContain(">2026<");
  });
});

describe("YearsStep with finished years and the year that is not open", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-22T12:00:00Z"));
  });
  afterEach(() => vi.useRealTimers());
  const mixed = { taxYears: [2025, 2026], isFinalReturn: true, llcDateIncorporated: "2024-06-01T00:00:00.000Z" };
  const notice = "Remove 2026 and add it later for $99 at /pay/additional-year. If your LLC closed before 31 December 2026, add the closing date to finish now.";

  it("explains the choice while there is no usable closing date", () => {
    expect(render(draft(mixed))).toContain(notice);
    // A future date is not saved by the server, so it does not count either.
    expect(render(draft({ ...mixed, dissolvedAt: "2026-12-28T00:00:00.000Z" }))).toContain(notice);
  });

  it.each([
    ["the short final year has its date", { ...mixed, dissolvedAt: "2026-10-01T00:00:00.000Z" }],
    ["only finished years are picked", { ...mixed, taxYears: [2025] }],
    ["it is a partner filing", { ...mixed, partnerId: "p1" }],
  ])("stays quiet when %s", (_label, change) => {
    expect(render(draft(change))).not.toContain("Remove 2026");
  });

  it.each([2025, 2026])("tells a draft paid for %s to keep only that year, not to buy 2026 again", (prepaidTaxYear) => {
    const html = render(draft({ ...mixed, prepaidPaymentRef: "pi_1", prepaidTaxYear }));
    expect(html).toContain(`Keep only the year you paid for (${prepaidTaxYear}) and remove the others.`);
    expect(html).not.toMatch(/add it later|\$99|additional-year/);
  });

  it("names the waiting year on a 2025 draft changed to 2026", () => {
    const html = render(draft({ taxYears: [2026], prepaidPaymentRef: "pi_1", prepaidTaxYear: 2025 }));
    expect(html).toContain("Your 2026 pre-order is paid.");
    expect(html).not.toContain("Your 2025");
  });
});

describe("YearsStep partner price summary", () => {
  it.each(["standard", "express"])("quotes %s partner base and extra years", (tier) => {
    const html = render(draft({ partnerId: "p1", tier, taxYears: [2023, 2024, 2025], llcDateIncorporated: "2023-01-01T00:00:00.000Z" }));
    expect(html).toContain(tier === "standard" ? "$99.00" : "$149.00");
    expect(html).toContain("$49.00");
    expect(html).toContain(tier === "standard" ? "$197.00" : "$247.00");
    expect(html).not.toContain("$199.00");
  });
});

it("hides all additional year and tier prices for prepaid drafts", () => {
  const html = render(draft({ prepaidPaymentRef: "pi_extra", tier: "standard", taxYears: [2023, 2024, 2025], llcDateIncorporated: "2023-01-01T00:00:00.000Z" }));
  expect(html).not.toMatch(/\$149|\$99|\$347|extra year.*×/);
  expect(html).toContain("Continue");
});
