import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { loadSavedPreparerImage } from "./savedPreparerImage";

const fetchMock = vi.fn();
beforeEach(() => { fetchMock.mockReset(); vi.stubGlobal("fetch", fetchMock); });
afterEach(() => vi.unstubAllGlobals());

describe.each(["name", "signature"] as const)("saved preparer %s precedence", kind => {
  const endpoint = `/api/admin/preparer-signature?kind=${kind}`;
  it("prefers a personal image without requesting the house image", async () => {
    const blob = new Blob(["personal"]);
    fetchMock.mockResolvedValueOnce({ ok: true, blob: async () => blob });
    expect(await loadSavedPreparerImage(kind, true)).toEqual({ blob, source: "saved" });
    expect(fetchMock).toHaveBeenCalledExactlyOnceWith(endpoint, { cache: "no-store" });
  });

  it("offers no house fallback when the personal image is absent", async () => {
    fetchMock.mockResolvedValueOnce({ ok: false, status: 404 });
    expect(await loadSavedPreparerImage(kind, true)).toBeNull();
    expect(fetchMock).toHaveBeenCalledExactlyOnceWith(endpoint, { cache: "no-store" });
  });

  it("preselects house directly for shared sessions", async () => {
    const blob = new Blob(["shared"]);
    fetchMock.mockResolvedValueOnce({ ok: true, blob: async () => blob, headers: new Headers({ "X-Preparer-Image-Version": "house_version.png" }) });
    expect(await loadSavedPreparerImage(kind, false)).toEqual({ blob, source: "house", useHouseVersion: "house_version.png" });
    expect(fetchMock).toHaveBeenCalledExactlyOnceWith(`${endpoint}&scope=house`, { cache: "no-store" });
  });

  it("does not offer an unversioned house preview", async () => {
    fetchMock.mockResolvedValueOnce({ ok: true, blob: async () => new Blob(["shared"]), headers: new Headers() });
    expect(await loadSavedPreparerImage(kind, false)).toBeNull();
  });

  it("returns no option when the shared login has no house image", async () => {
    fetchMock.mockResolvedValue({ ok: false, status: 404 });
    expect(await loadSavedPreparerImage(kind, false)).toBeNull();
    expect(fetchMock).toHaveBeenCalledExactlyOnceWith(`${endpoint}&scope=house`, { cache: "no-store" });
  });

  it("does not replace an inaccessible personal image with a house image", async () => {
    fetchMock.mockResolvedValueOnce({ ok: false, status: 500 });
    expect(await loadSavedPreparerImage(kind, true)).toBeNull();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});
