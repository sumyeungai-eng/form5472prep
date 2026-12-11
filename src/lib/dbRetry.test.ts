import { Prisma } from "@prisma/client";
import { describe, expect, it, vi } from "vitest";
import { withDbRetry } from "./dbRetry";

describe("withDbRetry", () => {
  it.each([
    { code: "P1001" },
    { code: "P2024" },
    new Prisma.PrismaClientInitializationError("Cannot initialize Prisma", "test"),
  ])("retries a transient read once: %s", async (error) => {
    const read = vi.fn().mockRejectedValueOnce(error).mockResolvedValueOnce(["result"]);
    await expect(withDbRetry(read)).resolves.toEqual(["result"]);
    expect(read).toHaveBeenCalledTimes(2);
  });

  it("propagates the second failure without a third attempt", async () => {
    const secondError = { code: "P1001" };
    const read = vi.fn().mockRejectedValueOnce({ code: "P2024" }).mockRejectedValue(secondError);
    await expect(withDbRetry(read)).rejects.toBe(secondError);
    expect(read).toHaveBeenCalledTimes(2);
  });

  it.each([new Error("P1001 in the message only"), { code: "P2002" }])(
    "does not retry a non-transient error: %s",
    async (error) => {
      const read = vi.fn().mockRejectedValue(error);
      await expect(withDbRetry(read)).rejects.toBe(error);
      expect(read).toHaveBeenCalledOnce();
    },
  );
});
