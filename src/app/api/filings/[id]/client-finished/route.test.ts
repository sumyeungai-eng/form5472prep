import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({
  getOwnedFiling: vi.fn(),
  partnerFind: vi.fn(),
  userFind: vi.fn(),
  recordClientFinished: vi.fn(),
  sendEmail: vi.fn(async (_a: Record<string, unknown>) => ({})),
}));
vi.mock("@/lib/session", () => ({ getOwnedFiling: m.getOwnedFiling }));
vi.mock("@/lib/prisma", () => ({
  prisma: { partner: { findUnique: m.partnerFind }, user: { findUnique: m.userFind } },
}));
vi.mock("@/lib/env", () => ({ env: { appUrl: "https://app.test" } }));
vi.mock("@/lib/partner/webhook", () => ({ recordClientFinished: m.recordClientFinished }));
vi.mock("@/lib/email", () => ({
  sendEmail: m.sendEmail,
  customerShell: (a: { heading: string }) => `<html>${a.heading}</html>`,
}));

import { POST } from "./route";

const call = () => POST(new Request("http://x", { method: "POST" }), { params: { id: "f1" } });

describe("POST /api/filings/[id]/client-finished", () => {
  beforeEach(() => vi.clearAllMocks());
  afterEach(() => vi.restoreAllMocks());

  it.each(["DRAFT", "PAID"])("records Finish before emailing the partner for a %s filing", async (status) => {
    m.getOwnedFiling.mockResolvedValue({ id: "f1", partnerId: "p1", userId: "u1", llcName: "Acme LLC", inviteEmail: null, status });
    m.recordClientFinished.mockResolvedValue(status === "DRAFT");
    m.partnerFind.mockResolvedValue({ email: "partner@example.test", name: "Pat" });
    m.userFind.mockResolvedValue({ email: "client@example.test" });
    const res = await call();
    expect(res.status).toBe(204);
    expect(m.getOwnedFiling).toHaveBeenCalledWith("f1", "edit");
    expect(m.recordClientFinished).toHaveBeenCalledWith("f1", "p1", null);
    expect(m.sendEmail).toHaveBeenCalledTimes(1);
    expect(m.recordClientFinished.mock.invocationCallOrder[0]).toBeLessThan(m.sendEmail.mock.invocationCallOrder[0]);
    const arg = m.sendEmail.mock.calls[0][0] as { to: string; subject: string; text: string; log: unknown };
    expect(arg.to).toBe("partner@example.test");
    expect(arg.subject).toBe("Your client finished the intake for Acme LLC");
    expect(arg.text).toContain("https://app.test/filings/f1");
    expect(arg.log).toEqual({ kind: "partner_client_finished", filingId: "f1" });
  });

  it("returns 500 without emailing if the finish transaction fails and emails on retry", async () => {
    m.getOwnedFiling.mockResolvedValue({ id: "f1", partnerId: "p1" });
    m.partnerFind.mockResolvedValue({ email: "partner@example.test", name: "Pat" });
    m.recordClientFinished.mockRejectedValueOnce(new TypeError("db")).mockResolvedValueOnce(true);
    const logError = vi.spyOn(console, "error").mockImplementation(() => {});
    const res = await call();
    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({ error: "Something went wrong. Please try again." });
    expect(m.sendEmail).not.toHaveBeenCalled();
    expect(logError.mock.calls).toEqual([
      ["[partner-notice] could not record client finish", { error: "TypeError" }],
    ]);

    expect((await call()).status).toBe(204);
    expect(m.recordClientFinished).toHaveBeenCalledTimes(2);
    expect(m.sendEmail).toHaveBeenCalledTimes(1);
  });

  it("returns 204 and logs only the error name if the webhook notice is queued and email fails", async () => {
    m.getOwnedFiling.mockResolvedValue({ id: "f1", partnerId: "p1" });
    m.partnerFind.mockResolvedValue({ email: "partner@example.test", name: "Pat", webhookUrl: "https://partner.example.test/webhook" });
    m.recordClientFinished.mockResolvedValue(true);
    m.sendEmail.mockRejectedValueOnce(new TypeError("email provider details"));
    const logError = vi.spyOn(console, "error").mockImplementation(() => {});

    expect((await call()).status).toBe(204);
    expect(m.partnerFind).toHaveBeenCalledWith(
      expect.objectContaining({ select: expect.objectContaining({ webhookUrl: true }) }),
    );
    expect(logError.mock.calls).toEqual([
      ["[partner-notice] could not email client finish", { error: "TypeError" }],
    ]);
  });

  it.each([
    { recorded: true, webhookUrl: null },
    { recorded: false, webhookUrl: "https://partner.example.test/webhook" },
  ])("propagates email failure with recorded=$recorded and webhookUrl=$webhookUrl", async ({ recorded, webhookUrl }) => {
    m.getOwnedFiling.mockResolvedValue({ id: "f1", partnerId: "p1" });
    m.partnerFind.mockResolvedValue({ email: "partner@example.test", name: "Pat", webhookUrl });
    m.recordClientFinished.mockResolvedValue(recorded);
    const error = new TypeError("email provider details");
    m.sendEmail.mockRejectedValueOnce(error);

    await expect(call()).rejects.toBe(error);
  });

  it("404s for a retail filing and sends nothing", async () => {
    m.getOwnedFiling.mockResolvedValue({ id: "f1", partnerId: null });
    expect((await call()).status).toBe(404);
    expect(m.sendEmail).not.toHaveBeenCalled();
  });

  it("404s without access", async () => {
    m.getOwnedFiling.mockResolvedValue(null);
    expect((await call()).status).toBe(404);
  });
});
