import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { sendAdminTelegram } = vi.hoisted(() => ({ sendAdminTelegram: vi.fn() }));
vi.mock("@/lib/telegram", () => ({ sendAdminTelegram }));

let withCronAuth: typeof import("./cronAuth").withCronAuth;
const request = () => new Request("https://example.test/api/cron/test-cron", {
  headers: { Authorization: "Bearer cron-secret" },
});
const refLine = expect.stringMatching(/^Ref: [0-9a-f]{8}$/);

beforeEach(async () => {
  vi.resetModules();
  vi.stubEnv("CRON_SECRET", "cron-secret");
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-12-12T00:00:00Z"));
  sendAdminTelegram.mockReset().mockResolvedValue(true);
  vi.spyOn(console, "warn").mockImplementation(() => {});
  ({ withCronAuth } = await import("./cronAuth"));
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("cron staff alerts", () => {
  it.each([1, 2, 3])("logs one run with %i retryable failures and pages only on a burst", async (retryable) => {
    const run = withCronAuth("test-cron", async (issues) => {
      issues.retryable = retryable;
      issues.filingIds.add("filing-one");
      issues.errorDetails.push({ filingId: "filing-one", errorClass: "TypeError", message: "fetch failed" });
      return new Response();
    });
    await run(request());
    expect(console.warn).toHaveBeenCalledOnce();
    const [line] = vi.mocked(console.warn).mock.calls[0];
    expect(line).toMatch(/^\[ops\] test-cron /);
    const report = JSON.parse(line.slice("[ops] test-cron ".length));
    expect(report).toMatchObject({
      reference: expect.stringMatching(/^[0-9a-f]{8}$/), retryable, errors: 0, attention: 0,
      filingIds: ["filing-one"], errorDetails: [{ filingId: "filing-one", errorClass: "TypeError", message: "fetch failed" }],
    });
    if (retryable < 3) expect(sendAdminTelegram).not.toHaveBeenCalled();
    else expect(sendAdminTelegram).toHaveBeenCalledExactlyOnceWith([
      "Cron: test-cron", "Errors: 0", "Attention: 0", "Retryable: 3",
      `Ref: ${report.reference}`, "Filing IDs:", "filing-one",
    ]);
  });

  it.each([false, true])("pages a hard error with the log reference (throw: %s)", async (threw) => {
    const error = new TypeError("Private Customer private@example.com");
    const run = withCronAuth("test-cron", async (issues) => {
      if (threw) throw error;
      issues.errors++;
      return new Response();
    });
    if (threw) await expect(run(request())).rejects.toBe(error);
    else await run(request());
    expect(console.warn).toHaveBeenCalledOnce();
    const [line] = vi.mocked(console.warn).mock.calls[0];
    expect(line).not.toContain("Private");
    const { reference } = JSON.parse(line.slice("[ops] test-cron ".length));
    expect(sendAdminTelegram).toHaveBeenCalledExactlyOnceWith([
      "Cron: test-cron", "Errors: 1", "Attention: 0", "Retryable: 0", `Ref: ${reference}`,
    ]);
  });

  it("deduplicates concurrent and repeated alerts for an hour regardless of ID order or counts", async () => {
    const first = withCronAuth("test-cron", async (issues) => {
      issues.errors = 2;
      issues.filingIds.add("filing-one").add("filing-two");
      return new Response(null, { status: 500 });
    });
    const repeat = withCronAuth("test-cron", async (issues) => {
      issues.errors = 3;
      issues.filingIds.add("filing-two").add("filing-one");
      return new Response(null, { status: 500 });
    });
    await Promise.all([first(request()), repeat(request())]);
    expect(sendAdminTelegram).toHaveBeenCalledExactlyOnceWith([
      "Cron: test-cron", "Errors: 2", "Attention: 0", "Retryable: 0", refLine, "Filing IDs:", "filing-one", "filing-two",
    ]);
    expect(console.warn).toHaveBeenCalledTimes(2);

    vi.advanceTimersByTime(60 * 60 * 1000 - 1);
    await repeat(request());
    expect(sendAdminTelegram).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(1);
    await repeat(request());
    expect(sendAdminTelegram).toHaveBeenCalledTimes(2);
  });

  it("deduplicates independently by cron name, filing IDs, and issue kind", async () => {
    const report = (name: string, id: string, kind: "errors" | "attention") =>
      withCronAuth(name, async (issues) => {
        issues[kind]++;
        issues.filingIds.add(id);
        return new Response();
      })(request());

    await report("test-cron", "filing-one", "errors");
    await report("other-cron", "filing-one", "errors");
    await report("test-cron", "filing-two", "errors");
    await report("test-cron", "filing-one", "attention");
    const originalError = new Error("Private failure details");
    const throwing = withCronAuth("test-cron", async (issues) => {
      issues.filingIds.add("filing-one");
      throw originalError;
    });
    await expect(throwing(request())).rejects.toBe(originalError);
    expect(sendAdminTelegram).toHaveBeenCalledTimes(5);
  });

  it.each(["returns false", "throws"])("lets the next run send the alert when Telegram %s", async (failure) => {
    if (failure === "returns false") sendAdminTelegram.mockResolvedValueOnce(false);
    else sendAdminTelegram.mockRejectedValueOnce(new Error("Private delivery details"));
    const response = new Response(null, { status: 500 });
    const run = withCronAuth("test-cron", async (issues) => {
      issues.errors++;
      return response;
    });

    expect(await run(request())).toBe(response);
    expect(sendAdminTelegram).toHaveBeenCalledTimes(1);
    expect(await run(request())).toBe(response);
    expect(sendAdminTelegram).toHaveBeenCalledTimes(2);
    expect(await run(request())).toBe(response);
    expect(sendAdminTelegram).toHaveBeenCalledTimes(2);
    expect(vi.mocked(console.warn).mock.calls.map(([line]) =>
      JSON.parse(line.slice("[ops] test-cron ".length)).alert,
    )).toEqual(["delivery-failed", "sent", "deduped"]);
  });
});
