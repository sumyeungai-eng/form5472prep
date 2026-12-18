import { createHmac } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ sendAdminTelegram: vi.fn() }));
vi.mock("@/lib/telegram", () => mocks);

let POST: typeof import("./route").POST;
const HOUR_MS = 60 * 60_000;
const request = (body: string, contentLength?: string) => new Request(
  "https://example.com/api/client-error", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      ...(contentLength === undefined ? {} : { "content-length": contentLength }),
    },
    body,
  },
);
const report = (body: unknown) => request(JSON.stringify(body));

beforeEach(async () => {
  vi.resetModules();
  mocks.sendAdminTelegram.mockReset().mockResolvedValue(true);
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-11-23T00:00:00Z"));
  vi.stubEnv("SESSION_SECRET", "test-session-secret");
  vi.spyOn(console, "warn").mockImplementation(() => {});
  ({ POST } = await import("./route"));
});
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); vi.unstubAllEnvs(); });

describe("POST /api/client-error", () => {
  it.each(["", "garbage", "{", "null", "[]", "42", '"/filings/one"']) (
    "returns an empty 204 without alerting for malformed body %s", async (body) => {
      const response = await POST(request(body));
      expect(response.status).toBe(204);
      expect(await response.text()).toBe("");
      expect(mocks.sendAdminTelegram).not.toHaveBeenCalled();
      expect(console.warn).not.toHaveBeenCalled();
    },
  );

  it.each([undefined, null, 42, "", "filings/one", "https://example.com/one", "//example.com/one", `/${"a".repeat(200)}`])(
    "does not alert for invalid path %s", async (path) => {
      expect((await POST(report({ path }))).status).toBe(204);
      expect(mocks.sendAdminTelegram).not.toHaveBeenCalled();
      expect(console.warn).not.toHaveBeenCalled();
    },
  );

  it("rejects oversized content-length before reading the body", async () => {
    const req = report({ path: "/filings/one" });
    req.headers.set("content-length", "2049");
    const read = vi.spyOn(req.body!, "getReader");
    expect((await POST(req)).status).toBe(204);
    expect(read).not.toHaveBeenCalled();
    expect(mocks.sendAdminTelegram).not.toHaveBeenCalled();
    expect(console.warn).not.toHaveBeenCalled();
  });

  it.each([undefined, "1"])("rejects actual oversized bodies with content-length %s", async (length) => {
    const body = JSON.stringify({ path: "/filings/one", padding: "a".repeat(2048) });
    expect((await POST(request(body, length))).status).toBe(204);
    expect(mocks.sendAdminTelegram).not.toHaveBeenCalled();
    expect(console.warn).not.toHaveBeenCalled();
  });

  it("enforces the byte limit for multibyte text too", async () => {
    const body = JSON.stringify({ path: "/filings/one", padding: "é".repeat(1024) });
    expect(body.length).toBeLessThan(2048);
    expect((await POST(request(body))).status).toBe(204);
    expect(mocks.sendAdminTelegram).not.toHaveBeenCalled();
  });

  it("logs only the route family, digest fingerprint and reference for one report", async () => {
    const digest = "1234567890";
    const response = await POST(report({
      path: "/filings/PrivateCustomer?email=private@example.test#secret",
      digest,
      message: "Fax error for Private Customer at https://private.example.test",
    }));
    expect(response.status).toBe(204);
    expect(console.warn).toHaveBeenCalledOnce();
    const [line] = vi.mocked(console.warn).mock.calls[0];
    expect(line).not.toContain(digest);
    expect(JSON.parse(line.slice("[ops] client-error ".length))).toEqual({
      reference: expect.stringMatching(/^[0-9a-f]{8}$/),
      routeFamily: "filings",
      digestFp: createHmac("sha256", "test-session-secret").update("client-error-digest\0" + digest).digest("hex").slice(0, 12),
    });
  });

  it("accepts the path and body size limits", async () => {
    const body = JSON.stringify({ path: `/${"a".repeat(199)}`, digest: "a".repeat(64) });
    expect((await POST(request(body.padEnd(2048), "2048"))).status).toBe(204);
    expect(console.warn).toHaveBeenCalledExactlyOnceWith(expect.stringContaining('"routeFamily":"other"'));
  });

  it.each(["filings", "dashboard", "applications", "partner", "portal", "file"])("pages on the first %s report and limits repeats for an hour", async (family) => {
    const path = `/${family}/private-customer`;
    await POST(report({ path }));
    const [firstLine] = vi.mocked(console.warn).mock.calls[0];
    const detail = JSON.parse(firstLine.slice("[ops] client-error ".length));
    expect(mocks.sendAdminTelegram).toHaveBeenCalledExactlyOnceWith([
      "Browser errors — Form5472 Prep", "Reports: 1", `Route families: ${family}`,
      `Ref: ${detail.reference}`, "Check server logs for details.",
    ]);
    vi.advanceTimersByTime(HOUR_MS - 1);
    await Promise.all(Array.from({ length: 10 }, () => POST(report({ path }))));
    expect(mocks.sendAdminTelegram).toHaveBeenCalledOnce();
  });

  it("pages on the first /start report and keeps the raw digest out of logs", async () => {
    const digest = "private@example.test";
    await POST(report({ path: "/start", digest }));
    expect(mocks.sendAdminTelegram).toHaveBeenCalledOnce();
    vi.advanceTimersByTime(HOUR_MS - 1);
    await POST(report({ path: "/start", digest }));
    expect(mocks.sendAdminTelegram).toHaveBeenCalledOnce();
    expect(mocks.sendAdminTelegram.mock.calls[0][0]).toContain("Route families: start");
    for (const [line] of vi.mocked(console.warn).mock.calls) {
      expect(line).toContain('"digestFp"');
      expect(line).not.toContain(digest);
    }
  });

  it("omits the fingerprint without a secret or a string digest", async () => {
    await POST(report({ path: "/filings/one", digest: 123 }));
    vi.stubEnv("SESSION_SECRET", undefined);
    await POST(report({ path: "/filings/one", digest: "raw-digest" }));
    expect(console.warn).toHaveBeenCalledTimes(2);
    for (const [line] of vi.mocked(console.warn).mock.calls) expect(line).not.toContain("digest");
  });

  it("pages at five admin reports and tracks the customer window separately", async () => {
    const admin = () => POST(report({ path: "/admin?token=secret" }));
    await admin();
    await admin();
    expect(mocks.sendAdminTelegram).not.toHaveBeenCalled();
    vi.advanceTimersByTime(59 * 60_000);
    await POST(report({ path: "/filings/private-customer" }));
    await POST(report({ path: "/portal/private-customer" }));
    expect(mocks.sendAdminTelegram).toHaveBeenCalledTimes(2);
    expect(mocks.sendAdminTelegram.mock.calls[0][0]).toContain("Route families: filings");
    expect(mocks.sendAdminTelegram.mock.calls[1][0]).toContain("Route families: portal");
    for (let i = 0; i < 3; i++) await admin();
    expect(mocks.sendAdminTelegram).toHaveBeenCalledTimes(3);
    expect(mocks.sendAdminTelegram.mock.calls[2][0]).toContain("Reports: 5");
    expect(mocks.sendAdminTelegram.mock.calls[2][0]).toContain("Route families: admin");
    await admin();
    expect(mocks.sendAdminTelegram).toHaveBeenCalledTimes(3);
  });

  it("expires old admin reports before applying the threshold", async () => {
    const submit = () => POST(report({ path: "/admin" }));
    await Promise.all(Array.from({ length: 4 }, submit));
    vi.advanceTimersByTime(HOUR_MS);
    await submit();
    await Promise.all(Array.from({ length: 3 }, submit));
    expect(mocks.sendAdminTelegram).not.toHaveBeenCalled();
    await submit();
    expect(mocks.sendAdminTelegram).toHaveBeenCalledOnce();
  });

  it("does not bypass a family cooldown when a different family is eligible", async () => {
    await POST(report({ path: "/dashboard" }));
    vi.advanceTimersByTime(59 * 60_000);
    await POST(report({ path: "/filings" }));
    vi.advanceTimersByTime(2 * 60_000);
    await POST(report({ path: "/filings" }));
    expect(mocks.sendAdminTelegram).toHaveBeenCalledTimes(2);
    await POST(report({ path: "/dashboard" }));
    expect(mocks.sendAdminTelegram).toHaveBeenCalledTimes(3);
  });

  it.each(["meta-webindexer/1.1", "bingbot/2.0", "Googlebot", "Baiduspider"])(
    "logs %s without consuming a customer alert", async agent => {
      const req = report({ path: "/partner/sign-in" });
      req.headers.set("user-agent", agent);
      await POST(req);
      expect(console.warn).toHaveBeenCalledWith(expect.stringContaining('"crawler":true'));
      expect(mocks.sendAdminTelegram).not.toHaveBeenCalled();
      await POST(report({ path: "/partner/sign-in" }));
      expect(mocks.sendAdminTelegram).toHaveBeenCalledOnce();
    },
  );

  it("groups isolated general reports but immediately alerts for payments", async () => {
    for (let i = 0; i < 2; i++) await POST(report({ path: "/pricing" }));
    expect(mocks.sendAdminTelegram).not.toHaveBeenCalled();
    await POST(report({ path: "/pay/additional-year" }));
    expect(mocks.sendAdminTelegram).toHaveBeenCalledOnce();
    await POST(report({ path: "/blog" }));
    expect(mocks.sendAdminTelegram.mock.calls[1][0]).toContain("Reports: 3");
  });

  it.each([
    { family: "dashboard", threshold: 1 },
    { family: "admin", threshold: 5 },
  ])("pages $family again after an hour with the full rolling count", async ({ family, threshold }) => {
    const submit = () => POST(report({ path: `/${family}` }));
    for (let i = 0; i < threshold; i++) await submit();
    expect(mocks.sendAdminTelegram).toHaveBeenCalledOnce();
    vi.advanceTimersByTime(HOUR_MS - 1);
    await Promise.all(Array.from({ length: 6 }, submit));
    await POST(report({ path: "/portal" }));
    expect(mocks.sendAdminTelegram).toHaveBeenCalledTimes(2);
    vi.advanceTimersByTime(1);
    await submit();
    expect(mocks.sendAdminTelegram).toHaveBeenCalledTimes(3);
    expect(mocks.sendAdminTelegram.mock.calls[2][0]).toContain("Reports: 7");
    expect(mocks.sendAdminTelegram.mock.calls[2][0]).toContain(`Route families: ${family}`);
  });

  it("does not count invalid reports", async () => {
    for (let i = 0; i < 21; i += 1) await POST(report({ path: "invalid" }));
    await POST(report({ path: "/admin" }));
    expect(mocks.sendAdminTelegram).not.toHaveBeenCalled();
    expect(console.warn).toHaveBeenCalledOnce();
  });

  it("returns 204 when reading the body fails", async () => {
    const req = report({ path: "/filings/one" });
    vi.spyOn(req.body!, "getReader").mockImplementation(() => { throw new Error("read failed"); });
    expect((await POST(req)).status).toBe(204);
    expect(mocks.sendAdminTelegram).not.toHaveBeenCalled();
  });

  it.each([false, new Error("alert failed")])("retries the page on the next qualifying report after Telegram returns %s", async (failure) => {
    if (failure instanceof Error) mocks.sendAdminTelegram.mockRejectedValueOnce(failure);
    else mocks.sendAdminTelegram.mockResolvedValueOnce(failure);
    const submit = () => POST(report({ path: "/filings/one" }));
    const response = await submit();
    expect(response.status).toBe(204);
    expect(await response.text()).toBe("");
    expect(mocks.sendAdminTelegram).toHaveBeenCalledOnce();
    await submit();
    const [line] = vi.mocked(console.warn).mock.calls[1];
    const { reference } = JSON.parse(line.slice("[ops] client-error ".length));
    expect(mocks.sendAdminTelegram).toHaveBeenCalledTimes(2);
    expect(mocks.sendAdminTelegram.mock.calls[1][0]).toContain("Reports: 2");
    expect(mocks.sendAdminTelegram.mock.calls[1][0]).toContain(`Ref: ${reference}`);
    await submit();
    expect(mocks.sendAdminTelegram).toHaveBeenCalledTimes(2);
  });

  it("lets a concurrent qualifying report page if the in-flight send fails", async () => {
    let finishSend!: (sent: boolean) => void;
    const sending = new Promise<boolean>((resolve) => { finishSend = resolve; });
    const submit = () => POST(report({ path: "/portal/one" }));
    mocks.sendAdminTelegram.mockReturnValueOnce(sending);
    const firstPage = submit();
    await vi.waitFor(() => expect(mocks.sendAdminTelegram).toHaveBeenCalledOnce());
    const nextPage = submit();
    await vi.waitFor(() => expect(console.warn).toHaveBeenCalledTimes(2));
    expect(mocks.sendAdminTelegram).toHaveBeenCalledOnce();
    finishSend(false);
    await Promise.all([firstPage, nextPage]);
    const [line] = vi.mocked(console.warn).mock.calls[1];
    const { reference } = JSON.parse(line.slice("[ops] client-error ".length));
    expect(mocks.sendAdminTelegram).toHaveBeenCalledTimes(2);
    expect(mocks.sendAdminTelegram.mock.calls[1][0]).toContain(`Ref: ${reference}`);
  });
});
