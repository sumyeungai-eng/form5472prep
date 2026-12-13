import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  findFirst: vi.fn(),
  sendAdminTelegram: vi.fn(),
  cookieJar: new Map<string, string>(),
  env: { appUrl: "https://www.form5472prep.com" },
}));
vi.mock("@/lib/prisma", () => ({ prisma: { filing: { findFirst: mocks.findFirst } } }));
vi.mock("@/lib/telegram", () => ({ sendAdminTelegram: mocks.sendAdminTelegram }));
vi.mock("@/lib/env", () => ({ env: mocks.env }));
vi.mock("next/headers", () => ({
  cookies: () => ({ get: (name: string) => {
    const value = mocks.cookieJar.get(name);
    return value === undefined ? undefined : { value };
  } }),
}));

// Keep the real session issuer AND verifier so the test proves the HTTP
// check authenticates using the same signed cookie the customer portal reads.
import { getCurrentUserId, getSessionId } from "@/lib/session";
import { renderFailureReason } from "./renderFailure";

let GET: typeof import("./route").GET;
const statuses = ["PDF_GENERATED", "SIGNATURE_PENDING", "SIGNED_UPLOADED", "FAXED", "CONFIRMED", "FAILED"];
const request = (authorization = "Bearer cron-secret") => new Request(
  "https://www.form5472prep.com/api/cron/portal-smoke", { headers: { authorization } },
);
const filing = { id: "filing-one", userId: "user-one", sessionId: "existing-anonymous-session" };
const refLine = expect.stringMatching(/^Ref: [0-9a-f]{8}$/);
const filingAlert = (reason: string) => [
  "Cron: portal-smoke", "Errors: 1", "Attention: 0", "Retryable: 0", refLine,
  `PDF_GENERATED: ${reason}`, "Filing IDs:", "filing-one",
];
const renderFailures = [
  ['<html id="__next_error__"></html>', "__next_error__"],
  ['<html><script>self.__next_f.push([1,"9:E{\\"digest\\":\\"123\\"}\\n"])</script></html>', "rsc-error"],
  ['<html><div data-smoke="filing-locked"></div></html>', "filing-locked"],
  ['<html><section data-smoke="app-error"></section></html>', "app-error"],
  ["<html>truncated stream", "truncated"],
] as const;
const healthyRscHtml = String.raw`<html><body>ok</body><script>self.__next_f.push([1,"{\"locked\":{\"heading\":\"Sign in to continue your filing\"},\"x\":\"Something went wrong loading this page.\",\"p\":{\"data-smoke\":\"filing-locked\"}}"])</script></html>`;

beforeEach(async () => {
  vi.resetModules();
  vi.resetAllMocks();
  vi.stubEnv("CRON_SECRET", "cron-secret");
  mocks.cookieJar.clear();
  mocks.env.appUrl = "https://www.form5472prep.com";
  mocks.findFirst.mockResolvedValue(null);
  mocks.sendAdminTelegram.mockResolvedValue(true);
  vi.stubGlobal("fetch", vi.fn().mockImplementation(async () => new Response("<html><body>Filing page</body></html>")));
  ({ GET } = await import("./route"));
});
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

describe("renderFailureReason", () => {
  it.each(renderFailures)("identifies the render failure in %s", (html, reason) => {
    expect(renderFailureReason(html)).toBe(reason);
  });

  it.each([
    ['<html>__next_error__:E{<div data-smoke="filing-locked"><section data-smoke="app-error">', "__next_error__"],
    ['<html>:E{<div data-smoke="filing-locked"><section data-smoke="app-error">', "rsc-error"],
    ['<html><div data-smoke="filing-locked"><section data-smoke="app-error">', "filing-locked"],
    ['<html><section data-smoke="app-error">', "app-error"],
  ])("prioritizes error markers over later checks in %s", (html, reason) => {
    expect(renderFailureReason(html)).toBe(reason);
  });

  it.each([
    "<html><body>ok</body></html>",
    healthyRscHtml,
    '<html><script>{"data-smoke":"filing-locked","other":{"data-smoke":"app-error"}}</script></html>',
    String.raw`<html><script>{\"data-smoke\":\"filing-locked\",\"other\":{\"data-smoke\":\"app-error\"}}</script></html>`,
  ])("accepts healthy HTML and ignores serialized marker properties: %s", (html) => {
    expect(renderFailureReason(html)).toBeNull();
  });
});

