import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { convertPreparerImage, fitPreparerImage, whitenNearWhitePixels } from "./preparerImage";

const PNG = "data:image/png;base64,iVBORw0KGgo=";
let imageWidth: number;
let imageHeight: number;
let failImage: boolean;
let failReader: boolean;
let canvas: { width: number; height: number; getContext: ReturnType<typeof vi.fn>; toDataURL: ReturnType<typeof vi.fn> };
let ctx: {
  fillStyle: string;
  fillRect: ReturnType<typeof vi.fn>;
  drawImage: ReturnType<typeof vi.fn>;
  getImageData: ReturnType<typeof vi.fn>;
  putImageData: ReturnType<typeof vi.fn>;
};
const read = vi.fn<(file: File) => void>();

beforeEach(() => {
  imageWidth = 420;
  imageHeight = 150;
  failImage = false;
  failReader = false;
  read.mockClear();
  vi.stubGlobal("FileReader", class {
    result = "data:image/jpeg;base64,input";
    onload = () => {};
    onerror = () => {};
    readAsDataURL(file: File) {
      read(file);
      if (failReader) this.onerror();
      else this.onload();
    }
  });
  vi.stubGlobal("Image", class {
    naturalWidth = imageWidth;
    naturalHeight = imageHeight;
    onload = () => {};
    onerror = () => {};
    set src(_value: string) {
      if (failImage) this.onerror();
      else this.onload();
    }
  });
  ctx = {
    fillStyle: "",
    fillRect: vi.fn(),
    drawImage: vi.fn(),
    getImageData: vi.fn(() => ({ data: new Uint8ClampedArray([215, 230, 250, 255, 20, 30, 40, 255]) })),
    putImageData: vi.fn(),
  };
  canvas = { width: 0, height: 0, getContext: vi.fn(() => ctx), toDataURL: vi.fn(() => PNG) };
  vi.stubGlobal("document", { createElement: vi.fn(() => canvas) });
});
afterEach(() => vi.unstubAllGlobals());

const file = (type = "image/png", size = 100) => ({ type, size } as File);

const fitCases = [
  { shape: "wide", width: 1200, height: 240, expected: { x: 0, y: 20, width: 600, height: 120 } },
  { shape: "tall", width: 200, height: 1000, expected: { x: 284, y: 0, width: 32, height: 160 } },
  { shape: "square", width: 800, height: 800, expected: { x: 220, y: 0, width: 160, height: 160 } },
  { shape: "tiny", width: 20, height: 10, expected: { x: 290, y: 75, width: 20, height: 10 } },
  { shape: "pad-sized", width: 600, height: 160, expected: { x: 0, y: 0, width: 600, height: 160 } },
  { shape: "height-limited", width: 420, height: 300, expected: { x: 188, y: 0, width: 224, height: 160 } },
];

describe("fitPreparerImage", () => {
  it.each(fitCases)("fits and centres $shape inputs without upscaling", ({ width, height, expected }) => {
    const fitted = fitPreparerImage(width, height);
    expect(fitted).toEqual(expected);
    expect(fitted.width / fitted.height).toBeCloseTo(width / height);
    expect(fitted.width).toBeLessThanOrEqual(width);
    expect(fitted.height).toBeLessThanOrEqual(height);
  });

  it("preserves fractional geometry instead of rounding away the aspect ratio", () => {
    const fitted = fitPreparerImage(8000, 3000);
    expect(fitted.width).toBeCloseTo(426.6666667);
    expect(fitted.height).toBe(160);
    expect(fitted.x).toBeCloseTo((600 - fitted.width) / 2);
    expect(fitted.y).toBe(0);
    expect(fitted.width / fitted.height).toBeCloseTo(8000 / 3000);
  });

  it.each([0, -1, NaN, Infinity])("rejects invalid dimensions %s", invalid => {
    expect(() => fitPreparerImage(invalid, 160)).toThrow("invalid dimensions");
    expect(() => fitPreparerImage(600, invalid)).toThrow("invalid dimensions");
  });

  it("allows exactly 25 million pixels and rejects larger images", () => {
    expect(fitPreparerImage(5000, 5000)).toEqual({ x: 220, y: 0, width: 160, height: 160 });
    expect(() => fitPreparerImage(5001, 5000)).toThrow("25 million pixels or less");
  });
});

describe("whitenNearWhitePixels", () => {
  it("whitens only pixels whose three colour channels are at least 215, preserving alpha and input", () => {
    const input = new Uint8ClampedArray([
      215, 215, 215, 255,
      216, 240, 254, 128,
      255, 255, 255, 0,
      214, 255, 255, 255,
      255, 214, 255, 255,
      255, 255, 214, 255,
      17, 24, 39, 255,
    ]);
    const original = input.slice();
    const result = whitenNearWhitePixels(input);
    expect(Array.from(result)).toEqual([
      255, 255, 255, 255,
      255, 255, 255, 128,
      255, 255, 255, 0,
      214, 255, 255, 255,
      255, 214, 255, 255,
      255, 255, 214, 255,
      17, 24, 39, 255,
    ]);
    expect(input).toEqual(original);
    expect(result).not.toBe(input);
  });
});

