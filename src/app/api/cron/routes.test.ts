import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  alert: vi.fn(),
  abandonedAudience: vi.fn(),
  sendAbandonedReminder: vi.fn(),
  findMany: vi.fn(),
  findFirst: vi.fn(),
  updateMany: vi.fn(),
  updateManyAndReturn: vi.fn(),
  deleteMany: vi.fn(),
  getAllPosts: vi.fn(),
  runCampaign: vi.fn(),
  syncSupportMail: vi.fn(),
  pollExtensions: vi.fn(),
  finalizeFax: vi.fn(),
  confirmFaxFailure: vi.fn(),
  alertStuckFax: vi.fn(),
}));

vi.mock("@/lib/prisma", () => ({
  prisma: {
    filing: {
      findMany: mocks.findMany, findFirst: mocks.findFirst,
      updateMany: mocks.updateMany, updateManyAndReturn: mocks.updateManyAndReturn,
    },
    opsAlertWindow: { deleteMany: mocks.deleteMany },
    pageView: { updateMany: mocks.updateMany, deleteMany: mocks.deleteMany },
    visitor: { updateMany: mocks.updateMany, deleteMany: mocks.deleteMany },
  },
}));
vi.mock("@/lib/telegram", () => ({ sendAdminTelegram: mocks.alert }));
vi.mock("@/lib/reminders", () => ({
  abandonedDraftAudience: mocks.abandonedAudience,
  runCampaign: mocks.runCampaign,
}));
vi.mock("@/lib/email", () => ({ sendAbandonedDraftReminderEmail: mocks.sendAbandonedReminder }));
vi.mock("@/lib/magicLink", () => ({ makeMagicLink: () => "https://example.test/resume" }));
vi.mock("@/lib/unsubscribeToken", () => ({ makeUnsubscribeLink: () => "https://example.test/unsubscribe" }));
vi.mock("@/lib/blog", () => ({ getAllPosts: mocks.getAllPosts }));
vi.mock("@/lib/supportMail/run", () => ({ runSupportMailSyncIfNewMail: mocks.syncSupportMail }));
vi.mock("@/lib/fax/extension", () => ({ pollExtensionFaxes: mocks.pollExtensions }));
vi.mock("@/lib/fax/finalize", () => ({ finalizeFaxDelivered: mocks.finalizeFax }));
vi.mock("@/lib/fax/retry", () => ({
  alertStuckRetryClaim: mocks.alertStuckFax,
  handleConfirmedFaxFailure: mocks.confirmFaxFailure,
}));

import { GET as abandonedDraftReminder } from "./abandoned-draft-reminder/route";
import { GET as aprilReminder } from "./april-reminder/route";
import { GET as septemberReminder } from "./september-reminder/route";
import { GET as blogRelease } from "./blog-release/route";
import { GET as faxStatusPoll } from "./fax-status-poll/route";
import { GET as januaryReminder } from "./january-reminder/route";
import { GET as marchReminder } from "./march-reminder/route";
import { GET as portalSmoke } from "./portal-smoke/route";
import { GET as supportMailSync } from "./support-mail-sync/route";
import { GET as trafficRetention } from "./traffic-retention/route";

const routes = [
  ["abandoned-draft-reminder", abandonedDraftReminder, mocks.abandonedAudience],
  ["blog-release", blogRelease, mocks.getAllPosts],
  ["fax-status-poll", faxStatusPoll, mocks.findMany],
  ["january-reminder", januaryReminder, mocks.runCampaign],
  ["march-reminder", marchReminder, mocks.runCampaign],
  ["april-reminder", aprilReminder, mocks.runCampaign],
  ["september-reminder", septemberReminder, mocks.runCampaign],
  ["portal-smoke", portalSmoke, mocks.findFirst],
  ["support-mail-sync", supportMailSync, mocks.syncSupportMail],
  ["traffic-retention", trafficRetention, mocks.updateMany],
] as const;
const refLine = expect.stringMatching(/^Ref: [0-9a-f]{8}$/);

