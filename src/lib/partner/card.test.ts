import type { ExtensionApplication, Partner, Prisma } from "@prisma/client";
import Stripe from "stripe";
import { beforeEach, describe, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({
  row: {} as Record<string, unknown>,
  updateMany: vi.fn(), partnerFind: vi.fn(), partnerUpdate: vi.fn(), userUpsert: vi.fn(),
  create: vi.fn(), list: vi.fn(), cancel: vi.fn(), retrieve: vi.fn(), expire: vi.fn(), detach: vi.fn(),
  record: vi.fn(), drain: vi.fn(), findMany: vi.fn(), findExtensions: vi.fn(), alert: vi.fn(), method: vi.fn(),
}));
vi.mock("@/lib/prisma", () => {
  const filing = {
    updateMany: m.updateMany, findMany: m.findMany,
    update: async ({ data }: { data: object }) => Object.assign(m.row, data),
    findUniqueOrThrow: async () => ({ ...m.row }),
  };
  const extensionApplication = { updateMany: m.updateMany, findMany: m.findExtensions };
  const db = { filing, extensionApplication, outboxTask: { createMany: m.alert }, user: { upsert: m.userUpsert }, partner: { findUnique: m.partnerFind, updateMany: m.partnerUpdate } };
  // Like Postgres: a transaction that throws leaves the row as it was.
  return { prisma: { ...db, $transaction: async (work: (tx: typeof db) => unknown) => {
    const before = { ...m.row };
    try { return await work(db); } catch (err) { Object.assign(m.row, before); throw err; }
  } } };
});
vi.mock("@/lib/stripe", () => ({ stripe: () => ({
  checkout: { sessions: { retrieve: m.retrieve, expire: m.expire } },
  paymentIntents: { create: m.create, list: m.list, cancel: m.cancel },
  paymentMethods: { detach: m.detach, retrieve: m.method },
}) }));
vi.mock("@/lib/outbox/record", () => ({ recordCheckoutPayment: m.record }));
vi.mock("@/lib/outbox/drain", () => ({ drainPaymentOutbox: m.drain }));

import { payExtension, payWithSavedCard, recordLateCharge, saveCardFromSession, settleCharge, settleLostCharges } from "./card";

const partner = { id: "p1", email: "Desk@Acme.test", stripeCustomerId: "cus_1", cardPaymentMethodId: "pm_1" } as Partner;
const pay = (cents: unknown = 9900, as = partner) =>
  payWithSavedCard(as, { ...m.row } as Prisma.FilingGetPayload<object>, cents, 0);
const paid = (over = {}) => ({ id: "pi_1", status: "succeeded", amount_received: 9900, currency: "usd", livemode: true, metadata: {}, ...over });
const stripeError = (statusCode: number, code: string) => Object.assign(
  new Stripe.errors.StripeCardError({ message: "Your card was declined.", code } as never), { statusCode, payment_intent: { id: "pi_bad" } });
const listed = (...intents: object[]) => m.list.mockImplementation(async function* () { yield* intents; });
const settle = (ageMs: number) => settleCharge({
  kind: "filing", id: "f1", stripeSessionId: "api_x", chargingAt: new Date(Date.now() - ageMs), partner: { stripeCustomerId: "cus_1" } });

beforeEach(() => {
  vi.resetAllMocks();
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.spyOn(console, "log").mockImplementation(() => {});
  vi.spyOn(console, "warn").mockImplementation(() => {});
  m.row = {
    id: "f1", partnerId: "p1", userId: "u1", status: "DRAFT", tier: "standard", taxYears: [2025], funnelSource: null, llcName: "A LLC",
    stripeSessionId: null, stripePaymentId: null, prepaidPaymentRef: null, linkedToFilingId: null, chargingAt: null, testStatus: null,
  };
  m.updateMany.mockImplementation(async ({ where, data }) => {
    if (!Object.entries(where).every(([k, v]) => m.row[k] === v)) return { count: 0 };
    Object.assign(m.row, data);
    return { count: 1 };
  });
  m.userUpsert.mockResolvedValue({ id: "u-partner" });
  m.create.mockImplementation(async (_p, o) => paid({ metadata: { chargeId: o.idempotencyKey } }));
  m.cancel.mockResolvedValue({});
  m.detach.mockResolvedValue({});
  m.drain.mockResolvedValue(undefined);
});

