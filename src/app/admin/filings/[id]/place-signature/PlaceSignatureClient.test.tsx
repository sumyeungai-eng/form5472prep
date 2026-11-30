import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ChangeEvent, MouseEvent } from "react";
import { jsx, jsxs } from "react/jsx-runtime";
import { jsxDEV } from "react/jsx-dev-runtime";
import { renderToStaticMarkup } from "react-dom/server";
import { PlaceSignatureClient } from "./PlaceSignatureClient";
import { convertPreparerImage } from "./preparerImage";

// Like LanguageMenu.test.tsx, use real SSR plus captured host events and state:
// this repo uses the node test environment without a DOM testing dependency.
const hooks = vi.hoisted(() => ({ values: [] as unknown[], index: 0, savedEffects: [] as (() => (() => void))[] }));
vi.mock("react", async original => ({
  ...await original<typeof import("react")>(),
  // Capture saved-image loading independently of PDF.js and drawing setup.
  useEffect: (effect: () => (() => void), deps: unknown[]) => {
    if (deps.length === 2) hooks.savedEffects.push(effect);
  },
  useState: (initial: unknown) => {
    const index = hooks.index++;
    if (index >= hooks.values.length) hooks.values[index] = initial;
    return [hooks.values[index], (next: unknown) => {
      hooks.values[index] = typeof next === "function" ? next(hooks.values[index]) : next;
    }];
  },
}));
vi.mock("react/jsx-runtime", async original => {
  const runtime = await original<typeof import("react/jsx-runtime")>();
  return { ...runtime, jsx: vi.fn(runtime.jsx), jsxs: vi.fn(runtime.jsxs) };
});
vi.mock("react/jsx-dev-runtime", async original => {
  const runtime = await original<typeof import("react/jsx-dev-runtime")>();
  return { ...runtime, jsxDEV: vi.fn(runtime.jsxDEV) };
});
vi.mock("next/link", () => ({ default: "a" }));
vi.mock("lucide-react", () => ({ Loader2: () => null }));
vi.mock("./preparerImage", () => ({
  PREPARER_PAD_WIDTH: 600, PREPARER_PAD_HEIGHT: 160, convertPreparerImage: vi.fn(),
}));

function hostProps<Tag extends keyof React.JSX.IntrinsicElements>(tag: Tag) {
  return [...vi.mocked(jsx).mock.calls, ...vi.mocked(jsxs).mock.calls, ...vi.mocked(jsxDEV).mock.calls]
    .filter(([type]) => type === tag)
    .map(([, props]) => props as React.JSX.IntrinsicElements[Tag]);
}

let personalLogin = true;
function render() {
  hooks.index = 0;
  hooks.savedEffects = [];
  vi.mocked(jsx).mockClear();
  vi.mocked(jsxs).mockClear();
  vi.mocked(jsxDEV).mockClear();
  const html = renderToStaticMarkup(<PlaceSignatureClient
    filingId="filing_1" llcName="Test LLC" taxYears={[2025]} hasExistingSignedPdf={false}
    allowPreparerSignature allowPreparerName canSavePreparerSignature={personalLogin}
  />);
  // Drop the drawing pad's state after it unmounts, as React does.
  hooks.values.length = hooks.index;
  return html;
}
function button(label: string) {
  const props = hostProps("button").find(props => Array.isArray(props.children) ? props.children.join("") === label : props.children === label);
  expect(props, label).toBeDefined();
  return props!;
}
function click(label: string) {
  button(label).onClick!({} as MouseEvent<HTMLButtonElement>);
  return render();
}
async function upload() {
  const input = hostProps("input").find(props => props.type === "file")!;
  const file = { type: "image/png", size: 100, name: "handwritten.png" } as File;
  const target = { files: [file], value: "handwritten.png" };
  await input.onChange!({ currentTarget: target } as unknown as ChangeEvent<HTMLInputElement>);
  expect(target.value).toBe(""); // Can select the same file again after an error.
  expect(convertPreparerImage).toHaveBeenLastCalledWith(file);
  return render();
}

