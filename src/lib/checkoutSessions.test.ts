import { tierInfo, multiYearAddonCents } from "./pricing";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  checkoutSessionDecision,
  isSupersededCheckout,
  preparePreviousCheckout,
  refundAlertEmail,
} from "./checkoutSessions";

const fake = vi.hoisted(() => ({
  retrieve: vi.fn(), expire: vi.fn(), create: vi.fn(),
  findUnique: vi.fn(), update: vi.fn(), updateMany: vi.fn(),
  getOwnedFiling: vi.fn(), bindFilingToEmail: vi.fn(),
  sendEmail: vi.fn(), sendMagicLinkEmail: vi.fn(), sendOrderConfirmationEmail: vi.fn(),
  sendNewOrderAdminEmail: vi.fn(), generatePackage: vi.fn(), putPdf: vi.fn(),
}));

vi.mock("@/lib/stripe", () => ({ stripe: () => ({
  checkout: { sessions: { retrieve: fake.retrieve, expire: fake.expire, create: fake.create } },
}) }));
vi.mock("@/lib/prisma", () => ({ prisma: { filing: {
  findUnique: fake.findUnique, update: fake.update, updateMany: fake.updateMany,
} } }));
vi.mock("@/lib/session", () => ({ getOwnedFiling: fake.getOwnedFiling, bindFilingToEmail: fake.bindFilingToEmail }));
vi.mock("@/lib/env", () => ({ env: {
  adminEmail: "admin@example.test", appUrl: "https://example.test",
  stripe: { webhookSecret: "fake-secret" },
} }));
vi.mock("@/lib/email", () => ({
  sendEmail: fake.sendEmail, sendMagicLinkEmail: fake.sendMagicLinkEmail,
  sendOrderConfirmationEmail: fake.sendOrderConfirmationEmail,
  sendNewOrderAdminEmail: fake.sendNewOrderAdminEmail,
}));
vi.mock("@/lib/completeness", () => ({ filingCompletionIssues: () => [], requiresReasonableCause: () => false }));
vi.mock("@/lib/pdf/generatePackage", () => ({ generatePackage: fake.generatePackage }));
vi.mock("@/lib/storage", () => ({ putPdf: fake.putPdf }));
vi.mock("@/lib/magicLink", () => ({ makeMagicLink: () => "https://example.test/login" }));
vi.mock("@/lib/partnerBrand", () => ({ brandForFiling: async () => null }));
vi.mock("@/lib/pdf/preflight", () => ({ runPreflight: vi.fn().mockResolvedValue({ ok: true, failures: [], warnings: [] }) }));

import { POST as checkout } from "@/app/api/checkout/route";

const openSession = { status: "open" as const, url: "https://example.test/old", amount_total: 8900 };
const filing = {
  id: "filing_1", status: "DRAFT", stripeSessionId: "cs_old", stripePaymentId: null,
  tier: "budget", taxYears: [2024, 2025], yearData: [], isDiirsp: false,
  userId: "user_1", user: { id: "user_1", email: "customer@example.test" },
  llcName: "Example LLC", llcEin: "PRIVATE-EIN", llcAddress: "1 Test St", llcCity: "Test",
  llcState: "DE", llcZip: "00000", llcDateIncorporated: "2020-01-01",
  llcBusinessActivity: "Services", llcBusinessCode: "123456", ownerName: "Example Owner",
  ownerAddress: "2 Test St", ownerCountryCitizenship: "GB", ownerCountryTaxResidence: "GB",
  ownerCountryBusiness: "GB", ownerFtin: "PRIVATE-FTIN", ownerItin: "PRIVATE-ITIN",
};

it("reuses an open session only for the same kind of order", () => {
  const preorder = { ...openSession, metadata: { preorder: "1" } };
  expect(checkoutSessionDecision(preorder, 8900, true).action).toBe("reuse");
  expect(checkoutSessionDecision(preorder, 8900).action).toBe("expire");
  expect(checkoutSessionDecision(openSession, 8900, true).action).toBe("expire");
});

