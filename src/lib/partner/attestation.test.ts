import { describe, expect, it, vi } from "vitest";

const db = vi.hoisted(() => ({ create: vi.fn() }));
vi.mock("@/lib/prisma", () => ({ prisma: { partnerAttestation: { create: db.create } } }));
vi.mock("@/lib/applications/customerSignature", () => ({
  clientIp: (headers: Headers) => headers.get("x-forwarded-for"),
}));

import { recordAttestation, signingConcerns, signLinkRefusal } from "./attestation";
import { ATTESTATION_VERSION } from "./attestationText";

const linkCreatedAt = new Date(5);
const partner = { id: "p1", email: "desk@acme.test" };
const req = new Request("https://x.test", { headers: { "x-forwarded-for": "1.2.3.4", "user-agent": "UA" } });

it("refuses without the current promise, or for the partner's own email", () => {
  for (const bad of [undefined, true, "2020-01-01"]) {
    expect(signLinkRefusal(partner, "c@client.test", bad)).toMatch(/only your client/i);
  }
  expect(signLinkRefusal(partner, " Desk@Acme.test ", ATTESTATION_VERSION)).toMatch(/client's own email/);
  expect(signLinkRefusal(partner, "c@client.test", ATTESTATION_VERSION)).toBeNull();
});

it("records who promised what, and lets a failed save stop the link", async () => {
  db.create.mockResolvedValueOnce({});
  await recordAttestation(req, "p1", "f1", "C@client.test", linkCreatedAt);
  expect(db.create).toHaveBeenCalledWith({ data: {
    partnerId: "p1", filingId: "f1", clientEmail: "c@client.test", linkCreatedAt, version: ATTESTATION_VERSION, ip: "1.2.3.4", userAgent: "UA",
  } });
  db.create.mockRejectedValueOnce(new Error("db"));
  await expect(recordAttestation(req, "p1", "f1", "c@client.test", linkCreatedAt)).rejects.toThrow();
});

describe("signingConcerns", () => {
  const attestation = { clientEmail: "c@client.test", ip: "1.2.3.4", userAgent: "UA" };
  const filing = { signedAt: new Date(), signatureIp: "9.9.9.9", signatureUserAgent: "UA" };

  it("flags a shared network or email domain, and nothing else", () => {
    expect(signingConcerns(filing, attestation, partner.email)).toEqual([]);
    expect(signingConcerns({ ...filing, signatureIp: "1.2.3.4" }, attestation, partner.email)).toHaveLength(1);
    expect(signingConcerns({ ...filing, signedAt: null, signatureIp: null }, { ...attestation, ip: null }, partner.email)).toEqual([]);
    expect(signingConcerns(filing, { ...attestation, clientEmail: "x@acme.test" }, partner.email)).toHaveLength(1);
  });
});
