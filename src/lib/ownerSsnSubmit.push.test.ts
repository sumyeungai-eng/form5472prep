import { beforeEach, describe, expect, it, vi } from "vitest";

// Owner SSN submitted: staff push carries the LLC name and a fixed phrase only,
// never SSN digits (not even last 4), and a failing push never fails the save.

const push = vi.hoisted(() => ({ sendAdminPushBestEffort: vi.fn(async (_p: unknown) => {}) }));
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
    filingChangeLog: { count: vi.fn(async () => 1) },
    filing: { findUnique: vi.fn(async () => ({ llcName: "Acme LLC", taxYears: [2025] })) },
  },
}));

import { submitClientOwnerSsn } from "./ownerSsnSubmit";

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
});
