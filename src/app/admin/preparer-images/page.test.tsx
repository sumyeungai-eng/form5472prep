import { beforeEach, describe, expect, it, vi } from "vitest";

const auth = vi.hoisted(() => ({ getAdminPrincipal: vi.fn() }));
const db = vi.hoisted(() => ({ findUnique: vi.fn() }));
const settings = vi.hoisted(() => ({ findMany: vi.fn() }));
const navigation = vi.hoisted(() => ({ redirect: vi.fn((path: string) => { throw new Error(`redirect:${path}`); }) }));
vi.mock("@/lib/admin/auth", () => auth);
vi.mock("@/lib/prisma", () => ({ prisma: { admin: db, appSetting: settings } }));
vi.mock("next/navigation", () => navigation);
vi.mock("./PreparerImagesClient", () => ({ PreparerImagesClient: () => null }));

import PreparerImagesPage from "./page";

describe("my preparer images page", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    auth.getAdminPrincipal.mockResolvedValue({ adminId: "personal_1" });
    db.findUnique.mockResolvedValue({ preparerNameKey: "private-name.png", preparerSignatureKey: null });
    settings.findMany.mockResolvedValue([{ key: "house_preparer_signature_key", value: "house-signature.png" }]);
  });

  it("uses personal admin auth and passes only saved-image flags to the client", async () => {
    const result = await PreparerImagesPage();
    expect(db.findUnique).toHaveBeenCalledExactlyOnceWith({ where: { id: "personal_1" }, select: { preparerNameKey: true, preparerSignatureKey: true } });
    expect(result.props.children[0].props.title).toBe("My preparer images");
    expect(result.props.children[1].props).toEqual({ canSave: true, hasSavedName: true, hasSavedSignature: false, hasHouseName: false, hasHouseSignature: true });
    expect(settings.findMany).toHaveBeenCalledExactlyOnceWith({ where: { key: { in: ["house_preparer_name_key", "house_preparer_signature_key"] } } });
  });

  it("allows shared sessions to view the page without reading another admin's images", async () => {
    auth.getAdminPrincipal.mockResolvedValue({ adminId: null });
    const result = await PreparerImagesPage();
    expect(result.props.children[1].props).toEqual({ canSave: false, hasSavedName: false, hasSavedSignature: false, hasHouseName: false, hasHouseSignature: true });
    expect(db.findUnique).not.toHaveBeenCalled();
    expect(settings.findMany).toHaveBeenCalledOnce();
  });

  it.each([null, "auth error"])("redirects unauthenticated admins (%s)", async failure => {
    if (failure) auth.getAdminPrincipal.mockRejectedValueOnce(new Error(failure));
    else auth.getAdminPrincipal.mockResolvedValueOnce(null);
    await expect(PreparerImagesPage()).rejects.toThrow("redirect:/admin/login");
    expect(db.findUnique).not.toHaveBeenCalled();
    expect(settings.findMany).not.toHaveBeenCalled();
  });
});
