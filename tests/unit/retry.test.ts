import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { TimeoutError, fetchWithTimeout, isTransient, postToApi, retry } from "@/lib/retry";

beforeEach(() => void vi.useFakeTimers());
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const boom = (status?: number) => Object.assign(new Error(`failed ${status}`), status === undefined ? {} : { status });

describe("retry", () => {
  it("returns the result of the first attempt without waiting", async () => {
    const fn = vi.fn().mockResolvedValue("ok");
    await expect(retry(fn)).resolves.toBe("ok");
    expect(fn).toHaveBeenCalledTimes(1);
  });

  it("tries again after a failure and returns the first success", async () => {
    const fn = vi.fn().mockRejectedValueOnce(boom()).mockRejectedValueOnce(boom()).mockResolvedValue("third time");
    const p = retry(fn, { baseMs: 10 });
    await vi.runAllTimersAsync();
    await expect(p).resolves.toBe("third time");
    expect(fn).toHaveBeenCalledTimes(3);
  });

  it("tells the function which attempt it is on", async () => {
    const seen: number[] = [];
    const p = retry(async (n) => (seen.push(n), Promise.reject(boom())), { tries: 3, baseMs: 1 }).catch(() => {});
    await vi.runAllTimersAsync();
    await p;
    expect(seen).toEqual([1, 2, 3]);
  });

  it("gives up after `tries` attempts and throws the LAST error", async () => {
    const errors = [boom(1), boom(2), boom(3)];
    const fn = vi.fn(async () => Promise.reject(errors.shift()));
    const p = retry(fn, { tries: 3, baseMs: 5 }).catch((e) => e);
    await vi.runAllTimersAsync();
    expect(((await p) as { status: number }).status).toBe(3);
    expect(fn).toHaveBeenCalledTimes(3);
  });

  it("never runs fewer than once, even with a nonsense tries value", async () => {
    const fn = vi.fn().mockResolvedValue(1);
    await retry(fn, { tries: 0 });
    await retry(fn, { tries: -4 });
    expect(fn).toHaveBeenCalledTimes(2);
  });

  it("stops straight away when shouldRetry says the failure is permanent", async () => {
    const fn = vi.fn().mockRejectedValue(boom(400));
    await expect(retry(fn, { shouldRetry: (e) => (e as { status: number }).status !== 400 })).rejects.toThrow("failed 400");
    expect(fn).toHaveBeenCalledTimes(1);
  });

  it("backs off exponentially: each wait is about double the last", async () => {
    vi.spyOn(Math, "random").mockReturnValue(0); // no jitter
    const times: number[] = [];
    const t0 = Date.now();
    const p = retry(async () => (times.push(Date.now() - t0), Promise.reject(boom())), { tries: 4, baseMs: 100 }).catch(() => {});
    await vi.runAllTimersAsync();
    await p;
    expect(times).toEqual([0, 100, 300, 700]); // waits of 100, 200, 400
  });

  it("adds at most 25% jitter and caps a single wait at maxMs", async () => {
    vi.spyOn(Math, "random").mockReturnValue(0.999);
    const times: number[] = [];
    const t0 = Date.now();
    const p = retry(async () => (times.push(Date.now() - t0), Promise.reject(boom())), { tries: 3, baseMs: 1000, maxMs: 1500 }).catch(() => {});
    await vi.runAllTimersAsync();
    await p;
    const waits = [times[1] - times[0], times[2] - times[1]];
    expect(waits[0]).toBeGreaterThanOrEqual(1000);
    expect(waits[0]).toBeLessThanOrEqual(1250);
    expect(waits[1]).toBeLessThanOrEqual(1875); // 1500 (capped) + 25%
  });

  it("doesn't start another attempt that would begin after the deadline", async () => {
    const fn = vi.fn().mockRejectedValue(boom());
    const p = retry(fn, { tries: 5, baseMs: 1000, deadline: Date.now() + 500 }).catch((e) => e);
    await vi.runAllTimersAsync();
    expect(await p).toBeInstanceOf(Error);
    expect(fn).toHaveBeenCalledTimes(1);
  });
});

