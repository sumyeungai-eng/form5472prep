import { NextIntlClientProvider, createTranslator, createFormatter } from "next-intl";
import type { ReactNode } from "react";
import common from "../../../../../messages/en/common.json";
import domain from "../../../../../messages/en/domain.json";
import portal from "../../../../../messages/en/portal.json";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup as renderMarkup } from "react-dom/server";
import FilingDetailPage from "./page";

const state = vi.hoisted(() => ({
  filing: {} as Record<string, unknown>,
  retrieve: vi.fn(),
  recordPayment: vi.fn(),
  getOwnedFiling: vi.fn(),
  getFilingAccess: vi.fn(),
  drainPaymentOutbox: vi.fn(),
  filingActions: vi.fn<(props: unknown) => null>(() => null),
}));
vi.mock("@/lib/session", () => ({
  getFilingAccess: state.getFilingAccess,
  getOwnedFiling: state.getOwnedFiling,
  getCurrentUser: async () => ({ id: "u1" }),
  partnerOwnsFiling: async () => null,
}));
vi.mock("@/lib/prisma", () => ({ prisma: {
  filing: { findUnique: async () => state.filing },
  message: { count: async () => 0 },
} }));
vi.mock("@/lib/stripe", () => ({ stripe: () => ({ checkout: { sessions: { retrieve: state.retrieve } } }) }));
vi.mock("@/lib/outbox/record", () => ({ recordCheckoutPayment: state.recordPayment }));
vi.mock("@/lib/outbox/drain", () => ({ drainPaymentOutbox: state.drainPaymentOutbox }));
vi.mock("@/lib/crypto/pii", () => ({ isPiiCryptoConfigured: () => true }));
vi.mock("@/components/wizard/FilingActions", () => ({ FilingActions: state.filingActions }));
vi.mock("@/components/FilingLocked", () => ({ FilingLocked: () => <p>Filing locked</p> }));
vi.mock("@/components/PartnerFilingBar", () => ({ PartnerFilingBar: () => null }));
vi.mock("@/components/MessagesPanel", () => ({ MessagesPanel: () => null }));
vi.mock("@/components/DocumentsUploader", () => ({ DocumentsUploader: () => null }));
const ping = vi.hoisted(() => vi.fn<(props: unknown) => null>(() => null));
vi.mock("./PurchaseConversionPing", () => ({ PurchaseConversionPing: ping }));
vi.mock("@/components/TrustpilotWidget", () => ({ TrustpilotWidget: () => null }));
vi.mock("@/components/FilingReviewSummary", () => ({ FilingReviewSummary: () => null }));
vi.mock("@/components/SendCorrection", () => ({ SendCorrection: () => null }));

const render = async () => renderToStaticMarkup(await FilingDetailPage({ params: { id: "f1" }, searchParams: {} }));

beforeEach(() => {
  state.getFilingAccess.mockReset().mockResolvedValue({ kind: "owned", filing: { id: "f1" } });
  state.getOwnedFiling.mockReset().mockImplementation(async () => state.filing);
});

