/** Hands a receipt photo from the + camera over to the Scan screen, which reads and reviews it. */
let pending: File | null = null;
export const RECEIPT_EVENT = "pantrio:receipt";

export function setPendingReceipt(file: File) {
  pending = file;
  if (typeof window !== "undefined") window.dispatchEvent(new Event(RECEIPT_EVENT));
}

export function takePendingReceipt() {
  const f = pending;
  pending = null;
  return f;
}
