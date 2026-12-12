// Small, dependency-free helpers for flaky networks. Used by the API routes (server) and the browser code alike.

export const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

export type RetryOptions = {
  /** Total attempts, including the first. Default 3. */
  tries?: number;
  /** Delay before the first retry; doubles each time, plus up to 25% jitter. Default 400 ms. */
  baseMs?: number;
  /** Longest single delay. Default 5 s. */
  maxMs?: number;
  /** Epoch ms after which no new attempt is started (so retries can't outlive the request). */
  deadline?: number;
  /** Return false to give up straight away (e.g. a 400, which would fail the same way again). Default: retry everything. */
  shouldRetry?: (err: unknown, attempt: number) => boolean;
};

/** Runs `fn`, retrying with exponential backoff. Throws the last error when it gives up. */
export async function retry<T>(fn: (attempt: number) => Promise<T>, o: RetryOptions = {}): Promise<T> {
  const tries = Math.max(1, o.tries ?? 3);
  const baseMs = o.baseMs ?? 400;
  const maxMs = o.maxMs ?? 5_000;
  for (let attempt = 1; ; attempt++) {
    try {
      return await fn(attempt);
    } catch (err) {
      if (attempt >= tries || o.shouldRetry?.(err, attempt) === false) throw err;
      const delay = Math.min(maxMs, baseMs * 2 ** (attempt - 1)) * (1 + Math.random() * 0.25);
      if (o.deadline !== undefined && Date.now() + delay >= o.deadline) throw err;
      await sleep(delay);
    }
  }
}

export class TimeoutError extends Error {
  override name = "TimeoutError";
}

/**
 * `fetch` that gives up after `ms` (covers waiting for the response headers) instead of hanging forever.
 * A caller's own `signal` still works. Throws TimeoutError on timeout.
 */
export async function fetchWithTimeout(input: RequestInfo | URL, init: RequestInit = {}, ms = 15_000): Promise<Response> {
  const ctrl = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    ctrl.abort();
  }, ms);
  const outer = init.signal;
  const forward = () => ctrl.abort();
  if (outer?.aborted) ctrl.abort();
  else outer?.addEventListener("abort", forward, { once: true });
  try {
    return await fetch(input, { ...init, signal: ctrl.signal });
  } catch (err) {
    if (timedOut) throw new TimeoutError(`No response after ${Math.round(ms / 1000)} s`);
    throw err;
  } finally {
    clearTimeout(timer);
    outer?.removeEventListener("abort", forward);
  }
}

/** POST to our own API: gives up when the server stalls, and says what went wrong in plain words. */
export async function postToApi(url: string, init: RequestInit, ms: number): Promise<Response> {
  try {
    return await fetchWithTimeout(url, { method: "POST", ...init }, ms);
  } catch (err) {
    throw new Error(err instanceof TimeoutError ? "That took too long. Try again." : "Couldn't reach Pantrio. Check your connection and try again.");
  }
}

/** True for failures worth another try: no connection, a timeout, or the server saying "busy / try later". */
export function isTransient(err: unknown): boolean {
  if (err instanceof TimeoutError) return true;
  const status = (err as { status?: unknown } | null)?.status;
  if (typeof status === "number") return status === 408 || status === 429 || status >= 500;
  const name = (err as { name?: unknown } | null)?.name;
  return name === "AbortError" || name === "TimeoutError" || err instanceof TypeError; // fetch() rejects with TypeError when offline
}
