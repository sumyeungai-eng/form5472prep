import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import PartnerDashboard from "./page";

const db = vi.hoisted(() => ({
  count: vi.fn().mockResolvedValueOnce(2).mockResolvedValueOnce(0),
  findMany: vi.fn(),
  groupBy: vi.fn(),
}));
vi.mock("@/lib/prisma", () => ({ prisma: { filing: db } }));
vi.mock("@/lib/partner/auth", () => ({
  requirePartner: async () => ({ id: "partner-1", name: "Example Partner" }),
}));
vi.mock("./PartnerBrandCard", () => ({ PartnerBrandCard: () => null }));
vi.mock("./PartnerFilingRow", () => ({
  PartnerFilingRow: ({ status, court, responsibilityHint }: {
    status: string;
    court: string;
    responsibilityHint: string;
  }) => <div data-status={status} data-court={court}>{responsibilityHint}</div>,
}));
vi.mock("./PartnerStatCards", () => ({
  PartnerStatCards: ({ counts }: { counts: { you: number; irs: number } }) =>
    <div data-needs-you={counts.you} data-with-irs={counts.irs} />,
}));

describe("partner dashboard fax status", () => {
  it("includes both fax attempts in the Faxed filter, IRS count and IRS rows", async () => {
    const statuses = ["FAXED", "FAILED"];
    db.groupBy.mockResolvedValue(statuses.map((status) => ({ status, _count: 1 })));
    db.findMany.mockResolvedValue(statuses.map((status, index) => ({
      id: `filing-${index}`,
      status,
      updatedAt: new Date("2026-11-20"),
    })));

    const html = renderToStaticMarkup(await PartnerDashboard({ searchParams: { status: "FAILED" } }));

    expect(db.findMany.mock.lastCall?.[0].where).toEqual({
      partnerId: "partner-1",
      partnerHidden: false, testStatus: null,
      status: { in: statuses },
    });
    expect(html).toContain('<option value="FAXED" selected="">Faxed</option>');
    expect(html).toContain('data-needs-you="0" data-with-irs="2"');
    expect(html.match(/data-status="FAXED" data-court="irs"/g)).toHaveLength(2);
    expect(html).not.toContain("FAILED");
  });
});
