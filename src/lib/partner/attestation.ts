import type { Partner } from "@prisma/client";
import { clientIp } from "@/lib/applications/customerSignature";
import { prisma } from "@/lib/prisma";
import { ATTESTATION_VERSION } from "./attestationText";

/** Why this sign link can't be made, or null. The partner must have made the current promise. */
export function signLinkRefusal(partner: Pick<Partner, "email">, clientEmail: string, attestation: unknown): string | null {
  if (attestation !== ATTESTATION_VERSION) {
    return "Confirm that only your client will sign this return. Reload the page if you don't see the box.";
  }
  if (clientEmail.trim().toLowerCase() === partner.email.trim().toLowerCase()) {
    return "Enter your client's own email. A sign link can't go to your partner account.";
  }
  return null;
}

/**
 * Records the promise behind a sign link. Call after the link is made and before
 * anyone sees it: each row then belongs to a real link, and a failed save means
 * the link is never handed out.
 */
export async function recordAttestation(req: Request, partnerId: string, filingId: string, clientEmail: string, linkCreatedAt: Date) {
  await prisma.partnerAttestation.create({
    data: {
      partnerId,
      filingId,
      clientEmail: clientEmail.trim().toLowerCase(),
      linkCreatedAt,
      version: ATTESTATION_VERSION,
      ip: clientIp(req.headers),
      userAgent: req.headers.get("user-agent")?.slice(0, 500) ?? null,
    },
  });
}

/** Reasons staff should look twice at who signed. Flags only; nothing is blocked. */
export function signingConcerns(
  filing: { signedAt: Date | null; signatureIp: string | null; signatureUserAgent: string | null },
  attestation: { clientEmail: string; ip: string | null; userAgent: string | null },
  partnerEmail: string,
): string[] {
  const concerns: string[] = [];
  if (filing.signedAt && attestation.ip && attestation.ip === filing.signatureIp) {
    concerns.push(
      attestation.userAgent && attestation.userAgent === filing.signatureUserAgent
        ? "Signed from the same network and browser type the partner made the link with."
        : "Signed from the same network the partner made the link with.",
    );
  }
  const domain = (email: string) => email.toLowerCase().split("@")[1];
  if (domain(attestation.clientEmail) === domain(partnerEmail)) {
    concerns.push("The client's email is on the same domain as the partner's.");
  }
  return concerns;
}