function checkoutRequest() {
  return new Request("https://example.test/api/checkout", {
    method: "POST", body: JSON.stringify({ filingId: filing.id, email: filing.user.email }),
  });
}
beforeEach(() => {
  vi.resetAllMocks();
  vi.spyOn(console, "log").mockImplementation(() => {});
  vi.spyOn(console, "warn").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
  fake.getOwnedFiling.mockResolvedValue({ ...filing });
  fake.bindFilingToEmail.mockResolvedValue(filing.user);
  fake.findUnique.mockResolvedValue({ ...filing });
  fake.update.mockResolvedValue({});
  fake.updateMany.mockResolvedValue({ count: 1 });
  fake.retrieve.mockResolvedValue({ ...openSession });
  fake.expire.mockResolvedValue({ ...openSession, status: "expired", url: null });
  fake.create.mockResolvedValue({ id: "cs_new", url: "https://example.test/new" });
  fake.generatePackage.mockResolvedValue({ bytes: new Uint8Array([1]), signatures: [], record: { generatorVersion: "test", commit: "test" } });
  fake.sendEmail.mockResolvedValue({ id: "mail_1" });
});
afterEach(() => vi.restoreAllMocks());

describe("pure session decisions", () => {
  it("reuses only an open session with a matching amount and URL", () => {
    expect(checkoutSessionDecision(openSession, 8900)).toEqual({ action: "reuse", url: openSession.url });
    expect(checkoutSessionDecision(openSession, 15800)).toEqual({ action: "expire" });
    expect(checkoutSessionDecision({ ...openSession, url: null }, 8900)).toEqual({ action: "expire" });
    expect(checkoutSessionDecision({ ...openSession, status: "expired" }, 8900)).toEqual({ action: "create" });
    expect(checkoutSessionDecision({ ...openSession, status: "complete" }, 8900)).toEqual({ action: "processing" });
  });

  it("treats a missing or different current session as superseded", () => {
    expect(isSupersededCheckout("cs_old", "cs_new")).toBe(true);
    expect(isSupersededCheckout("cs_old", null)).toBe(true);
    expect(isSupersededCheckout("cs_old", "cs_old")).toBe(false);
  });

  it("builds an escaped refund email from operational fields only", () => {
    const email = refundAlertEmail("admin@example.test", {
      filingId: "filing_<1>", paidSessionId: "cs_old", amountCents: 8900,
      currency: "usd", paymentIntent: { id: "pi_paid" },
    });
    expect(email.text).toContain("Payment intent: pi_paid");
    expect(email.html).toContain("filing_&lt;1&gt;");
    expect(email.html).not.toContain("filing_<1>");
  });
});

