import { redirect } from "next/navigation";
import { getAdminPrincipal } from "@/lib/admin/auth";
import { prisma } from "@/lib/prisma";
import { HOUSE_PREPARER_KEYS } from "@/lib/admin/preparerImages";
import { AdminPageHeader } from "../_components/AdminPageHeader";
import { PreparerImagesClient } from "./PreparerImagesClient";

export const dynamic = "force-dynamic";
export const metadata = { title: "My preparer images", robots: { index: false, follow: false } };

export default async function PreparerImagesPage() {
  const principal = await getAdminPrincipal().catch(() => null);
  if (!principal) redirect("/admin/login");
  const admin = principal.adminId ? await prisma.admin.findUnique({
    where: { id: principal.adminId },
    select: { preparerNameKey: true, preparerSignatureKey: true },
  }) : null;
  const house = await prisma.appSetting.findMany({ where: { key: { in: Object.values(HOUSE_PREPARER_KEYS) } } });
  const hasHouse = (kind: "name" | "signature") => house.some(setting => setting.key === HOUSE_PREPARER_KEYS[kind] && !!setting.value);

  return (
    <div className="mx-auto max-w-5xl px-4 py-6 sm:px-6">
      <AdminPageHeader title="My preparer images" description="Save a handwritten name and signature for yourself or for all admin logins." />
      <PreparerImagesClient
        canSave={!!principal.adminId}
        hasSavedName={!!admin?.preparerNameKey}
        hasSavedSignature={!!admin?.preparerSignatureKey}
        hasHouseName={hasHouse("name")}
        hasHouseSignature={hasHouse("signature")}
      />
    </div>
  );
}
