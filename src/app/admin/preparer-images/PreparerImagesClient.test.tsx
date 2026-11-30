import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { isValidElement, type ChangeEvent, type MouseEvent } from "react";
import { jsx, jsxs } from "react/jsx-runtime";
import { jsxDEV } from "react/jsx-dev-runtime";
import { renderToStaticMarkup } from "react-dom/server";
import { PreparerImagesClient } from "./PreparerImagesClient";
import { convertPreparerImage } from "../filings/[id]/place-signature/preparerImage";

// Same node-only SSR/event harness as PlaceSignatureClient.test.tsx. Use the
// real pad and its upload events; only browser rasterisation is mocked.
const hooks = vi.hoisted(() => ({ values: [] as unknown[], index: 0 }));
vi.mock("react", async original => ({
  ...await original<typeof import("react")>(),
  useEffect: () => {},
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
vi.mock("../filings/[id]/place-signature/preparerImage", () => ({
  PREPARER_PAD_WIDTH: 600, PREPARER_PAD_HEIGHT: 160, convertPreparerImage: vi.fn(),
}));

const fetchMock = vi.fn();
const uploadedPng = "data:image/png;base64,bmFtZQ==";
let canSave = true;
let hasSavedName = false;
let hasSavedSignature = false;
let hasHouseName = false;
let hasHouseSignature = false;
let slotScope: "personal" | "house" = "personal";
const imageLabel = (kind: string) => `${slotScope === "house" ? "house preparer" : "preparer"} ${kind}`;

function hostProps<Tag extends keyof React.JSX.IntrinsicElements>(tag: Tag) {
  return [...vi.mocked(jsx).mock.calls, ...vi.mocked(jsxs).mock.calls, ...vi.mocked(jsxDEV).mock.calls]
    .filter(([type]) => type === tag)
    .map(([, props]) => props as React.JSX.IntrinsicElements[Tag]);
}

function render(kind?: "name" | "signature") {
  hooks.index = 0;
  vi.mocked(jsx).mockClear();
  vi.mocked(jsxs).mockClear();
  vi.mocked(jsxDEV).mockClear();
  const tree = PreparerImagesClient({ canSave, hasSavedName, hasSavedSignature, hasHouseName, hasHouseSignature });
  // Isolate one real section during events so the simple hook harness retains
  // its state when a pad mounts/unmounts; React does this by component identity.
  const section = kind ? tree.props.children.find((child: unknown) =>
    isValidElement<{ kind: string }>(child) && child.props.kind === kind,
  ) : tree;
  // Isolate one slot so hooks track the same component during edits.
  const target = kind ? section.type(section.props).props.children[1].props.children.find((child: unknown) =>
    isValidElement<{ scope: string }>(child) && child.props.scope === slotScope,
  ) : tree;
  const html = renderToStaticMarkup(target);
  hooks.values.length = hooks.index;
  return html;
}

function button(label: string) {
  const props = hostProps("button").find(props => props["aria-label"] === label ||
    (Array.isArray(props.children) ? props.children.join("") === label : props.children === label));
  expect(props, label).toBeDefined();
  return props!;
}
function click(label: string) {
  return button(label).onClick!({} as MouseEvent<HTMLButtonElement>);
}
async function selectUpload(kind: "name" | "signature") {
  render(kind);
  click(`Draw or upload ${imageLabel(kind)}`);
  render(kind);
  const input = hostProps("input").find(props => props.type === "file")!;
  expect(input.accept).toBe("image/png,image/jpeg");
  expect(input.hidden).not.toBe(true);
  expect(input.tabIndex).not.toBe(-1);
  const file = { name: "handwritten.png", type: "image/png", size: 100 } as File;
  const target = { files: [file], value: file.name };
  await input.onChange!({ currentTarget: target } as unknown as ChangeEvent<HTMLInputElement>);
  expect(convertPreparerImage).toHaveBeenLastCalledWith(file);
  expect(target.value).toBe("");
  render(kind);
  click(`Use this ${kind}`);
  return render(kind);
}

beforeEach(() => {
  hooks.values = [];
  hooks.index = 0;
  canSave = true;
  hasSavedName = false;
  hasSavedSignature = false;
  hasHouseName = hasHouseSignature = false;
  slotScope = "personal";
  fetchMock.mockReset().mockResolvedValue({ ok: true, json: async () => ({ ok: true }) });
  vi.stubGlobal("fetch", fetchMock);
  vi.mocked(convertPreparerImage).mockReset().mockResolvedValue(uploadedPng);
});
afterEach(() => { vi.unstubAllGlobals(); vi.clearAllMocks(); });

describe("personal preparer image management", () => {
  it("renders both labelled sections and their save/delete controls", () => {
    const html = render();
    expect(html).toContain("Preparer name (handwritten)");
    expect(html).toContain("Preparer signature");
    expect(html.match(/None saved/g)).toHaveLength(4);
    expect(html.match(/House \(all logins\)/g)).toHaveLength(2);
    expect(html.match(/>Mine</g)).toHaveLength(2);
    expect(button("Save preparer name").disabled).toBe(true);
    expect(button("Save preparer signature").disabled).toBe(true);
    expect(button("Delete saved preparer name").disabled).toBe(true);
    expect(button("Delete saved preparer signature").disabled).toBe(true);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("shows the saved account images using the separate authenticated GET URLs", () => {
    hasSavedName = hasSavedSignature = true;
    render();
    expect(hostProps("img").map(props => [props.alt, props.src])).toEqual([
      ["Saved preparer name", "/api/admin/preparer-signature?kind=name"],
      ["Saved preparer signature", "/api/admin/preparer-signature?kind=signature"],
    ]);
    expect(button("Delete saved preparer name").disabled).toBe(false);
  });

  it("shows only house slots for shared sessions without a blocking personal-login notice", () => {
    canSave = false;
    const html = render();
    expect(html).not.toContain("Sign in with your own admin email");
    expect(html).not.toContain(">Mine<");
    expect(html.match(/House \(all logins\)/g)).toHaveLength(2);
    expect(hostProps("button").some(props => props["aria-label"] === "Save preparer name")).toBe(false);
    expect(button("Draw or upload house preparer name").disabled).toBe(false);
  });

  it.each(["name", "signature"] as const)("uploads and saves %s using only its own endpoint", async kind => {
    expect(await selectUpload(kind)).toContain(`alt="New preparer ${kind}"`);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(button(`Save preparer ${kind}`).disabled).toBe(false);
    await click(`Save preparer ${kind}`);
    const html = render(kind);
    expect(fetchMock).toHaveBeenCalledExactlyOnceWith(`/api/admin/preparer-signature?kind=${kind}`, {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ png: uploadedPng }),
    });
    expect(html).toContain(`Preparer ${kind} saved.`);
    expect(html).toContain('role="status"');
    expect(html).toContain(`kind=${kind}&amp;t=`);
    expect(button(`Save preparer ${kind}`).disabled).toBe(true);
  });

  it.each(["name", "signature"] as const)("shared sessions can upload, save and delete the house %s", async kind => {
    canSave = false;
    slotScope = "house";
    await selectUpload(kind);
    expect(button(`Save house preparer ${kind}`).disabled).toBe(false);
    await click(`Save house preparer ${kind}`);
    expect(render(kind)).toContain(`kind=${kind}&amp;scope=house&amp;t=`);
    expect(fetchMock).toHaveBeenLastCalledWith(`/api/admin/preparer-signature?kind=${kind}&scope=house`, {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ png: uploadedPng }),
    });
    await click(`Delete saved house preparer ${kind}`);
    expect(render(kind)).toContain("None saved");
    expect(fetchMock).toHaveBeenLastCalledWith(`/api/admin/preparer-signature?kind=${kind}&scope=house`, { method: "DELETE" });
  });

  it("shows personal and house images in separate slots with separate URLs", () => {
    hasSavedName = hasHouseName = true;
    hasHouseSignature = true;
    render();
    expect(hostProps("img").map(props => [props.alt, props.src])).toEqual([
      ["Saved preparer name", "/api/admin/preparer-signature?kind=name"],
      ["Saved house preparer name", "/api/admin/preparer-signature?kind=name&scope=house"],
      ["Saved house preparer signature", "/api/admin/preparer-signature?kind=signature&scope=house"],
    ]);
  });

  it("deletes only the selected saved image", async () => {
    hasSavedName = true;
    hasSavedSignature = true;
    render("name");
    await click("Delete saved preparer name");
    const html = render("name");
    expect(fetchMock).toHaveBeenCalledExactlyOnceWith("/api/admin/preparer-signature?kind=name", { method: "DELETE" });
    expect(html).toContain("None saved");
    expect(html).toContain("Preparer name deleted.");
  });

  it("keeps the upload available and displays API errors inline", async () => {
    await selectUpload("name");
    fetchMock.mockResolvedValueOnce({ ok: false, json: async () => ({ error: "Could not save the preparer image." }) });
    await click("Save preparer name");
    expect(render("name")).toContain('role="alert"');
    expect(hostProps("p").find(props => props.role === "alert")?.children).toBe("Could not save the preparer image.");
    expect(button("Save preparer name").disabled).toBe(false);
    expect(hostProps("img").some(props => props.alt === "New preparer name")).toBe(true);
  });

  it("shows conversion failures without enabling Save", async () => {
    render("name");
    click("Draw or upload preparer name");
    render("name");
    vi.mocked(convertPreparerImage).mockRejectedValueOnce(new Error("Choose a PNG or JPEG image."));
    const input = hostProps("input").find(props => props.type === "file")!;
    await input.onChange!({ currentTarget: { files: [{}], value: "bad.gif" } } as unknown as ChangeEvent<HTMLInputElement>);
    expect(render("name")).toContain("Choose a PNG or JPEG image.");
    expect(button("Save preparer name").disabled).toBe(true);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
