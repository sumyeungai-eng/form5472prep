import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const imap = vi.hoisted(() => ({
  hasMailSince: vi.fn(),
  withImapReader: vi.fn(),
  supportImapConfig: vi.fn(),
}));
vi.mock("./imap", () => imap);
const db = vi.hoisted(() => ({ create: vi.fn(), update: vi.fn() }));
vi.mock("@/lib/prisma", () => ({ prisma: { supportMailSyncRun: { create: db.create, update: db.update } } }));
vi.mock("./store", () => ({ prismaQuestionStore: {} }));

import { PROBE_WINDOW_MS, runSupportMailSync, runSupportMailSyncIfNewMail } from "./run";

const now = new Date("2026-10-07T12:00:00Z");
const config = { host: "h", port: 993, user: "support@x.test", password: "p" };

beforeEach(() => {
  vi.resetAllMocks();
  imap.supportImapConfig.mockReturnValue(config);
  db.create.mockResolvedValue({ id: "run1" });
  imap.withImapReader.mockResolvedValue({
    questionsImported: 0, questionsMatched: 0, answersImported: 1, followUpsImported: 1, oldUnansweredArchived: 0,
  });
});
afterEach(() => vi.restoreAllMocks());

describe("runSupportMailSyncIfNewMail (10-minute cron)", () => {
  it("does nothing when the mailbox is not connected", async () => {
    imap.supportImapConfig.mockReturnValue(null);
    await expect(runSupportMailSyncIfNewMail(now)).resolves.toEqual({ configured: false });
    expect(imap.hasMailSince).not.toHaveBeenCalled();
  });

  it("skips without touching the database when there is no new mail", async () => {
    imap.hasMailSince.mockResolvedValue(false);
    await expect(runSupportMailSyncIfNewMail(now)).resolves.toMatchObject({ skipped: true, ok: true });
    expect(imap.hasMailSince).toHaveBeenCalledWith(config, new Date(now.getTime() - PROBE_WINDOW_MS));
    expect(db.create).not.toHaveBeenCalled();
    expect(imap.withImapReader).not.toHaveBeenCalled();
  });

  it("runs a recorded 7-day sync when new mail has arrived", async () => {
    imap.hasMailSince.mockResolvedValue(true);
    await expect(runSupportMailSyncIfNewMail(now)).resolves.toMatchObject({ ok: true, followUpsImported: 1 });
    expect(db.create).toHaveBeenCalledWith({
      data: { trigger: "cron", since: new Date("2026-09-30T12:00:00Z") },
      select: { id: true },
    });
  });

  it("records a completed failed run when a probe fails without starting a full sync", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    imap.hasMailSince.mockRejectedValue(new Error("auth failed"));
    await expect(runSupportMailSyncIfNewMail(now)).resolves.toEqual({
      configured: true, ok: false, error: "Mailbox probe failed",
    });
    expect(db.create).toHaveBeenCalledExactlyOnceWith({
      data: {
        trigger: "cron",
        since: new Date(now.getTime() - PROBE_WINDOW_MS),
        startedAt: now,
        ok: false,
        finishedAt: expect.any(Date),
        error: "Mailbox probe failed",
      },
    });
    expect(db.update).not.toHaveBeenCalled();
    expect(imap.withImapReader).not.toHaveBeenCalled();
  });

  it("logs a failed probe record and returns the probe failure without retrying the write", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    imap.hasMailSince.mockRejectedValue(new Error("auth failed"));
    db.create.mockRejectedValue({ code: "P1001" });

    await expect(runSupportMailSyncIfNewMail(now)).resolves.toEqual({
      configured: true, ok: false, error: "Mailbox probe failed",
    });
    expect(log).toHaveBeenCalledWith("[support-mail-sync] could not record probe failure");
    expect(db.create).toHaveBeenCalledTimes(1);
    expect(db.update).not.toHaveBeenCalled();
    expect(imap.withImapReader).not.toHaveBeenCalled();
  });
});

describe("runSupportMailSync", () => {
  beforeEach(() => {
    vi.spyOn(console, "error").mockImplementation(() => {});
  });

  it("reports a failed run-row creation without scanning the mailbox or updating a missing row", async () => {
    db.create.mockRejectedValue(new Error("Database unavailable"));
    await expect(runSupportMailSync("admin", now)).resolves.toEqual({
      configured: true, ok: false, error: "Database unavailable",
    });
    expect(db.create).toHaveBeenCalledOnce();
    expect(db.update).not.toHaveBeenCalled();
    expect(imap.withImapReader).not.toHaveBeenCalled();
  });

  it("returns the successful import when its terminal update fails", async () => {
    db.update.mockRejectedValue({ code: "P1001" });

    await expect(runSupportMailSync("admin", now)).resolves.toEqual({
      configured: true, ok: true, questionsImported: 0, questionsMatched: 0,
      answersImported: 1, followUpsImported: 1, oldUnansweredArchived: 0,
    });
    expect(db.update).toHaveBeenCalledExactlyOnceWith({
      where: { id: "run1" },
      data: {
        ok: true, finishedAt: expect.any(Date), questionsImported: 0, questionsMatched: 0,
        answersImported: 1, followUpsImported: 1,
      },
    });
    expect(console.error).toHaveBeenCalledExactlyOnceWith("[support-mail-sync] could not record run completion");
  });

  it("preserves the original failure when recording it also fails", async () => {
    imap.withImapReader.mockRejectedValue(new Error("Mailbox disconnected"));
    db.update.mockRejectedValue(new Error("Database unavailable"));
    await expect(runSupportMailSync("admin", now)).resolves.toEqual({
      configured: true, ok: false, error: "Mailbox disconnected",
    });
    expect(db.update).toHaveBeenCalledExactlyOnceWith({
      where: { id: "run1" },
      data: { ok: false, finishedAt: expect.any(Date), error: "Mailbox disconnected" },
    });
  });
});
