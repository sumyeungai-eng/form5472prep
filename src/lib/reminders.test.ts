import { describe, expect, it, vi } from "vitest";
import { abandonedDraftAudience, findEligibleUsers } from "./reminders";

const findMany = vi.hoisted(() => vi.fn());
vi.mock("@/lib/prisma", () => ({ prisma: { user: { findMany } } }));

describe("findEligibleUsers", () => {
  it.each(["january", "march"] as const)("skips %s reminders for users whose fax is being retried for the target year", async (campaign) => {
    findMany.mockResolvedValueOnce([
      { id: "failed-current", filings: [{ llcName: "Example LLC", taxYears: [2024, 2025], status: "FAILED" }] },
      { id: "faxed-current", filings: [{ llcName: "Example LLC", taxYears: [2025], status: "FAXED" }] },
      {
        id: "failed-prior",
        email: "prior@example.test",
        locale: "en",
        filings: [{ llcName: "Prior LLC", taxYears: [2024], status: "FAILED" }],
      },
    ]);

    await expect(findEligibleUsers(campaign, 2025)).resolves.toEqual([
      { userId: "failed-prior", email: "prior@example.test", locale: "en", previousLlcNames: ["Prior LLC"] },
    ]);
    expect(findMany).toHaveBeenLastCalledWith(expect.objectContaining({
      select: expect.objectContaining({
        filings: expect.objectContaining({ where: { status: { in: expect.arrayContaining(["FAILED", "FAXED"]) } } }),
      }),
    }));
  });
});

describe("abandonedDraftAudience", () => {
  it("excludes customers who already paid for a filing", () => {
    const where = abandonedDraftAudience();
    const none = where.user && "is" in where.user ? where.user.is?.filings?.none : undefined;
    expect(none).toBeTruthy();
    const or = (none as { OR?: unknown[] }).OR ?? [];
    expect(or).toContainEqual({ status: { in: expect.arrayContaining(["PAID", "CONFIRMED"]) } });
    expect(or).toContainEqual({ stripePaymentId: { not: null } });
  });

  it("only reminds about drafts that name a company and are still live", () => {
    const where = abandonedDraftAudience();
    expect(where.status).toBe("DRAFT");
    expect(where.llcName).toEqual({ not: null });
    expect(where.adminHidden).toBe(false);
    expect(where.supersededAt).toBeNull();
  });
});
