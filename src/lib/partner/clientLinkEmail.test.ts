import { afterEach, beforeEach, expect, it, vi } from "vitest";

const db = vi.hoisted(() => ({ filing: { findUnique: vi.fn(), findFirst: vi.fn() }, emailLog: { count: vi.fn(), create: vi.fn(), findFirst: vi.fn() } }));
vi.mock("@/lib/prisma", () => ({ prisma: db }));

import { sendMagicLinkEmail } from "@/lib/email";
import { sendClientLinkEmail } from "./clientLinkEmail";

const partner = {
  id: "p1", name: "Pat", company: "Acme & Co", brandName: null, brandReplyTo: null, logoKey: "partner-logos/p1/abc.png",
  accentColor: "#ffcc00", contactPhone: "+44 20 7946 0000", email: "pat@acme.test", active: true, clientEmailsEnabled: true,
  portalDomain: "sign.acme.test", portalDomainVerifiedAt: new Date(),
};
const link = "https://sign.acme.test/invite/tok";
const send = (scope: "edit" | "sign" = "edit") => sendClientLinkEmail({ filingId: "f1", to: "client@example.test", link, scope });
const fetchMock = vi.fn();
const sent = () => JSON.parse(fetchMock.mock.lastCall![1].body);

beforeEach(() => {
  vi.stubEnv("RESEND_API_KEY", "re_test");
  vi.stubEnv("EMAIL_PREVIEW_DIR", "");
  vi.stubEnv("PARTNER_MAIL_FROM", "notices@neutral.test");
  vi.stubGlobal("fetch", fetchMock.mockReset().mockImplementation(async () => Response.json({ id: "r1" })));
  db.filing.findUnique.mockResolvedValue({ llcName: "Blue <LLC>", partner });
  db.emailLog.count.mockReset().mockResolvedValue(0);
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

it.each(["edit", "sign"] as const)("sends the %s link in the partner's name with no trace of us", async (scope) => {
  await send(scope);
  const mail = sent();
  expect(mail).toMatchObject({ from: '"Acme & Co" <notices@neutral.test>', to: "client@example.test", reply_to: "pat@acme.test" });
  expect(mail.html).toContain(`href="${link}"`);
  expect(mail.html).toContain("https://sign.acme.test/api/portal/logo/p1?v=abc");
  expect(mail.html).toContain("Blue &lt;LLC&gt;");
  expect(mail.text).toContain("works for 14 days");
  expect(JSON.stringify(mail)).not.toMatch(/form ?5472 ?prep/i);
});

it("carries the sign link sent by the existing sign-link route", async () => {
  await sendMagicLinkEmail("client@example.test", link, "Blue", undefined, "f1");
  expect(sent().subject).toContain("review and sign");
});

it.each([
  ["the partner has not switched it on", () => db.filing.findUnique.mockResolvedValue({ llcName: "Blue", partner: { ...partner, clientEmailsEnabled: false } })],
  ["the partner is deactivated", () => db.filing.findUnique.mockResolvedValue({ llcName: "Blue", partner: { ...partner, active: false } })],
  ["it is not a partner filing", () => db.filing.findUnique.mockResolvedValue({ llcName: "Blue", partner: null })],
  ["links would open on our own site", () => db.filing.findUnique.mockResolvedValue({ llcName: "Blue", partner: { ...partner, portalDomainVerifiedAt: null } })],
  ["the sender is one of our addresses", () => vi.stubEnv("PARTNER_MAIL_FROM", "donotreply@form5472prep.com")],
  ["the link was made before the address changed", () => db.filing.findUnique.mockResolvedValue({ llcName: "Blue", partner: { ...partner, portalDomain: "file.acme.test" } })],
  ["no neutral sender is set", () => vi.stubEnv("PARTNER_MAIL_FROM", "")],
  ["the partner reached today's limit", () => db.emailLog.count.mockResolvedValue(100)],
])("sends nothing when %s", async (_, arrange) => {
  arrange();
  await expect(send()).rejects.toThrow();
  await expect(sendMagicLinkEmail("client@example.test", link, "Blue", undefined, "f1")).rejects.toThrow();
  expect(fetchMock).not.toHaveBeenCalled();
});