describe("filing detail filed documents", () => {
  beforeEach(() => {
    state.filing = {
      id: "f1", status: "CONFIRMED", llcName: "Example LLC", tier: "standard", taxYears: [2025],
      updatedAt: new Date(), faxedAt: new Date(), faxedPdfKey: "private-frozen-key",
      signedPdfKey: "private-signed-key", faxConfirmationKey: "private-receipt-key",
    };
  });

  it.each([
    [0, null, true],
    [24, null, false],
    [0, "partner1", false],
  ] as const)("checks Meta eligibility at %i hours with partner %s", async (hours, partnerId, metaEligible) => {
    ping.mockClear();
    Object.assign(state.filing, { amountPaid: 14900, paidAt: new Date(Date.now() - hours * 3600000), partnerId });
    await render();
    expect(ping.mock.calls.map(([props]) => props)).toEqual([{ amountCents: 14900, filingId: "f1", metaEligible }]);
  });

  it("shows all final document downloads after delivery without exposing storage keys", async () => {
    const html = await render();
    expect(html).toContain('id="documents"');
    for (const route of ["faxed-pdf", "fax-receipt", "signed-pdf"]) expect(html).toContain(`/api/filings/f1/${route}`);
    expect(html).not.toContain("private-");
    const props = state.filingActions.mock.lastCall?.[0];
    expect(props).toHaveProperty("filing.hasFaxReceipt", true);
    expect(props).not.toHaveProperty("filing.faxConfirmationKey");
    expect(props).not.toHaveProperty("filing.faxedPdfKey");
  });

  it.each(["PAID", "PDF_GENERATED", "SIGNATURE_PENDING", "SIGNED_UPLOADED", "FAXED", "FAILED"])("%s shows no final documents card", async (status) => {
    state.filing.status = status;
    const html = await render();
    expect(html).not.toContain('id="documents"');
    expect(html).not.toContain("/faxed-pdf");
    expect(html).not.toContain("#documents");
  });

  it("shows the same banner and sends the same status props for FAXED and FAILED", async () => {
    Object.assign(state.filing, { status: "FAXED", faxStatus: "queued" });
    const faxed = await render();
    const faxedProps = state.filingActions.mock.lastCall?.[0];

    Object.assign(state.filing, { status: "FAILED", faxStatus: "failed:private-provider-reason" });
    const failed = await render();
    const failedProps = state.filingActions.mock.lastCall?.[0];

    expect(failed).toBe(faxed);
    expect(failed).toContain(portal.banners.faxedTitle);
    expect(failedProps).toEqual(faxedProps);
    expect(failedProps).toHaveProperty("filing.status", "FAXED");
    expect(failedProps).toHaveProperty("filing.hasFaxReceipt", false);
    expect(failedProps).not.toHaveProperty("filing.faxStatus");
  });

  it("keeps the customer SSN entry locked when a fax fails", async () => {
    state.filing.status = "SIGNED_UPLOADED";
    expect(await render()).toContain('name="owner-ssn-entry"');

    for (const status of ["FAXED", "FAILED"]) {
      state.filing.status = status;
      const html = await render();
      expect(html).toContain("This filing has already been sent to the IRS");
      expect(html).not.toContain('name="owner-ssn-entry"');
    }
  });

  it("labels legacy forms, waits for the receipt, and omits an unavailable signed copy", async () => {
    Object.assign(state.filing, { faxedPdfKey: null, faxConfirmationKey: null });
    const html = await render();
    expect(html).toContain("Signed forms (PDF)");
    expect(html).toContain("Your fax receipt will appear here");
    expect(html).not.toContain("/signed-pdf");
    expect(html).not.toContain("/fax-receipt");
    expect(state.filingActions.mock.lastCall?.[0]).toHaveProperty("filing.hasFaxReceipt", false);
  });

  it("offers no PDF downloads when faxedAt is missing", async () => {
    state.filing.faxedAt = null;
    const html = await render();
    for (const route of ["faxed-pdf", "fax-receipt", "signed-pdf"]) expect(html).not.toContain(`/api/filings/f1/${route}`);
  });
});

