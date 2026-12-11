import { afterEach, describe, expect, it, vi } from "vitest";

const run = vi.hoisted(() => ({ runSupportMailSyncIfNewMail: vi.fn() }));
const sendAdminTelegram = vi.hoisted(() => vi.fn());
vi.mock("@/lib/supportMail/run", () => run);
vi.mock("@/lib/telegram", () => ({ sendAdminTelegram }));

import { GET } from "./route";

describe("GET /api/cron/support-mail-sync", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.clearAllMocks();
  });

  it("refuses without the cron secret, even when no secret is configured", async () => {
    vi.stubEnv("CRON_SECRET", undefined);
    expect((await GET(new Request("https://x.test/api/cron/support-mail-sync"))).status).toBe(401);
    vi.stubEnv("CRON_SECRET", "s");
    expect((await GET(new Request("https://x.test/", { headers: { authorization: "Bearer nope" } }))).status).toBe(401);
    expect(run.runSupportMailSyncIfNewMail).not.toHaveBeenCalled();
  });

  it("runs the new-mail check when authorized and reports a failed sync as 500", async () => {
    vi.stubEnv("CRON_SECRET", "s");
    const authed = () => GET(new Request("https://x.test/", { headers: { authorization: "Bearer s" } }));
    run.runSupportMailSyncIfNewMail.mockResolvedValueOnce({ configured: true, ok: true, skipped: true });
    expect((await authed()).status).toBe(200);
    expect(sendAdminTelegram).not.toHaveBeenCalled();
    run.runSupportMailSyncIfNewMail.mockResolvedValueOnce({ configured: true, ok: false, error: "private@example.test" });
    expect((await authed()).status).toBe(500);
    expect(sendAdminTelegram).toHaveBeenCalledExactlyOnceWith(["Cron: support-mail-sync", "Errors: 1", "Attention: 0"]);
  });
});
