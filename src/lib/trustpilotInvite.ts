import type { EmailBrand } from "@/lib/partnerBrand";

// Keep the existing environment variable for the AFS address. An empty value
// switches invitations off.
export const TRUSTPILOT_AFS_ADDRESS_DEFAULT = "form5472prep.com+70ae06b610@invite.trustpilot.com";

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
