import { beforeEach, describe, expect, it, vi } from "vitest";

const { isAdmin, runCampaign } = vi.hoisted(() => ({
  isAdmin: vi.fn(),
  runCampaign: vi.fn(),
}));

vi.mock("@/lib/admin/auth", () => ({ isAdmin }));
vi.mock("@/lib/reminders", async (importOriginal) => ({
  ...await importOriginal<typeof import("@/lib/reminders")>(),
  runCampaign,
}));

import { POST } from "./route";

function request(body: string) {
  return new Request("https://example.test/api/admin/reminders/run", { method: "POST", body });
}

describe("POST /api/admin/reminders/run", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    isAdmin.mockResolvedValue(true);
  });

  it.each(["1e309", "2026.5", "1999", "2101", '"2026"', "null"])(
    "returns 400 for taxYear %s before running the campaign",
    async (taxYear) => {
      const res = await POST(request(`{"campaign":"april","taxYear":${taxYear}}`));

      expect(res.status).toBe(400);
      expect(await res.json()).toEqual({ error: "invalid taxYear" });
      expect(runCampaign).not.toHaveBeenCalled();
    },
  );

  it.each([undefined, 2000, 2100])("accepts taxYear %s", async (taxYear) => {
    runCampaign.mockResolvedValue({ attempted: 0 });
    const res = await POST(request(JSON.stringify({ campaign: "april", taxYear, dryRun: true })));

    expect(res.status).toBe(200);
    expect(runCampaign).toHaveBeenCalledExactlyOnceWith({ campaign: "april", taxYear, dryRun: true });
  });
});
