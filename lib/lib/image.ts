/**
 * Shrinks a photo before upload: ~3 megapixels max keeps receipt text sharp
 * while cutting upload size (and AI latency) by 3-5x versus a raw phone photo.
 */
export async function compressImage(file: Blob, maxPixels = 3_000_000, maxSide = 3072, quality = 0.82): Promise<Blob> {
  try {
    const bitmap = await createImageBitmap(file);
    const { width, height } = bitmap;
    const scale = Math.min(1, Math.sqrt(maxPixels / (width * height)), maxSide / Math.max(width, height));
    const w = Math.round(width * scale);
    const h = Math.round(height * scale);
    const canvas = document.createElement("canvas");
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext("2d");
    if (!ctx) return file;
    ctx.drawImage(bitmap, 0, 0, w, h);
    bitmap.close();
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", quality));
    return blob ?? file;
  } catch {
    return file; // e.g. a format the browser can't decode; the AI can still read most of them
  }
}

/** Small preview for the receipt queue list (stored as a data URL, ~5-10 KB). */
export async function makeThumbnail(file: Blob, width = 160): Promise<string> {
  try {
    const bitmap = await createImageBitmap(file);
    const scale = Math.min(1, width / bitmap.width);
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(bitmap.width * scale);
    canvas.height = Math.round(bitmap.height * scale);
    canvas.getContext("2d")?.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    bitmap.close();
    return canvas.toDataURL("image/jpeg", 0.6);
  } catch {
    return "";
  }
}
