export type SavedPreparerImage = { url: string; source: "saved" | "house" };

// A personal image takes precedence for each kind independently. Shared
// sessions skip the personal endpoint and preselect the house image.
export async function loadSavedPreparerImage(kind: "name" | "signature", personalLogin: boolean) {
  const endpoint = `/api/admin/preparer-signature?kind=${kind}`;
  if (personalLogin) {
    const response = await fetch(endpoint, { cache: "no-store" });
    if (response.ok) return { blob: await response.blob(), source: "saved" as const };
    if (response.status !== 404) return null;
  }
  const response = await fetch(`${endpoint}&scope=house`, { cache: "no-store" });
  return response.ok ? { blob: await response.blob(), source: "house" as const } : null;
}
