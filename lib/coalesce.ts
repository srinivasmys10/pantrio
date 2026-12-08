/**
 * Runs `run(key)` once for a burst of calls with the same key: it waits until the burst goes quiet
 * (`wait` ms with no new call), but never longer than `maxWait` ms after the first call of the burst,
 * so a steady stream of events still refreshes now and then.
 */
export function coalesceByKey<K>(run: (key: K) => void, wait = 400, maxWait = 1500) {
  const pending = new Map<K, { timer: ReturnType<typeof setTimeout>; first: number }>();

  const call = (key: K) => {
    const now = Date.now();
    const cur = pending.get(key);
    if (cur) clearTimeout(cur.timer);
    const first = cur?.first ?? now;
    const delay = Math.max(0, Math.min(wait, first + maxWait - now));
    const timer = setTimeout(() => {
      pending.delete(key);
      run(key);
    }, delay);
    pending.set(key, { timer, first });
  };

  /** Forget everything still waiting (on cleanup). */
  call.cancel = () => {
    pending.forEach((p) => clearTimeout(p.timer));
    pending.clear();
  };

  return call;
}