beforeEach(() => {
  hooks.values = [];
  hooks.index = 0;
  personalLogin = true;
  vi.mocked(convertPreparerImage).mockReset().mockResolvedValue("data:image/png;base64,bmFtZQ==");
});
afterEach(() => { vi.clearAllMocks(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

describe("preparer image upload", () => {
  it.each(["name", "signature"] as const)("shared sessions preselect and can reselect the House preparer %s option", async kind => {
    personalLogin = false;
    const fetchMock = vi.fn().mockImplementation(async (url: string) => ({
      ok: true, blob: async () => new Blob([url]), headers: new Headers({ "X-Preparer-Image-Version": `${url}.png` }),
    }));
    vi.stubGlobal("fetch", fetchMock);
    const createUrl = vi.spyOn(URL, "createObjectURL").mockImplementation(() => `blob:saved-${createUrl.mock.calls.length}`);
    const revokeUrl = vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});
    render();
    const cleanup = hooks.savedEffects[0]();
    await vi.waitFor(() => expect(createUrl).toHaveBeenCalledTimes(2));
    render();
    expect(fetchMock.mock.calls.map(([url]) => url)).toEqual([
      "/api/admin/preparer-signature?kind=signature&scope=house",
      "/api/admin/preparer-signature?kind=name&scope=house",
    ]);
    expect(click(`Preparer ${kind}`)).toContain(`House preparer ${kind}`);
    // A saved image is already selected, so choosing the tool doesn't open a pad.
    expect(hostProps("input").some(props => props.type === "file")).toBe(false);
    const drawNew = kind === "name" ? "Write a new one" : "Draw a new one";
    expect(click(drawNew)).toContain(`Use House preparer ${kind}`);
    expect(hostProps("img").some(props => props.alt === `House preparer ${kind}`)).toBe(true);
    await upload();
    expect(click(`Use this ${kind}`)).toContain("Uploaded image");
    click(drawNew);
    expect(click(`Use House preparer ${kind}`)).toContain(`House preparer ${kind}`);
    expect(hostProps("input").some(props => props.type === "file")).toBe(false);
    cleanup();
    expect(revokeUrl).toHaveBeenCalledTimes(2);
  });

  it.each([true, false])("sends the selected personal/house sources to placement (personal login=%s)", async ownLogin => {
    personalLogin = ownLogin;
    const fetchMock = vi.fn().mockImplementation(async (url: string, options?: RequestInit) => {
      if (options?.method === "POST") return { ok: true, json: async () => ({ pagesSigned: 1 }) };
      return { ok: true, blob: async () => new Blob([url]), headers: new Headers({ "X-Preparer-Image-Version": `${url}.png` }) };
    });
    vi.stubGlobal("fetch", fetchMock);
    const createUrl = vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:saved");
    render();
    const cleanup = hooks.savedEffects[0]();
    await vi.waitFor(() => expect(createUrl).toHaveBeenCalledTimes(2));
    // Stand in for the page dimensions normally loaded by the PDF.js effect.
    hooks.values[4] = [{ widthPts: 612, heightPts: 792 }];
    render();
    expect(click("Preparer signature")).toContain(ownLogin ? "Your saved signature" : "House preparer signature");
    const savedLabel = ownLogin ? "My saved signature" : "House preparer signature";
    expect(click("Draw a new one")).toContain(`Use ${savedLabel}`);
    click(`Use ${savedLabel}`);
    function place() {
      const page = hostProps("div").find(props => props.className?.includes("cursor-crosshair") && props.onClick)!;
      page.onClick!({ clientX: 150, clientY: 120, currentTarget: { getBoundingClientRect: () => ({ left: 0, top: 0 }) } } as unknown as MouseEvent<HTMLDivElement>);
      render();
    }
    place();
    expect(click("Preparer name")).toContain(ownLogin ? "Your saved name" : "House preparer name");
    place();
    const save = hostProps("button").find(props => Array.isArray(props.children) && props.children.includes("Save signed PDF"))!;
    await save.onClick!({} as MouseEvent<HTMLButtonElement>);
    const [url, options] = fetchMock.mock.calls.find(([, options]) => options?.method === "POST")!;
    expect(url).toBe("/api/admin/filings/filing_1/place-signature");
    expect(JSON.parse(options.body)).toEqual({
      placements: [expect.objectContaining({ kind: "preparerSignature", ...(ownLogin ? {} : { useHouseVersion: "/api/admin/preparer-signature?kind=signature&scope=house.png" }) }),
        expect.objectContaining({ kind: "preparerName", ...(ownLogin ? {} : { useHouseVersion: "/api/admin/preparer-signature?kind=name&scope=house.png" }) })],
      useSavedPreparerSignature: ownLogin ? true : "house", useSavedPreparerName: ownLogin ? true : "house",
    });
    if (ownLogin) expect(JSON.parse(options.body).placements.every((p: Record<string, unknown>) => !("useHouseVersion" in p))).toBe(true);
    cleanup();
  });

  it.each(["name", "signature"] as const)("personal logins with no saved %s can draw/upload without a House option", async kind => {
    const fetchMock = vi.fn().mockImplementation(async (url: string) => url.includes("scope=house")
      ? { ok: true, blob: async () => new Blob(["house"]) }
      : { ok: false, status: 404 });
    vi.stubGlobal("fetch", fetchMock);
    const createUrl = vi.spyOn(URL, "createObjectURL");
    render();
    const cleanup = hooks.savedEffects[0]();
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
    // Let both async loaders finish before inspecting the rendered options.
    await Promise.resolve();
    render();
    expect(createUrl).not.toHaveBeenCalled();
    expect(fetchMock.mock.calls.map(([url]) => url)).toEqual([
      "/api/admin/preparer-signature?kind=signature", "/api/admin/preparer-signature?kind=name",
    ]);
    const html = click(`Preparer ${kind}`);
    expect(html).toContain("Upload image");
    expect(html).not.toContain("House preparer");
    expect(hostProps("img").some(props => props.alt === `your preparer ${kind}`)).toBe(false);
    await upload();
    expect(click(`Use this ${kind}`)).toContain("Uploaded image");
    cleanup();
  });

  it.each([true, false])("keeps an upload selected when saved images arrive later (personal login=%s)", async ownLogin => {
    personalLogin = ownLogin;
    let resolveImage!: (response: { ok: boolean; blob: () => Promise<Blob>; headers: Headers }) => void;
    const pending = new Promise<{ ok: boolean; blob: () => Promise<Blob>; headers: Headers }>(resolve => { resolveImage = resolve; });
    vi.stubGlobal("fetch", vi.fn().mockReturnValue(pending));
    const createUrl = vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:saved");
    render();
    const cleanup = hooks.savedEffects[0]();
    click("Preparer name");
    await upload();
    click("Use this name");
    resolveImage({ ok: true, blob: async () => new Blob(["saved"]), headers: new Headers({ "X-Preparer-Image-Version": "house_saved.png" }) });
    await vi.waitFor(() => expect(createUrl).toHaveBeenCalledTimes(2));
    render();
    expect(hostProps("img").find(props => props.alt === "your preparer name")?.src).toBe("data:image/png;base64,bmFtZQ==");
    expect(click("Write a new one")).toContain(ownLogin ? "Use My saved name" : "Use House preparer name");
    cleanup();
  });

  it.each([["Preparer name", "name", "Preparer signature", "signature"],
    ["Preparer signature", "signature", "Preparer name", "name"]])(
    "%s upload selects only its own image", async (label, kind, otherLabel, otherKind) => {
      render();
      const html = click(label);
      expect(html).toContain("Upload image");
      const input = hostProps("input").find(props => props.type === "file")!;
      expect(input.accept).toBe("image/png,image/jpeg");
      expect(input.hidden).not.toBe(true);
      expect(input.tabIndex).not.toBe(-1);
      expect(button(`Use this ${kind}`).disabled).toBe(true);
      expect(hostProps("input").find(props => props.type === "checkbox")?.checked).toBe(true);

      expect(await upload()).toContain(`alt="Uploaded preparer ${kind}"`);
      expect(button(`Use this ${kind}`).disabled).toBe(false);
      expect(click(`Use this ${kind}`)).toContain("Uploaded image");
      expect(hostProps("img").find(props => props.alt === `your preparer ${kind}`)?.src)
        .toBe("data:image/png;base64,bmFtZQ==");
      expect(click(otherLabel)).toContain(`No preparer ${otherKind} yet`);
      expect(hostProps("img").some(props => props.alt === `your preparer ${otherKind}`)).toBe(false);
    },
  );

  it("preserves an existing signature when uploading a separate name", async () => {
    render();
    click("Preparer signature");
    vi.mocked(convertPreparerImage).mockResolvedValueOnce("data:image/png;base64,c2ln");
    await upload();
    click("Use this signature");
    click("Preparer name");
    await upload();
    click("Use this name");
    expect(hostProps("img").find(props => props.alt === "your preparer name")?.src).toBe("data:image/png;base64,bmFtZQ==");
    click("Preparer signature");
    expect(hostProps("img").find(props => props.alt === "your preparer signature")?.src).toBe("data:image/png;base64,c2ln");
  });

  it("keeps Remember optional and preserves the personal-login choice after upload", async () => {
    render();
    click("Preparer name");
    const checkbox = hostProps("input").find(props => props.type === "checkbox")!;
    checkbox.onChange!({ target: { checked: false } } as ChangeEvent<HTMLInputElement>);
    render();
    await upload();
    expect(hostProps("input").find(props => props.type === "checkbox")?.checked).toBe(false);
    click("Use this name");
    click("Write a new one");
    expect(hostProps("input").find(props => props.type === "checkbox")?.checked).toBe(false);
  });

  it("allows shared-password uploads without offering Remember", async () => {
    personalLogin = false;
    render();
    click("Preparer name");
    expect(await upload()).toContain("shared admin password");
    expect(hostProps("input").some(props => props.type === "checkbox")).toBe(false);
    expect(click("Use this name")).toContain("Uploaded image");
  });

  it("shows conversion errors inline and keeps an empty pad unusable", async () => {
    render();
    click("Preparer name");
    vi.mocked(convertPreparerImage).mockRejectedValueOnce(new Error("Choose a PNG or JPEG image."));
    expect(await upload()).toContain('role="alert"');
    expect(hostProps("p").find(props => props.role === "alert")?.children).toBe("Choose a PNG or JPEG image.");
    expect(button("Use this name").disabled).toBe(true);
    expect(hostProps("img")).toHaveLength(0);
  });
});
