import { afterEach, describe, expect, it, vi } from "vitest";
import { PENALTY_NOTICE_SERVICE_SCOPE } from "@/lib/faq";
import { POST } from "./route";

const mocks = vi.hoisted(() => ({
  findUnique: vi.fn(),
  create: vi.fn(),
}));

vi.mock("@anthropic-ai/sdk", () => ({
  default: class MockAnthropic {
    messages = { create: mocks.create };
  },
}));
vi.mock("@/lib/prisma", () => ({ prisma: { filing: { findUnique: mocks.findUnique } } }));
vi.mock("@/lib/session", () => ({ getOwnedFiling: async () => ({ id: "filing-1" }) }));
vi.mock("@/lib/rateLimit", () => ({
  rateLimit: async () => ({ ok: true }),
  clientIp: () => "127.0.0.1",
}));

afterEach(() => vi.unstubAllEnvs());

it("gives chat the per-year service boundary and IRS letter handoff instructions", async () => {
  vi.stubEnv("ANTHROPIC_API_KEY", "test-key");
  mocks.create.mockResolvedValue({ content: [{ type: "text", text: "Which year is on the notice?" }] });

  const response = await POST(new Request("https://example.test/api/chat", {
    method: "POST",
    body: JSON.stringify({
      messages: [{ role: "user", content: "I got a penalty notice for 2023. Can I file for 2024?" }],
    }),
  }));

  expect(response.status).toBe(200);
  const { system } = mocks.create.mock.lastCall![0];
  expect(system).toContain(PENALTY_NOTICE_SERVICE_SCOPE);
  expect(system).toContain("A notice for one year does not rule out preventative preparation for other");
  expect(system).toContain("If our preparation may have caused the penalty");
  expect(system).toContain("PRE-ORDERS (tax year 2026)");
  expect(system).toContain("then order 2026 separately at /start");
  expect(system).toContain("For tax year 2026, the $99 price at /pay/additional-year is only for a customer who has");
  expect(system).toContain("closed before 31 December 2026 does not have to wait");
  expect(system).toMatch(/non-penalty IRS letter about a filing we prepared, ask only for the\s+notice number and tax year, then offer the team handoff/);
});

describe("customer filing context", () => {
  it("tells chat a failed fax is in progress and omits provider details", async () => {
    vi.stubEnv("ANTHROPIC_API_KEY", "test-key");
    mocks.findUnique.mockResolvedValue({
      id: "filing-1",
      status: "FAILED",
      faxJobId: "private-fax-job",
      faxStatus: "failed:private-provider-reason",
      faxConfirmationKey: "stale-receipt-key",
      taxYears: [2025],
      yearData: [{ taxYear: 2025 }],
    });
    mocks.create.mockResolvedValue({ content: [{ type: "text", text: "It's in progress." }] });

    const response = await POST(new Request("https://example.test/api/chat", {
      method: "POST",
      body: JSON.stringify({
        filingId: "filing-1",
        messages: [{ role: "user", content: "Did my fax go through?" }],
      }),
    }));

    expect(response.status).toBe(200);
    const { system } = mocks.create.mock.lastCall![0];
    expect(system).toContain("- Status: in_progress\n");
    expect(system).toContain("- Fax receipt PDF available to download: no\n");
    expect(system).not.toMatch(/FAILED|private-provider-reason|private-fax-job|Fax job:/);
  });
});
