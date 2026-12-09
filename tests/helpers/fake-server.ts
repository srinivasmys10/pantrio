import { vi } from "vitest";

export type Call = { method: string; url: string; path: string; query: string; body: any };
export type Reply = { status?: number; json?: unknown } | Error;

/**
 * Replaces fetch so the real supabase-js client talks to a scripted server.
 * `handler` decides each reply (default: success). Every request is recorded in `calls`.
 */
export function installFakeServer(handler: (c: Call) => Reply | void = () => undefined) {
  const calls: Call[] = [];
  const realFetch = globalThis.fetch;
  const fetchStub = vi.fn(async (input: unknown, init: { method?: string; body?: string } = {}) => {
    const u = new URL(String(typeof input === "object" && input && "url" in (input as object) ? (input as { url: string }).url : input));
    let body: unknown;
    try {
      body = init.body ? JSON.parse(init.body) : undefined;
    } catch {
      body = init.body;
    }
    const call: Call = { method: init.method ?? "GET", url: u.toString(), path: u.pathname, query: u.search, body };
    calls.push(call);
    const r = handler(call);
    if (r instanceof Error) throw r;
    const status = r?.status ?? (call.method === "POST" ? 201 : call.method === "DELETE" ? 204 : 200);
    const hasBody = r?.json !== undefined && status !== 204;
    return new Response(hasBody ? JSON.stringify(r!.json) : null, { status, headers: { "content-type": "application/json" } });
  });
  vi.stubGlobal("fetch", fetchStub);
  return {
    calls,
    /** Requests to a table or rpc, e.g. to("items") or to("rpc/apply_quantity_delta"). */
    to: (name: string) => calls.filter((c) => c.path.endsWith(`/rest/v1/${name}`)),
    reset: () => (calls.length = 0),
    /** Puts the real fetch back (only this one global, so the browser stand-ins from setup.ts stay). */
    restore: () => void vi.stubGlobal("fetch", realFetch),
  };
}

/** A PostgREST-style error reply. */
export const pgError = (status: number, code: string, message = "error") => ({ status, json: { code, message, details: null, hint: null } });
