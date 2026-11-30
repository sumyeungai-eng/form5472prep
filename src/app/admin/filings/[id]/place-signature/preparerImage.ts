// Match the drawing pad and the PNG limits in lib/pdf/preparerSignature.
// Keep this browser-only helper separate from that module (which imports sharp).
export const PREPARER_PAD_WIDTH = 600;
export const PREPARER_PAD_HEIGHT = 160;
const MAX_FILE_BYTES = 5 * 1024 * 1024;
const MAX_PNG_BYTES = 1024 * 1024;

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
  if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) {
    throw new Error("This image has invalid dimensions. Choose another image.");
  }

  const canvas = document.createElement("canvas");
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Image conversion is unavailable in this browser.");
  let scale = Math.min(1, PREPARER_PAD_WIDTH / width, PREPARER_PAD_HEIGHT / height);
  for (;;) {
    canvas.width = Math.max(1, Math.floor(width * scale));
    canvas.height = Math.max(1, Math.floor(height * scale));
    // Flatten transparency onto white for the existing server chroma-key.
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
    const dataUrl = canvas.toDataURL("image/png");
    const prefix = "data:image/png;base64,";
    if (!dataUrl.startsWith(prefix)) throw new Error("Could not convert this image to PNG.");
    const base64 = dataUrl.slice(prefix.length);
    const bytes = base64.length * 3 / 4 - (base64.endsWith("==") ? 2 : base64.endsWith("=") ? 1 : 0);
    if (bytes <= MAX_PNG_BYTES) return dataUrl;
    if (canvas.width === 1 && canvas.height === 1) {
      throw new Error("Could not make this image small enough. Choose another image.");
    }
    // Redraw from the original so repeated resizing doesn't blur the strokes.
    scale *= 0.75;
  }
}
