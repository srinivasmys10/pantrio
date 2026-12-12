/**
 * Runs before every test file. The app code expects a browser (localStorage, navigator, window), so give
 * it small stand-ins instead of pulling in a whole DOM. Each test file gets a fresh copy of the process.
 */
import { afterEach, beforeEach, expect, vi } from "vitest";

// The database tests (tests/sql) run in plain Node: PGlite behaves differently if it sees a fake `window`.
const browserless = (expect.getState().testPath ?? "").includes("/tests/sql/");

export const store = new Map<string, string>();

const methods: Record<string, unknown> = {
  getItem: (k: string) => store.get(k) ?? null,
  setItem: (k: string, v: string) => void store.set(k, String(v)),
  removeItem: (k: string) => void store.delete(k),
  clear: () => store.clear(),
  key: (i: number) => [...store.keys()][i] ?? null,
};

// Behaves like a real Storage: Object.keys(localStorage) lists what is stored (clearLocal relies on that).
const localStorageStub = new Proxy({} as Record<string, unknown>, {
  get: (_t, p: string) => (p in methods ? methods[p] : p === "length" ? store.size : store.get(p)),
  ownKeys: () => [...store.keys()],
  getOwnPropertyDescriptor: (_t, k) => (store.has(String(k)) ? { enumerable: true, configurable: true, value: store.get(String(k)) } : undefined),
});

const listeners = new Map<string, Set<(e: unknown) => void>>();
const target = {
  addEventListener: (type: string, fn: (e: unknown) => void) => void (listeners.get(type) ?? listeners.set(type, new Set()).get(type)!).add(fn),
  removeEventListener: (type: string, fn: (e: unknown) => void) => void listeners.get(type)?.delete(fn),
};
/** Fires an event on window/document, e.g. emit("online"). */
export const emit = (type: string, event: unknown = {}) => listeners.get(type)?.forEach((fn) => fn(event));

/** Pretend the device went offline / came back (navigator.onLine is read-only in the types). */
export function setOnline(online: boolean) {
  nav.onLine = online;
}

const nav = { onLine: true, locks: undefined as unknown, storage: undefined as unknown, clipboard: undefined as unknown };

if (!browserless) {
vi.stubGlobal("localStorage", localStorageStub);
vi.stubGlobal("navigator", nav);
vi.stubGlobal("window", { ...target, location: { pathname: "/", search: "", hostname: "localhost", origin: "http://localhost" }, BroadcastChannel: globalThis.BroadcastChannel });
vi.stubGlobal("document", { ...target, visibilityState: "visible" });
}

process.env.NEXT_PUBLIC_SUPABASE_URL ??= "https://example.supabase.co";
process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ??= "anon-key";

beforeEach(() => {
  if (browserless) return;
  store.clear();
  nav.onLine = true;
});
afterEach(() => {
  vi.useRealTimers();
});

// Retries back off for real in production; tests shouldn't wait for it.
process.env.GEMINI_RETRY_BASE_MS = "0";
