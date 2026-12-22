import { beforeEach, describe, expect, it, vi } from "vitest";

const db = vi.hoisted(() => ({ partnerUpdate: vi.fn() }));
vi.mock("@/lib/prisma", () => ({ prisma: { partner: { update: db.partnerUpdate } } }));

const partnerAuth = vi.hoisted(() => ({ getCurrentPartner: vi.fn() }));
vi.mock("@/lib/partner/auth", () => ({ getCurrentPartner: partnerAuth.getCurrentPartner }));

const email = vi.hoisted(() => ({ sendPartnerDomainAdminEmail: vi.fn() }));
vi.mock("@/lib/email", () => email);

import { Prisma } from "@prisma/client";
import { PATCH } from "./route";

const req = (body: unknown) =>
  new Request("http://test.local/api/partner/brand", { method: "PATCH", body: JSON.stringify(body) });

describe("partner brand route", () => {
  beforeEach(() => {
    db.partnerUpdate.mockReset();
    email.sendPartnerDomainAdminEmail.mockReset().mockResolvedValue(undefined);
    partnerAuth.getCurrentPartner.mockReset().mockResolvedValue({ id: "p1", name: "Pat", company: "Acme LLC" });
  });

  it("requires a signed-in partner", async () => {
    partnerAuth.getCurrentPartner.mockResolvedValue(null);
    expect((await PATCH(req({ brandName: "X" }))).status).toBe(401);
    expect(db.partnerUpdate).not.toHaveBeenCalled();
  });

  it("saves a cleaned name on the partner's own row and returns the display name", async () => {
    db.partnerUpdate.mockResolvedValue({ brandName: "Acme Formations", company: "Acme LLC", name: "Pat" });
    const res = await PATCH(req({ brandName: "  Acme \n Formations\u0007 " }));
    expect(res.status).toBe(200);
    expect(db.partnerUpdate).toHaveBeenCalledWith(expect.objectContaining({
      where: { id: "p1" },
      data: { brandName: "Acme Formations" },
    }));
    expect(await res.json()).toEqual({ displayName: "Acme Formations" });
  });

  it("clears the name when blank, falling back to the company", async () => {
    db.partnerUpdate.mockResolvedValue({ brandName: null, company: "Acme LLC", name: "Pat" });
    const res = await PATCH(req({ brandName: "   " }));
    expect(db.partnerUpdate).toHaveBeenCalledWith(expect.objectContaining({ data: { brandName: null } }));
    expect(await res.json()).toEqual({ displayName: "Acme LLC" });
  });

  it("rejects a missing or overlong name", async () => {
    expect((await PATCH(req({}))).status).toBe(400);
    expect((await PATCH(req({ brandName: "x".repeat(121) }))).status).toBe(400);
    expect(db.partnerUpdate).not.toHaveBeenCalled();
  });

  const saved = { brandName: null, company: "Acme LLC", name: "Pat" };

  it("switches client emails on only when there is a neutral sender, and always off", async () => {
    db.partnerUpdate.mockResolvedValue(saved);
    vi.stubEnv("PARTNER_MAIL_FROM", "");
    expect((await PATCH(req({ clientEmails: true }))).status).toBe(400);
    expect(db.partnerUpdate).not.toHaveBeenCalled();
    await PATCH(req({ clientEmails: false }));
    expect(db.partnerUpdate.mock.lastCall![0].data).toEqual({ clientEmailsEnabled: false });
    vi.stubEnv("PARTNER_MAIL_FROM", "notices@neutral.test");
    await PATCH(req({ clientEmails: true }));
    expect(db.partnerUpdate.mock.lastCall![0].data).toEqual({ clientEmailsEnabled: true });
    vi.unstubAllEnvs();
  });

  it("saves colour and contact details, and only the fields sent", async () => {
    db.partnerUpdate.mockResolvedValue(saved);
    await PATCH(req({ accentColor: "#AA0000", contactEmail: "desk@acme.test", contactPhone: "+44 20 7946 0000" }));
    expect(db.partnerUpdate.mock.calls[0][0].data).toEqual({
      accentColor: "#aa0000", brandReplyTo: "desk@acme.test", contactPhone: "+44 20 7946 0000",
    });
  });

  it.each([
    { accentColor: "red}</style>" }, { contactEmail: "not-an-email" }, { contactPhone: "<b>1</b>" },
    { portalDomain: "www.acme.com" }, { portalDomain: "sign.form5472prep.com" },
  ])("rejects %j", async (body) => {
    expect((await PATCH(req(body))).status).toBe(400);
    expect(db.partnerUpdate).not.toHaveBeenCalled();
  });

  it("a new web address starts unverified and tells staff", async () => {
    db.partnerUpdate.mockResolvedValue(saved);
    expect((await PATCH(req({ portalDomain: "https://Sign.Acme.com/" }))).status).toBe(200);
    expect(db.partnerUpdate.mock.calls[0][0].data).toEqual({ portalDomain: "sign.acme.com", portalDomainVerifiedAt: null });
    expect(email.sendPartnerDomainAdminEmail).toHaveBeenCalledWith(expect.objectContaining({ domain: "sign.acme.com" }));
  });

  it("saving the same address again keeps it verified and sends nothing", async () => {
    partnerAuth.getCurrentPartner.mockResolvedValue({ id: "p1", name: "Pat", company: null, portalDomain: "sign.acme.com" });
    db.partnerUpdate.mockResolvedValue(saved);
    expect((await PATCH(req({ portalDomain: "sign.acme.com" }))).status).toBe(200);
    expect(db.partnerUpdate.mock.calls[0][0].data).toEqual({});
    expect(email.sendPartnerDomainAdminEmail).not.toHaveBeenCalled();
  });

  it("says so when another partner has the address", async () => {
    db.partnerUpdate.mockRejectedValue(new Prisma.PrismaClientKnownRequestError("dup", { code: "P2002", clientVersion: "x" }));
    expect((await PATCH(req({ portalDomain: "sign.acme.com" }))).status).toBe(409);
    expect(email.sendPartnerDomainAdminEmail).not.toHaveBeenCalled();
  });
});
