import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const telegram = vi.hoisted(() => ({ sendAdminTelegram: vi.fn() }));
vi.mock("@/lib/telegram", () => telegram);

let alertServerError: typeof import("./errorAlert").alertServerError;
let redactOpsMessage: typeof import("./errorAlert").redactOpsMessage;

beforeEach(async () => {
  vi.resetModules();
  telegram.sendAdminTelegram.mockReset().mockResolvedValue(true);
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-11-23T00:00:00Z"));
  vi.spyOn(console, "warn").mockImplementation(() => {});
  ({ alertServerError, redactOpsMessage } = await import("./errorAlert"));
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllEnvs(); vi.restoreAllMocks(); });

it("redacts literal and escaped email addresses before limiting operational messages", () => {
  const message = `Failure for customer%40example.test and contact@example.test, malformed %ZZ\n${"x".repeat(200)}`;
  const safe = redactOpsMessage(message);
  expect(safe).toHaveLength(200);
  expect(safe).toMatch(/^Failure for \[email\] and \[email\], malformed %ZZ /);
});

describe("alertServerError", () => {
  it("deduplicates simultaneous errors by digest across paths for one hour", async () => {
    const error = { path: "/filings/one", digest: "123", message: "render failed" };
    await Promise.all([alertServerError(error), alertServerError({ ...error, path: "/filings/two" })]);
    expect(telegram.sendAdminTelegram).toHaveBeenCalledTimes(1);
    expect(console.warn).toHaveBeenCalledWith(expect.stringContaining('"digest":"123"'));
    vi.advanceTimersByTime(60 * 60 * 1000 - 1);
    await alertServerError(error);
    expect(telegram.sendAdminTelegram).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(1);
    await alertServerError(error);
    expect(telegram.sendAdminTelegram).toHaveBeenCalledTimes(2);
  });

  it("uses the path and first 80 message characters when there is no digest", async () => {
    const message = "a".repeat(80);
    await alertServerError({ path: "/filings/one?secret=one", message: `${message}one` });
    await alertServerError({ path: "/filings/one?secret=two", message: `${message}two` });
    expect(telegram.sendAdminTelegram).toHaveBeenCalledTimes(1);
    await alertServerError({ path: "/filings/two", message });
    await alertServerError({ path: "/filings/one", message: "different error" });
    expect(telegram.sendAdminTelegram).toHaveBeenCalledTimes(3);
  });

  it("never throws when Telegram throws, including concurrent retries", async () => {
    telegram.sendAdminTelegram.mockRejectedValue(new Error("Telegram unavailable"));
    const error = { path: "/filings/one", message: "render failed" };
    await expect(alertServerError(error)).resolves.toBeUndefined();
    await expect(alertServerError(error)).resolves.toBeUndefined();
    expect(telegram.sendAdminTelegram).toHaveBeenCalledTimes(1);
  });

  it("correlates the safe event and identifiers with the Telegram reference", async () => {
    await alertServerError({
      path: "https://www.form5472prep.com/filings/one?email=private@example.com&token=secret#fragment",
      digest: "plaid-connection-persist-failed",
      message: "Fax failed for Private Customer Name at https://example.com/page?token=private-token",
      identifiers: { filingId: "filing-1", itemId: "item_1" },
    });
    const [line] = vi.mocked(console.warn).mock.calls[0];
    expect(console.warn).toHaveBeenCalledOnce();
    expect(line).toMatch(/^\[ops\] server-error /);
    const report = JSON.parse(line.slice("[ops] server-error ".length));
    expect(report).toEqual({
      reference: expect.stringMatching(/^[0-9a-f]{8}$/), event: "plaid-connection-persist-failed",
      identifiers: { filingId: "filing-1", itemId: "item_1" }, deduped: false,
    });
    expect(telegram.sendAdminTelegram).toHaveBeenCalledExactlyOnceWith([
      "Application error — Form5472 Prep",
      "Event: plaid-connection-persist-failed",
      `Ref: ${report.reference}`,
      "Check server logs for details.",
      "filingId: filing-1",
      "itemId: item_1",
    ]);
  });

  it("omits unsafe identifiers and arbitrary paths", async () => {
    await alertServerError({
      path: "/filings/private%40example.com",
      identifiers: { filingId: "Private Name", itemId: "private@example.com" },
    });
    expect(telegram.sendAdminTelegram).toHaveBeenCalledExactlyOnceWith([
      "Application error — Form5472 Prep",
      "Event: application-error",
      expect.stringMatching(/^Ref: [0-9a-f]{8}$/),
      "Check server logs for details.",
    ]);
  });
});
