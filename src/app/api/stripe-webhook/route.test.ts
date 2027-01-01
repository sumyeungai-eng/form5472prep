import { isDeepStrictEqual } from "node:util";
import type Stripe from "stripe";
import { PDFDocument, StandardFonts } from "pdf-lib";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { POST } from "./route";
import { POST as checkout } from "../checkout/route";
import { GET as cron, maxDuration as cronMaxDuration } from "../cron/outbox/route";
import { drainOutbox } from "@/lib/outbox/drain";
import { recordCheckoutPayment, recordPrepaidFilingPayment } from "@/lib/outbox/record";
import { runFilingAction } from "@/lib/admin/filingActions";
import * as email from "@/lib/email";
import { PackageDataError, signerTitleStampPlacement } from "@/lib/pdf/generatePackage";
import * as preflight from "@/lib/pdf/preflight";
import { runTask } from "@/lib/outbox/handlers";
import { enqueuePreorderReadyEmails } from "@/lib/outbox/preorderReady";
import { FILING_TASKS, PREORDER_TASKS } from "@/lib/outbox/tasks";
import FilingDetailPage from "@/app/(app)/filings/[id]/page";

type Row = Record<string, unknown>;
type Query = {
  where: Row;
  data: Row | Row[];
  select?: Row;
};

const mock = vi.hoisted(() => ({
  event: vi.fn(), retrieve: vi.fn(), createSession: vi.fn(), promoDiscount: vi.fn(), telegram: vi.fn(), adminTelegram: vi.fn(), generate: vi.fn(), putPdf: vi.fn(),
  filing: { findUnique: vi.fn(), findUniqueOrThrow: vi.fn(), findMany: vi.fn(), update: vi.fn(), updateMany: vi.fn() },
  filingChangeLog: { create: vi.fn(), createMany: vi.fn() },
  $queryRaw: vi.fn(),
  $executeRaw: vi.fn(),
  getPdf: vi.fn(), discardPdf: vi.fn(), receipt: vi.fn(), supersede: vi.fn(),
  user: { upsert: vi.fn(), findUnique: vi.fn() },
  makeMagicLink: vi.fn(),
  einApplication: { findUnique: vi.fn(), updateMany: vi.fn() },
  itinApplication: { findUnique: vi.fn(), updateMany: vi.fn() },
  extensionApplication: { findUnique: vi.fn(), updateMany: vi.fn() },
  outboxTask: { createMany: vi.fn(), createManyAndReturn: vi.fn(), findFirst: vi.fn(), findUnique: vi.fn(), findMany: vi.fn(), count: vi.fn(), updateMany: vi.fn(), deleteMany: vi.fn() },
  emailLog: { findFirst: vi.fn(), create: vi.fn() },
  $transaction: vi.fn(),
  message: { count: vi.fn(async () => 0) },
}));
const saveCard = vi.hoisted(() => vi.fn());
const lateCharge = vi.hoisted(() => vi.fn());
vi.mock("@/lib/partner/card", () => ({ saveCardFromSession: saveCard, recordLateCharge: lateCharge, settleLostCharges: vi.fn(async () => {}) }));
vi.mock("@/lib/stripe", () => ({ stripe: () => ({
  webhooks: { constructEvent: mock.event },
  checkout: { sessions: { retrieve: mock.retrieve, create: mock.createSession } },
  paymentIntents: { retrieve: mock.receipt },
}) }));
vi.mock("@/lib/env", () => ({ env: {
  stripe: { webhookSecret: "test" }, appUrl: "https://example.test", adminEmail: "admin@example.test",
} }));
vi.mock("@/lib/session", () => ({
  getFilingAccess: async () => ({ kind: "owned", filing: { id: "filing1" } }),
  getOwnedFiling: async () => ({ ...filing }),
  getCurrentUser: async () => ({ id: "u1" }),
  partnerOwnsFiling: async () => null,
}));
vi.mock("next-intl/server", () => ({
  getTranslations: async () => Object.assign((key: string) => key, { has: () => true }),
  getFormatter: async () => ({ dateTime: () => "April 15" }),
}));
vi.mock("@/lib/pricing", async (original) => ({
  ...await original<typeof import("@/lib/pricing")>(), promoDiscountCents: mock.promoDiscount,
}));
vi.mock("@/lib/prisma", () => ({ prisma: mock }));
const years = vi.hoisted(() => ({ latest: 2025 }));
vi.mock("@/lib/form1120Years", () => ({ get LATEST_FORM_1120_YEAR() { return years.latest; }, PREORDER_TAX_YEAR: 2026 }));
const metaPurchase = vi.hoisted(() => vi.fn());
vi.mock("@/lib/analytics/metaServer", () => ({ sendMetaPurchase: metaPurchase }));
vi.mock("@/lib/telegram", () => ({ deliverOrderAlert: mock.telegram, sendAdminTelegram: mock.adminTelegram }));
vi.mock("@/lib/pdf/generatePackage", async (original) => ({
  ...await original<typeof import("@/lib/pdf/generatePackage")>(), generatePackage: mock.generate,
}));
vi.mock("@/lib/pdf/preflight", () => ({ runPreflight: async () => ({ ok: true, failures: [], warnings: [] }) }));
vi.mock("@/lib/storage", () => ({ putPdf: mock.putPdf, getPdf: mock.getPdf, del: mock.discardPdf }));
vi.mock("@/lib/magicLink", () => ({ makeMagicLink: mock.makeMagicLink }));
vi.mock("@/lib/supersedeDrafts", () => ({ supersedeDraftsFor: mock.supersede }));
vi.mock("@/lib/apns", () => ({ apnsConfigured: () => false }));

const baseFiling = {
  id: "filing1", updatedAt: new Date("2026-12-01"), stripeSessionId: "cs_1", stripePaymentId: null, paidAt: null, chargingAt: null, testStatus: null,
  status: "DRAFT", linkedToFilingId: null, generatedPdfKey: null, tier: "standard", taxYears: [2024, 2025],
  partnerId: null, amountPaid: 0, funnelSource: null, isFinalReturn: false, prepaidPaymentRef: null,
  llcName: "Private LLC", userId: "u1", sessionId: "browser-1",
  user: { id: "u1", email: "customer@example.test", locale: "en" },
  llcEin: "PRIVATE-EIN", llcAddress: "1 Test St", llcCity: "Test", llcState: "DE",
  llcZip: "00000", llcDateIncorporated: new Date("2020-01-01"), llcBusinessActivity: "Services",
  llcBusinessCode: "123456", ownerName: "Private Owner", ownerAddress: "2 Test St",
  ownerCountryCitizenship: "GB", ownerCountryTaxResidence: "GB", ownerCountryBusiness: "GB",
  ownerHasFtin: false, yearData: [],
};
const app = { id: "app1", stripePaymentId: null, status: "RECEIVED", email: "customer@example.test",
  fullName: "Private Owner", llcName: "Private LLC", itinReason: "a", userId: "u1", user: baseFiling.user };
let filing: Row;
let users: Row[];
let applications: Record<string, Row>;
let tasks: Row[];
let emailLogs: Row[];
let fetchMock: ReturnType<typeof vi.fn>;
const pdf = new Uint8Array([1, 2, 3]);
const unavailable = () => Object.assign(new Error("private database detail"), { code: "P1001" });
const stripeCustomer = {
  email: "  Stripe-Buyer@Example.Test ", address: null, name: null, phone: null,
  tax_exempt: null, tax_ids: null, business_name: null, individual_name: null,
} satisfies NonNullable<Stripe.Checkout.Session["customer_details"]>;

function matches(row: Row, where: Row): boolean {
  return Object.entries(where).every(([key, test]) => {
    if (test === undefined) return true;
    if (key === "OR") return (test as Row[]).some((choice) => matches(row, choice));
    if (key === "AND") return (test as Row[]).every((choice) => matches(row, choice));
    const actual = row[key];
    if (test instanceof Date) return actual instanceof Date && actual.getTime() === test.getTime();
    if (!test || typeof test !== "object") return actual === test;
    const operator = test as Row;
    if ("path" in operator) {
      const [field] = operator.path as string[];
      return (actual as Row | undefined)?.[field] === operator.equals;
    }
    if ("equals" in operator) return isDeepStrictEqual(actual, operator.equals);
    if ("notIn" in operator) return !(operator.notIn as unknown[]).includes(actual);
    if ("has" in operator) return (actual as unknown[]).includes(operator.has);
    if ("isEmpty" in operator) return ((actual as unknown[]).length === 0) === operator.isEmpty;
    if ("contains" in operator) return String(actual).includes(String(operator.contains));
    if ("in" in operator) return (operator.in as unknown[]).includes(actual);
    if ("startsWith" in operator) return String(actual).startsWith(String(operator.startsWith));
    if ("not" in operator) {
      const not = operator.not;
      if (typeof not === "object" && not && "startsWith" in not) return !String(actual).startsWith(String(not.startsWith));
      return actual !== not;
    }
    if ("every" in operator) return (actual as Row[]).every((entry) => matches(entry, operator.every as Row));
    if ("some" in operator) return (actual as Row[]).some((entry) => matches(entry, operator.some as Row));
    if ("gte" in operator) return (actual as Date) >= (operator.gte as Date);
    if ("gt" in operator) return (actual as Date) > (operator.gt as Date);
    if ("lt" in operator) return (actual as Date) < (operator.lt as Date);
    if ("lte" in operator) return (actual as Date) <= (operator.lte as Date);
    throw new Error(`Unhandled predicate ${key}`);
  });
}

function update(row: Row | undefined, { where, data }: Query) {
  if (!row || !matches(row, where)) return { count: 0 };
  for (const [key, value] of Object.entries(data)) {
    if (value && typeof value === "object" && "increment" in value) row[key] = Number(row[key]) + Number(value.increment);
    else if (value && typeof value === "object" && "decrement" in value) row[key] = Number(row[key]) - Number(value.decrement);
    else row[key] = value;
  }
  return { count: 1 };
}

function event(extra: Partial<Stripe.Checkout.Session> = {}, type = "checkout.session.completed") {
  const session = {
    id: "cs_1", payment_intent: "pi_1", payment_status: "paid", amount_total: 14900,
    metadata: { filingId: "filing1" }, currency: "usd", livemode: true, ...extra,
  } as Stripe.Checkout.Session;
  mock.event.mockReturnValue({ type, data: { object: session } });
  return session;
}

const req = () => new Request("https://example.test/api/stripe-webhook", {
  method: "POST", headers: { "stripe-signature": "sig" }, body: "{}",
});
const cronRequest = (secret = "cron-secret") => new Request("https://example.test/api/cron/outbox", {
  headers: { Authorization: `Bearer ${secret}` },
});

