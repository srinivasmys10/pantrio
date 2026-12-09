import { readFileSync } from "node:fs";
import { join } from "node:path";
import vm from "node:vm";

type Handler = (event: any) => void;

/** A tiny in-memory Cache. Keys are compared by path+query, so "/kitchen" and "http://x/kitchen" are the same entry. */
class FakeCache {
  entries = new Map<string, Response>();
  private key = (r: unknown) => {
    const s = typeof r === "string" ? r : (r as { url: string }).url;
    return /^https?:/.test(s) ? new URL(s).pathname + new URL(s).search : s;
  };
  async match(r: unknown) { return this.entries.get(this.key(r))?.clone(); }
  async put(r: unknown, res: Response) { this.entries.set(this.key(r), res.clone()); }
  async add(r: unknown) {
    const res = await (globalThis.fetch as typeof fetch)(r as string);
    if (!res.ok) throw new TypeError("bad response");
    await this.put(r, res);
  }
  async addAll(rs: unknown[]) { for (const r of rs) await this.add(r); }
  async keys() { return [...this.entries.keys()].map((k) => ({ url: `https://pantrio.test${k}` })); }
  async delete(r: unknown) { return this.entries.delete(this.key(r)); }
}

/**
 * Loads the real public/sw.js into a sandbox with fake caches, fetch and clients, the way a browser would,
 * and lets a test fire install / activate / fetch / message events at it.
 */
export function loadServiceWorker(opts: { hostname?: string; fetch: (req: any, init?: any) => Promise<Response> | Response }) {
  const handlers = new Map<string, Handler>();
  const stores = new Map<string, FakeCache>();
  const posted: unknown[] = [];
  const state = { skipWaiting: 0, claimed: 0 };
  const origin = `https://${opts.hostname ?? "pantrio.test"}`;

  const caches = {
    open: async (n: string) => (stores.get(n) ?? stores.set(n, new FakeCache()).get(n)!),
    keys: async () => [...stores.keys()],
    delete: async (n: string) => stores.delete(n),
  };
  const self = {
    location: { hostname: opts.hostname ?? "pantrio.test", origin },
    addEventListener: (type: string, fn: Handler) => void handlers.set(type, fn),
    skipWaiting: async () => void state.skipWaiting++,
    clients: { claim: async () => void state.claimed++, matchAll: async () => [{ postMessage: (m: unknown) => posted.push(m) }] },
  };
  const hostFetch = async (req: any, init?: any) => opts.fetch(req, init);
  const sandbox: Record<string, unknown> = {
    self, caches, fetch: hostFetch, Response, Request, URL, Promise, Set, Array, Error, TypeError,
    // timers resolved at call time so vi.useFakeTimers() affects the worker too
    setTimeout: (...a: [() => void, number]) => globalThis.setTimeout(...a),
    clearTimeout: (t: any) => globalThis.clearTimeout(t),
    console,
  };
  const previousFetch = globalThis.fetch;
  globalThis.fetch = hostFetch as typeof fetch; // FakeCache.add() uses it
  vm.runInNewContext(readFileSync(join(__dirname, "..", "..", "public", "sw.js"), "utf8"), sandbox, { filename: "sw.js" });

  async function fire(type: string, event: Record<string, unknown>) {
    const waits: Promise<unknown>[] = [];
    let responded: Promise<Response> | undefined;
    const ev = { ...event, waitUntil: (p: Promise<unknown>) => void waits.push(Promise.resolve(p)), respondWith: (p: Promise<Response> | Response) => void (responded = Promise.resolve(p)) };
    handlers.get(type)?.(ev);
    return {
      handled: responded !== undefined,
      response: responded,
      // The worker registers its background work (waitUntil) after its first await, so wait for the
      // response first, then for everything registered, until nothing new appears.
      settle: async () => {
        await responded?.catch(() => {});
        let seen = -1;
        while (seen !== waits.length) {
          seen = waits.length;
          await Promise.allSettled(waits);
        }
        return Promise.allSettled(waits);
      },
    };
  }

  return {
    state, posted, stores,
    /** Creates an (empty) cache as if a previous version of the worker had made it. */
    seedCache: (name: string) => void stores.set(name, new FakeCache()),
    cache: (name: string) => stores.get(name),
    pagesCache: () => [...stores.keys()].find((k) => k.startsWith("pp-pages-")),
    install: () => fire("install", {}).then(async (r) => (await r.settle(), r)),
    activate: () => fire("activate", {}).then(async (r) => (await r.settle(), r)),
    message: (data: unknown) => fire("message", { data }).then(async (r) => (await r.settle(), r)),
    /** Fires a fetch event. `mode: "navigate"` is a page load; `rsc` marks Next.js in-app navigation. */
    request: (path: string, o: { method?: string; mode?: string; rsc?: boolean; origin?: string } = {}) =>
      fire("fetch", {
        request: {
          url: (o.origin ?? origin) + path, method: o.method ?? "GET", mode: o.mode ?? "no-cors",
          headers: { get: (h: string) => (h.toLowerCase() === "rsc" && o.rsc ? "1" : null) },
        },
      }),
    page: (path: string, o: { method?: string } = {}) =>
      fire("fetch", { request: { url: origin + path, method: o.method ?? "GET", mode: "navigate", headers: { get: () => null } } }),
    dispose: () => void (globalThis.fetch = previousFetch),
  };
}

export const html = (body: string, status = 200, extra: ResponseInit = {}) => new Response(`<!doctype html>${body}`, { status, headers: { "content-type": "text/html" }, ...extra });
