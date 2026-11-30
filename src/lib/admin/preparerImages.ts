// Shared by standalone account saves and the filing's Remember path. Keep
// validation in the existing PNG helper, including its full pixel decode.
export { decodePngDataUrl, isReadablePng } from "@/lib/pdf/preparerSignature";

export const HOUSE_PREPARER_KEYS = {
  name: "house_preparer_name_key",
  signature: "house_preparer_signature_key",
} as const;

export function savedPreparerImageKey(adminId: string, field: "preparer_name" | "preparer_signature", stamp: string) {
  return `admin_${adminId}_${field}_${stamp}.png`;
}