beforeEach(() => {
  vi.resetAllMocks();
  metaPurchase.mockResolvedValue({ sent: true });
  vi.stubEnv("RESEND_API_KEY", "re_test");
  vi.stubEnv("EMAIL_PREVIEW_DIR", undefined);
  vi.stubEnv("VERCEL_ENV", undefined);
  vi.stubEnv("CRON_SECRET", "cron-secret");
  vi.stubEnv("TELEGRAM_BOT_TOKEN", "test");
  vi.stubEnv("TELEGRAM_CHAT_ID", "test");
  vi.spyOn(console, "warn").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
  filing = { ...baseFiling };
  users = [baseFiling.user];
  applications = { ein: { ...app }, itin: { ...app }, extension: { ...app, taxYear: 2025 } };
  tasks = [];
  emailLogs = [];
  fetchMock = vi.fn(async () => new Response(JSON.stringify({ id: `mail-${fetchMock.mock.calls.length}` }), { status: 200 }));
  vi.stubGlobal("fetch", fetchMock);
  mock.promoDiscount.mockReturnValue(0);
  mock.telegram.mockResolvedValue(true);
  mock.receipt.mockResolvedValue({ latest_charge: null });
  mock.getPdf.mockResolvedValue(pdf);
  mock.filingChangeLog.createMany.mockResolvedValue({ count: 1 });
  mock.$queryRaw.mockImplementation(async (sql: TemplateStringsArray, id: string) => {
    if (!sql.join("").includes('LEFT JOIN "Partner"')) return [];
    if (filing.id !== id) return [];
    const { llcName, userId, partnerId, partner } = filing;
    const savedEmail = users.find((user) => user.id === userId)?.email ?? null;
    return [{ id, llcName, userId, partnerId, partnerEmail: (partner as Row | undefined)?.email ?? null, savedEmail }];
  });
  mock.$executeRaw.mockImplementation(async (
    _sql: TemplateStringsArray, runAfter: Date, updatedAt: Date, _increment: unknown,
    prefixPattern: string, pendingKey: string | null, _counter: unknown, cap: number,
  ) => {
    let count = 0;
    for (const task of tasks) {
      if (task.kind !== "admin.alert" || task.status !== "FAILED") continue;
      if (task.dedupeKey !== pendingKey && !String(task.dedupeKey).startsWith(prefixPattern.slice(0, -1))) continue;
      const payload = task.payload as Row | null;
      if (!payload || typeof payload !== "object" || Array.isArray(payload)) continue;
      const requeues = typeof payload.attentionRequeues === "number" ? payload.attentionRequeues : 0;
      if (requeues >= cap) continue;
      Object.assign(task, { status: "PENDING", attempts: 0, lastErrorCode: null, leaseToken: null, leaseExpiresAt: null,
        runAfter, updatedAt, payload: { ...payload, attentionRequeues: requeues + 1 } });
      count++;
    }
    return count;
  });
  mock.adminTelegram.mockResolvedValue(true);
  mock.makeMagicLink.mockReturnValue("https://example.test/auth/token");
  mock.generate.mockResolvedValue({ bytes: pdf, record: { generatorVersion: "test", commit: "test" } });
  mock.filing.findUnique.mockImplementation(async ({ where }: Query) => matches(filing, where)
    ? { ...filing, user: users.find(({ id }) => id === filing.userId) ?? null }
    : null);
  mock.filing.findUniqueOrThrow.mockImplementation(async (query: Query) => {
    const result = await mock.filing.findUnique(query);
    if (!result) throw new Error("Filing missing");
    return { ...result, emailLogs: emailLogs.filter(({ status }) => status !== "failed") };
  });
  mock.filing.updateMany.mockImplementation(async (query: Query) => update(filing, query));
  mock.filing.update.mockImplementation(async (query: Query) => { update(filing, query); return { ...filing }; });
  mock.user.findUnique.mockImplementation(async ({ where }: Query) => users.find((user) => matches(user, where)) ?? null);
  mock.user.upsert.mockImplementation(async ({ where, create }: { where: Row; create: Row }) => {
    const existing = users.find((user) => matches(user, where));
    if (existing) return existing;
    const user = { id: `u${users.length + 1}`, locale: null, ...create };
    users.push(user);
    return user;
  });
  for (const [type, delegate] of Object.entries({
    ein: mock.einApplication, itin: mock.itinApplication, extension: mock.extensionApplication,
  })) {
    delegate.findUnique.mockImplementation(async ({ where }: Query) => matches(applications[type], where) ? { ...applications[type] } : null);
    delegate.updateMany.mockImplementation(async (query: Query) => update(applications[type], query));
  }

  // The fake serializes transactions and rolls failed writes back. Postgres
  // row locking and index enforcement are deferred to the later CI stage.
  let previous = Promise.resolve();
  mock.$transaction.mockImplementation((fn: (db: typeof mock) => Promise<unknown>) => {
    const work = previous.then(async () => {
      const snapshot = structuredClone({ filing, users, applications, tasks });
      try { return await fn(mock); }
      catch (error) {
        ({ filing, users, applications, tasks } = snapshot);
        throw error;
      }
    });
    previous = work.then(() => {}, () => {});
    return work;
  });

  mock.outboxTask.createMany.mockImplementation(async ({ data }: { data: Row[] }) => {
    let count = 0;
    for (const row of data) {
      if (tasks.some((task) => task.dedupeKey === row.dedupeKey)) continue;
      tasks.push({
        id: `task_${String(tasks.length).padStart(2, "0")}`, status: "PENDING", attempts: 0, updatedAt: new Date(),
        leaseToken: null, leaseExpiresAt: null, lastErrorCode: null, filingId: null, applicationId: null,
        runAfter: new Date(), createdAt: new Date(), ...row,
      });
      count++;
    }
    return { count };
  });
  mock.outboxTask.createManyAndReturn.mockImplementation(async (query) => {
    const before = tasks.length;
    await mock.outboxTask.createMany(query);
    return tasks.slice(before).map(({ filingId, kind, dedupeKey }) => ({ filingId, kind, dedupeKey }));
  });
  mock.outboxTask.findFirst.mockImplementation(async ({ where }: Query) => {
    const row = tasks.filter((task) => matches(task, where)).sort((a, b) =>
      Number(a.runAfter) - Number(b.runAfter) || String(a.id).localeCompare(String(b.id)),
    )[0];
    return row ? { ...row } : null;
  });
  mock.outboxTask.findUnique.mockImplementation(async ({ where }: Query) => tasks.find((task) => matches(task, where)) ?? null);
  mock.outboxTask.findMany.mockImplementation(async ({ where }: Query) => tasks.filter((task) => matches(task, where)));
  mock.outboxTask.count.mockImplementation(async ({ where }: Query) => tasks.filter((task) => matches(task, where)).length);
  mock.outboxTask.updateMany.mockImplementation(async (query: Query) => ({
    count: tasks.reduce((count, task) => count + update(task, query).count, 0),
  }));
  mock.outboxTask.deleteMany.mockImplementation(async ({ where }: Query) => {
    const before = tasks.length;
    tasks = tasks.filter((task) => !matches(task, where));
    return { count: before - tasks.length };
  });
  mock.emailLog.findFirst.mockImplementation(async ({ where }: Query) => emailLogs.find((entry) => matches(entry, where)) ?? null);
  mock.emailLog.create.mockImplementation(async ({ data }: { data: Row }) => { emailLogs.push(data); return { id: "log" }; });
  event();
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("standalone extra payments", () => {
  const extraPayment = {
    id: "cs_extra", payment_intent: "pi_extra", amount_total: 9900, customer_email: "extra-buyer@example.test",
    metadata: {
      kind: "extra_payment", product: "additional_year_or_amendment", llcName: "Extra Buyer LLC", orderRef: "Order #42",
    },
  };

  it("emails the admin once across repeated or concurrent deliveries without touching filings or Telegram", async () => {
    const session = event(extraPayment);
    const completed = (id: string) => ({ id, type: "checkout.session.completed", data: { object: session } });
    mock.event.mockReturnValueOnce(completed("evt_1")).mockReturnValueOnce(completed("evt_1"))
      .mockReturnValueOnce(completed("evt_2"));

    const responses = await Promise.all([POST(req()), POST(req()), POST(req())]);
    expect(responses.map(({ status }) => status)).toEqual([200, 200, 200]);
    const bodies = await Promise.all(responses.map((response) => response.json()));
    expect(bodies.map(({ deduplicated }) => deduplicated).sort()).toEqual([false, true, true]);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, options] = fetchMock.mock.calls[0];
    expect(url).toBe("https://api.resend.com/emails");
    const key = "cs_extra:admin_extra_payment";
    expect(options.headers["Idempotency-Key"]).toBe(key);
    const mail = JSON.parse(options.body);
    expect(mail.to).toBe("admin@example.test");
    expect(mail.subject).toBe("[Paid] Additional tax year or amended filing");
    for (const value of ["$99.00", extraPayment.customer_email, extraPayment.metadata.llcName,
      extraPayment.metadata.orderRef, extraPayment.id, extraPayment.payment_intent]) {
      expect(mail.text).toContain(value);
    }
    expect(tasks).toEqual([expect.objectContaining({
      kind: "admin_extra_payment", paymentRef: "pi_extra", status: "DONE", dedupeKey: key,
      payload: {
        amountCents: 9900, currency: "usd", label: "Additional tax year or amended filing",
        customerEmail: extraPayment.customer_email, llcName: extraPayment.metadata.llcName, orderRef: extraPayment.metadata.orderRef,
        sessionId: extraPayment.id, paymentIntentId: extraPayment.payment_intent,
      },
    })]);
    expect(mock.filing.findUnique).not.toHaveBeenCalled();
    expect(mock.filing.updateMany).not.toHaveBeenCalled();
    expect(mock.einApplication.findUnique).not.toHaveBeenCalled();
    expect(mock.generate).not.toHaveBeenCalled();
    expect(mock.adminTelegram).not.toHaveBeenCalled();
    expect(mock.telegram).not.toHaveBeenCalled();
  });

  it.each(["unpaid", "no_payment_required"] as const)("acknowledges a %s session without notifying", async (payment_status) => {
    event({ ...extraPayment, payment_status });
    expect((await POST(req())).status).toBe(200);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(mock.$transaction).not.toHaveBeenCalled();
  });

  it("returns 500 if enqueue fails and lets Stripe retry", async () => {
    event(extraPayment);
    mock.outboxTask.createMany.mockRejectedValueOnce(unavailable());
    expect((await POST(req())).status).toBe(500);
    expect(tasks).toHaveLength(0);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(await (await POST(req())).json()).toEqual({ received: true, deduplicated: false });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("enqueues a paid async completion and retries delivery using the same Resend key", async () => {
    event(extraPayment, "checkout.session.async_payment_succeeded");
    fetchMock.mockRejectedValueOnce(new Error("Connection lost after handing off the request"));
    expect(await (await POST(req())).json()).toEqual({ received: true, deduplicated: false });
    expect(tasks[0]).toMatchObject({ status: "PENDING", attempts: 1 });
    expect(await (await POST(req())).json()).toEqual({ received: true, deduplicated: true });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    await drainOutbox({ budgetMs: 40_000, now: new Date(Number(tasks[0].runAfter) + 1_000) });
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(fetchMock.mock.calls.map(([, options]) => options.headers["Idempotency-Key"]))
      .toEqual(["cs_extra:admin_extra_payment", "cs_extra:admin_extra_payment"]);
    expect(fetchMock.mock.calls[0][1].body).toBe(fetchMock.mock.calls[1][1].body);
    expect(emailLogs.filter(({ status }) => status === "sent")).toHaveLength(1);
    expect(tasks[0]).toMatchObject({ status: "DONE", attempts: 2 });
  });

  it("sends a terminal staff alert with only the session ID and amount after eight failed attempts", async () => {
    event(extraPayment);
    fetchMock.mockImplementation(async (_url, options) => JSON.parse(options.body).subject.startsWith("[Paid]")
      ? new Response("Unavailable", { status: 503 })
      : Response.json({ id: "alert-mail" }));
    expect((await POST(req())).status).toBe(200);
    const payment = tasks[0];
    for (let attempt = 2; attempt <= 8; attempt++) {
      await drainOutbox({ budgetMs: 40_000, now: new Date(Number(payment.runAfter) + 1_000) });
      expect(payment).toMatchObject({ attempts: attempt, status: attempt === 8 ? "FAILED" : "PENDING" });
    }
    expect(tasks[1]).toMatchObject({ kind: "admin.alert", status: "DONE" });
    expect(tasks[1].payload).toEqual({ code: "extra_payment_task_failed", sessionId: "cs_extra", amountCents: 9900, currency: "usd" });
    const lines = ["Extra payment notification needs staff attention", "Checkout: cs_extra", "Amount (minor units): 9900 usd"];
    expect(mock.adminTelegram).toHaveBeenCalledExactlyOnceWith(lines, expect.any(AbortSignal));
    expect(JSON.parse(fetchMock.mock.calls.at(-1)![1].body).text).toBe(lines.join("\n"));
  });

  it("uses the successful email log if the outbox acknowledgement fails", async () => {
    event(extraPayment);
    fetchMock.mockImplementationOnce(async () => {
      expect(tasks[0]).toMatchObject({ status: "LEASED", attempts: 1 });
      mock.outboxTask.updateMany.mockRejectedValueOnce(unavailable());
      return Response.json({ id: "delivered-mail" });
    });
    expect(await (await POST(req())).json()).toEqual({ received: true, deduplicated: false });
    expect(tasks[0]).toMatchObject({ status: "LEASED", attempts: 1 });
    await drainOutbox({ budgetMs: 40_000, now: new Date(Number(tasks[0].leaseExpiresAt) + 1_000) });
    expect(tasks[0]).toMatchObject({ status: "DONE", attempts: 2 });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  const conflicts: Stripe.Metadata[] = [
    { filingId: "filing1" }, { applicationType: "ein", applicationId: "app1" },
    { applicationId: "app1" }, { partnerId: "partner1" }, { partnerId: "" },
    { filingId: "filing1", applicationType: "ein", applicationId: "app1" },
    { product: "other_product" }, { product: "" },
  ];
  it.each(conflicts)("records conflicting metadata as an unmatched payment (%j)", async (conflict) => {
    event({ ...extraPayment, metadata: { ...extraPayment.metadata, ...conflict } });
    expect(await (await POST(req())).json()).toEqual({ received: true, deduplicated: false });
    expect(await (await POST(req())).json()).toEqual({ received: true, deduplicated: true });
    expect(tasks).toEqual([expect.objectContaining({
      kind: "admin.alert", paymentRef: "pi_extra", payload: { code: "orphaned_payment", sessionId: "cs_extra" },
    })]);
    expect(mock.adminTelegram).toHaveBeenCalledExactlyOnceWith([
      "Payment for a missing order — review and refund in Stripe", "Payment: pi_extra", "Checkout: cs_extra",
    ], expect.any(AbortSignal));
    expect(mock.filing.updateMany).not.toHaveBeenCalled();
    expect(mock.einApplication.updateMany).not.toHaveBeenCalled();
  });
});

describe("payment and durable fulfilment", () => {
  it("rolls back the claim when task insertion fails and lets Stripe retry", async () => {
    const supersededAt = new Date("2026-12-01");
    const hidden = { supersededAt, supersededById: "other_filing", adminHidden: true, partnerHidden: true };
    Object.assign(filing, hidden);
    mock.outboxTask.createMany.mockRejectedValueOnce(unavailable());
    expect((await POST(req())).status).toBe(500);
    expect(filing).toMatchObject({ status: "DRAFT", stripePaymentId: null, ...hidden });
    expect(tasks).toHaveLength(0);
    expect(fetchMock).not.toHaveBeenCalled();
    expect((await POST(req())).status).toBe(200);
    expect(filing).toMatchObject({ stripePaymentId: "pi_1", supersededAt: null, supersededById: null, adminHidden: false, partnerHidden: false });
  });

  it("acknowledges a post-commit database failure and lets cron finish the PDF and emails once", async () => {
    mock.generate.mockRejectedValueOnce(unavailable());
    expect((await POST(req())).status).toBe(200);
    expect(filing).toMatchObject({ amountPaid: 14900, stripePaymentId: "pi_1", status: "PAID" });
    expect(tasks.find((task) => task.kind === "filing.generate_pdf")).toMatchObject({
      status: "PENDING", lastErrorCode: "database",
    });
    vi.spyOn(Date, "now").mockReturnValue(Date.now() + 5 * 60_000);
    expect((await cron(cronRequest())).status).toBe(200);
    expect(filing.status).toBe("PDF_GENERATED");
    expect(mock.putPdf).toHaveBeenCalledExactlyOnceWith(expect.any(String), pdf, expect.any(AbortSignal));
    expect(emailLogs.map((row) => row.kind).sort()).toEqual(["admin_new_order", "magic_link", "order_confirmation"]);
    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(fetchMock.mock.calls.map(([, init]) => JSON.parse(init.body).attachments)).toEqual([undefined, undefined, undefined]);
    expect((await POST(req())).status).toBe(200);
    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(tasks).toHaveLength(FILING_TASKS.length);
  });

  it("uses EmailLog after the provider accepted and the DONE write failed", async () => {
    const updateMany = mock.outboxTask.updateMany.getMockImplementation()!;
    mock.outboxTask.updateMany.mockImplementation(async (query: Query) => {
      const task = tasks.find(({ id }) => id === query.where.id);
      if (task?.kind === "filing.magic_link_email" && (query.data as Row).status === "DONE") throw unavailable();
      return updateMany(query);
    });
    expect((await POST(req())).status).toBe(200);
    expect(emailLogs).toHaveLength(1);
    expect(emailLogs[0].kind).toBe("magic_link");
    emailLogs[0].status = "delivered";
    mock.outboxTask.updateMany.mockImplementation(updateMany);
    await drainOutbox({ budgetMs: 45_000, now: new Date(Date.now() + 180_000) });
    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(emailLogs.filter((row) => row.kind === "magic_link")).toHaveLength(1);
    expect(tasks.every((task) => task.status === "DONE")).toBe(true);
  });

  it("claims the same charge only once when the webhook and return lane race", async () => {
    filing.marketingConsent = true;
    mock.retrieve.mockResolvedValue(event());
    const [res, page] = await Promise.all([
      POST(req()),
      FilingDetailPage({ params: { id: "filing1" }, searchParams: { paid: "1" } }),
    ]);
    expect(page).toBeTruthy();
    expect(metaPurchase).toHaveBeenCalledOnce();
    expect(metaPurchase).toHaveBeenCalledWith(expect.objectContaining({
      eventId: "purchase_filing1", amountCents: 14900,
    }));
    expect(mock.retrieve).toHaveBeenCalledWith("cs_1", {}, expect.any(Object));
    expect(res.status).toBe(200);
    expect(mock.outboxTask.createMany).toHaveBeenCalledOnce();
    expect(tasks).toHaveLength(FILING_TASKS.length);
    expect(mock.filing.updateMany.mock.calls.filter(([q]) => (q.data as Row).stripePaymentId)).toHaveLength(1);
    expect(mock.$transaction.mock.calls[0][1]).toMatchObject({ maxWait: 8000 });
    expect(emailLogs.map(({ kind }) => kind)).toContain("magic_link");
    const magicLink = fetchMock.mock.calls.map(([, init]) => JSON.parse(init.body))
      .find(({ html }) => html.includes("auth/token?next=%2Ffilings%2Ffiling1"));
    expect(magicLink).toBeDefined();
  });

  it("binds the Stripe-collected email and queues both customer emails for an unbound filing", async () => {
    filing.userId = null;
    event({ customer_details: stripeCustomer });
    expect((await POST(req())).status).toBe(200);

    const email = "stripe-buyer@example.test";
    expect(mock.user.upsert).toHaveBeenCalledExactlyOnceWith({ where: { email }, update: {}, create: { email } });
    expect(filing).toMatchObject({ userId: "u2", sessionId: "browser-1", stripePaymentId: "pi_1" });
    for (const kind of ["magic_link", "order_confirmation"]) {
      expect(tasks.find((task) => task.kind === `filing.${kind}_email`)).toMatchObject({ filingId: "filing1", status: "DONE" });
      expect(emailLogs.find((row) => row.kind === kind)).toMatchObject({ to: email, status: "sent" });
    }
    expect(mock.makeMagicLink.mock.calls).toEqual([["u2"], ["u2"]]);
    expect(tasks.filter(({ kind }) => ["filing.magic_link_email", "filing.order_confirmation_email"].includes(String(kind))))
      .toMatchObject(Array(2).fill({ payload: { recipientUserId: "u2", recipientEmail: email } }));
    expect(JSON.stringify(tasks.find(({ kind }) => kind === "admin.telegram_paid_order"))).not.toContain(email);
  });

  it("sends a link-free receipt with payment-time amount and currency to the edited address", async () => {
    await recordCheckoutPayment({ kind: "filing", session: event({ amount_total: 12345, currency: "aud" }), source: "redirect" });
    users = [{ ...baseFiling.user, email: "edited@example.test" }];
    filing.amountPaid = 98765;
    await drainOutbox({ budgetMs: 40_000 });
    const paid = fetchMock.mock.calls.map(([, options]) => JSON.parse(options.body));
    const receipt = paid.find(({ to }) => to.includes("edited@example.test"));
    expect(receipt?.text).toContain("A$123.45");
    expect(JSON.stringify(receipt)).not.toContain("/auth/");
    expect(JSON.stringify(paid)).not.toMatch(/987\.65/);
  });

  it.each([false, true])("sends a link-free receipt to the substituted retail email (saved address corrected before delivery: %s)", async (corrected) => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-12T04:05:00Z"));
    users = [{ ...baseFiling.user, email: "bad..saved@example.test" }];
    const session = event({ customer_details: stripeCustomer });
    await recordCheckoutPayment({ kind: "filing", session, source: "redirect" });
    const checkoutEmail = "stripe-buyer@example.test";
    if (corrected) users[0].email = checkoutEmail;
    mock.makeMagicLink.mockReturnValue("https://example.test/auth/synthetic-magic-token");
    await drainOutbox({ budgetMs: 40_000 });

    expect(tasks.some(({ kind }) => kind === "filing.magic_link_email")).toBe(false);
    expect(mock.makeMagicLink).not.toHaveBeenCalled();
    const customerMail = fetchMock.mock.calls.map(([, options]) => JSON.parse(options.body))
      .filter(({ to }) => to.includes(checkoutEmail));
    expect(customerMail).toHaveLength(1);
    expect(customerMail[0].html).toContain("Our team will be in touch.");
    expect(customerMail[0].text).toContain("$149.00");
    expect(JSON.stringify(customerMail)).not.toMatch(/\/auth\/|synthetic-magic-token|href=/);
    expect(JSON.stringify(mock.adminTelegram.mock.calls)).toContain(
      "saved email invalid; receipt sent to the checkout email without a sign-in link; correct the account email, then resend the sign-in link",
    );
  });

  it("marks both customer emails DONE with findings after ownership changes", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-12T04:05:00Z"));
    await recordCheckoutPayment({ kind: "filing", session: event(), source: "redirect" });
    users.push({ id: "u2", email: "new-owner@example.test" });
    filing.userId = "u2";
    await drainOutbox({ budgetMs: 40_000 });
    vi.setSystemTime(Date.now() + 60_000);
    await drainOutbox({ budgetMs: 40_000 });
    const customerMail = tasks.filter(({ kind }) => ["filing.magic_link_email", "filing.order_confirmation_email"].includes(String(kind)));
    expect(customerMail).toMatchObject(Array(2).fill({ status: "DONE", result: { finding: "mail_recipient_changed" } }));
    expect(emailLogs.some(({ kind }) => kind === "magic_link" || kind === "order_confirmation")).toBe(false);
    expect(tasks.filter(({ kind }) => kind === "admin.alert").map(({ status }) => status)).toEqual(["DONE", "DONE"]);
    expect(mock.adminTelegram).toHaveBeenCalledTimes(2);
    expect(JSON.stringify(mock.adminTelegram.mock.calls)).not.toMatch(/@example|Private/);
  });

  it("freezes application receipt values too", async () => {
    const session = event({ metadata: { applicationType: "extension", applicationId: "app1" }, amount_total: 23500, currency: "aud" });
    await recordCheckoutPayment({ kind: "application", session, source: "webhook" });
    Object.assign(applications.extension, { amountPaid: 99900, email: "edited@example.test" });
    const confirmation = vi.spyOn(email, "sendExtensionApplicationConfirmationEmail");
    const admin = vi.spyOn(email, "sendExtensionApplicationAdminEmail");
    await drainOutbox({ budgetMs: 40_000 });
    const frozen = expect.objectContaining({ email: baseFiling.user.email, amountPaidCents: 23500, currency: "aud" });
    expect(confirmation).toHaveBeenCalledWith(frozen);
    expect(admin).toHaveBeenCalledWith(frozen);
  });

  it.each([
    ["bad..saved@example.test", "mail_no_valid_email"],
    ["", "mail_no_valid_email"],
    [null, "mail_recipient_missing"],
  ])("keeps Form 7004 payment and admin mail when the customer email is %j", async (address, finding) => {
    applications.extension.email = address;
    event({ metadata: { applicationType: "extension", applicationId: "app1" }, amount_total: 23500 });
    const confirmation = vi.spyOn(email, "sendExtensionApplicationConfirmationEmail");

    expect((await POST(req())).status).toBe(200);

    expect(applications.extension).toMatchObject({ stripePaymentId: "pi_1", status: "IN_REVIEW", amountPaid: 23500 });
    expect(confirmation).not.toHaveBeenCalled();
    const customerTask = tasks.find(({ kind }) => kind === "application.customer_paid_email");
    expect(customerTask).toMatchObject({ status: "DONE", result: { finding } });
    expect(tasks).toContainEqual(expect.objectContaining({
      kind: "admin.alert", payload: { code: finding, taskId: customerTask?.id },
    }));
    expect(emailLogs).toContainEqual(expect.objectContaining({
      kind: "admin_extension_application", status: "sent", to: "admin@example.test",
    }));
    const adminMail = fetchMock.mock.calls.map(([, options]) => JSON.parse(options.body))
      .find(({ subject }) => subject.includes("[Form 7004]"));
    expect(adminMail).toMatchObject({ to: "admin@example.test", reply_to: "support@form5472prep.com" });
  });

  it.each(["ein", "itin"])("holds the %s confirmation when the saved email changes before delivery", async (type) => {
    const session = event({ metadata: { applicationType: type, applicationId: "app1" } });
    await recordCheckoutPayment({ kind: "application", session, source: "webhook" });
    mock.makeMagicLink.mockImplementationOnce(() => {
      users = [{ ...baseFiling.user, email: "edited@example.test" }];
      return "https://example.test/auth/token";
    });

    await drainOutbox({ budgetMs: 40_000 });

    const confirmation = tasks.find(({ kind }) => kind === "application.customer_paid_email");
    expect(confirmation).toMatchObject({ status: "DONE", result: { finding: "mail_recipient_changed" } });
    expect(tasks).toContainEqual(expect.objectContaining({ kind: "admin.alert", payload: {
      code: "mail_recipient_changed", taskId: confirmation?.id,
    } }));
    expect(mock.user.findUnique).toHaveBeenCalledWith({ where: { id: app.userId }, select: { email: true } });
    expect(emailLogs.map(({ kind }) => kind)).toContain(`admin_${type}_application`);
    expect(emailLogs.map(({ kind }) => kind)).not.toContain(`${type}_application_confirmation`);
    expect(fetchMock.mock.calls.map(([, options]) => options.body).join(" ")).not.toContain("/auth/token");
  });

  it.each([false, true])("uses the generation result for confirmation copy without reading R2 (SSN: %s)", async (hasSsn) => {
    filing.ownerSsnCiphertext = hasSsn ? "encrypted-placeholder" : null;
    mock.getPdf.mockRejectedValueOnce(new Error("R2 unavailable"));
    const send = vi.spyOn(email, "sendOrderConfirmationEmail");
    expect((await POST(req())).status).toBe(200);
    expect(send).toHaveBeenCalledWith(expect.objectContaining({ packageGenerated: !hasSsn }));
    expect(mock.getPdf).not.toHaveBeenCalled();
    const confirmation = fetchMock.mock.calls.map(([, options]) => JSON.parse(options.body))
      .find(({ subject }) => subject === emailLogs.find(({ kind }) => kind === "order_confirmation")?.subject);
    expect(confirmation).toBeDefined();
    expect(confirmation.subject).toMatch(hasSsn ? /^Order confirmed/ : /^Your Form 5472 filing package is in review$/);
    expect(confirmation.attachments).toBeUndefined();
    expect(filing.reviewApprovedPdfKey).toBeNull();
  });

  it.each([undefined, new Date("2026-11-28")])("uses package-in-review copy for an existing legacy PDF (backfill cutoff: %s)", async (legacySince) => {
    Object.assign(filing, { status: "PDF_GENERATED", paidAt: new Date("2026-12-01"), generatedPdfKey: "legacy-key" });
    await recordCheckoutPayment({ kind: "filing", session: event(), source: "redirect", legacySince });
    await drainOutbox({ budgetMs: 40_000 });
    const confirmation = fetchMock.mock.calls.map(([, options]) => JSON.parse(options.body))
      .find(({ subject }) => subject === emailLogs.find(({ kind }) => kind === "order_confirmation")?.subject);
    expect(confirmation).toMatchObject({ subject: "Your Form 5472 filing package is in review" });
    expect(confirmation.text).not.toContain("being prepared");
    expect(confirmation.attachments).toBeUndefined();
    expect(mock.getPdf).not.toHaveBeenCalled();
  });

  it("lets staff sends satisfy matching pending and leased mail tasks", async () => {
    await recordCheckoutPayment({ kind: "filing", session: event(), source: "redirect" });
    tasks = tasks.filter(({ kind }) => kind === "filing.magic_link_email" || kind === "filing.order_confirmation_email");
    const [magic, confirmation] = tasks;
    confirmation.status = "LEASED";
    confirmation.leaseExpiresAt = new Date(Date.now() - 1_000);
    const { id, email: recipient } = baseFiling.user;
    const staffResendUserId = id;
    await email.sendMagicLinkEmail(recipient, "https://example.test/link", "Private LLC", undefined, baseFiling.id, "en", { staffResendUserId });
    await email.sendOrderConfirmationEmail({
      email: recipient, filingId: baseFiling.id, llcName: baseFiling.llcName, taxYears: baseFiling.taxYears,
      tier: "standard", amountPaidCents: 14900, faxService: true, portalLink: "https://example.test/link", staffResendUserId,
    });

    expect(emailLogs).toMatchObject([
      { kind: "magic_link", status: "sent", idempotencyKey: magic.dedupeKey },
      { kind: "order_confirmation", status: "sent", idempotencyKey: confirmation.dedupeKey },
    ]);
    await drainOutbox({ budgetMs: 40_000 });
    expect(tasks).toMatchObject([{ status: "DONE" }, { status: "DONE" }]);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it.each(["failed send", "completed task"])("leaves the outbox key off a staff resend for a %s", async (scenario) => {
    await recordCheckoutPayment({ kind: "filing", session: event(), source: "redirect" });
    const task = tasks.find(({ kind }) => kind === "filing.magic_link_email")!;
    if (scenario === "completed task") task.status = "DONE";
    const recipient = baseFiling.user.email;
    const send = () => email.sendMagicLinkEmail(recipient, "https://example.test/link", "Private LLC", undefined, baseFiling.id, "en", {
      staffResendUserId: baseFiling.user.id,
    });
    if (scenario === "failed send") {
      fetchMock.mockResolvedValueOnce(new Response("unavailable", { status: 503 }));
      await expect(send()).rejects.toThrow("Resend send failed");
    } else {
      await send();
    }
    expect(emailLogs).toHaveLength(1);
    expect(emailLogs[0].idempotencyKey).toBeUndefined();
  });

  it("sends to the corrected saved address without claiming the old recipient's outbox key", async () => {
    await recordCheckoutPayment({ kind: "filing", session: event(), source: "redirect" });
    const task = tasks.find(({ kind }) => kind === "filing.magic_link_email")!;
    const corrected = "corrected@example.test";
    users = [{ ...baseFiling.user, email: corrected }];

    await expect(email.sendMagicLinkEmail(corrected, "https://example.test/auth/token", "Private LLC", undefined,
      baseFiling.id, "en", { staffResendUserId: baseFiling.user.id })).resolves.toMatchObject({ id: expect.any(String) });

    expect(fetchMock).toHaveBeenCalledOnce();
    expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toMatchObject({ to: corrected });
    expect(emailLogs).toMatchObject([{ kind: "magic_link", to: corrected, status: "sent" }]);
    expect(emailLogs[0].idempotencyKey).toBeUndefined();
    expect(task).toMatchObject({ status: "PENDING", payload: { recipientEmail: baseFiling.user.email } });
  });

  it.each(["magic_link", "order_confirmation"])("holds a staff %s resend if the saved address changed", async (kind) => {
    const { id, email: recipient } = baseFiling.user;
    users = [{ ...baseFiling.user, email: "edited@example.test" }];
    const portalLink = "https://example.test/auth/token";
    const result = kind === "magic_link"
      ? await email.sendMagicLinkEmail(recipient, portalLink, "Private LLC", undefined, baseFiling.id, "en", { staffResendUserId: id })
      : await email.sendOrderConfirmationEmail({
        email: recipient, filingId: baseFiling.id, llcName: baseFiling.llcName, taxYears: baseFiling.taxYears,
        tier: "standard", amountPaidCents: 14900, faxService: true, portalLink, staffResendUserId: id,
      });
    expect(result).toEqual({ recipientChanged: true });
    expect(emailLogs).toHaveLength(0);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("sends the payment confirmation when Stripe cannot supply a receipt URL", async () => {
    mock.receipt.mockRejectedValueOnce(new Error("Stripe lookup unavailable"));
    const send = vi.spyOn(email, "sendOrderConfirmationEmail");
    expect((await POST(req())).status).toBe(200);
    expect(send).toHaveBeenCalledWith(expect.objectContaining({ receiptUrl: null }));
    expect(emailLogs.find(({ kind }) => kind === "order_confirmation")).toMatchObject({ status: "sent" });
  });

  it("checks EmailLog before any filing, PDF or Stripe lookup on a confirmation retry", async () => {
    await recordCheckoutPayment({ kind: "filing", session: event(), source: "redirect" });
    tasks = tasks.filter(({ kind }) => kind === "filing.order_confirmation_email");
    emailLogs = [{ idempotencyKey: tasks[0].dedupeKey, status: "delivered" }];
    mock.filing.findUnique.mockClear().mockRejectedValueOnce(unavailable());
    await drainOutbox({ budgetMs: 40_000 });
    expect(mock.emailLog.findFirst).toHaveBeenCalledOnce();
    expect(mock.filing.findUnique).not.toHaveBeenCalled();
    expect(mock.outboxTask.findUnique).not.toHaveBeenCalled();
    expect(mock.receipt).not.toHaveBeenCalled();
    expect(fetchMock).not.toHaveBeenCalled();
    expect(tasks[0]).toMatchObject({ status: "DONE" });
  });

  it.each(["owner", "partner"])("holds a confirmation when the %s changes during the receipt lookup", async (changed) => {
    await recordCheckoutPayment({ kind: "filing", session: event(), source: "redirect" });
    tasks = tasks.filter(({ kind }) => kind === "filing.order_confirmation_email");
    mock.receipt.mockImplementationOnce(async () => {
      if (changed === "owner") filing.userId = "new-owner";
      else Object.assign(filing, { partnerId: "new-partner", partner: { email: "new-partner@example.test" } });
      return { latest_charge: null };
    });
    await drainOutbox({ budgetMs: 40_000 });
    expect(tasks[0]).toMatchObject({ status: "DONE", result: { finding: "mail_recipient_changed" } });
    expect(tasks[1]).toMatchObject({ kind: "admin.alert", payload: { code: "mail_recipient_changed", taskId: tasks[0].id } });
    expect(emailLogs.some(({ kind }) => kind === "order_confirmation")).toBe(false);
  });

  it("sends a receipt without a sign-in link when the saved address changes during the Stripe lookup", async () => {
    vi.useFakeTimers({ toFake: ["Date", "performance", "setTimeout", "clearTimeout"] });
    vi.setSystemTime(new Date("2026-12-12T04:05:00Z"));
    await recordCheckoutPayment({ kind: "filing", session: event(), source: "redirect" });
    tasks = tasks.filter(({ kind }) => kind === "filing.order_confirmation_email");

    let startLookup!: () => void;
    const lookupStarted = new Promise<void>((resolve) => { startLookup = resolve; });
    let finishLookup!: () => void;
    mock.receipt.mockImplementationOnce(async () => {
      await new Promise<void>((resolve) => {
        finishLookup = resolve;
        startLookup();
      });
      return { latest_charge: null };
    });
    const drained = drainOutbox({ budgetMs: 40_000 });
    await Promise.race([lookupStarted, drained.then(() => {
      throw new Error("Outbox drained before the Stripe lookup started");
    })]);
    users = [{ ...baseFiling.user, email: "edited@example.test" }];
    finishLookup();
    expect(await drained).toEqual({ done: 2, failed: 0, pending: 0 });

    expect(emailLogs).toMatchObject([
      { kind: "order_confirmation", to: "edited@example.test", status: "sent" },
      { kind: "admin_payment_alert", subject: "Saved email changed — confirmation limited to a link-free receipt" },
    ]);
    expect(tasks[1]).toMatchObject({ kind: "admin.alert", status: "DONE", payload: {
      code: "mail_recipient_changed", taskId: tasks[0].id, receiptOnly: true,
    } });
    expect(mock.makeMagicLink).not.toHaveBeenCalled();
    expect(fetchMock.mock.calls[0][1].body).not.toContain("/auth/");
  });

  it.each(["magic_link", "order_confirmation"])("checks the saved address at the final %s lookup", async (kind) => {
    await recordCheckoutPayment({ kind: "filing", session: event(), source: "redirect" });
    tasks = tasks.filter((task) => task.kind === `filing.${kind}_email`);
    mock.makeMagicLink.mockImplementationOnce(() => {
      users = [{ ...baseFiling.user, email: "edited@example.test" }];
      return "https://example.test/auth/token";
    });

    await drainOutbox({ budgetMs: 40_000 });

    expect(mock.makeMagicLink).toHaveBeenCalledOnce();
    expect(tasks[0]).toMatchObject({ status: "DONE", result: { finding: "mail_recipient_changed" } });
    expect(emailLogs.some((row) => row.kind === kind)).toBe(false);
    const deliveries = fetchMock.mock.calls.map(([, options]) => JSON.parse(options.body));
    expect(deliveries.some(({ to }) => to.includes(baseFiling.user.email))).toBe(false);
  });

  it("sends sign-in links when the saved address changes only in case", async () => {
    await recordCheckoutPayment({ kind: "filing", session: event(), source: "redirect" });
    users = [{ ...baseFiling.user, email: baseFiling.user.email.toUpperCase() }];

    await drainOutbox({ budgetMs: 40_000 });

    for (const kind of ["magic_link", "order_confirmation"]) {
      expect(emailLogs.find((row) => row.kind === kind)).toMatchObject({ to: baseFiling.user.email, status: "sent" });
    }
    expect(mock.makeMagicLink).toHaveBeenCalledTimes(2);
  });

  it("uses the partner from the one final routing lookup for delivery", async () => {
    Object.assign(filing, { partnerId: "p1", partner: { email: "prior@example.test" } });
    await recordCheckoutPayment({ kind: "filing", session: event(), source: "redirect" });
    tasks = tasks.filter(({ kind }) => kind === "filing.order_confirmation_email");
    mock.filing.findUnique.mockClear();
    mock.receipt.mockImplementationOnce(async () => {
      filing.partner = { email: "current@example.test" };
      return { latest_charge: null };
    });
    await drainOutbox({ budgetMs: 40_000 });
    expect(mock.filing.findUnique).toHaveBeenCalledOnce(); // Content.
    const routing = mock.$queryRaw.mock.calls.filter(([sql]) => sql.join("").includes('LEFT JOIN "Partner"'));
    expect(routing).toEqual([[expect.arrayContaining([expect.stringContaining('f."userId", f."partnerId", p."email"')]), filing.id]]);
    expect(emailLogs).toMatchObject([{ kind: "order_confirmation", to: "current@example.test", status: "sent" }]);
  });

  it.each(["bad..partner@example.test", "", null])("keeps payment and admin mail when the final partner destination is %j", async (address) => {
    Object.assign(filing, { partnerId: "p1", partner: { email: "partner@example.test" } });
    mock.receipt.mockImplementationOnce(async () => {
      filing.partner = { email: address };
      return { latest_charge: null };
    });

    expect((await POST(req())).status).toBe(200);

    expect(filing).toMatchObject({ stripePaymentId: "pi_1", amountPaid: 14900 });
    const customerTask = tasks.find(({ kind }) => kind === "filing.order_confirmation_email");
    expect(customerTask).toMatchObject({ status: "DONE", result: { finding: "mail_partner_email_invalid" } });
    expect(tasks).toContainEqual(expect.objectContaining({
      kind: "admin.alert", payload: { code: "mail_partner_email_invalid", taskId: customerTask?.id },
    }));
    expect(emailLogs).toContainEqual(expect.objectContaining({ kind: "admin_new_order", status: "sent" }));
    expect(new Set(fetchMock.mock.calls.map(([, options]) => JSON.parse(options.body).to))).toEqual(new Set(["admin@example.test"]));
  });

  it.each(["missing key", "preview directory", "sandbox response", "preview response"])(
    "retries a production outbox email with %s",
    async (mode) => {
      vi.stubEnv("VERCEL_ENV", "production");
      if (mode === "missing key") vi.stubEnv("RESEND_API_KEY", undefined);
      if (mode === "preview directory") vi.stubEnv("EMAIL_PREVIEW_DIR", "/unused-outbox-preview");
      if (mode.endsWith("response")) {
        fetchMock.mockResolvedValueOnce(Response.json({ [mode.split(" ")[0]]: true }));
      }
      await recordCheckoutPayment({ kind: "filing", session: event(), source: "redirect" });
      tasks = tasks.filter(({ kind }) => kind === "filing.magic_link_email");
      await drainOutbox({ budgetMs: 40_000 });
      expect(tasks[0]).toMatchObject({ status: "PENDING", attempts: 1, lastErrorCode: "handler_failed" });
      expect(emailLogs).toHaveLength(0);
      expect(fetchMock).toHaveBeenCalledTimes(mode.endsWith("response") ? 1 : 0);
    },
  );

  it.each([undefined, "preview"])("preserves the email stub outside production (VERCEL_ENV: %s)", async (env) => {
    vi.stubEnv("VERCEL_ENV", env);
    vi.stubEnv("RESEND_API_KEY", undefined);
    vi.spyOn(console, "log").mockImplementation(() => {});
    await recordCheckoutPayment({ kind: "filing", session: event(), source: "redirect" });
    tasks = tasks.filter(({ kind }) => kind === "filing.magic_link_email");
    await drainOutbox({ budgetMs: 40_000 });
    expect(tasks[0]).toMatchObject({ status: "DONE" });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("keeps the bound filing user and sends both customer emails to that user", async () => {
    event({ customer_details: stripeCustomer });
    expect((await POST(req())).status).toBe(200);

    expect(mock.user.upsert).not.toHaveBeenCalled();
    expect(mock.filing.updateMany.mock.calls.some(([query]) => "userId" in query.data)).toBe(false);
    expect(filing.userId).toBe("u1");
    for (const kind of ["magic_link", "order_confirmation"]) {
      expect(emailLogs.find((row) => row.kind === kind)).toMatchObject({ to: baseFiling.user.email, status: "sent" });
    }
  });

  it("acknowledges a Telegram failure and keeps the IDs-only task for retry", async () => {
    mock.telegram.mockResolvedValue(false);
    expect((await POST(req())).status).toBe(200);
    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(tasks.find((task) => task.kind === "admin.telegram_paid_order")).toMatchObject({
      status: "PENDING", lastErrorCode: "telegram_delivery",
    });
    expect(JSON.stringify(mock.telegram.mock.calls)).not.toMatch(/Private|customer@example/);
  });

  it("skips generation if staff already prepared the package", async () => {
    Object.assign(filing, { status: "PDF_GENERATED", generatedPdfKey: "staff-key" });
    expect((await POST(req())).status).toBe(200);
    expect(mock.generate).not.toHaveBeenCalled();
    expect(filing.generatedPdfKey).toBe("staff-key");
    expect(tasks.find(({ kind }) => kind === "filing.generate_pdf")?.result).toEqual({ skipped: "superseded" });
  });

  it.each([
    ["PDF_GENERATED", null], ["PDF_GENERATED", ""], ["SIGNATURE_PENDING", null],
  ])("repairs a missing PDF only if the filing has not advanced (%s, key %j)", async (status, generatedPdfKey) => {
    Object.assign(filing, { status, generatedPdfKey });
    expect((await POST(req())).status).toBe(200);
    const generation = tasks.find(({ kind }) => kind === "filing.generate_pdf");
    if (status === "PDF_GENERATED") {
      expect(filing.generatedPdfKey).toEqual(expect.any(String));
      expect(generation).toMatchObject({ status: "DONE", result: { pdfKey: filing.generatedPdfKey } });
    } else {
      expect(mock.generate).not.toHaveBeenCalled();
      expect(generation?.result).toEqual({ skipped: "superseded" });
    }
  });

  it.each([
    ["a missing formation date", { llcDateIncorporated: null }, "PDF_MISSING_FORMATION_DATE", false],
    ["a PDF_GENERATED filing missing its PDF and formation date", { status: "PDF_GENERATED", llcDateIncorporated: null }, "PDF_MISSING_FORMATION_DATE", false],
    ["the multiple-member assertion", { llcMemberCount: 2 }, "PDF_INPUT_NEEDS_REVIEW", true],
  ] as const)("finishes generation with a staff finding for %s and still sends the receipt", async (_, fields, finding, callsGenerator) => {
    Object.assign(filing, fields);
    if (callsGenerator) {
      const actual = await vi.importActual<typeof import("@/lib/pdf/generatePackage")>("@/lib/pdf/generatePackage");
      mock.generate.mockImplementationOnce(actual.generatePackage);
    }
    expect((await POST(req())).status).toBe(200);
    expect(mock.putPdf).not.toHaveBeenCalled();
    expect(filing).toMatchObject({
      status: "status" in fields ? fields.status : "PAID", generatedPdfKey: null, preflightStatus: "failed", preflightPdfKey: null,
      preflightFailures: [{ id: finding, message: expect.any(String) }],
    });
    const generation = tasks.find(({ kind }) => kind === "filing.generate_pdf")!;
    expect(generation).toMatchObject({ status: "DONE", result: { finding }, attempts: 1, lastErrorCode: null });
    expect(tasks.filter(({ kind }) => kind === "admin.alert")).toMatchObject([{
      status: "DONE", filingId: "filing1", paymentRef: "pi_1",
      payload: { code: "pdf_generation_needs_review", taskId: generation.id },
    }]);
    const alertLines = [
      "PDF generation needs staff review", "Order: filing1", "Payment: pi_1", `Task: ${generation.id}`,
      "https://example.test/admin/filings/filing1",
    ];
    expect(mock.adminTelegram).toHaveBeenCalledExactlyOnceWith(alertLines, expect.any(AbortSignal));
    const messages = fetchMock.mock.calls.map(([, init]) => JSON.parse(init.body));
    expect(messages.find(({ subject }) => subject === alertLines[0])).toMatchObject({ text: alertLines.join("\n") });
    expect(emailLogs.find(({ kind }) => kind === "order_confirmation")).toMatchObject({ status: "sent" });
    expect(messages.every(({ attachments }) => attachments === undefined)).toBe(true);

    expect(await drainOutbox({ budgetMs: 45_000, now: new Date(Date.now() + 30 * 60_000) })).toEqual({ done: 0, failed: 0, pending: 0 });
    expect(mock.generate).toHaveBeenCalledTimes(callsGenerator ? 1 : 0);
    expect(mock.adminTelegram).toHaveBeenCalledOnce();
    expect(generation.attempts).toBe(1);
  });

  it("generates the paid filing PDF with a blank EIN, records the staff warning, and sends the receipt", async () => {
    filing.llcEin = "";
    const { generatePackage } = await vi.importActual<typeof import("@/lib/pdf/generatePackage")>("@/lib/pdf/generatePackage");
    const { runPreflight } = await vi.importActual<typeof preflight>("@/lib/pdf/preflight");
    mock.generate.mockImplementationOnce(generatePackage);
    vi.spyOn(preflight, "runPreflight").mockImplementationOnce(runPreflight);
    const receiptUrl = "https://example.test/receipt";
    mock.receipt.mockResolvedValueOnce({ latest_charge: { receipt_url: receiptUrl } });
    const confirmation = vi.spyOn(email, "sendOrderConfirmationEmail");

    expect((await POST(req())).status).toBe(200);

    expect(mock.putPdf).toHaveBeenCalledExactlyOnceWith(filing.generatedPdfKey, expect.any(Uint8Array), expect.any(AbortSignal));
    expect(filing).toMatchObject({
      status: "PDF_GENERATED", generatedPdfKey: expect.any(String), preflightPdfKey: filing.generatedPdfKey,
      preflightWarnings: expect.arrayContaining([{ id: "W48", message: "Confirm the LLC's EIN." }]),
      preflightFailures: expect.arrayContaining([expect.objectContaining({ id: "A53" })]),
    });
    expect(tasks.find(({ kind }) => kind === "filing.generate_pdf")).toMatchObject({
      status: "DONE", result: { pdfKey: filing.generatedPdfKey },
    });
    expect(confirmation).toHaveBeenCalledWith(expect.objectContaining({ receiptUrl }));
    expect(emailLogs.find(({ kind }) => kind === "order_confirmation")).toMatchObject({ status: "sent" });
  });

  it("records an unsupported stored tax year as a deterministic finding", async () => {
    filing.taxYears = [1990];
    const actual = await vi.importActual<typeof import("@/lib/pdf/generatePackage")>("@/lib/pdf/generatePackage");
    mock.generate.mockImplementationOnce(actual.generatePackage);
    expect((await POST(req())).status).toBe(200);
    expect(filing.preflightFailures).toMatchObject([{ id: "PDF_UNSUPPORTED_TAX_YEAR" }]);
    expect(tasks.find(({ kind }) => kind === "filing.generate_pdf")).toMatchObject({ status: "DONE", attempts: 1 });
  });

  it("classifies an invalid signer-title placement as a deterministic finding", async () => {
    const doc = await PDFDocument.create();
    const font = await doc.embedFont(StandardFonts.Helvetica);
    const stamp = () => signerTitleStampPlacement(
      { left: 0, right: 20, measuredField: "title", baselineY: 0 }, font, "Sole Member",
    );
    expect(stamp).toThrow(PackageDataError);
    mock.generate.mockImplementationOnce(stamp);
    expect((await POST(req())).status).toBe(200);
    expect(filing.preflightFailures).toMatchObject([{ id: "PDF_SIGNER_TITLE" }]);
    expect(tasks.find(({ kind }) => kind === "filing.generate_pdf")).toMatchObject({ status: "DONE" });
  });

  it("keeps generation retryable if the transaction cannot save the staff alert", async () => {
    filing.llcDateIncorporated = null;
    const createMany = mock.outboxTask.createMany.getMockImplementation()!;
    mock.outboxTask.createMany.mockImplementationOnce(createMany).mockRejectedValueOnce(unavailable());
    expect((await POST(req())).status).toBe(200);
    expect(filing.preflightFailures).toBeUndefined();
    expect(tasks.find(({ kind }) => kind === "filing.generate_pdf")).toMatchObject({
      status: "PENDING", lastErrorCode: "database",
    });
    expect(mock.adminTelegram).not.toHaveBeenCalled();

    await drainOutbox({ budgetMs: 45_000, now: new Date(Date.now() + 5 * 60_000) });
    expect(filing.preflightFailures).toMatchObject([{ id: "PDF_MISSING_FORMATION_DATE" }]);
    expect(tasks.find(({ kind }) => kind === "filing.generate_pdf")).toMatchObject({
      status: "DONE", result: { finding: "PDF_MISSING_FORMATION_DATE" }, attempts: 2,
    });
    expect(mock.adminTelegram).toHaveBeenCalledOnce();
  });

  it("routes partner-client mail through the white-label guard and enqueues the overpayment alert", async () => {
    Object.assign(filing, { partnerId: "partner1", partner: { email: "partner@example.test" } });
    event({ amount_total: 24800 });
    expect((await POST(req())).status).toBe(200);
    expect(tasks.find((task) => task.kind === "admin.alert")).toMatchObject({
      payload: { code: "overpaid", differenceCents: 10000 },
    });
    expect(emailLogs.find(({ kind }) => kind === "order_confirmation")).toMatchObject({ to: "partner@example.test" });
    expect(emailLogs.find(({ kind }) => kind === "magic_link")).toMatchObject({ status: "dropped" });
    expect(JSON.stringify(mock.adminTelegram.mock.calls)).not.toMatch(/Private|customer@example/);
  });

  it("reports the partner refund alert when backfill claims a legacy payment with all other effects complete", async () => {
    Object.assign(filing, {
      status: "PDF_GENERATED", paidAt: new Date("2026-12-01"), generatedPdfKey: "existing", partnerId: "partner1",
    });
    emailLogs = ["order_confirmation", "magic_link", "admin_new_order"].map((kind) => ({ kind, status: "sent" }));
    const session = event({ amount_total: 24800 });
    const claim = () => recordCheckoutPayment({ kind: "filing", session, source: "redirect", legacySince: new Date("2026-11-28") });
    const result = await claim();
    expect(result).toMatchObject({
      claimed: true, tasksEnqueued: 1,
      enqueued: [{ filingId: filing.id, kind: "admin.alert", dedupeKey: "pay:pi_1:admin.alert:overpaid" }],
    });
    expect(tasks).toMatchObject([{ payload: { code: "overpaid", differenceCents: 10000 } }]);
    await expect(claim()).resolves.toMatchObject({ claimed: false, tasksEnqueued: 0 });
  });

  it.each([
    [5000, 14800, false], [10000, 14800, false], [18000, 14800, true], [18000, 6800, false],
  ])("uses a $%i-cent promo to reconcile a %i-cent partner payment", async (promo, amount, overpaid) => {
    Object.assign(filing, { partnerId: "partner1", partner: { email: "partner@example.test" }, funnelSource: "active-promo" });
    mock.promoDiscount.mockReturnValue(promo);
    event({ amount_total: amount });
    expect((await POST(req())).status).toBe(200);
    expect(mock.promoDiscount).toHaveBeenCalledWith("active-promo", 24800);
    expect(tasks.some(({ kind }) => kind === "admin.alert")).toBe(overpaid);
  });

  it.each(["ein", "itin", "extension"])("records %s payment without overwriting a staff status", async (type) => {
    const status = type === "extension" ? "CANCELLED" : "DOCS_REQUESTED";
    applications[type].status = status;
    event({ metadata: { applicationType: type, applicationId: "app1" } }, "checkout.session.async_payment_succeeded");
    expect((await POST(req())).status).toBe(200);
    expect(applications[type]).toMatchObject({ stripePaymentId: "pi_1", amountPaid: 14900, status });
    expect(tasks.find((task) => task.kind === "admin.alert")).toMatchObject({
      payload: { code: "paid_unexpected_status", status },
    });
    expect(emailLogs.map(({ kind }) => kind)).toEqual(expect.arrayContaining([
      `admin_${type}_application`, `${type}_application_confirmation`,
    ]));
    expect((await POST(req())).status).toBe(200);
    expect(mock.outboxTask.createMany).toHaveBeenCalledOnce();
  });

  it("promotes a payable application to IN_REVIEW", async () => {
    event({ metadata: { applicationType: "extension", applicationId: "app1" } });
    expect((await POST(req())).status).toBe(200);
    expect(applications.extension.status).toBe("IN_REVIEW");
    expect(tasks.some((task) => task.kind === "admin.alert")).toBe(false);
  });

  it.each([
    ["stale_session", { stripeSessionId: "cs_new" }],
    ["duplicate_charge", { stripePaymentId: "pi_old", status: "PAID" }],
    ["orphaned_payment", { id: "different_filing" }],
  ] as const)("enqueues only the staff alert for %s", async (code, fields) => {
    Object.assign(filing, fields);
    expect((await POST(req())).status).toBe(200);
    expect(tasks).toHaveLength(1);
    expect(tasks[0]).toMatchObject({ kind: "admin.alert", payload: { code } });
    expect((await POST(req())).status).toBe(200);
    expect(tasks).toHaveLength(1);
    expect(fetchMock).toHaveBeenCalledOnce();
    expect(mock.filing.updateMany).not.toHaveBeenCalled();
  });

  it("acknowledges a paid legacy row without retroactively sending mail", async () => {
    filing.stripePaymentId = "pi_1";
    expect((await POST(req())).status).toBe(200);
    expect(tasks).toHaveLength(0);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("clears draft archive markers when a webhook claims a legacy redirect payment", async () => {
    const paidAt = new Date("2026-12-01");
    Object.assign(filing, { status: "PAID", paidAt, adminHidden: true, supersededAt: paidAt, supersededById: "other_filing" });
    await expect(recordCheckoutPayment({ kind: "filing", session: event(), source: "webhook" }))
      .resolves.toMatchObject({ claimed: true });
    expect(filing).toMatchObject({
      status: "PAID", paidAt, stripePaymentId: "pi_1", adminHidden: false, supersededAt: null, supersededById: null,
    });
  });

  it("claims a zero-amount checkout once", async () => {
    Object.assign(filing, { adminHidden: true, supersededAt: new Date("2026-12-01"), supersededById: "other_filing" });
    event({ payment_status: "no_payment_required", payment_intent: null, amount_total: 0, livemode: false });
    expect((await POST(req())).status).toBe(200);
    expect((await POST(req())).status).toBe(200);
    expect(filing).toMatchObject({ stripePaymentId: "nopay:cs_1", amountPaid: 0, adminHidden: false, supersededAt: null, supersededById: null });
    expect(mock.outboxTask.createMany).toHaveBeenCalledOnce();
    expect(mock.telegram).not.toHaveBeenCalled();
  });

  it.each([null, {}, { applicationType: "ein" }, { applicationType: "unknown", applicationId: "absent" },
    { applicationType: "ein", applicationId: "absent" }])(
    "persists a deduped orphan alert for an unmatched paid session (%j)", async (metadata) => {
      event({ metadata: metadata as Stripe.Metadata | null });
      mock.adminTelegram.mockResolvedValue(false);
      expect((await POST(req())).status).toBe(200);
      expect((await POST(req())).status).toBe(200);
      expect(tasks).toMatchObject([{
        kind: "admin.alert", dedupeKey: "pay:pi_1:admin.alert:orphaned_payment", status: "PENDING",
        payload: { code: "orphaned_payment", sessionId: "cs_1" },
      }]);
    },
  );

  it.each([
    ["webhook", "webhook first"],
    ["webhook", "backfill first"],
    ["redirect", "redirect first"],
    ["redirect", "backfill first"],
  ] as const)("deduplicates the legacy $0 %s and backfill race (%s)", async (source, order) => {
    const since = new Date("2026-11-28");
    const hidden = { adminHidden: true, supersededAt: new Date("2026-12-01"), supersededById: "other_filing" };
    Object.assign(filing, { status: "PAID", paidAt: new Date("2026-12-01"), generatedPdfKey: "existing", ...hidden });
    emailLogs = [{ kind: "order_confirmation", status: "delivered" }, { kind: "magic_link", status: "sent" },
      { kind: "admin_new_order", status: "failed" }];
    const session = event({ payment_status: "no_payment_required", payment_intent: null, amount_total: 0 });
    const redeliver = () => recordCheckoutPayment({ kind: "filing", session, source });
    const backfill = () => recordCheckoutPayment({ kind: "filing", session, source: "redirect", legacySince: since });
    const calls = order === "backfill first" ? [backfill(), redeliver()] : [redeliver(), backfill()];
    const [winner, duplicate] = await Promise.all(calls);
    expect(filing.stripePaymentId).toBe("nopay:cs_1");
    expect(filing).toMatchObject(order === "backfill first" ? hidden : {
      adminHidden: false, supersededAt: null, supersededById: null,
    });
    expect(winner).toMatchObject({ claimed: true, tasksEnqueued: 1, enqueued: [{ kind: "filing.admin_new_order_email" }] });
    expect(duplicate).toMatchObject({ claimed: false, tasksEnqueued: 0 });
    expect(tasks).toMatchObject([{ kind: "filing.admin_new_order_email", payload: { amountCents: 0 } }]);
  });

  it("ignores unpaid and unsigned requests", async () => {
    event({ payment_status: "unpaid" });
    expect((await POST(req())).status).toBe(200);
    expect((await POST(new Request("https://example.test", { method: "POST" }))).status).toBe(400);
    expect(mock.$transaction).not.toHaveBeenCalled();
  });

  it("alerts once per failed task across hours and keeps hourly pending alerts", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-12T04:05:00Z"));
    const createdAt = new Date(Date.now() - 31 * 60_000);
    const runAfter = new Date(Date.now() + 60_000);
    await mock.outboxTask.createMany({ data: [
      { filingId: "pending-filing", dedupeKey: "pending", createdAt, runAfter },
      { kind: "admin.alert", paymentRef: "pi_terminal", payload: { code: "orphaned_payment" },
        dedupeKey: "terminal", attempts: 7, createdAt },
      { filingId: "old-failed-filing", dedupeKey: "old", updatedAt: new Date(Date.now() - 25 * 60 * 60_000), status: "FAILED" },
      { filingId: "leased-filing", dedupeKey: "leased", createdAt, status: "LEASED", leaseExpiresAt: runAfter },
    ] });
    const sendTelegram = mock.adminTelegram.getMockImplementation()!;
    mock.adminTelegram.mockResolvedValueOnce(false).mockImplementation(sendTelegram);
    const response = await cron(cronRequest());
    expect(tasks.find(({ dedupeKey }) => dedupeKey === "terminal")).toMatchObject({ status: "FAILED", leaseToken: null });
    expect(await response.json()).toEqual({ done: 0, failed: 1, pending: 2, attention: 2 });
    const attentionTasks = () => tasks.filter(({ dedupeKey }) => String(dedupeKey).startsWith("cron:outbox:attention:"));
    const pendingAlerts = () => attentionTasks().filter(({ dedupeKey }) => !String(dedupeKey).includes(":failed:"));
    const failedAlerts = () => attentionTasks().filter(({ dedupeKey }) => String(dedupeKey).includes(":failed:"));
    expect(failedAlerts()).toMatchObject([{
      kind: "admin.alert", status: "PENDING", dedupeKey: "cron:outbox:attention:failed:task_01",
      payload: { count: 1, tasks: [{ id: "task_01" }] },
    }]);
    expect(pendingAlerts()).toMatchObject([{ status: "PENDING", payload: { count: 1, tasks: [{ id: "task_00" }] } }]);
    const findAttention = mock.outboxTask.findMany.getMockImplementation()!;
    mock.outboxTask.findMany.mockImplementationOnce(async (query) => (await findAttention(query)).reverse());
    await cron(cronRequest());
    expect(attentionTasks()).toMatchObject([{ status: "DONE" }, { status: "DONE" }]);
    expect(mock.adminTelegram).toHaveBeenCalledWith(
      expect.arrayContaining(["Attention: 1", "Task task_00 · Order pending-filing"]),
      expect.any(AbortSignal),
    );
    expect(JSON.stringify(mock.adminTelegram.mock.calls)).not.toMatch(/old-failed-filing|leased-filing/);
    await cron(cronRequest());
    expect(mock.adminTelegram).toHaveBeenCalledTimes(3);
    vi.setSystemTime(new Date("2026-12-12T05:05:00Z"));
    await cron(cronRequest());
    expect(failedAlerts()).toMatchObject([{ status: "DONE" }]);
    expect(pendingAlerts()).toHaveLength(2);
    expect(pendingAlerts()[0].dedupeKey).not.toBe(pendingAlerts()[1].dedupeKey);
    await cron(cronRequest());
    expect(mock.adminTelegram.mock.calls.filter(([lines]) => lines.includes("Task task_01"))).toHaveLength(1);
  });

  it.each([
    [true, false], [false, true], [false, false],
  ])("delivers IDs-only cron attention with email=%s and Telegram=%s", async (emailWorks, telegramWorks) => {
    await mock.outboxTask.createMany({ data: [{
      dedupeKey: "failed-effect", status: "FAILED", filingId: "order-a", payload: { private: "customer@example.test" },
    }] });
    await cron(cronRequest());
    mock.adminTelegram.mockResolvedValue(telegramWorks);
    if (!emailWorks) fetchMock.mockResolvedValueOnce(new Response("unavailable", { status: 503 }));
    await cron(cronRequest());
    const alert = tasks.find(({ kind }) => kind === "admin.alert");
    expect(alert).toMatchObject({
      status: emailWorks || telegramWorks ? "DONE" : "PENDING",
      attempts: 1, leaseToken: null, lastErrorCode: emailWorks || telegramWorks ? null : "handler_failed",
    });
    expect(fetchMock).toHaveBeenCalledOnce();
    const mail = JSON.parse(fetchMock.mock.calls[0][1].body);
    expect(mail).toMatchObject({
      to: "admin@example.test", subject: "Outbox needs staff attention",
      text: "Cron: outbox\nAttention: 1\nTask task_00 · Order order-a",
    });
    expect(JSON.stringify(mail)).not.toContain("customer@example.test");
    expect(mock.adminTelegram).toHaveBeenCalledWith(mail.text.split("\n"), expect.any(AbortSignal));
  });

  it.each([0, 25])("requeues the same failed attention alert after a two-channel outage (%i hours later)", async (hours) => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-12T04:05:00Z"));
    await mock.outboxTask.createMany({ data: [{ dedupeKey: "failed-effect", status: "FAILED", filingId: "order-a" }] });
    await cron(cronRequest());
    const alert = tasks[1];
    const { id, dedupeKey } = alert;
    expect(dedupeKey).toBe("cron:outbox:attention:failed:task_00");
    alert.attempts = 7;
    vi.setSystemTime(Date.now() + hours * 60 * 60_000);
    mock.adminTelegram.mockResolvedValueOnce(false);
    fetchMock.mockResolvedValueOnce(new Response("unavailable", { status: 503 }));

    const response = await cron(cronRequest());
    expect(await response.json()).toMatchObject({ failed: 1 });
    expect(tasks).toHaveLength(2);
    expect(alert).toMatchObject({
      id, dedupeKey, status: "PENDING", attempts: 0, leaseToken: null, leaseExpiresAt: null, lastErrorCode: null,
      runAfter: new Date(Date.now() + 2 * 60_000),
      payload: { attentionRequeues: 1 },
    });
    await cron(cronRequest());
    expect(fetchMock).toHaveBeenCalledOnce();

    vi.setSystemTime(Date.now() + 2 * 60_000);
    await cron(cronRequest());
    expect(alert).toMatchObject({ id, dedupeKey, status: "DONE", attempts: 1 });
    expect(tasks).toHaveLength(2);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("leaves a failed attention alert visible after its fifth requeue", async () => {
    await mock.outboxTask.createMany({ data: [{
      kind: "admin.alert", dedupeKey: "cron:outbox:attention:failed:aged-source",
      status: "FAILED", payload: { attentionRequeues: 4 },
    }] });
    const alert = tasks[0];
    expect((await cron(cronRequest())).status).toBe(200);
    expect(alert).toMatchObject({ status: "PENDING", payload: { attentionRequeues: 5 } });
    Object.assign(alert, { status: "FAILED", attempts: 8, lastErrorCode: "handler_failed" });
    expect((await cron(cronRequest())).status).toBe(200);
    expect(alert).toMatchObject({ status: "FAILED", attempts: 8, lastErrorCode: "handler_failed", payload: { attentionRequeues: 5 } });
  });

  it("requires the cron secret before starting any work", async () => {
    vi.stubEnv("CRON_SECRET", undefined);
    expect((await cron(cronRequest())).status).toBe(401);
    vi.stubEnv("CRON_SECRET", "cron-secret");
    expect((await cron(cronRequest("wrong"))).status).toBe(401);
    expect(mock.outboxTask.findFirst).not.toHaveBeenCalled();
    expect((await cron(cronRequest())).status).toBe(200);
  });

  it("leaves a linked return alone when cron runs", async () => {
    Object.assign(filing, { status: "PAID", linkedToFilingId: "root", stripeSessionId: null });
    expect((await cron(cronRequest())).status).toBe(200);
    expect(mock.filing.updateMany).not.toHaveBeenCalled();
    expect(tasks).toHaveLength(0);
  });
});

describe("outbox leases", () => {
  it("reclaims an expired lease and rejects completion with the stale token", async () => {
    const { id } = event();
    await mock.outboxTask.createMany({ data: [{
      kind: "admin.telegram_paid_order", filingId: filing.id, paymentRef: "pi_1",
      dedupeKey: "pay:pi_1:admin.telegram_paid_order", payload: { live: true, sessionId: id },
    }] });

    let release!: (value: boolean) => void;
    const sending = new Promise<void>((started) => {
      mock.telegram.mockImplementationOnce(() => {
        started();
        return new Promise((resolve) => { release = resolve; });
      });
    });
    const stale = drainOutbox({ budgetMs: 45_000 });
    await sending;
    const firstToken = tasks[0].leaseToken;
    const fresh = await drainOutbox({ budgetMs: 45_000, now: new Date(Date.now() + 121_000) });
    release(true);
    expect(await stale).toEqual({ done: 0, failed: 0, pending: 0 });
    expect(fresh.done).toBe(1);
    expect(mock.telegram).toHaveBeenCalledTimes(2);
    expect(tasks[0]).toMatchObject({ status: "DONE", attempts: 2, leaseToken: null });
    expect(mock.outboxTask.updateMany).toHaveBeenLastCalledWith(expect.objectContaining({
      where: expect.objectContaining({ leaseToken: firstToken }),
      data: expect.objectContaining({ status: "DONE" }),
    }));
  });

  it("publishes only the current lease's package if two generations race", async () => {
    await recordCheckoutPayment({ kind: "filing", session: event(), source: "redirect" });
    tasks = tasks.filter(({ kind }) => kind === "filing.generate_pdf");
    let release!: () => void;
    const generating = new Promise<void>((started) => {
      mock.generate.mockImplementationOnce(() => {
        started();
        return new Promise((resolve) => {
          release = () => resolve({ bytes: pdf, record: { generatorVersion: "stale", commit: "test" } });
        });
      });
    });
    const stale = drainOutbox({ budgetMs: 45_000 });
    await generating;
    const fresh = await drainOutbox({ budgetMs: 45_000, now: new Date(Date.now() + 121_000) });
    release();
    await stale;

    expect(fresh.done).toBe(1);
    expect(mock.putPdf).toHaveBeenCalledTimes(2);
    expect(mock.putPdf.mock.calls[0][0]).not.toBe(mock.putPdf.mock.calls[1][0]);
    expect(filing).toMatchObject({
      status: "PDF_GENERATED", generatedPdfKey: mock.putPdf.mock.calls[0][0], generatorVersion: "test",
      reviewApprovedAt: null, reviewApprovedBy: null, reviewApprovedPdfKey: null,
    });
    expect(mock.filing.updateMany.mock.calls.filter(([q]) => (q.data as Row).generatedPdfKey)).toHaveLength(1);
  });

  it.each(["filing", "year row"])("retries from fresh inputs after a staff edit to the %s during upload", async (edited) => {
    const year = { id: "y1", updatedAt: new Date("2026-12-01"), taxYear: 2024 };
    filing.yearData = [year];
    mock.putPdf.mockImplementationOnce(async () => {
      if (edited === "filing") filing.updatedAt = new Date("2026-12-02");
      else filing.yearData = [{ ...year, updatedAt: new Date("2026-12-02") }];
    });
    await recordCheckoutPayment({ kind: "filing", session: event(), source: "redirect" });
    await drainOutbox({ budgetMs: 40_000 });
    expect(filing.generatedPdfKey).toBeNull();
    expect(mock.discardPdf).toHaveBeenCalledWith(mock.putPdf.mock.calls[0][0], expect.any(AbortSignal));
    expect(tasks.find(({ kind }) => kind === "filing.generate_pdf")).toMatchObject({
      status: "PENDING", attempts: 0, lastErrorCode: null, leaseToken: null,
    });
    await drainOutbox({ budgetMs: 40_000, now: new Date(Date.now() + 60_000) });
    expect(mock.generate).toHaveBeenCalledTimes(2);
    expect(filing.generatedPdfKey).toBe(mock.putPdf.mock.calls[1][0]);
    expect(filing.generatedPdfKey).not.toBe(mock.putPdf.mock.calls[0][0]);
  });

  it.each(["count", "age"])("charges PDF publication conflicts to the normal attempt budget after the %s cap", async (cap) => {
    vi.useFakeTimers({ toFake: ["performance"] });
    mock.putPdf.mockImplementation(async () => {
      filing.updatedAt = new Date(Number(filing.updatedAt) + 1);
    });
    await recordCheckoutPayment({ kind: "filing", session: event(), source: "redirect" });
    tasks = tasks.filter(({ kind }) => kind === "filing.generate_pdf");
    const generation = tasks[0];
    const drainAt = (time: number) => drainOutbox({ budgetMs: 40_000, now: new Date(time) });
    const start = Date.now() + 1_000;
    const refundCount = cap === "count" ? 10 : 1;

    for (let i = 0; i < refundCount; i++) {
      await drainAt(start + i * 2_000);
      expect(generation).toMatchObject({
        status: "PENDING", attempts: 0, leaseToken: null,
        payload: { currency: "usd", pdfConflictDeferrals: i + 1, firstPdfConflictAt: expect.any(Number) },
      });
    }
    const refunded = generation.payload as Row;
    expect(refunded.firstPdfConflictAt).toBe(start);

    for (let attempt = 1; attempt <= 8; attempt++) {
      await drainAt(attempt === 1 && cap === "age"
        ? Number(refunded.firstPdfConflictAt) + 60 * 60_000
        : Number(generation.runAfter) + 1_000);
      expect(generation).toMatchObject({
        status: attempt === 8 ? "FAILED" : "PENDING", attempts: attempt, leaseToken: null,
        lastErrorCode: "pdf_publication_conflict", payload: refunded,
      });
    }
    expect(mock.discardPdf).toHaveBeenCalledTimes(refundCount + 8);
    expect(filing.generatedPdfKey).toBeNull();
    expect(tasks).toContainEqual(expect.objectContaining({
      kind: "admin.alert", payload: { code: "outbox_task_failed", taskId: generation.id },
    }));
  });

  it("rolls back publication if the verbatim snapshot write fails", async () => {
    mock.generate.mockResolvedValue({
      bytes: pdf, record: { generatorVersion: "test", commit: "test", taxYears: [
        { taxYear: 2024, rcs: { verbatim: { text: "Verbatim.", unencodable: [], chosenBy: "staff", chosenAt: null } } },
      ] },
    });
    mock.filingChangeLog.createMany.mockRejectedValueOnce(unavailable());
    expect((await POST(req())).status).toBe(200);
    expect(filing.generatedPdfKey).toBeNull();
    expect(tasks.find(({ kind }) => kind === "filing.generate_pdf")).toMatchObject({ status: "PENDING", lastErrorCode: "database" });
    await drainOutbox({ budgetMs: 40_000, now: new Date(Date.now() + 5 * 60_000) });
    expect(mock.filingChangeLog.createMany).toHaveBeenLastCalledWith({
      data: [expect.objectContaining({ field: "rcsVerbatimSnapshot:2024", afterJson: expect.objectContaining({ artifactKey: filing.generatedPdfKey }) })],
    });
    expect(filing.status).toBe("PDF_GENERATED");
  });

  it("only supersedes drafts under the current task lease and inside its transaction", async () => {
    await mock.outboxTask.createMany({ data: [{
      kind: "filing.supersede_drafts", filingId: filing.id, paymentRef: "pi_1",
      dedupeKey: "supersede", status: "LEASED", leaseToken: "current", leaseExpiresAt: new Date(Date.now() + 60_000),
    }] });
    const current = tasks[0] as unknown as Parameters<typeof runTask>[0];
    const now = () => new Date();
    const signal = new AbortController().signal;
    await runTask({ ...current, leaseToken: "stale" }, now, signal, () => 10_000);
    expect(mock.supersede).not.toHaveBeenCalled();
    await runTask(current, now, signal, () => 10_000);
    expect(mock.supersede).toHaveBeenCalledExactlyOnceWith(filing.id, mock, expect.any(AbortSignal));
  });

  it.each(["R2", "Resend", "Stripe", "Telegram"])("times out a hung %s task, releases its lease and continues", async (provider) => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "performance", "Date"] });
    let called!: () => void;
    const started = new Promise<void>((resolve) => { called = resolve; });
    const hung = () => {
      called();
      return new Promise<never>(() => {});
    };
    let kind: string;
    switch (provider) {
      case "R2":
        mock.putPdf.mockImplementationOnce(hung);
        kind = "filing.generate_pdf";
        break;
      case "Resend":
        fetchMock.mockImplementationOnce(hung);
        kind = "filing.magic_link_email";
        break;
      case "Stripe":
        mock.receipt.mockImplementationOnce(hung);
        kind = "filing.order_confirmation_email";
        break;
      default:
        mock.telegram.mockImplementationOnce(hung);
        kind = "admin.telegram_paid_order";
    }
    const response = POST(req());
    await started;
    await vi.advanceTimersByTimeAsync(provider === "R2" ? 30_001 : 10_001);
    expect((await response).status).toBe(200);
    expect(tasks.find((task) => task.kind === kind)).toMatchObject({
      status: "PENDING", leaseToken: null, leaseExpiresAt: null, attempts: 1, lastErrorCode: "deadline_exceeded",
    });
    expect(tasks.some((task) => task.status === "DONE")).toBe(true);
    if (provider === "R2") expect(mock.putPdf.mock.calls[0][2].aborted).toBe(true);
    if (provider === "Resend") expect(fetchMock.mock.calls[0][1].signal.aborted).toBe(true);
    if (provider === "Stripe") expect(mock.receipt.mock.calls[0][2].timeout).toBeLessThanOrEqual(5000);
    if (provider === "Telegram") expect(mock.telegram.mock.calls[0][1].aborted).toBe(true);
  });

  it("rolls back the claim and attempt when the database resolves after cancellation", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "performance", "Date"] });
    await mock.outboxTask.createMany({ data: [{
      kind: "admin.telegram_paid_order", filingId: filing.id, paymentRef: "pi_1",
      dedupeKey: "late-claim", payload: { live: true },
    }] });
    const updateMany = mock.outboxTask.updateMany.getMockImplementation()!;
    let release!: () => void;
    let start!: () => void;
    const claiming = new Promise<void>((resolve) => { start = resolve; });
    mock.outboxTask.updateMany.mockImplementationOnce(async (query: Query) => {
      await new Promise<void>((resolve) => { release = resolve; start(); });
      return updateMany(query);
    });
    const drained = drainOutbox({ budgetMs: 40_000 });
    await claiming;
    expect(mock.$queryRaw).toHaveBeenCalledWith(
      expect.arrayContaining([expect.stringContaining("set_config('statement_timeout'")]), "5000",
    );
    expect(mock.$transaction.mock.calls[0][1]).toEqual({ maxWait: 8_000, timeout: 5_000 });
    await vi.advanceTimersByTimeAsync(5_001);
    expect(await drained).toEqual({ done: 0, failed: 0, pending: null });
    release();
    await expect(mock.$transaction.mock.results[0].value).rejects.toThrow("deadline_exceeded");
    expect(tasks[0]).toMatchObject({ status: "PENDING", attempts: 0, leaseToken: null });
    expect(mock.telegram).not.toHaveBeenCalled();
    // The next drain claims the same task and acknowledges it under a fresh deadline.
    mock.$queryRaw.mockClear();
    expect((await drainOutbox({ budgetMs: 40_000 })).done).toBe(1);
    expect(tasks[0]).toMatchObject({ status: "DONE", attempts: 1 });
    expect(mock.$queryRaw).toHaveBeenCalledTimes(2);
  });

  it("gives PDF generation the remaining budget minus five seconds when that is below 30 seconds", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "performance", "Date"] });
    await recordCheckoutPayment({ kind: "filing", session: event(), source: "redirect" });
    tasks = tasks.filter(({ kind }) => kind === "filing.generate_pdf");
    let uploadSignal!: AbortSignal;
    mock.putPdf.mockImplementationOnce(async (_key, _pdf, signal: AbortSignal) => {
      uploadSignal = signal;
      return new Promise(() => {});
    });
    const drained = drainOutbox({ budgetMs: 25_000 });
    await vi.advanceTimersByTimeAsync(19_999);
    expect(uploadSignal.aborted).toBe(false);
    await vi.advanceTimersByTimeAsync(2);
    expect(uploadSignal.aborted).toBe(true);
    expect(await drained).toEqual({ done: 0, failed: 0, pending: 1 });
    expect(tasks[0]).toMatchObject({ status: "PENDING", attempts: 1, lastErrorCode: "deadline_exceeded" });
  });

  it("leaves PDF generation unclaimed below 20 seconds while running mail", async () => {
    await recordCheckoutPayment({ kind: "filing", session: event(), source: "redirect" });
    tasks = tasks.filter(({ kind }) => kind === "filing.generate_pdf" || kind === "filing.magic_link_email");
    expect(await drainOutbox({ budgetMs: 19_999 })).toEqual({ done: 1, failed: 0, pending: 1 });
    expect(tasks[0]).toMatchObject({ status: "PENDING", attempts: 0, leaseToken: null });
    expect(tasks[1]).toMatchObject({ status: "DONE" });
    expect(mock.generate).not.toHaveBeenCalled();
  });

  it("still runs cron attention when a database read hangs for the entire drain budget", async () => {
    expect(cronMaxDuration).toBe(60);
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "performance", "Date"] });
    mock.outboxTask.findFirst.mockImplementationOnce(() => new Promise(() => {}));
    const response = cron(cronRequest());
    await vi.advanceTimersByTimeAsync(40_001);
    expect((await response).status).toBe(200);
    expect(mock.outboxTask.findMany).toHaveBeenCalledWith(expect.objectContaining({
      select: { id: true, filingId: true, applicationId: true, status: true },
    }));
  });

  it("stops leasing when less than fifteen seconds remain", async () => {
    expect(await drainOutbox({ budgetMs: 14_999 })).toEqual({ done: 0, failed: 0, pending: 0 });
    expect(mock.outboxTask.findFirst).not.toHaveBeenCalled();
  });
});