describe("convertPreparerImage", () => {
  it.each(["image/png", "image/jpeg"])("flattens %s onto white and returns the drawing pad's PNG data URL format", async type => {
    const input = file(type);
    expect(await convertPreparerImage(input)).toBe(PNG);
    expect(read).toHaveBeenCalledExactlyOnceWith(input);
    expect(canvas.width).toBe(600);
    expect(canvas.height).toBe(160);
    expect(ctx.fillStyle).toBe("#ffffff");
    expect(ctx.fillRect).toHaveBeenCalledExactlyOnceWith(0, 0, 600, 160);
    expect(ctx.drawImage).toHaveBeenCalledExactlyOnceWith(expect.anything(), 90, 5, 420, 150);
    expect(ctx.fillRect.mock.invocationCallOrder[0]).toBeLessThan(ctx.drawImage.mock.invocationCallOrder[0]);
    expect(ctx.getImageData).toHaveBeenCalledExactlyOnceWith(0, 0, 600, 160);
    expect(ctx.putImageData).toHaveBeenCalledExactlyOnceWith({
      data: new Uint8ClampedArray([255, 255, 255, 255, 20, 30, 40, 255]),
    }, 0, 0);
    expect(ctx.drawImage.mock.invocationCallOrder[0]).toBeLessThan(ctx.getImageData.mock.invocationCallOrder[0]);
    expect(ctx.getImageData.mock.invocationCallOrder[0]).toBeLessThan(ctx.putImageData.mock.invocationCallOrder[0]);
    expect(ctx.putImageData.mock.invocationCallOrder[0]).toBeLessThan(canvas.toDataURL.mock.invocationCallOrder[0]);
    expect(canvas.toDataURL).toHaveBeenCalledExactlyOnceWith("image/png");
  });

  it.each(fitCases)(
    "always exports a 600x160 canvas for $shape inputs", async ({ width, height, expected }) => {
      imageWidth = width;
      imageHeight = height;
      await convertPreparerImage(file());
      expect([canvas.width, canvas.height]).toEqual([600, 160]);
      expect(ctx.drawImage).toHaveBeenCalledExactlyOnceWith(expect.anything(), expected.x, expected.y, expected.width, expected.height);
    },
  );

  it.each(["text/plain", "application/pdf", "image/svg+xml", "image/gif", "image/heic", ""])("rejects unsupported type %j before reading it", async type => {
    await expect(convertPreparerImage(file(type))).rejects.toThrow("Choose a PNG or JPEG image.");
    expect(read).not.toHaveBeenCalled();
  });

  it("rejects input over 5 MB but allows exactly 5 MB", async () => {
    await expect(convertPreparerImage(file("image/png", 5 * 1024 * 1024 + 1))).rejects.toThrow("5 MB or less");
    expect(read).not.toHaveBeenCalled();
    await expect(convertPreparerImage(file("image/png", 5 * 1024 * 1024))).resolves.toBe(PNG);
  });

  it("rejects output over the server's 1 MB limit without changing the pad size", async () => {
    imageWidth = 1200;
    imageHeight = 240;
    const oversized = `data:image/png;base64,${Buffer.alloc(1024 * 1024 + 1).toString("base64")}`;
    canvas.toDataURL.mockReturnValueOnce(oversized).mockReturnValue(PNG);
    await expect(convertPreparerImage(file())).rejects.toThrow("small enough");
    expect([canvas.width, canvas.height]).toEqual([600, 160]);
    expect(ctx.drawImage).toHaveBeenCalledExactlyOnceWith(expect.anything(), 0, 20, 600, 120);
    expect(ctx.fillRect).toHaveBeenCalledExactlyOnceWith(0, 0, 600, 160);
    expect(canvas.toDataURL).toHaveBeenCalledOnce();
  });

  it("rejects images over 25 million pixels after loading but before creating or drawing a canvas", async () => {
    imageWidth = 5001;
    imageHeight = 5000;
    await expect(convertPreparerImage(file())).rejects.toThrow("25 million pixels or less");
    expect(read).toHaveBeenCalledOnce();
    expect(document.createElement).not.toHaveBeenCalled();
    expect(ctx.drawImage).not.toHaveBeenCalled();
  });

  it("converts images at the 25 million pixel limit", async () => {
    imageWidth = 5000;
    imageHeight = 5000;
    await expect(convertPreparerImage(file())).resolves.toBe(PNG);
    expect([canvas.width, canvas.height]).toEqual([600, 160]);
    expect(ctx.drawImage).toHaveBeenCalledExactlyOnceWith(expect.anything(), 220, 0, 160, 160);
  });

  it("allows exactly 1 MB of PNG bytes, excluding the data URL and base64 overhead", async () => {
    const atLimit = `data:image/png;base64,${Buffer.alloc(1024 * 1024).toString("base64")}`;
    canvas.toDataURL.mockReturnValue(atLimit);
    await expect(convertPreparerImage(file())).resolves.toBe(atLimit);
    expect(canvas.toDataURL).toHaveBeenCalledOnce();
  });

  it("reports corrupt images, file read errors and unavailable canvas conversion", async () => {
    failImage = true;
    await expect(convertPreparerImage(file())).rejects.toThrow("valid PNG or JPEG");
    failImage = false;
    failReader = true;
    await expect(convertPreparerImage(file())).rejects.toThrow("Could not read");
    failReader = false;
    canvas.getContext.mockReturnValue(null);
    await expect(convertPreparerImage(file())).rejects.toThrow("unavailable");
  });

  it("rejects invalid dimensions and failed PNG exports", async () => {
    imageWidth = 0;
    await expect(convertPreparerImage(file())).rejects.toThrow("invalid dimensions");
    imageWidth = 420;
    canvas.toDataURL.mockReturnValue("data:,");
    await expect(convertPreparerImage(file())).rejects.toThrow("convert this image to PNG");
  });
});
