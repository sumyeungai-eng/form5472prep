import { beforeEach, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({ can: vi.fn(), send: vi.fn(), invite: vi.fn(), update: vi.fn() }));
vi.mock("@/lib/partner/clientLinkEmail", () => ({ canEmailClients: m.can, sendClientLinkEmail: m.send }));
vi.mock("@/lib/filingInvite", () => ({ createFilingInvite: m.invite }));
vi.mock("@/lib/session", () => ({ bindFilingToEmail: async () => ({ email: "c@example.test" }) }));
vi.mock("@/lib/partner/auth", () => ({ getCurrentPartner: async () => ({ id: "p1" }) }));
vi.mock("@/lib/prisma", () => ({
  prisma: { filing: { findUnique: async () => ({ id: "f1", partnerId: "p1", status: "DRAFT", signedPdfKey: null }), update: m.update } },
}));

import { POST } from "./route";

const post = () => POST(new Request("http://t.test", { method: "POST", body: '{"email":"c@example.test"}' }), { params: { id: "f1" } });
beforeEach(() => {
  vi.clearAllMocks();
  m.update.mockResolvedValue({});
  m.invite.mockResolvedValue({ url: "https://sign.acme.test/invite/t" });
});

it("leaves the client's current link alone when emails are off", async () => {
  m.can.mockReturnValue(false);
  expect((await post()).status).toBe(409);
  expect(m.invite).not.toHaveBeenCalled();
});

it("records the invite only when the email went out", async () => {
  m.can.mockReturnValue(true);
  m.send.mockRejectedValueOnce(new Error("down"));
  expect((await post()).status).toBe(500);
  expect(m.update).not.toHaveBeenCalled();
  expect((await post()).status).toBe(200);
  expect(m.send).toHaveBeenLastCalledWith({ filingId: "f1", to: "c@example.test", link: "https://sign.acme.test/invite/t", scope: "edit" });
  expect(m.update).toHaveBeenCalled();
});
