/** The first bytes of real photo files, so tests can build "photos" the server's file-type check accepts. */
const HEADERS: Record<string, number[]> = {
  "image/jpeg": [0xff, 0xd8, 0xff, 0xe0],
  "image/png": [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a],
  "image/webp": [0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0, 0x57, 0x45, 0x42, 0x50],
  "image/heic": [0, 0, 0, 0x18, 0x66, 0x74, 0x79, 0x70, 0x68, 0x65, 0x69, 0x63],
  "image/heif": [0, 0, 0, 0x18, 0x66, 0x74, 0x79, 0x70, 0x6d, 0x69, 0x66, 0x31],
};

/** `size` bytes that start like a real file of this type (never fewer than the header). Unknown types get filler. */
export function photoBytes(size = 1000, type = "image/jpeg", fill = 1): Uint8Array<ArrayBuffer> {
  const head = HEADERS[type] ?? [];
  const out = new Uint8Array(Math.max(size, head.length)).fill(fill);
  out.set(head);
  return out;
}
