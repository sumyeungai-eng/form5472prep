import { describe, expect, it, vi } from "vitest";

const deleteMany = vi.hoisted(() => vi.fn());
const del = vi.hoisted(() => vi.fn());
const owned = vi.hoisted(() => vi.fn(async (): Promise<Record<string, unknown>> => ({ id: "filing_1", status: "DRAFT" })));
vi.mock("@/lib/session", async (orig) => ({
  ...(await orig<typeof import("@/lib/session")>()),
  getOwnedFiling: owned,
}));
vi.mock("next/headers", () => ({ cookies: () => ({ get: () => undefined }) }));
vi.mock("@/lib/partner/auth", () => ({ getCurrentPartner: async () => null }));
vi.mock("@/lib/prisma", () => ({
  prisma: {
    filing: { findUnique: async () => ({ generatedPdfKey: "draft.pdf", documents: [], messages: [], yearData: [] }) },
    $transaction: (fn: (tx: unknown) => Promise<unknown>) =>
      fn({ $executeRawUnsafe: async () => 0, filing: { deleteMany } }),
  },
}));
vi.mock("@/lib/storage", () => ({ del }));

import { DELETE } from "./route";

describe("customer draft delete", () => {
  it("is fenced on DRAFT at write time and purges nothing when a payment won the race", async () => {
    deleteMany.mockResolvedValueOnce({ count: 0 });
    const res = await DELETE(new Request("https://example.test/api/filings/filing_1"), { params: { id: "filing_1" } });
    expect(res.status).toBe(409);
    expect(deleteMany).toHaveBeenCalledWith({ where: { id: "filing_1", status: "DRAFT", prepaidPaymentRef: null, chargingAt: null } });
    expect(del).not.toHaveBeenCalled();
  });
});

it("refuses a prepaid draft before deleting storage or rows", async () => {
  deleteMany.mockClear();
  owned.mockResolvedValueOnce({ id: "filing_1", status: "DRAFT", prepaidPaymentRef: "pi_extra" });
  const res = await DELETE(new Request("https://example.test/api/filings/filing_1"), { params: { id: "filing_1" } });
  expect(res.status).toBe(409);
  expect(await res.json()).toEqual({ error: "This return is already paid for. Contact us if it needs to change." });
  expect(deleteMany).not.toHaveBeenCalled();
  expect(del).not.toHaveBeenCalled();
});
