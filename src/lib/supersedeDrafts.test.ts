import { beforeEach, describe, expect, it, vi } from "vitest";

const db = vi.hoisted(() => ({
  findUnique: vi.fn(),
  findMany: vi.fn(),
  updateMany: vi.fn(),
}));

vi.mock("@/lib/prisma", () => ({
  prisma: {
    filing: {
      findUnique: db.findUnique,
      findMany: db.findMany,
      updateMany: db.updateMany,
    },
  },
}));

import { supersedeDraftsFor } from "./supersedeDrafts";

type MockFiling = {
  id: string;
  status: string;
  userId: string | null;
  sessionId: string | null;
  partnerId: string | null;
  llcName: string | null;
  taxYears: number[];
  stripeSessionId: string | null;
  prepaidPaymentRef: string | null;
  supersededAt: Date | null;
  supersededById: string | null;
};

let filings: MockFiling[];

function filing(overrides: Partial<MockFiling>): MockFiling {
  return {
    id: "filing",
    status: "DRAFT",
    userId: null,
    sessionId: null,
    partnerId: null,
    llcName: null,
    taxYears: [],
    stripeSessionId: null,
    prepaidPaymentRef: null,
    supersededAt: null,
    supersededById: null,
    ...overrides,
  };
}

function ownerMatches(row: MockFiling, clauses: Array<{ userId?: string | null; sessionId?: string }>): boolean {
  return clauses.some((clause) => {
    if ("sessionId" in clause) return row.userId === null && row.sessionId === clause.sessionId;
    return row.userId === clause.userId;
  });
}

function seed(rows: MockFiling[]) {
  filings = rows;

  db.findUnique.mockImplementation(({ where }: { where: { id: string } }) => (
    filings.find((row) => row.id === where.id) ?? null
  ));

  db.findMany.mockImplementation(({ where }: { where: { id: { not: string }; status: string; OR: Array<{ userId?: string | null; sessionId?: string }> } }) => (
    filings.filter((row) => (
      row.status === where.status &&
      row.supersededAt === null &&
      row.prepaidPaymentRef === (where as { prepaidPaymentRef?: string | null }).prepaidPaymentRef &&
      row.id !== where.id.not &&
      ownerMatches(row, where.OR)
    )).map(({ id, userId, sessionId, partnerId, llcName, taxYears }) => ({
      id, userId, sessionId, partnerId, llcName, taxYears,
    }))
  ));

  db.updateMany.mockImplementation(({ where, data }: { where: { status: string; OR: Array<Partial<Omit<MockFiling, "taxYears">> & { taxYears: { equals: number[] } }> }; data: { supersededAt: Date; supersededById: string } }) => {
    let count = 0;
    for (const row of filings) {
      if (where.OR.some(({ taxYears, ...fields }) =>
        Object.entries(fields).every(([key, value]) => row[key as keyof MockFiling] === value) &&
        JSON.stringify(row.taxYears) === JSON.stringify(taxYears.equals)) && row.status === where.status && row.supersededAt === null && row.prepaidPaymentRef === (where as { prepaidPaymentRef?: string | null }).prepaidPaymentRef) {
        row.supersededAt = data.supersededAt;
        row.supersededById = data.supersededById;
        count++;
      }
    }
    return { count };
  });
}

