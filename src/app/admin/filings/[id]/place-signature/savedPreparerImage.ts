export type SavedPreparerImage =
  | { url: string; source: "saved" }
  | { url: string; source: "house"; useHouseVersion: string };

// Personal sessions use only their own images. Shared sessions preselect House.
export async function loadSavedPreparerImage(kind: "name" | "signature", personalLogin: boolean) {
  const endpoint = `/api/admin/preparer-signature?kind=${kind}`;
  const response = await fetch(personalLogin ? endpoint : `${endpoint}&scope=house`, { cache: "no-store" });
  if (!response.ok) return null;
  if (personalLogin) return { blob: await response.blob(), source: "saved" as const };
  const useHouseVersion = response.headers.get("X-Preparer-Image-Version");
  if (!useHouseVersion) return null;
  return { blob: await response.blob(), source: "house" as const, useHouseVersion };
}
