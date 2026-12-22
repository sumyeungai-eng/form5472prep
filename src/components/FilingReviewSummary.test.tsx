import { NextIntlClientProvider } from "next-intl";
import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { LOCALES } from "@/i18n/locales";
import { PART_V_CATEGORIES } from "@/lib/partV";
import { FilingReviewSummary, type FilingReviewSummaryFiling } from "./FilingReviewSummary";

describe("FilingReviewSummary", () => {
  it("shows a readable label for every row type in every language, never the stored code", async () => {
    const filing = {
      taxYears: [2025],
      yearData: [{ taxYear: 2025, reportableTransactions: PART_V_CATEGORIES.map((category) => ({ category, date: "2025-05-01", description: "Row", amountCents: 100 })) }],
    } as unknown as FilingReviewSummaryFiling;
    for (const locale of LOCALES) {
      const [common, domain, portal] = await Promise.all(["common", "domain", "portal"].map(async (name) =>
        (await import(`../../messages/${locale}/${name}.json`)).default));
      const html = renderToStaticMarkup(
        <NextIntlClientProvider locale={locale} messages={{ common, domain, portal }} timeZone="UTC"><FilingReviewSummary filing={filing} /></NextIntlClientProvider>,
      );
      expect(html, locale).not.toMatch(/loan_|rowCategory/);
      expect(html, locale).toContain(portal.filing.rowCategory.loan_from_owner_opening.replace("'", "&#x27;"));
    }
  });
});
