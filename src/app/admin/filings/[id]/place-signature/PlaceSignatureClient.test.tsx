import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ChangeEvent, MouseEvent } from "react";
import { jsx, jsxs } from "react/jsx-runtime";
import { jsxDEV } from "react/jsx-dev-runtime";
import { renderToStaticMarkup } from "react-dom/server";
import { PlaceSignatureClient } from "./PlaceSignatureClient";
import { convertPreparerImage } from "./preparerImage";

// Like LanguageMenu.test.tsx, use real SSR plus captured host events and state:
// this repo uses the node test environment without a DOM testing dependency.
const hooks = vi.hoisted(() => ({ values: [] as unknown[], index: 0 }));
vi.mock("react", async original => ({
  ...await original<typeof import("react")>(),
  useEffect: () => {}, // PDF loading and saved-image GETs aren't needed here.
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
afterEach(() => vi.clearAllMocks());

describe("preparer image upload", () => {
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