describe("paying with the saved card", () => {
  it("charges the partner price once and records it as this filing's payment", async () => {
    await pay();
    const [params, options] = m.create.mock.calls[0];
    expect(params).toMatchObject({ amount: 9900, currency: "usd", customer: "cus_1", payment_method: "pm_1", off_session: true, confirm: true });
    expect(options.idempotencyKey).toBe(m.row.stripeSessionId);
    expect(m.record.mock.calls[0][0].session).toMatchObject({
      id: options.idempotencyKey, payment_intent: "pi_1", amount_total: 9900, payment_status: "paid", metadata: { filingId: "f1" } });
    expect(m.row.chargingAt).toBeNull();
  });

  it("lets only one of several simultaneous requests charge", async () => {
    const results = await Promise.allSettled([pay(), pay(), pay()]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    expect(m.create).toHaveBeenCalledTimes(1);
  });

  it.each([[14900], [null], ["9900"]])("charges nothing when the confirmed price is %s", async (cents) => {
    await expect(pay(cents)).rejects.toMatchObject({ status: 409, field: "priceCents" });
    expect(m.create).not.toHaveBeenCalled();
    expect(m.row).toMatchObject({ chargingAt: null, stripeSessionId: null });
  });

  it("charges nothing for a year that can't be prepared yet, and leaves the draft unlocked", async () => {
    m.row.taxYears = [2100];
    await expect(pay()).rejects.toMatchObject({ status: 409, field: "taxYears" });
    expect(m.create).not.toHaveBeenCalled();
    expect(m.row.chargingAt).toBeNull();
  });

  it("needs a card, and never charges a test filing", async () => {
    await expect(pay(9900, { ...partner, cardPaymentMethodId: null })).rejects.toMatchObject({ status: 409 });
    m.row.tier = "test";
    await expect(pay(0)).rejects.toMatchObject({ status: 409 });
    expect(m.create).not.toHaveBeenCalled();
  });

  it.each([[402, "card_declined"], [402, "authentication_required"], [400, "resource_missing"]])(
    "unlocks the draft after a refusal (%s %s), and a retry is a new charge", async (status, code) => {
      m.create.mockRejectedValueOnce(stripeError(status, code));
      await expect(pay()).rejects.toMatchObject({ status: 402 });
      expect(m.cancel).toHaveBeenCalledWith("pi_bad");
      expect(m.row.chargingAt).toBeNull();
      await pay();
      expect(m.create.mock.calls[1][1].idempotencyKey).not.toBe(m.create.mock.calls[0][1].idempotencyKey);
    });

  it.each([[undefined], [409], [429], [500]])("keeps the draft locked when Stripe's answer is unclear (%s)", async (status) => {
    m.create.mockRejectedValueOnce(stripeError(status as number, "x"));
    await expect(pay()).rejects.toMatchObject({ status: 409 });
    expect(m.row.chargingAt).toBeInstanceOf(Date);
    await expect(pay()).rejects.toMatchObject({ status: 409 });
    expect(m.create).toHaveBeenCalledTimes(1);
  });

  it("keeps the lock when the money moved but could not be recorded", async () => {
    m.record.mockRejectedValueOnce(new Error("db"));
    await expect(pay()).rejects.toMatchObject({ status: 409 });
    expect(m.row.chargingAt).toBeInstanceOf(Date);
  });

  it("closes an open checkout page first, and stops if that page was paid", async () => {
    m.row.stripeSessionId = "cs_1";
    m.retrieve.mockResolvedValue({ status: "complete" });
    await expect(pay()).rejects.toMatchObject({ status: 409 });
    expect(m.create).not.toHaveBeenCalled();
    m.retrieve.mockResolvedValue({ status: "open", url: "https://x", amount_total: 9900 });
    m.expire.mockResolvedValue({ status: "expired" });
    await pay();
    expect(m.expire).toHaveBeenCalledWith("cs_1");
  });

  it("never charges when Stripe can't say that the open page is closed", async () => {
    m.row.stripeSessionId = "cs_1";
    m.retrieve.mockRejectedValueOnce(stripeError(500, "api_error"));
    await expect(pay()).rejects.toMatchObject({ status: 409 });
    m.retrieve.mockResolvedValue({ status: "open" });
    m.expire.mockRejectedValueOnce(stripeError(500, "api_error"));
    await expect(pay()).rejects.toMatchObject({ status: 409 });
    expect(m.create).not.toHaveBeenCalled();
    expect(m.row.chargingAt).toBeNull();
    m.retrieve.mockRejectedValueOnce(stripeError(404, "resource_missing"));
    await pay();
    expect(m.create).toHaveBeenCalledTimes(1);
  });

  it("uses the partner's account when the draft has no client yet", async () => {
    m.row.userId = null;
    await pay();
    expect(m.userUpsert.mock.calls[0][0].where).toEqual({ email: "desk@acme.test" });
    expect(m.row.userId).toBe("u-partner");
  });
});

describe("paying for a Form 7004 order", () => {
  const order = { id: "x1", partnerId: "p1", status: "PAYMENT_PENDING", taxYear: null as number | null, llcName: "A LLC", stripeSessionId: null, stripePaymentId: null, chargingAt: null };
  const payOrder = (cents: unknown = 1900) => payExtension(partner, { ...m.row } as unknown as ExtensionApplication, cents, 0);
  beforeEach(() => {
    m.row = { ...order };
    m.create.mockResolvedValue(paid({ amount_received: 1900 }));
  });

  it("charges $19 once and records it as that order's payment", async () => {
    const results = await Promise.allSettled([payOrder(), payOrder()]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    expect(m.create).toHaveBeenCalledTimes(1);
    expect(m.create.mock.calls[0][0]).toMatchObject({ amount: 1900, customer: "cus_1", metadata: { applicationType: "extension", applicationId: "x1" } });
    expect(m.record.mock.calls[0][0]).toMatchObject({
      kind: "application", session: { amount_total: 1900, metadata: { applicationType: "extension", applicationId: "x1" } } });
    expect(m.row.chargingAt).toBeNull();
  });

  it("charges nothing for another price or a closed tax year, and unlocks after a refusal", async () => {
    await expect(payOrder(9900)).rejects.toMatchObject({ status: 409, field: "priceCents" });
    m.row.taxYear = 2018;
    await expect(payOrder()).rejects.toMatchObject({ status: 409 });
    expect(m.create).not.toHaveBeenCalled();
    m.row.taxYear = null;
    m.create.mockRejectedValueOnce(stripeError(402, "card_declined"));
    await expect(payOrder()).rejects.toMatchObject({ status: 402 });
    expect(m.row.chargingAt).toBeNull();
  });

  it("closes a payment page opened on the dashboard first", async () => {
    m.row.stripeSessionId = "cs_1";
    m.retrieve.mockResolvedValue({ status: "complete" });
    await expect(payOrder()).rejects.toMatchObject({ status: 409 });
    expect(m.create).not.toHaveBeenCalled();
  });

  it("is settled by the cron when its answer was lost", async () => {
    Object.assign(m.row, { stripeSessionId: "api_x", chargingAt: new Date(0) });
    m.findMany.mockResolvedValue([]);
    m.findExtensions.mockResolvedValue([{ id: "x1", stripeSessionId: "api_x", chargingAt: new Date(0), partner: { stripeCustomerId: "cus_1" } }]);
    listed(paid({ amount_received: 1900, metadata: { chargeId: "api_x" } }));
    await settleLostCharges();
    expect(m.alert.mock.calls[0][0].data[0]).toMatchObject({ applicationType: "extension", applicationId: "x1" });
    expect(m.record.mock.calls[0][0]).toMatchObject({ kind: "application", session: { payment_intent: "pi_1" } });
    expect(m.row.chargingAt).toBeNull();
  });
});

describe("settling a lost charge", () => {
  beforeEach(() => Object.assign(m.row, { stripeSessionId: "api_x", chargingAt: new Date(0) }));

  it("waits while the first request could still be running", async () => {
    expect(await settle(60_000)).toBe("waiting");
    expect(m.list).not.toHaveBeenCalled();
  });

  it("records the charge it finds, and ignores other charges on the card", async () => {
    listed(paid({ id: "pi_other", metadata: { chargeId: "api_y" } }), paid({ metadata: { chargeId: "api_x" } }));
    expect(await settle(180_000)).toBe("paid");
    expect(m.record.mock.calls[0][0].session).toMatchObject({ id: "api_x", payment_intent: "pi_1" });
    expect(m.row.chargingAt).toBeNull();
  });

  it("unlocks the draft when no money moved, and waits while Stripe is processing", async () => {
    listed(paid({ status: "processing", metadata: { chargeId: "api_x" } }));
    expect(await settle(180_000)).toBe("waiting");
    listed(paid({ id: "pi_other", metadata: { chargeId: "api_y" } }));
    expect(m.alert).not.toHaveBeenCalled();
    expect(await settle(180_000)).toBe("failed");
    expect(m.record).not.toHaveBeenCalled();
    // Stripe could still complete it later, so staff hear of it.
    expect(m.alert.mock.calls[0][0].data[0]).toMatchObject({ filingId: "f1", payload: { code: "charge_unsettled" } });
    expect(m.row.chargingAt).toBeNull();
  });
});

it("records a charge that went through after we gave up on it, and ignores other payments", async () => {
  await recordLateCharge(paid({ metadata: { filingId: "f1" } }) as unknown as Stripe.PaymentIntent);
  expect(m.record).not.toHaveBeenCalled();
  await recordLateCharge(paid({ metadata: { filingId: "f1", chargeId: "api_x" } }) as unknown as Stripe.PaymentIntent);
  await recordLateCharge(paid({ metadata: { applicationType: "extension", applicationId: "x1", chargeId: "api_y" } }) as unknown as Stripe.PaymentIntent);
  expect(m.record.mock.calls.map(([call]) => [call.kind, call.session.id, call.session.payment_intent, call.session.metadata])).toEqual([
    ["filing", "api_x", "pi_1", { filingId: "f1" }],
    ["application", "api_y", "pi_1", { applicationType: "extension", applicationId: "x1" }],
  ]);
});

describe("the cron", () => {
  it("tells staff once about a charge that stays unconfirmed for 15 minutes", async () => {
    const row = (minutes: number) => ({ id: "f1", stripeSessionId: "api_x", chargingAt: new Date(Date.now() - minutes * 60_000), partner: { stripeCustomerId: "cus_1" } });
    m.list.mockImplementation(() => { throw new Error("Stripe is down"); });
    m.findExtensions.mockResolvedValue([]);
    m.findMany.mockResolvedValue([row(5)]);
    await settleLostCharges();
    expect(m.alert).not.toHaveBeenCalled();
    m.findMany.mockResolvedValue([row(16)]);
    await settleLostCharges();
    expect(m.alert.mock.calls[0][0]).toMatchObject({ skipDuplicates: true, data: [{ filingId: "f1", kind: "admin.alert", payload: { code: "charge_unsettled" } }] });
  });
});

describe("saving a card", () => {
  const session = (over = {}, card = {}) => ({
    mode: "setup", customer: "cus_1",
    setup_intent: { status: "succeeded", payment_method: { id: "pm_2", created: 200, customer: "cus_1", card: { brand: "visa", last4: "4242", exp_month: 4, exp_year: 2029 }, ...card } },
    ...over,
  });
  beforeEach(() => {
    m.partnerFind.mockResolvedValue({ id: "p1", cardPaymentMethodId: "pm_1" });
    m.partnerUpdate.mockResolvedValue({ count: 1 });
    m.method.mockResolvedValue({ created: 100 });
  });

  it("stores the new card and removes the old one", async () => {
    m.retrieve.mockResolvedValue(session());
    expect(await saveCardFromSession("cs_1", "p1")).toBe(true);
    expect(m.partnerUpdate.mock.calls[0][0].data).toEqual({ cardPaymentMethodId: "pm_2", cardLabel: "Visa ending 4242, expires 04/2029" });
    expect(m.detach).toHaveBeenCalledWith("pm_1");
  });

  it("ignores a late webhook for a card older than the saved one", async () => {
    m.retrieve.mockResolvedValue(session());
    m.method.mockResolvedValue({ created: 300 });
    expect(await saveCardFromSession("cs_1")).toBe(false);
    expect(m.partnerUpdate).not.toHaveBeenCalled();
    expect(m.detach).not.toHaveBeenCalled();
  });

  it("leaves a card alone that changed in the meantime", async () => {
    m.retrieve.mockResolvedValue(session());
    m.partnerUpdate.mockResolvedValue({ count: 0 });
    expect(await saveCardFromSession("cs_1")).toBe(false);
    expect(m.partnerUpdate.mock.calls[0][0].where).toEqual({ id: "p1", cardPaymentMethodId: "pm_1" });
    expect(m.detach).not.toHaveBeenCalled();
  });

  it.each([
    ["another partner's page", session(), "p2"],
    ["a removed card", session({}, { customer: null }), "p1"],
    ["a payment page", session({ mode: "payment" }), "p1"],
    ["an unfinished page", session({ setup_intent: { status: "requires_payment_method", payment_method: null } }), "p1"],
  ])("ignores %s", async (_name, value, as) => {
    m.retrieve.mockResolvedValue(value);
    expect(await saveCardFromSession("cs_1", as)).toBe(false);
    expect(m.partnerUpdate).not.toHaveBeenCalled();
  });
});
