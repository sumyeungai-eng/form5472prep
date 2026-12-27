import { beforeEach, describe, expect, it, vi } from "vitest";

const db = vi.hoisted(() => ({ key: vi.fn(), log: vi.fn(), filings: vi.fn() }));
vi.mock("@/lib/prisma", () => ({ prisma: {
  partnerApiKey: { findUnique: db.key }, partnerApiRequest: { create: db.log }, filing: { findMany: db.filings },
} }));
const limiter = vi.hoisted(() => ({ rateLimit: vi.fn() }));
vi.mock("@/lib/rateLimit", () => limiter);
vi.mock("next/headers", () => ({ cookies: () => ({ get: () => undefined }) }));

import { ApiProblem, apiStatus, callRoute, clientEmailFrom, hashApiKey, newApiKey, ownFiling, partnerApi } from "./api";
import { getCurrentPartner } from "./auth";

const partner = { id: "p1", email: "desk@acme.test", active: true };
const key = newApiKey();
const call = (route: ReturnType<typeof partnerApi>, auth?: string) =>
  route(new Request("https://x.test/api/partner/v1/filings", { headers: auth ? { authorization: auth } : {} }), { params: { id: "f1" } });

describe("partnerApi", () => {
  beforeEach(() => {
    db.key.mockReset().mockResolvedValue({ id: "k1", revokedAt: null, partner });
    db.log.mockReset().mockResolvedValue({});
    db.filings.mockReset().mockResolvedValue([]);
    limiter.rateLimit.mockReset().mockResolvedValue({ ok: true, retryAfterSec: 0 });
  });

  it("refuses a missing, malformed, unknown or revoked key and an inactive partner", async () => {
    const run = vi.fn();
    const route = partnerApi("T", run);
    expect((await call(route)).status).toBe(401);
    expect((await call(route, "Bearer nope")).status).toBe(401);
    expect(db.key).not.toHaveBeenCalled();
    for (const row of [null, { id: "k1", revokedAt: new Date(), partner }, { id: "k1", revokedAt: null, partner: { ...partner, active: false } }]) {
      db.key.mockResolvedValue(row);
      expect((await call(route, `Bearer ${key}`)).status).toBe(401);
    }
    expect(run).not.toHaveBeenCalled();
  });

  it("looks the key up by hash and acts as its partner only during the call", async () => {
    const res = await call(partnerApi("T", async () => ({ who: (await getCurrentPartner())?.id })), `Bearer ${key}`);
    expect(await res.json()).toEqual({ who: "p1" });
    expect(db.key).toHaveBeenCalledWith(expect.objectContaining({ where: { hash: hashApiKey(key) } }));
    expect(await getCurrentPartner()).toBeNull();
    expect(db.log).toHaveBeenCalledWith({ data: { keyId: "k1", route: "T", status: 200, ms: expect.any(Number) } });
  });

  it("answers limits, known problems and crashes in one shape, without leaking details", async () => {
    limiter.rateLimit.mockResolvedValueOnce({ ok: false, retryAfterSec: 9 });
    const limited = await call(partnerApi("T", vi.fn()), `Bearer ${key}`);
    expect([limited.status, limited.headers.get("Retry-After")]).toEqual([429, "9"]);

    const bad = await call(partnerApi("T", async () => { throw new ApiProblem(400, "No", "x"); }), `Bearer ${key}`);
    expect(await bad.json()).toEqual({ error: { code: "invalid_request", message: "No", field: "x" } });

    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const crash = await call(partnerApi("T", async () => { throw new Error("Jane 123-45-6789"); }), `Bearer ${key}`);
    expect(crash.status).toBe(500);
    expect(JSON.stringify([await crash.json(), log.mock.calls])).not.toContain("Jane");
    log.mockRestore();
  });

  it("turns a dashboard route's error into the API's error", async () => {
    const route = partnerApi("T", (ctx) => callRoute(ctx, "f1", "PATCH", async (req, { params }) => {
      expect([req.method, await req.json(), params.id]).toEqual(["PATCH", { a: 1 }, "f1"]);
      return Response.json({ error: "Validation failed", issues: [{ field: "a", message: "Bad a" }] }, { status: 400 });
    }, { a: 1 }));
    expect(await (await call(route, `Bearer ${key}`)).json()).toEqual({ error: { code: "invalid_request", message: "Bad a", field: "a" } });
  });

  it("finds filings only inside the key's partner", async () => {
    const res = await call(partnerApi("T", (ctx) => ownFiling(ctx)), `Bearer ${key}`);
    expect(res.status).toBe(404);
    expect(db.filings).toHaveBeenCalledWith(expect.objectContaining({ where: { id: "f1", partnerId: "p1", testStatus: null } }));
  });
});

it("never takes the partner's own email as the client", () => {
  const p = { partner, test: false } as unknown as Parameters<typeof clientEmailFrom>[1];
  expect(clientEmailFrom("c@client.test", p)).toBe("c@client.test");
  expect(() => clientEmailFrom(`c@${"a.".repeat(118)}test`, { ...p, test: true })).toThrow("shorter email");
  for (const bad of ["DESK@acme.test", "", undefined, 5]) expect(() => clientEmailFrom(bad, p)).toThrow(ApiProblem);
});

it("shows ready_to_sign only for a released package, and keeps a failed fax internal", () => {
  const f = { testStatus: null, signaturePngKey: null, signedPdfKey: null, generatedPdfKey: "a", reviewApprovedAt: null, reviewApprovedPdfKey: null };
  expect(apiStatus({ ...f, status: "DRAFT" })).toBe("draft");
  expect(apiStatus({ ...f, status: "PDF_GENERATED" })).toBe("in_review");
  const released = { ...f, reviewApprovedAt: new Date(), reviewApprovedPdfKey: "a" };
  expect(apiStatus({ ...released, status: "PDF_GENERATED" })).toBe("ready_to_sign");
  expect(apiStatus({ ...released, status: "SIGNATURE_PENDING", signaturePngKey: "s" })).toBe("signed");
  expect(apiStatus({ ...released, status: "FAILED" })).toBe("faxed");
  expect(apiStatus({ ...released, status: "CONFIRMED" })).toBe("confirmed");
});