function request(name: string, authorization = "Bearer cron-secret") {
  return new Request(`https://example.test/api/cron/${name}`, { headers: { Authorization: authorization } });
}

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubEnv("CRON_SECRET", "cron-secret");
  vi.stubEnv("TELNYX_API_KEY", "telnyx-key");
  mocks.alert.mockResolvedValue(true);
  mocks.abandonedAudience.mockReturnValue({});
  mocks.findMany.mockResolvedValue([]);
  mocks.findFirst.mockResolvedValue(null);
  mocks.getAllPosts.mockResolvedValue([]);
  mocks.runCampaign.mockResolvedValue({ errors: [] });
  mocks.syncSupportMail.mockResolvedValue({ configured: false });
  mocks.pollExtensions.mockResolvedValue({ errors: [] });
  mocks.updateMany.mockResolvedValue({ count: 0 });
  mocks.deleteMany.mockResolvedValue({ count: 0 });
  vi.spyOn(console, "warn").mockImplementation(() => {});
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("cron authorization", () => {
  it.each(routes)("%s requires the configured Vercel bearer token before starting work", async (name, get, start) => {
    vi.stubEnv("CRON_SECRET", undefined);
    expect((await get(request(name))).status).toBe(401);
    vi.stubEnv("CRON_SECRET", "cron-secret");
    expect((await get(request(name, "Bearer wrong"))).status).toBe(401);
    expect((await get(request(name, "bearer cron-secret"))).status).toBe(401);
    expect(start).not.toHaveBeenCalled();
    expect(mocks.alert).not.toHaveBeenCalled();

    expect((await get(request(name))).status).toBe(200);
    expect(start).toHaveBeenCalled();
    expect(mocks.alert).not.toHaveBeenCalled();
  });
});

describe("cron failure alerts", () => {
  it("reports an unexpected write failure once and preserves the original error", async () => {
    const error = new Error("Private Customer private@example.test");
    mocks.updateMany.mockRejectedValueOnce(error);
    await expect(trafficRetention(request("traffic-retention"))).rejects.toBe(error);
    expect(mocks.updateMany).toHaveBeenCalledTimes(1);
    expect(mocks.alert).toHaveBeenCalledExactlyOnceWith([
      "Cron: traffic-retention", "Errors: 1", "Attention: 0", "Retryable: 0", refLine,
    ]);
  });

  it.each([
    ["january", januaryReminder],
    ["march", marchReminder],
    ["april", aprilReminder],
    ["september", septemberReminder],
  ] as const)(
    "%s reports campaign error counts without user IDs or messages",
    async (campaign, get) => {
      const name = campaign + "-reminder";
      mocks.runCampaign.mockResolvedValue({ errors: [{ userId: "user-one", message: "Private Customer" }] });
      expect((await get(request(name))).status).toBe(200);
      expect(mocks.runCampaign).toHaveBeenCalledExactlyOnceWith({ campaign });
      expect(mocks.alert).toHaveBeenCalledExactlyOnceWith([
        `Cron: ${name}`, "Errors: 1", "Attention: 0", "Retryable: 0", refLine,
      ]);
    },
  );
});

