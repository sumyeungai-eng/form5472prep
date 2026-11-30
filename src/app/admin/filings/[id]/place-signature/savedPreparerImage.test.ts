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

  it("falls back to the matching house image when personal is absent", async () => {
    const blob = new Blob(["house"]);
    fetchMock.mockResolvedValueOnce({ ok: false, status: 404 }).mockResolvedValueOnce({ ok: true, blob: async () => blob });
    expect(await loadSavedPreparerImage(kind, true)).toEqual({ blob, source: "house" });
    expect(fetchMock.mock.calls.map(([url]) => url)).toEqual([endpoint, `${endpoint}&scope=house`]);
  });

  it("preselects house directly for shared sessions", async () => {
    const blob = new Blob(["shared"]);
    fetchMock.mockResolvedValueOnce({ ok: true, blob: async () => blob });
    expect(await loadSavedPreparerImage(kind, false)).toEqual({ blob, source: "house" });
    expect(fetchMock).toHaveBeenCalledExactlyOnceWith(`${endpoint}&scope=house`, { cache: "no-store" });
  });

  it("returns no option when neither image is saved", async () => {
    fetchMock.mockResolvedValue({ ok: false, status: 404 });
    expect(await loadSavedPreparerImage(kind, true)).toBeNull();
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("does not replace an inaccessible personal image with a house image", async () => {
    fetchMock.mockResolvedValueOnce({ ok: false, status: 500 });
    expect(await loadSavedPreparerImage(kind, true)).toBeNull();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});
