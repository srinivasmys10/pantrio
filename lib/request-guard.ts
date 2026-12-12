// Server only: checks on what clients send, shared by the API routes.
import { NextResponse } from "next/server";

/**
 * Text that will be placed inside an AI prompt: one line, no control characters, cut to `max`.
 * Item names and recipe titles are typed by household members; without this a name containing a newline
 * could start a fake "Rules:" section in the prompt. (The AI's answers are validated separately.)
 */
export function oneLine(value: unknown, max: number): string {
  if (typeof value !== "string") return "";
  // eslint-disable-next-line no-control-regex
  return value.replace(/[\u0000-\u001f\u007f-\u009f]+/g, " ").replace(/\s+/g, " ").trim().slice(0, max);
}

/** A language tag such as "en-AU" or "fr", else the default. It goes into prompts, so free text is not allowed. */
export function safeLocale(value: unknown, fallback = "en-AU"): string {
  return typeof value === "string" && /^[A-Za-z]{2,3}(-[A-Za-z0-9]{2,8}){0,2}$/.test(value) ? value : fallback;
}

/**
 * Reads a JSON request body, refusing anything bigger than `maxBytes` before parsing it.
 * Returns `{ error }` (a ready 413/400 response) or `{ body }` (an object; `{}` if the body was empty or not JSON).
 */
export async function readJson(req: Request, maxBytes: number): Promise<{ error: NextResponse; body?: undefined } | { error?: undefined; body: Record<string, unknown> }> {
  const tooBig = () => ({ error: NextResponse.json({ error: "That request is too large." }, { status: 413 }) });
  const declared = Number(req.headers.get("content-length"));
  if (Number.isFinite(declared) && declared > maxBytes) return tooBig();
  const text = await req.text().catch(() => "");
  if (text.length > maxBytes) return tooBig(); // no (or a wrong) Content-Length: check what actually arrived
  try {
    const parsed: unknown = JSON.parse(text);
    return { body: parsed && typeof parsed === "object" && !Array.isArray(parsed) ? (parsed as Record<string, unknown>) : {} };
  } catch {
    return { body: {} };
  }
}

export type ImageType = "image/jpeg" | "image/png" | "image/webp" | "image/heic" | "image/heif";

const HEIC_BRANDS = new Set(["heic", "heix", "hevc", "hevx", "heim", "heis", "hevm", "hevs"]);
const HEIF_BRANDS = new Set(["mif1", "msf1"]);

/**
 * What kind of image these bytes really are, from the file's own first bytes, or null if it isn't a photo type
 * we accept. The browser-declared type is just a claim: trusting it would let any file be sent to the AI
 * (and use up the person's daily allowance).
 */
export function sniffImage(bytes: Uint8Array): ImageType | null {
  const at = (i: number) => bytes[i] ?? -1;
  const ascii = (from: number, to: number) => String.fromCharCode(...Array.from(bytes.subarray(from, to)));
  if (at(0) === 0xff && at(1) === 0xd8 && at(2) === 0xff) return "image/jpeg";
  if (at(0) === 0x89 && ascii(1, 4) === "PNG" && at(4) === 0x0d && at(5) === 0x0a && at(6) === 0x1a && at(7) === 0x0a) return "image/png";
  if (ascii(0, 4) === "RIFF" && ascii(8, 12) === "WEBP") return "image/webp";
  if (ascii(4, 8) === "ftyp") {
    const brand = ascii(8, 12);
    if (HEIC_BRANDS.has(brand)) return "image/heic";
    if (HEIF_BRANDS.has(brand)) return "image/heif";
  }
  return null;
}

/** First bytes of a Blob, enough for sniffImage. */
export async function sniffBlob(blob: Blob): Promise<ImageType | null> {
  return sniffImage(new Uint8Array(await blob.slice(0, 16).arrayBuffer()));
}
