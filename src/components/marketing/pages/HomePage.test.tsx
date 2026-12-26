import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { HomePage, homeMetadata } from "./HomePage";
import { getMarketingMessages } from "@/i18n/marketing";
import { MarketingChrome } from "../MarketingChrome";
import { BRAND_CAPSULES } from "@/lib/faq";
import { TIERS } from "@/lib/pricing";
import { formatPrice } from "@/lib/utils";

const forms = vi.hoisted(() => ({ latest: 2025, preorder: 2026 }));
vi.mock("@/lib/form1120Years", () => ({
  get LATEST_FORM_1120_YEAR() { return forms.latest; },
  get PREORDER_TAX_YEAR() { return forms.preorder; },
}));

beforeEach(() => {
  forms.latest = 2025;
  forms.preorder = 2026;
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-12-26T12:00:00Z"));
});
afterEach(() => vi.useRealTimers());

vi.mock("@/lib/stats", async (original) => ({
  ...await original<typeof import("@/lib/stats")>(),
  getConfirmedFilingsCount: vi.fn().mockResolvedValue(147),
}));

describe("approved homepage positioning", () => {
  it("keeps title, Open Graph and Twitter aligned and renders one H1", async () => {
    const title = "Form 5472 Filing Service + Pro Forma 1120 — Form5472 Prep";
    const meta = homeMetadata("en");
    expect(meta.title).toEqual({ absolute: title });
    expect(meta.openGraph).toHaveProperty("title", title);
    expect(meta.twitter).toHaveProperty("title", title);
    expect(meta.description).toBe(`Form 5472 filing service for US LLCs with one foreign owner. From ${formatPrice(TIERS.standard.priceCents)} for Form 5472 and pro forma 1120 preparation, review and IRS fax delivery.`);
    const html = renderToStaticMarkup(await HomePage());
    expect(html.match(/<h1\b/g)).toHaveLength(1);
    expect(html).toContain("Form5472 Prep · For foreign-owned US LLCs");
    expect(html).toContain("Flat-rate Form 5472 Filing Service.");
    expect(html).toContain("No hidden fees.");
    expect(html).toContain("Our Form 5472 preparation service covers Form 5472 and pro forma 1120 for US LLCs with one foreign owner. After you sign, we fax your reviewed package to the IRS Ogden PIN Unit.");
    expect(html).toContain("Includes preparation, review and IRS fax delivery");
    expect(html).toContain("proof of transmission");
    const start = html.match(/<a\b(?=[^>]*href="\/start")[^>]*>[\s\S]*?<\/a>/)?.[0];
    expect(start).toContain("Start filing");
    expect(start).toContain("w-full");
    expect(start).not.toMatch(/\sdisabled[\s=>]|class="[^"]*\b(?:hidden|sm:hidden|md:hidden)\b/);
    expect(html).toContain(`${start}<p class="mt-3 text-sm text-slate-600">Answer the questions, then pay. We prepare the forms for you to check and sign.</p>`);
    for (const tier of Object.values(TIERS)) expect(html).toContain(formatPrice(tier.priceCents));
    for (const text of [
      BRAND_CAPSULES.cost.answer,
      "Reviewed by a PTIN-holding tax accountant",
      "Faxed to IRS Ogden PIN Unit",
      "You receive the fax provider's transmission receipt and can download it from your filing page. It records the destination number, the timestamp, the page count, and the reported result. Keep it with your submitted package: it is proof of what was sent and when, not an IRS acceptance notice.",
    ]) expect(html).toContain(renderToStaticMarkup(<>{text}</>));
  });

  it.each([
    ["before year end", "2026-12-26T12:00:00Z", 2025, 2026, true],
    ["waiting for the form in January", "2027-01-08T12:00:00Z", 2025, 2026, true],
    ["after the form opens", "2027-01-08T12:00:00Z", 2026, 2026, false],
    ["when the next pre-order opens", "2027-12-26T12:00:00Z", 2026, 2027, false],
  ] as const)("shows the 2026 pre-order notice only while active: %s", async (_label, now, latest, preorder, visible) => {
    vi.setSystemTime(new Date(now));
    forms.latest = latest;
    forms.preorder = preorder;
    const html = renderToStaticMarkup(await HomePage());
    const copy = "Filing for 2026? Pre-order now. We email you once the IRS releases the 2026 Form 1120, expected in January, and you confirm your final figures. LLC closed before December 31, 2026? You can file now.";
    expect(html.includes(copy)).toBe(visible);
    expect(html).toContain('href="/start"');
  });

  it("keeps guide anchors and footer destinations distinct", async () => {
    const html = renderToStaticMarkup(await HomePage());
    expect(html).toMatch(/<a\b(?=[^>]*href="\/irs-form-5472")[^>]*>What is Form 5472\?<\/a>/);
    expect(html).not.toContain('href="/blog/what-is-form-5472"');
    const footer = renderToStaticMarkup(<MarketingChrome><p>Content</p></MarketingChrome>);
    const anchors = Array.from(footer.matchAll(/<a\b[^>]*href="([^"]*)"[^>]*>([^<]*)<\/a>/g), match => [match[1], match[2]]);
    for (const [href, label] of [
      ["/services", "Filing services by situation"],
      ["/irs-form-5472", "Form 5472 complete guide"],
      ["/blog/what-is-form-5472", "Form 5472 for beginners"],
    ]) expect(anchors).toContainEqual([href, label]);
    expect(footer).toContain('href="/services/form-5472-filing-service"');
    expect(footer).toContain('href="/services/form-5472-fax-filing-service"');
  });
});

describe("localized homepage copy", () => {
  it.each(["de", "zh-Hans"] as const)("%s translates its absolute title, hero deliverables and DIIRSP tag", async (locale) => {
    const { home } = getMarketingMessages(locale);
    const html = renderToStaticMarkup(await HomePage({ locale }));
    const spanText = Array.from(html.matchAll(/<span\b[^>]*>([^<]*)<\/span>/g), match => match[1]);
    expect(homeMetadata(locale).title).toEqual({ absolute: home.absoluteTitle });
    expect(home.absoluteTitle).not.toBe(getMarketingMessages("en").home.absoluteTitle);
    for (const text of [...Object.values(home.heroDeliverables), home.diirspTag]) {
      expect(spanText).toContain(renderToStaticMarkup(<>{text}</>));
    }
  });
});

// Keep translated behavior covered while the production switch is disabled.
vi.mock("@/config/i18n-switch.mjs", async original => ({
  ...await original<typeof import("@/config/i18n-switch.mjs")>(), I18N_ENABLED: true,
}));