describe("supersedeDraftsFor", () => {
  beforeEach(() => {
    db.findUnique.mockReset();
    db.findMany.mockReset();
    db.updateMany.mockReset();
    filings = [];
  });

  it("never supersedes a matching prepaid draft", async () => {
    const ordinary = filing({ id: "ordinary", userId: "u1", llcName: "Acme LLC", taxYears: [2025] });
    const prepaid = { ...ordinary, id: "prepaid", prepaidPaymentRef: "pi_extra" };
    seed([{ ...ordinary, id: "paid", status: "PAID" }, ordinary, prepaid]);
    await expect(supersedeDraftsFor("paid")).resolves.toBe(1);
    expect(prepaid.supersededAt).toBeNull();
    expect(db.findMany.mock.calls[0][0].where.prepaidPaymentRef).toBeNull();
    expect(db.updateMany.mock.calls[0][0].where.prepaidPaymentRef).toBeNull();
  });

  it("preserves drafts whose owner, company or years changed after the read", async () => {
    const candidates = ["owner", "name", "years"].map((id) => filing({ id, userId: "user_1", llcName: "Acme LLC", taxYears: [2024] }));
    seed([filing({ id: "paid", status: "PAID", userId: "user_1", llcName: "Acme LLC", taxYears: [2024] }), ...candidates]);
    const write = db.updateMany.getMockImplementation()!;
    db.updateMany.mockImplementationOnce((query) => {
      candidates[0].userId = "new-owner";
      candidates[1].llcName = "New LLC";
      candidates[2].taxYears = [2025];
      return write(query);
    });
    await expect(supersedeDraftsFor("paid")).resolves.toBe(0);
  });

  it("archives duplicate drafts with a Checkout session, including one opened after the read", async () => {
    const opening = filing({ id: "opening", userId: "user_1" });
    const open = filing({ id: "open", userId: "user_1", stripeSessionId: "cs_open" });
    seed([filing({ id: "paid", status: "PAID", userId: "user_1" }), opening, open]);
    const write = db.updateMany.getMockImplementation()!;
    db.updateMany.mockImplementationOnce((query) => {
      opening.stripeSessionId = "cs_opening";
      return write(query);
    });

    await expect(supersedeDraftsFor("paid")).resolves.toBe(2);
    for (const draft of [opening, open]) {
      expect(draft).toMatchObject({ supersededAt: expect.any(Date), supersededById: "paid" });
    }
    expect(db.findMany.mock.calls[0][0].where).not.toHaveProperty("stripeSessionId");
    expect(db.updateMany.mock.calls[0][0].where).not.toHaveProperty("stripeSessionId");
  });

  it("leaves a candidate visible if it becomes paid before the supersession write", async () => {
    const candidate = filing({ id: "candidate", userId: "user_1", stripeSessionId: "cs_paid" });
    seed([filing({ id: "paid", status: "PAID", userId: "user_1" }), candidate]);
    const write = db.updateMany.getMockImplementation()!;
    db.updateMany.mockImplementationOnce((query) => {
      candidate.status = "PAID";
      return write(query);
    });

    await expect(supersedeDraftsFor("paid")).resolves.toBe(0);
    expect(db.updateMany.mock.calls[0][0].where).toMatchObject({ status: "DRAFT" });
    expect(candidate).toMatchObject({ supersededAt: null, supersededById: null });
  });

  it("archives a nameless empty false-start draft belonging to the same user", async () => {
    seed([
      filing({ id: "paid", status: "PAID", userId: "user_1", llcName: "Acme LLC", taxYears: [2024] }),
      filing({ id: "draft", userId: "user_1", llcName: "   ", taxYears: [] }),
    ]);

    await expect(supersedeDraftsFor("paid")).resolves.toBe(1);
    expect(filings.find((row) => row.id === "draft")).toMatchObject({ supersededById: "paid" });
  });

  it("archives a same-LLC draft whose taxYears are a subset of the paid filing's", async () => {
    seed([
      filing({ id: "paid", status: "PDF_GENERATED", userId: "user_1", llcName: "Acme LLC", taxYears: [2023, 2024] }),
      filing({ id: "draft", userId: "user_1", llcName: " acme llc ", taxYears: [2023] }),
    ]);

    await expect(supersedeDraftsFor("paid")).resolves.toBe(1);
    expect(filings.find((row) => row.id === "draft")?.supersededAt).toBeInstanceOf(Date);
  });

  it("does NOT archive a draft for a DIFFERENT llcName", async () => {
    seed([
      filing({ id: "paid", status: "PAID", userId: "user_1", llcName: "Acme LLC", taxYears: [2024] }),
      filing({ id: "draft", userId: "user_1", llcName: "Beta LLC", taxYears: [2024] }),
    ]);

    await expect(supersedeDraftsFor("paid")).resolves.toBe(0);
    expect(filings.find((row) => row.id === "draft")?.supersededAt).toBeNull();
  });

  it("does NOT archive a same-LLC draft whose taxYears include a year the paid filing does not cover", async () => {
    seed([
      filing({ id: "paid", status: "PAID", userId: "user_1", llcName: "Acme LLC", taxYears: [2024] }),
      filing({ id: "draft", userId: "user_1", llcName: "Acme LLC", taxYears: [2024, 2025] }),
    ]);

    await expect(supersedeDraftsFor("paid")).resolves.toBe(0);
    expect(filings.find((row) => row.id === "draft")?.supersededAt).toBeNull();
  });

  it("does NOT archive a draft belonging to a different user", async () => {
    seed([
      filing({ id: "paid", status: "PAID", userId: "user_1", llcName: "Acme LLC", taxYears: [2024] }),
      filing({ id: "draft", userId: "user_2", llcName: "Acme LLC", taxYears: [2024] }),
    ]);

    await expect(supersedeDraftsFor("paid")).resolves.toBe(0);
    expect(filings.find((row) => row.id === "draft")?.supersededAt).toBeNull();
  });

  it("is idempotent: a second call archives 0 rows", async () => {
    seed([
      filing({ id: "paid", status: "PAID", userId: "user_1", llcName: "Acme LLC", taxYears: [2024] }),
      filing({ id: "draft", userId: "user_1", llcName: null, taxYears: [] }),
    ]);

    await expect(supersedeDraftsFor("paid")).resolves.toBe(1);
    await expect(supersedeDraftsFor("paid")).resolves.toBe(0);
  });

  it("does NOT archive drafts for a failed filing", async () => {
    seed([
      filing({ id: "paid", status: "FAILED", userId: "user_1", llcName: "Acme LLC", taxYears: [2024] }),
      filing({ id: "draft", userId: "user_1", llcName: null, taxYears: [] }),
    ]);

    await expect(supersedeDraftsFor("paid")).resolves.toBe(0);
    expect(db.findMany).not.toHaveBeenCalled();
  });

  it("archives an anonymous false start that shares the paying customer's browser session", async () => {
    seed([
      filing({ id: "paid", status: "PAID", userId: "user_1", sessionId: "sess_1", llcName: "Acme LLC", taxYears: [2024] }),
      filing({ id: "draft", userId: null, sessionId: "sess_1", llcName: null, taxYears: [] }),
    ]);

    await expect(supersedeDraftsFor("paid")).resolves.toBe(1);
  });

  it("does NOT archive a partner's other client draft just because it shares the partner's session", async () => {
    seed([
      filing({ id: "paid", status: "PAID", userId: null, sessionId: "partner_sess", partnerId: "partner_1", llcName: "Acme LLC", taxYears: [2024] }),
      filing({ id: "draft", userId: null, sessionId: "partner_sess", partnerId: "partner_1", llcName: null, taxYears: [] }),
    ]);

    await expect(supersedeDraftsFor("paid")).resolves.toBe(0);
    expect(filings.find((row) => row.id === "draft")?.supersededAt).toBeNull();
  });
});