describe("abandoned-draft-reminder", () => {
  const name = "abandoned-draft-reminder";
  const now = new Date("2026-12-13T14:00:00Z");
  const claimUpdatedAt = new Date(now.getTime() + 10);
  const filing = {
    id: "filing-one", userId: "user-one", ownerName: "Private Customer", llcName: "Private LLC",
    updatedAt: new Date("2026-12-10T00:00:00Z"), user: { email: "private@example.test", locale: "en" },
  };
  const privateMessage = "Private Customer private@example.test Private LLC and private exception text";
  class PrivateError extends Error {}

  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(now);
    vi.stubEnv("RESEND_API_KEY", "test-key");
    vi.stubEnv("EMAIL_PREVIEW_DIR", undefined);
    mocks.updateManyAndReturn.mockResolvedValue([{ updatedAt: claimUpdatedAt }]);
  });
  afterEach(() => vi.useRealTimers());

  function setUpFailedSend(error: Error, id = filing.id) {
    mocks.findMany.mockResolvedValueOnce([{ ...filing, id }]);
    mocks.updateMany.mockResolvedValueOnce({ count: 1 });
    mocks.sendAbandonedReminder.mockRejectedValueOnce(error);
  }

  it("restores the original updatedAt after a failed send", async () => {
    setUpFailedSend(Object.assign(new Error(privateMessage), { code: "ECONNRESET" }));
    const response = await abandonedDraftReminder(request(name));
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ first: { sent: 0, errors: 1 } });
    expect(mocks.sendAbandonedReminder).toHaveBeenCalledOnce();
    expect(mocks.updateManyAndReturn).toHaveBeenCalledExactlyOnceWith({
      where: { id: filing.id, prepaidPaymentRef: null, abandonedReminderSentAt: null, updatedAt: filing.updatedAt },
      data: { abandonedReminderSentAt: now },
      select: { updatedAt: true },
    });
    expect(mocks.updateMany).toHaveBeenCalledExactlyOnceWith({
      where: { id: filing.id, abandonedReminderSentAt: now, updatedAt: claimUpdatedAt },
      data: { abandonedReminderSentAt: null, updatedAt: filing.updatedAt },
    });
    expect(mocks.alert).not.toHaveBeenCalled();
  });

  it("lets Prisma set updatedAt on a successful claim", async () => {
    mocks.findMany.mockResolvedValueOnce([filing]);
    const response = await abandonedDraftReminder(request(name));
    expect(await response.json()).toMatchObject({ first: { sent: 1, errors: 0 } });
    expect(mocks.updateManyAndReturn).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
      data: { abandonedReminderSentAt: now },
    }));
    expect(mocks.updateMany).not.toHaveBeenCalled();
  });

  it("queries in stable order and pages for a retryable send failure at the query cap", async () => {
    const id = "filing-capped-cohort";
    const drafts = [
      { ...filing, id },
      ...Array.from({ length: 199 }, (_, i) => ({ ...filing, id: `skipped-${i}`, user: null })),
    ];
    mocks.findMany.mockResolvedValueOnce(drafts);
    mocks.updateMany.mockResolvedValueOnce({ count: 1 });
    mocks.sendAbandonedReminder.mockRejectedValueOnce(new Error("Resend send failed: 503"));
    const response = await abandonedDraftReminder(request(name));
    expect(await response.json()).toMatchObject({ first: { eligible: 200, skipped: 199, errors: 1 } });
    for (const [query] of mocks.findMany.mock.calls) {
      expect(query).toMatchObject({ where: { prepaidPaymentRef: null }, orderBy: [{ updatedAt: "asc" }, { id: "asc" }], take: 200 });
    }
    expect(mocks.updateMany).toHaveBeenCalledOnce();
    expect(mocks.alert).toHaveBeenCalledExactlyOnceWith([
      `Cron: ${name}`, "Errors: 1", "Attention: 0", "Retryable: 0", refLine, "Filing IDs:", id,
    ]);
  });

  it.each([
    { updatedAt: "2026-10-30T14:00:00Z", page: true },
    { updatedAt: "2026-10-30T16:00:01Z", page: false },
  ])("pages a final reminder HTTP 429 based on eligibility in 26 hours ($page)", async ({ updatedAt, page }) => {
    mocks.findMany.mockResolvedValueOnce([]).mockResolvedValueOnce([{ ...filing, updatedAt: new Date(updatedAt) }]);
    mocks.updateMany.mockResolvedValueOnce({ count: 1 });
    mocks.sendAbandonedReminder.mockRejectedValueOnce(new Error("Resend send failed: 429"));
    const response = await abandonedDraftReminder(request(name));
    expect(await response.json()).toMatchObject({ final: { sent: 0, errors: 1 } });
    expect(mocks.alert).toHaveBeenCalledTimes(page ? 1 : 0);
    const [line] = vi.mocked(console.warn).mock.calls[0];
    expect(JSON.parse(line.slice(`[ops] ${name} `.length))).toMatchObject({
      errors: page ? 1 : 0, retryable: page ? 0 : 1,
    });
  });

  it.each([
    { label: "Resend 403", error: new PrivateError(`Resend send failed: 403 ${privateMessage}`), status: 403, page: true },
    { label: "HTTP 422", error: Object.assign(new Error(privateMessage), { statusCode: 422 }), status: 422, page: true },
    { label: "HTTP 408", error: Object.assign(new Error(privateMessage), { status: 408 }), status: 408, page: false },
    { label: "Resend 429", error: new Error(`Resend send failed: 429 ${privateMessage}`), status: 429, page: false },
    { label: "Resend 503", error: new Error(`Resend send failed: 503 ${privateMessage}`), status: 503, page: false },
    { label: "ECONNRESET", error: Object.assign(new PrivateError(privateMessage), { code: "ECONNRESET" }), status: undefined, page: false },
  ])("classifies and logs $label without exception text", async ({ label, error, status, page }) => {
    const id = `filing-${label.replaceAll(" ", "-")}`;
    setUpFailedSend(error, id);
    const response = await abandonedDraftReminder(request(name));
    expect(response.status).toBe(200);
    expect(mocks.alert).toHaveBeenCalledTimes(page ? 1 : 0);
    expect(console.warn).toHaveBeenCalledOnce();
    const [line] = vi.mocked(console.warn).mock.calls[0];
    expect(line).not.toContain("Private");
    expect(line).not.toContain("private@example.test");
    expect(line).not.toContain("private exception text");
    const report = JSON.parse(line.slice(`[ops] ${name} `.length));
    expect(report).toMatchObject({
      reference: expect.stringMatching(/^[0-9a-f]{8}$/), errors: page ? 1 : 0, retryable: page ? 0 : 1, filingIds: [id],
    });
    expect(report.errorDetails).toEqual([{
      filingId: id, errorClass: "Error", ...(status === undefined ? {} : { status }),
      message: status === undefined ? "Reminder network request failed"
        : page ? "Reminder provider rejected the request" : "Reminder provider temporarily unavailable",
    }]);
  });

  it.each([
    { label: "direct socket code", error: Object.assign(new TypeError("fetch failed"), { code: "UND_ERR_SOCKET" }), page: true },
    { label: "socket code in cause", error: new TypeError("fetch failed", { cause: { code: "UND_ERR_SOCKET" } }), page: true },
    { label: "socket code with HTTP 503", error: Object.assign(new Error("Resend send failed: 503"), { code: "UND_ERR_SOCKET" }), page: false },
    { label: "timeout code", error: Object.assign(new Error(privateMessage), { code: "ETIMEDOUT" }), page: false },
    { label: "fetch failed", error: new TypeError("fetch failed"), page: false },
  ])("applies the socket exception for $label", async ({ label, error, page }) => {
    const id = `filing-${label.replaceAll(" ", "-")}`;
    setUpFailedSend(error, id);
    await abandonedDraftReminder(request(name));
    expect(mocks.updateMany).toHaveBeenCalledOnce();
    expect(mocks.alert).toHaveBeenCalledTimes(page ? 1 : 0);
    const [line] = vi.mocked(console.warn).mock.calls[0];
    expect(JSON.parse(line.slice(`[ops] ${name} `.length))).toMatchObject({
      errors: page ? 1 : 0, retryable: page ? 0 : 1, filingIds: [id],
    });
  });

  it("pages and releases the claim when Resend is missing", async () => {
    vi.stubEnv("RESEND_API_KEY", undefined);
    setUpFailedSend(new Error(), "filing-missing-config");
    await abandonedDraftReminder(request(name));
    expect(mocks.sendAbandonedReminder).not.toHaveBeenCalled();
    expect(mocks.updateManyAndReturn).toHaveBeenCalledOnce();
    expect(mocks.updateMany).toHaveBeenCalledOnce();
    expect(mocks.alert).toHaveBeenCalledOnce();
    expect(console.warn).toHaveBeenCalledExactlyOnceWith(expect.stringContaining("Reminder email configuration missing"));
  });

  it("preserves a concurrent customer edit during rollback", async () => {
    const id = "filing-edited-during-send";
    const editedAt = new Date("2026-12-13T14:00:01Z");
    mocks.findMany.mockResolvedValueOnce([{ ...filing, id }]);
    mocks.updateMany.mockResolvedValueOnce({ count: 0 }).mockResolvedValueOnce({ count: 1 });
    mocks.findFirst.mockResolvedValueOnce({ updatedAt: editedAt });
    mocks.sendAbandonedReminder.mockRejectedValueOnce(new TypeError("fetch failed"));
    await abandonedDraftReminder(request(name));
    expect(mocks.updateMany).toHaveBeenNthCalledWith(2, {
      where: { id, abandonedReminderSentAt: expect.any(Date), updatedAt: editedAt },
      data: { abandonedReminderSentAt: null, updatedAt: editedAt },
    });
    expect(mocks.alert).toHaveBeenCalledOnce();
  });

  it("pages when the claim cannot be rolled back", async () => {
    const id = "filing-rollback-failed";
    mocks.findMany.mockResolvedValueOnce([{ ...filing, id }]);
    mocks.sendAbandonedReminder.mockRejectedValueOnce(new TypeError("fetch failed"));
    mocks.updateMany.mockRejectedValueOnce(new Error("Database unavailable"));
    await abandonedDraftReminder(request(name));
    expect(mocks.alert).toHaveBeenCalledExactlyOnceWith([
      `Cron: ${name}`, "Errors: 1", "Attention: 0", "Retryable: 0", refLine, "Filing IDs:", id,
    ]);
  });
});

