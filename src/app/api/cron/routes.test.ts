import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  alert: vi.fn(),
  abandonedAudience: vi.fn(),
  findMany: vi.fn(),
  findFirst: vi.fn(),
  updateMany: vi.fn(),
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
    filing: { findMany: mocks.findMany, findFirst: mocks.findFirst },
    pageView: { updateMany: mocks.updateMany, deleteMany: mocks.deleteMany },
    visitor: { updateMany: mocks.updateMany, deleteMany: mocks.deleteMany },
  },
}));
vi.mock("@/lib/telegram", () => ({ sendAdminTelegram: mocks.alert }));
vi.mock("@/lib/reminders", () => ({
  abandonedDraftAudience: mocks.abandonedAudience,
  runCampaign: mocks.runCampaign,
}));
vi.mock("@/lib/email", () => ({ sendAbandonedDraftReminderEmail: vi.fn() }));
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
    expect(mocks.alert).toHaveBeenCalledExactlyOnceWith(["Cron: traffic-retention", "Errors: 1", "Attention: 0"]);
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
      expect(mocks.alert).toHaveBeenCalledExactlyOnceWith([`Cron: ${name}`, "Errors: 1", "Attention: 0"]);
    },
  );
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
      "Cron: fax-status-poll", "Errors: 1", "Attention: 0", "Filing IDs:", "filing-stuck",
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
      "Cron: fax-status-poll", "Errors: 2", "Attention: 1", "Filing IDs:", "filing-attention", "filing-error",
    ]);
  });
});