describe("filing payment return", () => {
  beforeEach(() => {
    state.recordPayment.mockReset();
    state.drainPaymentOutbox.mockReset();
    state.retrieve.mockReset();
    state.filing = { id: "f1", status: "DRAFT", stripeSessionId: "cs_1", taxYears: [2025], updatedAt: new Date() };
  });

  it("shows payment processing if the payment transaction hits P1001", async () => {
    const session = { id: "cs_1", metadata: { filingId: "f1" }, payment_status: "paid" };
    state.retrieve.mockResolvedValue(session);
    state.recordPayment.mockRejectedValue(Object.assign(new Error("Database unavailable"), { code: "P1001" }));
    const html = renderToStaticMarkup(await FilingDetailPage({ params: { id: "f1" }, searchParams: { paid: "1" } }));
    expect(html).toContain('role="status"');
    expect(html).toContain("Your payment is being processed");
    expect(state.recordPayment).toHaveBeenCalledWith({ kind: "filing", session, source: "redirect" });
    expect(state.drainPaymentOutbox).not.toHaveBeenCalled();
  });

  it("reloads after recording payment without draining the outbox", async () => {
    const session = { id: "cs_1", metadata: { filingId: "f1" }, payment_status: "paid", payment_intent: "pi_1" };
    state.retrieve.mockResolvedValue(session);
    state.recordPayment.mockImplementation(async () => {
      state.filing = { ...state.filing, status: "PAID", amountPaid: 14900 };
      return { claimed: true, tasksEnqueued: 8 };
    });
    const html = renderToStaticMarkup(await FilingDetailPage({ params: { id: "f1" }, searchParams: { paid: "1" } }));
    expect(html).toContain(portal.banners.inReviewTitle);
    expect(state.getOwnedFiling).toHaveBeenCalledWith("f1");
    expect(state.drainPaymentOutbox).not.toHaveBeenCalled();
  });

  describe("2026 pre-order", () => {
    const paid = { prepaidPaymentRef: "pi_1", prepaidTaxYear: 2026, prepaidAmountCents: 19900, stripePaymentId: null, taxYears: [2026] };
    const open = async (searchParams = { paid: "1" } as { paid?: string }) =>
      renderToStaticMarkup(await FilingDetailPage({ params: { id: "f1" }, searchParams }));
    beforeEach(() => {
      ping.mockClear();
      Object.assign(state.filing, { taxYears: [2026] });
      vi.useFakeTimers({ toFake: ["Date"] });
      vi.setSystemTime(new Date("2026-12-22T12:00:00Z"));
    });
    afterEach(() => vi.useRealTimers());

    it.each(["before", "after"])("confirms the pre-order when the webhook arrives %s the customer", async (webhook) => {
      state.retrieve.mockResolvedValue({ id: "cs_1", metadata: { filingId: "f1" }, payment_status: "paid" });
      const payment = { ...paid, prepaidAt: new Date() };
      state.recordPayment.mockImplementation(async () => { Object.assign(state.filing, payment); });
      if (webhook === "before") Object.assign(state.filing, payment);
      const html = await open();
      expect(html).toContain("Pre-order paid");
      expect(html).toContain("$199.00");
      expect(html).toContain('href="/filings/f1/edit"');
      expect(html).not.toContain("being processed");
      expect(ping.mock.calls.map(([props]) => props)).toEqual([{ amountCents: 19900, filingId: "f1", metaEligible: true }]);
      expect(state.recordPayment).toHaveBeenCalledTimes(webhook === "before" ? 0 : 1);
    });

    it("sends the customer to the wizard on a normal visit", async () => {
      Object.assign(state.filing, paid);
      await expect(open({})).rejects.toThrow("NEXT_REDIRECT");
    });

    it("does not report the purchase again after submission, but still reports a $99 one", async () => {
      Object.assign(state.filing, paid, { status: "PAID", stripePaymentId: "pi_1", amountPaid: 19900 });
      await open({});
      expect(ping).not.toHaveBeenCalled();
      state.filing.prepaidSourceFilingId = "source1";
      await open({});
      expect(ping).toHaveBeenCalledOnce();
    });
  });

  it("shows the locked view if recording payment coincides with losing access", async () => {
    state.retrieve.mockResolvedValue({ id: "cs_1", metadata: { filingId: "f1" }, payment_status: "paid" });
    state.recordPayment.mockImplementation(async () => {
      Object.assign(state.filing, { status: "PAID", llcName: "Private LLC" });
      state.getOwnedFiling.mockResolvedValue(null);
      state.getFilingAccess.mockResolvedValue({ kind: "locked", ownerEmail: "owner@example.test" });
    });
    const html = renderToStaticMarkup(await FilingDetailPage({ params: { id: "f1" }, searchParams: { paid: "1" } }));
    expect(html).toContain("Filing locked");
    expect(html).not.toContain("Private LLC");
    expect(state.getOwnedFiling).toHaveBeenCalledWith("f1");
  });
});

function renderToStaticMarkup(node: ReactNode) {
  return renderMarkup(<NextIntlClientProvider locale="en" messages={{ common, domain, portal }} timeZone="UTC">{node}</NextIntlClientProvider>);
}

vi.mock("next-intl/server", () => ({
  getTranslations: async () => createTranslator({ locale: "en", messages: { common, domain, portal } }),
  getLocale: async () => "en",
  getFormatter: async () => createFormatter({ locale: "en", timeZone: "UTC" }),
}));
