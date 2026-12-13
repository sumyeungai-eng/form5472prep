import { Prisma } from "@prisma/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { GET } from "./route";

const db = vi.hoisted(() => ({
  outboxTask: { findMany: vi.fn(), createMany: vi.fn() },
  $queryRaw: vi.fn(),
  $executeRaw: vi.fn(),
  $transaction: vi.fn(),
}));
vi.mock("@/lib/prisma", () => ({ prisma: db }));
vi.mock("@/lib/outbox/drain", () => ({ drainOutbox: async () => ({ completed: 0 }) }));

const poll = () => GET(new Request("http://localhost/api/cron/outbox", {
  headers: { authorization: "Bearer test" },
}));

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubEnv("CRON_SECRET", "test");
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-12-13T10:00:00Z"));
  db.$transaction.mockImplementation((work) => work(db));
  db.outboxTask.findMany.mockResolvedValue([]);
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.useRealTimers();
});

it("re-arms aged per-task alerts in one statement with an atomic increment and five-requeue cap", async () => {
  expect((await poll()).status).toBe(200);
  expect(db.outboxTask.findMany).toHaveBeenCalledOnce();
  expect(db.outboxTask.createMany).not.toHaveBeenCalled();
  expect(db.$executeRaw).toHaveBeenCalledOnce();
  const [strings, ...values] = db.$executeRaw.mock.calls[0];
  const query = Prisma.sql(strings, ...values);
  expect(query.text).toContain('UPDATE "OutboxTask"');
  expect(query.text).toContain('SET "status" = \'PENDING\', "attempts" = 0, "lastErrorCode" = NULL');
  expect(query.text).toContain('"status" = \'FAILED\'');
  expect(query.text).toContain('jsonb_set("payload", \'{attentionRequeues}\'');
  expect(query.text).toContain('ELSE 0 END) + 1');
  expect(query.text).toMatch(/ELSE 0 END\) < \$\d+$/);
  expect(query.values).toEqual([
    new Date(Date.now() + 120_000), new Date(), "cron:outbox:attention:failed:%", null, 5,
  ]);
});

it("commits new alerts before re-arming a backlog and includes the current pending alert key", async () => {
  db.outboxTask.findMany.mockResolvedValue([{ id: "pending", filingId: "f1", applicationId: null, status: "PENDING" }]);
  const commits: number[] = [];
  db.$transaction.mockImplementation(async (work) => {
    const transaction = db.$transaction.mock.calls.length;
    const result = await work(db);
    commits.push(transaction);
    return result;
  });
  db.$executeRaw.mockImplementation(() => {
    expect(commits).toEqual([1]);
    expect(db.outboxTask.createMany).toHaveBeenCalledOnce();
    const [{ dedupeKey }] = db.outboxTask.createMany.mock.calls[0][0].data;
    expect(db.$executeRaw.mock.calls[0]).toContain(dedupeKey);
  });

  expect((await poll()).status).toBe(200);
  expect(commits).toEqual([1, 2]);
});