describe("2026 pre-orders", () => {
  const session = () => event({ amount_total: 14900, customer_details: stripeCustomer });
  const kinds = () => tasks.map(({ kind }) => kind);
  const openYear = () => {
    vi.setSystemTime(new Date("2027-01-20T12:00:00Z"));
    years.latest = 2026;
  };
  const pay = async () => { session(); expect((await POST(req())).status).toBe(200); };
  const page = () => FilingDetailPage({ params: { id: "filing1" }, searchParams: { paid: "1" } });

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-22T12:00:00Z"));
    years.latest = 2025;
    Object.assign(filing, { taxYears: [2026], prepaidSourceFilingId: null });
    mock.filing.findMany.mockImplementation(async (query) => findDrafts([
      { ...filing, changeLog: mock.filingChangeLog.create.mock.calls.map(([{ data }]) => data) },
    ], query));
  });

  // Runs the real query against rows, so eligibility is decided only by the code under test.
  const findDrafts = (rows: Row[], { where, take }: Query & { take: number }) => rows
    .filter((row) => matches(row, where)).slice(0, take)
    .map((row) => ({ ...row, user: users.find((user) => user.id === row.userId) ?? null }));
  const alertCodes = () => tasks.filter(({ kind }) => kind === "admin.alert").map(({ payload }) => (payload as Row).code);

  it("keeps a paid order successful but records disabled Meta delivery", async () => {
    filing.marketingConsent = true;
    metaPurchase.mockResolvedValue({ sent: false });
    await pay();
    expect(tasks.find(({ kind }) => kind === "meta.purchase")).toMatchObject({
      status: "DONE", result: { skipped: "meta_disabled" },
    });
    expect(filing.prepaidPaymentRef).toBe("pi_1");
  });

  it.each([true, false])("only reports one paid pre-order with consent=%s across duplicate deliveries", async (marketingConsent) => {
    filing.marketingConsent = marketingConsent;
    await pay();
    await pay();
    expect(metaPurchase).toHaveBeenCalledTimes(marketingConsent ? 1 : 0);
    if (marketingConsent) {
      expect(metaPurchase).toHaveBeenCalledWith(expect.objectContaining({
        eventId: "purchase_filing1", amountCents: 14900,
      }));
    }
  });

  it.each(["webhook", "redirect"])("keeps the draft, once, when the %s arrives first", async (first) => {
    Object.assign(filing, { adminHidden: true, supersededAt: new Date(), supersededById: "other" });
    mock.retrieve.mockResolvedValue(session());
    if (first === "redirect") {
      const html = renderToStaticMarkup(await page());
      expect(html).toContain("Pre-order paid");
    }
    await pay();
    await page();
    await pay();
    expect(filing).toMatchObject({
      status: "DRAFT", stripePaymentId: null, amountPaid: 0, paidAt: null, prepaidPaymentRef: "pi_1", prepaidAmountCents: 14900,
      prepaidTaxYear: 2026, prepaidLivemode: true, prepaidAt: expect.any(Date), adminHidden: false, supersededAt: null, supersededById: null,
    });
    expect(kinds().sort()).toEqual([...PREORDER_TASKS].sort());
    expect(mock.filingChangeLog.create).toHaveBeenCalledOnce();
    expect(emailLogs.map(({ kind }) => kind)).toEqual(["preorder.confirmation_email"]);
    expect(mock.generate).not.toHaveBeenCalled();
    expect(mock.telegram).toHaveBeenCalledOnce();
    expect(JSON.stringify(mock.telegram.mock.calls[0])).toContain("Pre-order 2026");
    const mail = JSON.parse(fetchMock.mock.calls[0][1].body);
    expect(mail.subject).toContain("2026 pre-order");
    expect(mail.text).toContain("$149.00");
    expect(mail.text).toContain("January");
    expect(mail.text).toContain("/auth/token?next=%2Ffilings%2Ffiling1%2Fedit");
  });

  it("binds an anonymous draft to the Stripe email", async () => {
    Object.assign(filing, { userId: null, user: null });
    await pay();
    expect(filing).toMatchObject({ status: "DRAFT", userId: "u2", prepaidPaymentRef: "pi_1" });
    expect(emailLogs).toMatchObject([{ kind: "preorder.confirmation_email", to: "stripe-buyer@example.test" }]);
  });

  it("records a fully discounted pre-order", async () => {
    event({ amount_total: 0, payment_intent: null, payment_status: "no_payment_required" });
    expect((await POST(req())).status).toBe(200);
    expect(filing).toMatchObject({ status: "DRAFT", prepaidPaymentRef: "nopay:cs_1", prepaidAmountCents: 0 });
  });

  it.each([
    ["mixed years", { taxYears: [2025, 2026] }],
    ["a year edited to 2025 before the webhook", { taxYears: [2025] }],
    ["a final short year", { isFinalReturn: true, dissolvedAt: new Date("2026-10-01") }],
    ["a partner filing", { partnerId: "p1", partner: { email: "partner@example.test" } }],
    ["a year that is already open", { taxYears: [2025] }],
  ])("submits %s as a normal order", async (_label, change) => {
    Object.assign(filing, change);
    await pay();
    expect(filing).toMatchObject({ stripePaymentId: "pi_1", amountPaid: 14900, prepaidPaymentRef: null });
    expect(filing.status).not.toBe("DRAFT");
    expect(kinds()).toContain("filing.generate_pdf");
    expect(kinds()).not.toContain("preorder.confirmation_email");
    expect(alertCodes().includes("preorder_mixed_years")).toBe(_label === "mixed years");
  });

  it.each([null, new Date("2026-12-31")])("tells staff once, IDs only, about a closing LLC's mixed order with closing date %s", async (dissolvedAt) => {
    Object.assign(filing, { taxYears: [2025, 2026], isFinalReturn: true, dissolvedAt });
    await pay();
    await pay();
    expect(filing).toMatchObject({ stripePaymentId: "pi_1", prepaidPaymentRef: null });
    expect(tasks.filter(({ kind }) => kind === "admin.alert").map(({ payload }) => payload)).toEqual([{ code: "preorder_mixed_years" }]);
  });

  it.each([
    ["a dated short final year", { dissolvedAt: new Date("2026-10-01") }],
    ["a partner order", { partnerId: "p1", partner: { email: "partner@example.test" } }],
  ])("does not flag 2025 + 2026 on %s", async (_label, change) => {
    Object.assign(filing, { taxYears: [2025, 2026], isFinalReturn: true, dissolvedAt: null }, change);
    await pay();
    expect(alertCodes()).not.toContain("preorder_mixed_years");
  });

  it("alerts on a second different payment without overwriting the first", async () => {
    await pay();
    event({ payment_intent: "pi_2" });
    expect((await POST(req())).status).toBe(200);
    expect(filing).toMatchObject({ status: "DRAFT", prepaidPaymentRef: "pi_1", stripePaymentId: null });
    expect(tasks).toContainEqual(expect.objectContaining({ paymentRef: "pi_2", payload: expect.objectContaining({ code: "duplicate_charge" }) }));
  });

  it("holds submission until the year is open, then submits once with one conversion and the staff order email", async () => {
    filing.tier = "express";
    event({ amount_total: 19900 });
    expect((await POST(req())).status).toBe(200);
    vi.setSystemTime(new Date("2027-01-05T12:00:00Z"));
    const before = { ...filing };
    expect(await recordPrepaidFilingPayment("filing1")).toEqual({
      claimed: false, tasksEnqueued: 0, held: expect.stringMatching(/^Your 2026 pre-order is paid/),
    });
    expect(filing).toEqual(before);

    openYear();
    expect(await recordPrepaidFilingPayment("filing1")).toMatchObject({ claimed: true, paymentRef: "pi_1" });
    await drainOutbox({ budgetMs: 45_000 });
    expect(filing).toMatchObject({ stripePaymentId: "pi_1", amountPaid: 19900, tier: "express", paidAt: new Date("2027-01-20T12:00:00Z") });
    for (const kind of ["admin.telegram_paid_order", "meta.purchase", "admin.push_new_order"]) {
      expect(kinds().filter((entry) => entry === kind)).toHaveLength(1);
    }
    expect(mock.telegram).toHaveBeenCalledOnce();
    expect(tasks.filter(({ kind }) => kind === "admin.alert")).toEqual([]);
    const mails = fetchMock.mock.calls.map(([, init]) => JSON.parse(init.body));
    expect(mails.find(({ to }) => to === "admin@example.test").subject).toContain("[Pre-order submitted · EXPRESS under 3 days]");
    const receipt = mails.find(({ text }) => text.includes("Total paid"));
    expect(receipt.text).toContain("$199.00");
    expect(receipt.text).not.toContain("Additional tax year (prepaid)");

    event({ amount_total: 19900 });
    const count = tasks.length;
    expect((await POST(req())).status).toBe(200);
    expect(tasks).toHaveLength(count);
  });

  it("lets a customer who closes the LLC submit before the year ends", async () => {
    // No date saved: payment is taken, but nothing is generated.
    Object.assign(filing, { isFinalReturn: true, dissolvedAt: null });
    await pay();
    expect(filing).toMatchObject({ status: "DRAFT", stripePaymentId: null, prepaidPaymentRef: "pi_1" });
    const finishNow = "If your LLC closed before 31 December 2026, add the closing date to finish now.";
    expect(renderToStaticMarkup(await page())).toContain(finishNow);
    for (const dissolvedAt of [null, new Date("2026-12-31")]) {
      filing.dissolvedAt = dissolvedAt;
      expect((await recordPrepaidFilingPayment("filing1")).held).toContain(finishNow);
    }
    expect(mock.generate).not.toHaveBeenCalled();
    filing.dissolvedAt = new Date("2026-12-10");
    expect(await recordPrepaidFilingPayment("filing1")).toMatchObject({ claimed: true });
  });

  it.each([
    ["the tier was switched while Stripe was open", "express", 14900, 0, true],
    ["the price matches", "express", 19900, 0, false],
    ["the promo price matches", "standard", 7500, 7400, false],
    ["the order was fully discounted", "standard", 0, 0, false],
  ])("compares the price at payment: %s", async (_label, tier, amount, discount, alerts) => {
    filing.tier = tier;
    mock.promoDiscount.mockReturnValue(discount);
    event({ amount_total: amount });
    expect((await POST(req())).status).toBe(200);
    expect(filing).toMatchObject({ status: "DRAFT", prepaidPaymentRef: "pi_1", prepaidAmountCents: amount });
    expect(alertCodes()).toEqual(alerts ? ["prepaid_tier_changed"] : []);

    // A later promo change is not a tier change, and staff can submit a held pre-order.
    mock.promoDiscount.mockReturnValue(1234);
    expect(await recordPrepaidFilingPayment("filing1", { adminId: "admin1", reason: "Asked by client" })).toMatchObject({ claimed: true });
    expect(alertCodes()).toEqual(alerts ? ["prepaid_tier_changed"] : []);
  });

  it("sends only the generic receipt when the saved email is unusable and Stripe's is used", async () => {
    users[0] = { ...users[0], email: "bad..saved@example.test" };
    await pay();
    expect(fetchMock).toHaveBeenCalled();
    const mails = fetchMock.mock.calls.map(([, init]) => JSON.parse(init.body)).filter(({ to }) => to === "stripe-buyer@example.test");
    expect(mails).toHaveLength(1);
    expect(mails[0].text).toContain("We received your payment of $149.00 for your Form 5472 order.");
    expect(`${mails[0].subject}${mails[0].text}${mails[0].html}`).not.toMatch(/Private LLC|2026|Standard|Express|auth\/token|re-order/);
  });

  it("can be paid again after staff revoke it, and ignores a replay of the revoked payment", async () => {
    const startCheckout = async () => {
      const res = await checkout(new Request("https://example.test/api/checkout", {
        method: "POST", body: JSON.stringify({ filingId: "filing1", email: "customer@example.test", renderedPrepaidRef: null }),
      }));
      expect(res.status).toBe(200);
      return (await res.json()).url;
    };
    // Like Stripe, a repeated idempotency key returns the same session.
    const sessions = new Map<string, string>();
    mock.createSession.mockImplementation(async (_params, { idempotencyKey }) => {
      if (!sessions.has(idempotencyKey)) sessions.set(idempotencyKey, `cs_${sessions.size + 1}`);
      const id = sessions.get(idempotencyKey);
      return { id, url: `https://stripe.test/${id}` };
    });
    filing.stripeSessionId = null;
    expect(await startCheckout()).toBe("https://stripe.test/cs_1");
    await pay();
    await expect(runFilingAction("filing1", "revokePrepaid", { reason: "Refunded", expectedPrepaidRef: "pi_0" }, { adminId: "admin1" }))
      .rejects.toMatchObject({ status: 409 });
    await runFilingAction("filing1", "revokePrepaid", { reason: "Refunded", expectedPrepaidRef: "pi_1" }, { adminId: "admin1" });
    expect(filing).toMatchObject({ status: "DRAFT", prepaidPaymentRef: null, stripeSessionId: null, prepaidAt: expect.any(Date) });
    expect((await POST(req())).status).toBe(200);
    expect(filing.prepaidPaymentRef).toBeNull();
    expect(await startCheckout()).toBe("https://stripe.test/cs_2");
    expect(filing.stripeSessionId).toBe("cs_2");
    expect(mock.retrieve).not.toHaveBeenCalled();
    event({ id: "cs_2", payment_intent: "pi_2" });
    expect((await POST(req())).status).toBe(200);
    expect(filing).toMatchObject({ status: "DRAFT", prepaidPaymentRef: "pi_2" });
  });

  describe("ready email", () => {
    const readyMails = () => emailLogs.filter(({ kind }) => kind === "preorder.ready_email");
    const runCron = async () => expect((await cron(cronRequest())).status).toBe(200);

    it("goes out once when the form is out, and never before", async () => {
      await pay();
      await runCron();
      vi.setSystemTime(new Date("2027-01-05T12:00:00Z"));
      await runCron();
      expect(readyMails()).toHaveLength(0);
      openYear();
      await runCron();
      await runCron();
      expect(readyMails()).toMatchObject([{ to: "customer@example.test" }]);
      expect(tasks.filter(({ kind }) => kind === "preorder.ready_email")).toHaveLength(1);
    });

    it("covers a pre-order paid in January while the form was still missing", async () => {
      vi.setSystemTime(new Date("2027-01-05T12:00:00Z"));
      await pay();
      openYear();
      await runCron();
      expect(readyMails()).toHaveLength(1);
    });

    it("covers a $99 draft created in December", async () => {
      Object.assign(filing, { prepaidPaymentRef: "pi_extra", prepaidTaxYear: 2026, prepaidAt: new Date("2026-12-18"), prepaidSourceFilingId: "source1" });
      openYear();
      await runCron();
      expect(readyMails()).toHaveLength(1);
    });

    it.each([
      ["paid in December", "2026-12-18", "Pre-filled"],
      ["paid in January before the form was out", "2027-01-05", "Pre-filled (2026 Form 1120 not out when paid)"],
    ])("emails a 2025 $99 draft changed to 2026, %s", async (_label, prepaidAt, reason) => {
      Object.assign(filing, { prepaidPaymentRef: "pi_extra", prepaidTaxYear: 2025, taxYears: [2026], prepaidAt: new Date(prepaidAt), prepaidSourceFilingId: "source1" });
      await mock.filingChangeLog.create({ data: { field: "prepaidPaymentRef", reason } });
      openYear();
      await runCron();
      await runCron();
      expect(readyMails()).toHaveLength(1);
      const mail = fetchMock.mock.calls.map(([, init]) => JSON.parse(init.body)).find(({ to }) => to === "customer@example.test");
      expect(mail.subject).toBe("Your 2026 Form 5472 return is ready to finish");
      expect(mail.text).not.toContain("2025");
    });

    it("queues 26 drafts over two runs, 25 then 1, and never repeats one", async () => {
      openYear();
      const draft = { ...filing, prepaidTaxYear: 2026, prepaidAt: new Date("2026-12-20"), changeLog: [] };
      const drafts = Array.from({ length: 26 }, (_, i) => ({ ...draft, id: `filing${i}`, prepaidPaymentRef: `pi_${i}` }));
      const ineligible = [{ ...draft, id: "other", prepaidPaymentRef: "pi_other", taxYears: [2025] }];
      mock.filing.findMany.mockImplementation(async (query) => findDrafts([...ineligible, ...drafts], query));
      expect(await enqueuePreorderReadyEmails()).toBe(25);
      expect(await enqueuePreorderReadyEmails()).toBe(1);
      expect(await enqueuePreorderReadyEmails()).toBe(0);
      expect(tasks.map(({ filingId }) => filingId).sort()).toEqual(drafts.map(({ id }) => id).sort());
    });

    it("skips a $99 draft whose year was already open when it was paid", async () => {
      Object.assign(filing, { prepaidPaymentRef: "pi_extra", prepaidTaxYear: 2026, prepaidAt: new Date("2027-01-19"), prepaidSourceFilingId: "source1" });
      openYear();
      await runCron();
      expect(tasks).toEqual([]);
    });

    it.each([
      ["submitted", { status: "PAID", stripePaymentId: "pi_1" }],
      ["revoked", { prepaidPaymentRef: null }],
    ])("is not sent if the pre-order was %s after it was queued", async (_label, change) => {
      await pay();
      openYear();
      expect(await enqueuePreorderReadyEmails()).toBe(1);
      Object.assign(filing, change);
      await drainOutbox({ budgetMs: 45_000 });
      expect(readyMails()).toHaveLength(0);
      expect(tasks.find(({ kind }) => kind === "preorder.ready_email")).toMatchObject({ status: "DONE" });
    });

    // Paid for 2027 but 2026 added: the draft waits for 2027.
    const held = { taxYears: [2026, 2027], prepaidTaxYear: 2027 };

    it.each([
      ["changed to 2025", { taxYears: [2025] }],
      ["left without a year", { taxYears: [] }],
      ["held for a later year", held],
    ])("waits while the draft is %s at send time, then goes out exactly once", async (_label, change) => {
      await pay();
      openYear();
      expect(await enqueuePreorderReadyEmails()).toBe(1);
      Object.assign(filing, change);
      await drainOutbox({ budgetMs: 45_000 });
      await runCron();
      expect(readyMails()).toHaveLength(0);
      expect(kinds()).not.toContain("preorder.ready_email");

      Object.assign(filing, { taxYears: [2026], prepaidTaxYear: 2026 });
      await runCron();
      expect(readyMails()).toHaveLength(1);
      // Edited again and back again after the send.
      Object.assign(filing, change);
      await runCron();
      Object.assign(filing, { taxYears: [2026], prepaidTaxYear: 2026 });
      await runCron();
      expect(readyMails()).toHaveLength(1);
      expect(alertCodes()).toEqual([]);
    });

    it("does not send again when a sent task lost its acknowledgement and was then removed", async () => {
      await pay();
      openYear();
      await runCron();
      const task = tasks.find(({ kind }) => kind === "preorder.ready_email")!;
      Object.assign(task, { status: "PENDING" });
      Object.assign(filing, held);
      await runCron();
      expect(kinds()).not.toContain("preorder.ready_email");
      Object.assign(filing, { taxYears: [2026], prepaidTaxYear: 2026 });
      await runCron();
      expect(kinds()).toContain("preorder.ready_email");
      expect(readyMails()).toHaveLength(1);
    });

    it("does not let held drafts fill the batch", async () => {
      openYear();
      const draft = { ...filing, prepaidTaxYear: 2026, prepaidAt: new Date("2026-12-20"), changeLog: [] };
      const waiting = Array.from({ length: 30 }, (_, i) => ({ ...draft, ...held, id: `held${i}`, prepaidPaymentRef: `pi_held${i}` }));
      mock.filing.findMany.mockImplementation(async (query) => findDrafts([...waiting, { ...draft, id: "ready", prepaidPaymentRef: "pi_ready" }], query));
      expect(await enqueuePreorderReadyEmails()).toBe(1);
      expect(tasks.map(({ filingId }) => filingId)).toEqual(["ready"]);
    });

    it.each([{ status: "PAID", stripePaymentId: "pi_1" }, { prepaidPaymentRef: null }, { partnerId: "p1" }, { taxYears: [2025] }, { taxYears: [] }, held])("is not queued for %j", async (change) => {
      await pay();
      Object.assign(filing, change);
      openYear();
      expect(await enqueuePreorderReadyEmails()).toBe(0);
    });

    it("does not stop the outbox when the lookup fails", async () => {
      openYear();
      mock.filing.findMany.mockRejectedValue(unavailable());
      await runCron();
    });
  });
});

describe("a saved-card charge going through", () => {
  it("is recorded, and Stripe is asked to retry when that fails", async () => {
    const intent = { id: "pi_late", metadata: { chargeId: "api_x", filingId: "f1" } };
    mock.event.mockReturnValue({ type: "payment_intent.succeeded", data: { object: intent } });
    expect((await POST(req())).status).toBe(200);
    expect(lateCharge).toHaveBeenCalledWith(intent);
    lateCharge.mockRejectedValueOnce(new Error("Database is down"));
    expect((await POST(req())).status).toBe(500);
  });
});

describe("a partner saving a card", () => {
  it("saves it without recording a payment, and asks Stripe to retry when that fails", async () => {
    mock.$transaction.mockClear();
    event({ id: "cs_card", mode: "setup", payment_status: "no_payment_required", payment_intent: null, amount_total: null, metadata: { partnerId: "p1" } });
    saveCard.mockResolvedValueOnce(true);
    expect((await POST(req())).status).toBe(200);
    expect(saveCard).toHaveBeenCalledWith("cs_card");
    saveCard.mockRejectedValueOnce(new Error("Stripe is down"));
    expect((await POST(req())).status).toBe(500);
    expect(mock.$transaction).not.toHaveBeenCalled();
  });
});
