import { describe, expect, it, vi } from "vitest";

const deleteMany = vi.hoisted(() => vi.fn());
const del = vi.hoisted(() => vi.fn());
vi.mock("@/lib/session", async (orig) => ({
  ...(await orig<typeof import("@/lib/session")>()),
  getOwnedFiling: async () => ({ id: "filing_1", status: "DRAFT" }),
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
    expect(deleteMany).toHaveBeenCalledWith({ where: { id: "filing_1", status: "DRAFT" } });
    expect(del).not.toHaveBeenCalled();
  });
});
