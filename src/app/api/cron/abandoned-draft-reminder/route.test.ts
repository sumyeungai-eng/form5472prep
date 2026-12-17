import { afterEach, beforeEach, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({ findMany: vi.fn(), send: vi.fn(), updateManyAndReturn: vi.fn() }));
vi.mock("@/lib/prisma", () => ({ prisma: { filing: { findMany: m.findMany, updateManyAndReturn: m.updateManyAndReturn } } }));
vi.mock("@/lib/reminders", () => ({ abandonedDraftAudience: () => ({ status: "DRAFT" }) }));
vi.mock("@/lib/email", () => ({ sendAbandonedDraftReminderEmail: m.send }));
vi.mock("@/lib/telegram", () => ({ sendAdminTelegram: vi.fn() }));

import { GET } from "./route";

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubEnv("CRON_SECRET", "test-secret");
  m.findMany.mockResolvedValue([]);
});

afterEach(() => vi.unstubAllEnvs());

it("excludes prepaid drafts from both reminder cohorts", async () => {
  const response = await GET(new Request("https://example.test/api/cron/abandoned-draft-reminder", {
    headers: { Authorization: "Bearer test-secret" },
  }));
  expect(response.status).toBe(200);
  expect(m.findMany).toHaveBeenCalledTimes(2);
  for (const [query] of m.findMany.mock.calls) {
    expect(query.where).toMatchObject({ status: "DRAFT", prepaidPaymentRef: null });
  }
  expect(m.send).not.toHaveBeenCalled();
});