describe("fax-status-poll", () => {
  const poll = () => faxStatusPoll(request("fax-status-poll"));

  it.each([["candidate", false], ["stuck-claim", true]] as const)(
    "skips when the %s read still fails after a retry",
    async (_, candidatesLoaded) => {
      const error = Object.assign(new Error("DB details"), { code: "P1001" });
      const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
      if (candidatesLoaded) mocks.findMany.mockResolvedValueOnce([]);
      mocks.findMany.mockRejectedValue(error);

      const response = await poll();
      expect(response.status).toBe(200);
      expect(await response.json()).toEqual({ skipped: "db_unavailable" });
      expect(mocks.findMany).toHaveBeenCalledTimes(candidatesLoaded ? 3 : 2);
      expect(mocks.findMany.mock.calls.at(-1)).toEqual(mocks.findMany.mock.calls.at(-2));
      expect(mocks.alertStuckFax).not.toHaveBeenCalled();
      expect(mocks.pollExtensions).not.toHaveBeenCalled();
      expect(warn).toHaveBeenCalledExactlyOnceWith("[fax-status-poll] Database unavailable after retry");
      expect(mocks.alert).not.toHaveBeenCalled();
    },
  );

  it("continues polling after a transient read recovers", async () => {
    mocks.findMany.mockRejectedValueOnce({ code: "P2024" });
    expect((await poll()).status).toBe(200);
    expect(mocks.findMany).toHaveBeenCalledTimes(3);
    expect(mocks.pollExtensions).toHaveBeenCalledOnce();
    expect(mocks.alert).not.toHaveBeenCalled();
  });

  it("includes the filing ID of a failed stuck-claim alert in errors and Telegram", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    mocks.findMany.mockResolvedValueOnce([]).mockResolvedValueOnce([{
      id: "filing-stuck", faxJobId: null, faxStatus: "retrying_0", status: "FAXED",
      updatedAt: new Date(Date.now() - 60 * 60 * 1000),
    }]);
    mocks.alertStuckFax.mockResolvedValueOnce("failed");

    const response = await poll();
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({
      stuckRetryClaims: ["filing-stuck"],
      stuckAlertsSent: 0,
      errors: ["filing-stuck: stuck-claim alert failed"],
    });
    expect(mocks.alertStuckFax).toHaveBeenCalledTimes(1);
    expect(mocks.alert).toHaveBeenCalledExactlyOnceWith([
      "Cron: fax-status-poll", "Errors: 1", "Attention: 0", "Retryable: 0", refLine, "Filing IDs:", "filing-stuck",
    ]);
  });

  it("sends one alert with counts and filing IDs for errors and attention", async () => {
    const row = { faxStatus: "queued", status: "FAXED", updatedAt: new Date() };
    mocks.findMany.mockResolvedValueOnce([
      { ...row, id: "filing-error", faxJobId: "private-fax-one" },
      { ...row, id: "filing-attention", faxJobId: "private-fax-two" },
    ]);
    vi.stubGlobal("fetch", vi.fn()
      .mockRejectedValueOnce(new Error("Private Customer private@example.test"))
      .mockResolvedValueOnce(Response.json({ data: { id: "private-fax-two", status: "failed" } })));
    mocks.confirmFaxFailure.mockResolvedValue({ outcome: "submit_ambiguous", error: "Private Customer" });
    mocks.pollExtensions.mockResolvedValue({ errors: ["extension:private-extension-id: private@example.test"] });

    const response = await poll();
    expect(response.status).toBe(200);
    const result = await response.json();
    expect(result.errors).toHaveLength(2);
    expect(result.attention).toHaveLength(1);
    expect(mocks.alert).toHaveBeenCalledExactlyOnceWith([
      "Cron: fax-status-poll", "Errors: 2", "Attention: 1", "Retryable: 0", refLine,
      "Filing IDs:", "filing-attention", "filing-error",
    ]);
  });
});
