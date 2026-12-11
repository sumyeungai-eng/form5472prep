import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const telegram = vi.hoisted(() => ({ sendAdminTelegram: vi.fn() }));
vi.mock("@/lib/telegram", () => telegram);

let alertServerError: typeof import("./errorAlert").alertServerError;

beforeEach(async () => {
  vi.resetModules();
  telegram.sendAdminTelegram.mockReset().mockResolvedValue(true);
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-11-23T00:00:00Z"));
  ({ alertServerError } = await import("./errorAlert"));
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllEnvs(); });

describe("alertServerError", () => {
  it("deduplicates simultaneous errors by digest across paths for one hour", async () => {
    const error = { path: "/filings/one", digest: "123", message: "render failed" };
    await Promise.all([alertServerError(error), alertServerError({ ...error, path: "/filings/two" })]);
    expect(telegram.sendAdminTelegram).toHaveBeenCalledTimes(1);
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

  it("sends only the pathname, reference and identifier lines with a fixed message", async () => {
    await alertServerError({
      path: "https://www.form5472prep.com/filings/one?email=private@example.com&token=secret#fragment",
      digest: "plaid-connection-persist-failed",
      message: "Fax failed for Private Customer Name at https://example.com/page?token=private-token",
      identifiers: { filingId: "filing-1", itemId: "item_1" },
    });
    expect(telegram.sendAdminTelegram).toHaveBeenCalledExactlyOnceWith([
      "Application error — Form5472 Prep",
      "Path: /filings/one",
      "Reference: plaid-connection-persist-failed",
      "Message: Check server logs for details.",
      "filingId: filing-1",
      "itemId: item_1",
    ]);
  });

  it("omits unsafe identifier values and masks emails in the pathname", async () => {
    await alertServerError({
      path: "/filings/private%40example.com",
      identifiers: { filingId: "Private Name", itemId: "private@example.com" },
    });
    expect(telegram.sendAdminTelegram).toHaveBeenCalledExactlyOnceWith([
      "Application error — Form5472 Prep",
      "Path: /filings/[email]",
      "Message: Check server logs for details.",
    ]);
  });
});