describe("GET /api/cron/portal-smoke", () => {
  it("returns 401 without a configured secret or matching bearer token", async () => {
    vi.stubEnv("CRON_SECRET", undefined);
    expect((await GET(request())).status).toBe(401);
    vi.stubEnv("CRON_SECRET", "cron-secret");
    expect((await GET(new Request("https://example.com/api/cron/portal-smoke"))).status).toBe(401);
    expect((await GET(request("Bearer wrong"))).status).toBe(401);
    expect(mocks.findFirst).not.toHaveBeenCalled();
    expect(fetch).not.toHaveBeenCalled();
  });

  it("checks the most recently updated retail filing for all six statuses with real customer sessions", async () => {
    mocks.findFirst.mockImplementation(async ({ where }) => ({
      ...filing, id: `filing-${where.status}`, userId: `user-${where.status}`,
    }));
    vi.mocked(fetch).mockImplementation(async (url, options) => {
      const status = new URL(String(url)).pathname.replace("/filings/filing-", "");
      for (const cookie of new Headers(options?.headers).get("cookie")!.split("; ")) {
        const [name, value] = cookie.split("=");
        mocks.cookieJar.set(name, decodeURIComponent(value));
      }
      expect(getCurrentUserId()).toBe(`user-${status}`);
      expect(getSessionId()).toBe(filing.sessionId);
      expect(options).toMatchObject({ redirect: "manual", cache: "no-store" });
      expect(options?.signal).toBeInstanceOf(AbortSignal);
      return new Response("<html><body>Filing page</body></html>");
    });
    const response = await GET(request());
    expect(response.status).toBe(200);
    expect(response.headers.get("set-cookie")).toBeNull();
    expect(await response.json()).toEqual({ checked: 6, failures: [] });
    expect(mocks.findFirst.mock.calls.map(([query]) => query.where)).toEqual(
      statuses.map((status) => ({ status, partnerId: null })),
    );
    for (const [query] of mocks.findFirst.mock.calls) {
      expect(query).toMatchObject({ orderBy: { updatedAt: "desc" }, select: { id: true, userId: true, sessionId: true } });
    }
    expect(fetch).toHaveBeenCalledTimes(6);
    expect(mocks.sendAdminTelegram).not.toHaveBeenCalled();
  });

  it.each([500, 404, 302])("alerts on HTTP %s without exposing the response body or credentials", async (httpStatus) => {
    mocks.findFirst.mockResolvedValueOnce(filing);
    vi.mocked(fetch).mockResolvedValueOnce(new Response("Private Customer private@example.com", { status: httpStatus }));
    const response = await GET(request());
    expect(response.status).toBe(500);
    expect(await response.json()).toEqual({ checked: 1, failures: [{ status: "PDF_GENERATED", reason: `HTTP ${httpStatus}` }] });
    expect(mocks.sendAdminTelegram).toHaveBeenCalledExactlyOnceWith(filingAlert(`HTTP ${httpStatus}`));
  });

  it.each(renderFailures)("alerts when HTTP 200 contains a failed or locked render: %s", async (html, reason) => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    mocks.findFirst.mockResolvedValueOnce(filing);
    vi.mocked(fetch).mockResolvedValueOnce(new Response(html));
    const response = await GET(request());
    const message = `Customer page did not finish rendering successfully (marker: ${reason})`;
    expect(response.status).toBe(500);
    expect(await response.json()).toEqual({ checked: 1, failures: [{ status: "PDF_GENERATED", reason: message }] });
    expect(mocks.sendAdminTelegram).toHaveBeenCalledExactlyOnceWith(filingAlert(message));
    expect(warn).toHaveBeenCalledExactlyOnceWith(expect.stringContaining(`PDF_GENERATED: ${message}`));
  });

  it("does not alert on translations or serialized marker properties in a healthy RSC payload", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    mocks.findFirst.mockResolvedValueOnce(filing);
    vi.mocked(fetch).mockResolvedValueOnce(new Response(healthyRscHtml));
    const response = await GET(request());
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ checked: 1, failures: [] });
    expect(mocks.sendAdminTelegram).not.toHaveBeenCalled();
    expect(warn).not.toHaveBeenCalled();
  });

  it("combines failures into one alert without network errors or credentials", async () => {
    mocks.findFirst.mockResolvedValueOnce(filing).mockResolvedValueOnce({ ...filing, id: "filing-two", sessionId: null });
    vi.mocked(fetch).mockRejectedValueOnce(new Error("Private Name private@example.com cookie=secret"))
      .mockResolvedValueOnce(new Response(null, { status: 502 }));
    const response = await GET(request());
    expect(await response.json()).toEqual({ checked: 2, failures: [
      { status: "PDF_GENERATED", reason: "Page request failed" },
      { status: "SIGNATURE_PENDING", reason: "HTTP 502" },
    ] });
    expect(mocks.sendAdminTelegram).toHaveBeenCalledExactlyOnceWith([
      "Cron: portal-smoke", "Errors: 2", "Attention: 0", "Retryable: 0", refLine,
      "PDF_GENERATED: Page request failed", "SIGNATURE_PENDING: HTTP 502",
      "Filing IDs:", "filing-one", "filing-two",
    ]);
    const headers = new Headers(vi.mocked(fetch).mock.calls[1][1]?.headers);
    expect(headers.get("cookie")).not.toContain("fs_session");
  });

  it("skips statuses with no filing and reports missing customer accounts without inventing access", async () => {
    expect(await (await GET(request())).json()).toEqual({ checked: 0, failures: [] });
    expect(fetch).not.toHaveBeenCalled();
    mocks.findFirst.mockResolvedValueOnce({ ...filing, userId: null });
    const result = await (await GET(request())).json();
    expect(result.checked).toBe(0);
    expect(result.failures).toEqual([{ status: "PDF_GENERATED", reason: "No customer account available for authentication" }]);
    expect(fetch).not.toHaveBeenCalled();
  });

  it("alerts on a failed status lookup without exposing Prisma errors", async () => {
    mocks.findFirst.mockRejectedValueOnce(new Error("query contains private@example.com"));
    expect((await GET(request())).status).toBe(500);
    expect(mocks.sendAdminTelegram).toHaveBeenCalledExactlyOnceWith([
      "Cron: portal-smoke", "Errors: 1", "Attention: 0", "Retryable: 0", refLine, "PDF_GENERATED: Status lookup failed",
    ]);
  });

  it("retries the first transient database read, logs recovery, and does not page", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    let lookupAttempts = 0;
    mocks.findFirst.mockImplementation(async ({ where }) => {
      if (where.status !== "PDF_GENERATED") return null;
      if (lookupAttempts++ === 0) throw { code: "P1002" };
      return filing;
    });

    const response = await GET(request());
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ checked: 1, failures: [] });
    expect(lookupAttempts).toBe(2);
    expect(mocks.sendAdminTelegram).not.toHaveBeenCalled();
    expect(warn).toHaveBeenCalledExactlyOnceWith(expect.stringContaining("Database lookup recovered after retry"));
  });

  it("refuses to send customer credentials over HTTP in production", async () => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("SESSION_SECRET", "configured");
    mocks.env.appUrl = "http://example.com";
    mocks.findFirst.mockResolvedValueOnce(filing);
    expect((await GET(request())).status).toBe(500);
    expect(fetch).not.toHaveBeenCalled();
  });

  it("refuses production's development session-secret fallback", async () => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("SESSION_SECRET", undefined);
    mocks.findFirst.mockResolvedValueOnce(filing);
    expect((await GET(request())).status).toBe(500);
    expect(fetch).not.toHaveBeenCalled();
  });
});
