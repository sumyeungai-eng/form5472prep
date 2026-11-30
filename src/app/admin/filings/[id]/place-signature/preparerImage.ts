// Match the drawing pad and the PNG limits in lib/pdf/preparerSignature.
// Keep this browser-only helper separate from that module (which imports sharp).
export const PREPARER_PAD_WIDTH = 600;
export const PREPARER_PAD_HEIGHT = 160;
const MAX_FILE_BYTES = 5 * 1024 * 1024;
const MAX_PNG_BYTES = 1024 * 1024;
const MAX_IMAGE_PIXELS = 25_000_000;

// Pure geometry shared by conversion and tests. Keep small uploads at 1x.
export function fitPreparerImage(width: number, height: number) {
  if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) {
    throw new Error("This image has invalid dimensions. Choose another image.");
  }
  if (width * height > MAX_IMAGE_PIXELS) {
    throw new Error("Image is too large. Choose an image of 25 million pixels or less.");
  }
  const scale = Math.min(1, PREPARER_PAD_WIDTH / width, PREPARER_PAD_HEIGHT / height);
  const fittedWidth = width * scale;
  const fittedHeight = height * scale;
  return {
    x: (PREPARER_PAD_WIDTH - fittedWidth) / 2,
    y: (PREPARER_PAD_HEIGHT - fittedHeight) / 2,
    width: fittedWidth,
    height: fittedHeight,
  };
}

// Return a copy so the pixel transformation is pure and independent of canvas.
// Preserve alpha and dark ink; the server removes the resulting white pixels.
export function whitenNearWhitePixels(pixels: Uint8ClampedArray): Uint8ClampedArray {
  const result = new Uint8ClampedArray(pixels);
  for (let i = 0; i < result.length; i += 4) {
    if (result[i] >= 215 && result[i + 1] >= 215 && result[i + 2] >= 215) {
      result[i] = result[i + 1] = result[i + 2] = 255;
    }
  }
  return result;
}

export async function convertPreparerImage(file: File): Promise<string> {
  if (file.type !== "image/png" && file.type !== "image/jpeg") {
    throw new Error("Choose a PNG or JPEG image.");
  }
  if (file.size > MAX_FILE_BYTES) {
    throw new Error("Image is too large. Choose a file of 5 MB or less.");
  }

  const source = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error("Could not read this image. Please try again."));
    reader.onload = () => typeof reader.result === "string"
      ? resolve(reader.result)
      : reject(new Error("Could not read this image. Please try again."));
    reader.readAsDataURL(file);
  });
  const image = await new Promise<HTMLImageElement>((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error("Could not open this image. Choose a valid PNG or JPEG image."));
    img.src = source;
  });
  const { naturalWidth: width, naturalHeight: height } = image;
  const fitted = fitPreparerImage(width, height);

  const canvas = document.createElement("canvas");
  canvas.width = PREPARER_PAD_WIDTH;
  canvas.height = PREPARER_PAD_HEIGHT;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Image conversion is unavailable in this browser.");
  // Flatten transparency and pad to the same aspect ratio as drawn images.
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(image, fitted.x, fitted.y, fitted.width, fitted.height);
  const imageData = ctx.getImageData(0, 0, canvas.width, canvas.height);
  imageData.data.set(whitenNearWhitePixels(imageData.data));
  ctx.putImageData(imageData, 0, 0);
  const dataUrl = canvas.toDataURL("image/png");
  const prefix = "data:image/png;base64,";
  if (!dataUrl.startsWith(prefix)) throw new Error("Could not convert this image to PNG.");
  const base64 = dataUrl.slice(prefix.length);
  const bytes = base64.length * 3 / 4 - (base64.endsWith("==") ? 2 : base64.endsWith("=") ? 1 : 0);
  // A 600x160 RGBA PNG fits comfortably below 1 MB; retain the server limit
  // as a guard without ever changing the drawing pad's output dimensions.
  if (bytes > MAX_PNG_BYTES) {
    throw new Error("Could not make this image small enough. Choose another image.");
  }
  return dataUrl;
}
