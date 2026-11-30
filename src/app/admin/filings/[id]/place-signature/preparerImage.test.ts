import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { convertPreparerImage } from "./preparerImage";

const PNG = "data:image/png;base64,iVBORw0KGgo=";
let imageWidth: number;
let imageHeight: number;
let failImage: boolean;
let failReader: boolean;
let canvas: { width: number; height: number; getContext: ReturnType<typeof vi.fn>; toDataURL: ReturnType<typeof vi.fn> };
let ctx: { fillStyle: string; fillRect: ReturnType<typeof vi.fn>; drawImage: ReturnType<typeof vi.fn> };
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
  ctx = { fillStyle: "", fillRect: vi.fn(), drawImage: vi.fn() };
  canvas = { width: 0, height: 0, getContext: vi.fn(() => ctx), toDataURL: vi.fn(() => PNG) };
  vi.stubGlobal("document", { createElement: vi.fn(() => canvas) });
});
afterEach(() => vi.unstubAllGlobals());

const file = (type = "image/png", size = 100) => ({ type, size } as File);

describe("convertPreparerImage", () => {
  it.each(["image/png", "image/jpeg"])("flattens %s onto white and returns the drawing pad's PNG data URL format", async type => {
    const input = file(type);
    expect(await convertPreparerImage(input)).toBe(PNG);
    expect(read).toHaveBeenCalledExactlyOnceWith(input);
    expect(canvas.width).toBe(420);
    expect(canvas.height).toBe(150); // Never upscale the owner's existing image.
    expect(ctx.fillStyle).toBe("#ffffff");
    expect(ctx.fillRect).toHaveBeenCalledExactlyOnceWith(0, 0, 420, 150);
    expect(ctx.drawImage).toHaveBeenCalledWith(expect.anything(), 0, 0, 420, 150);
    expect(ctx.fillRect.mock.invocationCallOrder[0]).toBeLessThan(ctx.drawImage.mock.invocationCallOrder[0]);
    expect(canvas.toDataURL).toHaveBeenCalledExactlyOnceWith("image/png");
  });

  it.each([[1200, 240, 600, 120], [420, 300, 224, 160], [8000, 4000, 320, 160]])(
    "fits %sx%s within the pad while preserving aspect ratio", async (width, height, expectedWidth, expectedHeight) => {
      imageWidth = width;
      imageHeight = height;
      await convertPreparerImage(file());
      expect([canvas.width, canvas.height]).toEqual([expectedWidth, expectedHeight]);
      expect(canvas.width / canvas.height).toBeCloseTo(width / height);
    },
  );

  it.each(["text/plain", "application/pdf", "image/svg+xml", "image/gif", ""])("rejects unsupported type %j before reading it", async type => {
    await expect(convertPreparerImage(file(type))).rejects.toThrow("Choose a PNG or JPEG image.");
    expect(read).not.toHaveBeenCalled();
  });

  it("rejects input over 5 MB but allows exactly 5 MB", async () => {
    await expect(convertPreparerImage(file("image/png", 5 * 1024 * 1024 + 1))).rejects.toThrow("5 MB or less");
    expect(read).not.toHaveBeenCalled();
    await expect(convertPreparerImage(file("image/png", 5 * 1024 * 1024))).resolves.toBe(PNG);
  });

  it("downscales again if the decoded output would exceed the server's 1 MB limit", async () => {
    imageWidth = 1200;
    imageHeight = 240;
    const oversized = `data:image/png;base64,${Buffer.alloc(1024 * 1024 + 1).toString("base64")}`;
    canvas.toDataURL.mockReturnValueOnce(oversized).mockReturnValue(PNG);
    await expect(convertPreparerImage(file())).resolves.toBe(PNG);
    expect(ctx.drawImage.mock.calls.map(([, x, y, width, height]) => [x, y, width, height])).toEqual([
      [0, 0, 600, 120], [0, 0, 450, 90],
    ]);
    expect(ctx.fillRect).toHaveBeenCalledTimes(2);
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
