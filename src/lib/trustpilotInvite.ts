import type { EmailBrand } from "@/lib/partnerBrand";
import { setTimeout } from "node:timers/promises";

// Keep the existing environment variable for the AFS address. An empty value
// switches invitations off.
export const TRUSTPILOT_AFS_ADDRESS_DEFAULT = "form5472prep.com+70ae06b610@invite.trustpilot.com";

// Until the split-invite deploy (main f3cf5b1), invitations rode as a BCC on the
// fax_delivered email, so those filings have no trustpilot_invite row. Treat an
// accepted fax_delivered email from that era as "already invited". Cost: an old
// copy-to-client filing (never BCC'd) can't get a first invite on re-fax.
export const TRUSTPILOT_BCC_ERA_END = new Date("2026-12-12T17:25:00Z");

export async function claimTrustpilotInvite(filingId: string): Promise<boolean> {
  const deadline = new AbortController();
  try {
    const claim = async () => {
      const { prisma } = await import("@/lib/prisma");
      const previous = await prisma.emailLog.findFirst({
        where: {
          filingId,
          // A Resend webhook can change the status after the send was accepted.
          AND: [{ OR: [{ status: "sent" }, { resendId: { not: null } }] }],
          OR: [
            { kind: "trustpilot_invite" },
            { kind: "fax_delivered", createdAt: { lt: TRUSTPILOT_BCC_ERA_END } },
          ],
        },
        select: { id: true },
      });
      if (previous || deadline.signal.aborted) return false;

      // Keep the claim even if Resend's result or the audit write is lost.
      const { count } = await prisma.idempotencyRecord.createMany({
        data: { scope: "trustpilot_invite", key: filingId, expiresAt: new Date("9999-12-31T00:00:00Z") },
        skipDuplicates: true,
      });
      return count === 1;
    };
    const timeout = setTimeout(5_000, undefined, { signal: deadline.signal, ref: false }).then(() => {
      throw new Error("Trustpilot invitation dedupe timed out");
    });
    return await Promise.race([claim(), timeout]);
  } catch (error) {
    console.warn("[email] Trustpilot invitation dedupe failed", error);
    return false;
  } finally {
    deadline.abort();
  }
}

export function trustpilotInvite(args: {
  recipientEmail: string;
  recipientName?: string | null;
  referenceId?: string | null;
  brand?: EmailBrand;
}): { to: string; snippet: string } | null {
  const to = (process.env.TRUSTPILOT_AFS_BCC ?? TRUSTPILOT_AFS_ADDRESS_DEFAULT).trim();
  if (!to || args.brand) return null;
  const payload: Record<string, string> = { recipientEmail: args.recipientEmail };
  if (args.recipientName?.trim()) payload.recipientName = args.recipientName.trim();
  if (args.referenceId) payload.referenceId = args.referenceId;
  // Escape "<" so customer-supplied text can't close the script tag.
  const json = JSON.stringify(payload).replace(/</g, "\\u003c");
  return { to, snippet: `<script type="application/json+trustpilot">${json}</script>` };
}
