import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Prisma } from "@prisma/client";

// Owner SSN submitted: staff push carries the LLC name and a fixed phrase only,
// never SSN digits (not even last 4), and a failing push never fails the save.

const push = vi.hoisted(() => ({ sendAdminPushBestEffort: vi.fn(async (_p: unknown) => {}) }));
const count = vi.hoisted(() => vi.fn(async (_args: { where: Prisma.FilingChangeLogWhereInput }) => 1));
vi.mock("@/lib/apns", () => push);
vi.mock("@/lib/email", () => ({ sendOwnerSsnAddedAdminEmail: vi.fn(async () => ({})) }));
vi.mock("@/lib/env", () => ({ env: { adminEmail: "support@example.test", appUrl: "https://app.example.test" } }));
vi.mock("@/lib/rateLimit", () => ({ rateLimit: vi.fn(async () => ({ ok: true })) }));
vi.mock("@/lib/admin/filingActions", () => ({ rerunPreflightAfterOwnerSsnChange: vi.fn(async () => {}) }));
vi.mock("@/lib/ownerSsn", () => ({
  OWNER_SSN_CHANGE_FIELD: "ownerSsn",
  OwnerSsnError: class extends Error { status = 400; },
  saveOwnerSsn: vi.fn(async () => ({ unchanged: false, replaced: false, last4: "6789", submittedAt: new Date("2026-12-01T00:00:00.000Z") })),
}));
vi.mock("@/lib/prisma", () => ({
  prisma: {
    filingChangeLog: { count },
    filing: { findUnique: vi.fn(async () => ({ llcName: "Acme LLC", taxYears: [2025] })) },
  },
}));

import { submitClientOwnerSsn } from "./ownerSsnSubmit";
import { sendOwnerSsnAddedAdminEmail } from "@/lib/email";

beforeEach(() => vi.clearAllMocks());

describe("submitClientOwnerSsn — staff push", () => {
  it("pushes ssn_submitted with the LLC name and no digits", async () => {
    const result = await submitClientOwnerSsn("filing_1", { ssn: "123-45-6789", confirm: "123-45-6789" });
    expect(result.status).toBe(200);
    const sent = push.sendAdminPushBestEffort.mock.calls[0][0] as Record<string, unknown>;
    expect(sent).toMatchObject({ kind: "ssn_submitted", filingId: "filing_1" });
    expect(String(sent.body)).toContain("Acme LLC");
    expect(JSON.stringify(sent)).not.toMatch(/\d{4}/);
  });

  it("a rejecting push still saves", async () => {
    push.sendAdminPushBestEffort.mockRejectedValueOnce(new Error("apns down"));
    const result = await submitClientOwnerSsn("filing_1", { ssn: "123-45-6789", confirm: "123-45-6789" });
    expect(result.status).toBe(200);
  });

  it("notifies staff after an inherited SSN was automatically cleared within the throttle window", async () => {
    // Both rows are within the window, customer-sourced, and for this filing.
    const recentChanges = [
      { ssn: null },
      { ssn: "•••-••-6789", submittedBy: "client" },
    ];
    count.mockImplementationOnce(async ({ where }) => recentChanges.filter((afterJson) =>
      !where.afterJson || afterJson.submittedBy === where.afterJson.equals,
    ).length);

    const result = await submitClientOwnerSsn("filing_1", { ssn: "123-45-6789", confirm: "123-45-6789" });
    expect(result.status).toBe(200);
    expect(sendOwnerSsnAddedAdminEmail).toHaveBeenCalledTimes(1);
    expect(push.sendAdminPushBestEffort).toHaveBeenCalledTimes(1);
    expect(count).toHaveBeenCalledWith({ where: {
      filingId: "filing_1", field: "ownerSsn", source: "customer",
      changedAt: { gte: expect.any(Date) },
      afterJson: { path: ["submittedBy"], equals: "client" },
    } });
  });
});
