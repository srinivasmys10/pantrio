/** A short vibration on phones that support it (Android). Silently does nothing elsewhere. */
export function buzz(pattern: number | number[] = 10) {
  try {
    if (typeof navigator !== "undefined" && typeof navigator.vibrate === "function") navigator.vibrate(pattern);
  } catch {
    /* not allowed here */
  }
}
