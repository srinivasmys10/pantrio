/**
 * Fetches code the person will probably want soon (the add sheet, the command bar) once the browser is idle,
 * so opening it later is instant without it being part of the first download. Skipped on Data Saver.
 */
export function preloadWhenIdle(...loaders: (() => Promise<unknown>)[]) {
  if (typeof window === "undefined") return;
  const conn = (navigator as Navigator & { connection?: { saveData?: boolean } }).connection;
  if (conn?.saveData) return;
  const run = () => loaders.forEach((load) => void load().catch(() => {}));
  const ric = (window as Window & { requestIdleCallback?: (cb: () => void, o?: { timeout: number }) => number }).requestIdleCallback;
  if (ric) ric(run, { timeout: 5000 });
  else setTimeout(run, 3000);
}