describe("fetchWithTimeout", () => {
  /** A fetch that never answers on its own, but honours its abort signal like the real one. */
  const hanging = () =>
    vi.fn(
      (_url: unknown, init?: RequestInit) =>
        new Promise<Response>((_res, rej) => {
          const stop = () => rej(new DOMException("aborted", "AbortError"));
          if (init?.signal?.aborted) stop(); // like the real fetch
          else init?.signal?.addEventListener("abort", stop);
        }),
    );

  it("returns the response when the server answers in time", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response("hi")));
    const res = await fetchWithTimeout("/x", {}, 1000);
    expect(await res.text()).toBe("hi");
  });

  it("passes the request options through", async () => {
    const f = vi.fn().mockResolvedValue(new Response("x"));
    vi.stubGlobal("fetch", f);
    await fetchWithTimeout("/x", { method: "POST", headers: { a: "b" } }, 1000);
    expect(f.mock.calls[0][1]).toMatchObject({ method: "POST", headers: { a: "b" } });
  });

  it("gives up with a TimeoutError when the server stalls", async () => {
    vi.stubGlobal("fetch", hanging());
    const p = fetchWithTimeout("/slow", {}, 5000).catch((e) => e);
    await vi.advanceTimersByTimeAsync(5000);
    const err = await p;
    expect(err).toBeInstanceOf(TimeoutError);
    expect(err.message).toMatch(/5 s/);
  });

  it("doesn't time out early", async () => {
    vi.stubGlobal("fetch", hanging());
    let settled = false;
    void fetchWithTimeout("/slow", {}, 5000).catch(() => {}).finally(() => (settled = true));
    await vi.advanceTimersByTimeAsync(4999);
    expect(settled).toBe(false);
  });

  it("lets the caller cancel: that's an AbortError, not a timeout", async () => {
    vi.stubGlobal("fetch", hanging());
    const ctl = new AbortController();
    const p = fetchWithTimeout("/slow", { signal: ctl.signal }, 5000).catch((e) => e);
    ctl.abort();
    const err = await p;
    expect(err).not.toBeInstanceOf(TimeoutError);
    expect(err.name).toBe("AbortError");
  });

  it("starts already cancelled if the caller's signal is already aborted", async () => {
    vi.stubGlobal("fetch", hanging());
    const ctl = new AbortController();
    ctl.abort();
    const err = await fetchWithTimeout("/slow", { signal: ctl.signal }, 5000).catch((e) => e);
    expect(err.name).toBe("AbortError");
  });

  it("passes a network failure through unchanged", async () => {
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new TypeError("Failed to fetch")));
    await expect(fetchWithTimeout("/x", {}, 1000)).rejects.toThrow("Failed to fetch");
  });

  it("leaves no timer behind once the response has arrived", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response("x")));
    await fetchWithTimeout("/x", {}, 1000);
    expect(vi.getTimerCount()).toBe(0);
  });
});

describe("postToApi", () => {
  it("POSTs and returns the response", async () => {
    const f = vi.fn().mockResolvedValue(new Response("{}"));
    vi.stubGlobal("fetch", f);
    await postToApi("/api/x", { body: "b" }, 1000);
    expect(f.mock.calls[0][1]).toMatchObject({ method: "POST", body: "b" });
  });
  it("says it took too long when the server stalls", async () => {
    vi.stubGlobal("fetch", (_u: unknown, init?: RequestInit) => new Promise((_r, rej) => init?.signal?.addEventListener("abort", () => rej(new DOMException("x", "AbortError")))));
    const p = postToApi("/api/x", {}, 2000).catch((e) => e);
    await vi.advanceTimersByTimeAsync(2000);
    expect((await p).message).toBe("That took too long. Try again.");
  });
  it("says to check the connection when the request can't be sent (instead of 'Failed to fetch')", async () => {
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new TypeError("Failed to fetch")));
    await expect(postToApi("/api/x", {}, 1000)).rejects.toThrow(/check your connection/i);
  });
});

describe("isTransient", () => {
  it.each([
    ["busy (503)", boom(503), true],
    ["rate limited (429)", boom(429), true],
    ["server error (500)", boom(500), true],
    ["request timeout (408)", boom(408), true],
    ["a timeout", new TimeoutError("slow"), true],
    ["a cancelled request", new DOMException("x", "AbortError"), true],
    ["a dropped connection", new TypeError("fetch failed"), true],
    ["a bad request (400)", boom(400), false],
    ["not signed in (401)", boom(401), false],
    ["forbidden (403)", boom(403), false],
    ["not found (404)", boom(404), false],
    ["a bug in our own code", new RangeError("oops"), false],
    ["a bad JSON answer", new SyntaxError("Unexpected token"), false],
    ["nothing at all", null, false],
    ["a string", "boom", false],
  ])("%s -> %s", (_n, err, expected) => expect(isTransient(err)).toBe(expected));
});
