import { NextIntlClientProvider } from "next-intl";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import portal from "../../../messages/en/portal.json";
import { FilingActions } from "./FilingActions";

vi.mock("next/navigation", () => ({ useRouter: () => ({}) }));

function renderFiling(status: string, hasFaxReceipt = false) {
  return renderToStaticMarkup(
    <NextIntlClientProvider locale="en" messages={{ portal }} timeZone="UTC">
      <FilingActions filing={{
        id: "f1",
        status,
        hasGeneratedPdf: true,
        released: true,
        reviewApprovedAt: "2026-11-20T10:00:00Z",
        unreadTeamMessages: 0,
        signaturePngKey: null,
        signedPdfKey: "signed-key",
        faxJobId: "fax-1",
        faxService: true,
        hasFaxReceipt,
      }} />
    </NextIntlClientProvider>,
  );
}

describe("FilingActions fax status", () => {
  it.each(["FAXED", "FAILED"])("shows the in-progress text for %s after a failed attempt", (status) => {
    const html = renderFiling(status);
    expect(html.replaceAll("&#x27;", "'")).toContain(portal.filing.sendingToTheIRSWeLlEmailYouAs);
    expect(html).not.toMatch(/didn.t go through|fax-receipt/);
    expect(html).not.toContain(portal.filing.deliveredToTheIRS);
  });

  it("shows delivery and the receipt after confirmation", () => {
    const html = renderFiling("CONFIRMED", true);
    expect(html).toContain(portal.filing.deliveredToTheIRS);
    expect(html).toContain("/api/filings/f1/fax-receipt");
  });

  it("shows delivery while the receipt is still unavailable", () => {
    const html = renderFiling("CONFIRMED");
    expect(html).toContain(portal.filing.deliveredToTheIRS);
    expect(html).not.toContain("/fax-receipt");
  });
});
