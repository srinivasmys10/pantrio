/**
 * localStorage writes that wait for idle time. The lists the app must show instantly when it opens
 * (items, shopping list, recipes) have to stay in localStorage, because it can be read synchronously
 * before the first render. Writing them is the expensive part: JSON.stringify of the whole list plus a
 * blocking disk write, after every refetch. Here several saves of the same key in a row become one,
 * done when the browser is idle, and always before the page is hidden or closed.
 * Reads see a pending save straight away, so nothing looks different to the rest of the app.
 */

const pending = new Map<string, unknown>();
let scheduled = false;

export function flushSaved() {
  scheduled = false;
  for (const [key, value] of pending) {
    try {
      localStorage.setItem(key, JSON.stringify(value));
    } catch {
      /* storage full or blocked: it's only a cache */
    }
  }
  pending.clear();
}

function schedule() {
  if (scheduled) return;
  scheduled = true;
  const ric = (globalThis as { requestIdleCallback?: (cb: () => void, o?: { timeout: number }) => number }).requestIdleCallback;
  if (ric) ric(flushSaved, { timeout: 2000 });
  else setTimeout(flushSaved, 1000);
}

/** Saves `value` under `key` soon (the latest value wins). */
export function saveLater(key: string, value: unknown) {
  pending.set(key, value);
  schedule();
}

/** The saved value: a pending save if there is one, otherwise what's in localStorage. */
export function readSaved<T>(key: string): T | undefined {
  if (pending.has(key)) return pending.get(key) as T;
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : undefined;
  } catch {
    return undefined;
  }
}

/** Removes a saved value, including one that hasn't been written yet. */
export function forgetSaved(key: string) {
  pending.delete(key);
  try {
    localStorage.removeItem(key);
  } catch {}
}

/** Cancels pending saves (e.g. on sign-out, so they aren't written back afterwards). */
export function dropSaved(match: (key: string) => boolean) {
  for (const key of [...pending.keys()]) if (match(key)) pending.delete(key);
}

if (typeof window !== "undefined") {
  window.addEventListener("pagehide", flushSaved);
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden") flushSaved();
  });
}