describe("checkout route with fake Stripe", () => {
  it("awaits expiry of the old price before creating and storing the replacement", async () => {
    let finishExpiry!: (session: { status: "expired"; url: null; amount_total: number }) => void;
    let expiryStarted!: () => void;
    const started = new Promise<void>((resolve) => { expiryStarted = resolve; });
    fake.expire.mockImplementation(() => {
      expiryStarted();
      return new Promise((resolve) => { finishExpiry = resolve; });
    });
    const response = checkout(checkoutRequest());
    await Promise.race([started, response]);
    expect(fake.expire).toHaveBeenCalledWith("cs_old");
    expect(fake.create).not.toHaveBeenCalled();
    finishExpiry({ ...openSession, status: "expired", url: null });
    expect((await response).status).toBe(200);
    expect(fake.create).toHaveBeenCalledOnce();
    expect(fake.updateMany).toHaveBeenCalledWith({ where: { id: filing.id, status: "DRAFT", chargingAt: null }, data: { stripeSessionId: "cs_new" } });
  });

  it.each([8900, 15800])("blocks a completed old session even at amount %i", async (amount_total) => {
    fake.retrieve.mockResolvedValue({ ...openSession, status: "complete", amount_total });
    const response = await checkout(checkoutRequest());
    expect(response.status).toBe(409);
    expect((await response.json()).error).toMatch(/payment is being processed/i);
    expect(fake.expire).not.toHaveBeenCalled();
    expect(fake.create).not.toHaveBeenCalled();
  });

  it("continues checkout and logs when expiry fails and the old session is still open", async () => {
    const error = new Error("Stripe unavailable");
    fake.expire.mockRejectedValue(error);
    expect((await checkout(checkoutRequest())).status).toBe(200);
    expect(fake.retrieve).toHaveBeenCalledTimes(2);
    expect(console.warn).toHaveBeenCalledWith(expect.stringContaining("expiry failed"), error);
    expect(fake.create).toHaveBeenCalledOnce();
  });

  it("blocks replacement when payment completes between retrieval and failed expiry", async () => {
    fake.retrieve.mockResolvedValueOnce(openSession).mockResolvedValueOnce({ ...openSession, status: "complete" });
    fake.expire.mockRejectedValue(new Error("Session is no longer open"));
    const response = await checkout(checkoutRequest());
    expect(response.status).toBe(409);
    expect(fake.create).not.toHaveBeenCalled();
  });

  it("blocks replacement if the expiry response reports completion", async () => {
    fake.expire.mockResolvedValue({ ...openSession, status: "complete" });
    expect((await checkout(checkoutRequest())).status).toBe(409);
    expect(fake.create).not.toHaveBeenCalled();
  });

  it("continues after expiry and status-recheck failures", async () => {
    const retrieve = vi.fn().mockResolvedValueOnce(openSession).mockRejectedValueOnce(new Error("offline"));
    const expire = vi.fn().mockRejectedValue(new Error("offline"));
    const warn = vi.fn();
    await expect(preparePreviousCheckout("cs_old", 15800, { retrieve, expire }, warn)).resolves.toEqual({ action: "create" });
    expect(expire).toHaveBeenCalledWith("cs_old");
    expect(warn).toHaveBeenCalledTimes(2);
  });

  it("never opens a second page for a partner's order until Stripe confirms the first one ended", async () => {
    const down = async () => { throw new Error("Stripe is down"); };
    const page = (status: "open" | "expired") => ({ status, url: "https://pay", amount_total: 100, metadata: null });
    const prepare = (retrieve: () => Promise<ReturnType<typeof page>>, expire = down as () => Promise<ReturnType<typeof page>>) =>
      preparePreviousCheckout("cs_old", 9900, { retrieve, expire }, vi.fn(), false, true);
    await expect(prepare(down)).resolves.toEqual({ action: "processing" });
    await expect(prepare(async () => page("open"))).resolves.toEqual({ action: "processing" });
    await expect(prepare(async () => page("open"), async () => page("expired"))).resolves.toEqual({ action: "create" });
    await expect(prepare(async () => page("expired"))).resolves.toEqual({ action: "create" });
  });

  it("reuses the current matching price without expiring or creating", async () => {
    fake.retrieve.mockResolvedValue({ ...openSession, amount_total: tierInfo(filing.tier).priceCents + multiYearAddonCents(filing.taxYears.length) });
    const response = await checkout(checkoutRequest());
    expect(await response.json()).toEqual({ url: openSession.url });
    expect(fake.expire).not.toHaveBeenCalled();
    expect(fake.create).not.toHaveBeenCalled();
  });

  it("uses a distinct creation key when returning to a previously expired price", async () => {
    fake.retrieve.mockResolvedValue({ ...openSession, status: "expired" });
    await checkout(checkoutRequest());
    fake.getOwnedFiling.mockResolvedValue({ ...filing, stripeSessionId: "cs_intermediate" });
    await checkout(checkoutRequest());
    const firstKey = fake.create.mock.calls[0][1].idempotencyKey;
    const nextKey = fake.create.mock.calls[1][1].idempotencyKey;
    expect(firstKey).not.toBe(nextKey);
  });
});
