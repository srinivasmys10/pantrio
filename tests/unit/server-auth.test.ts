import { createHmac } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const createClient = vi.fn((..._a: unknown[]) => ({ auth: { getUser: (...a: unknown[]) => getUser(...a) } }));
const getUser = vi.fn();
vi.mock("@supabase/supabase-js", () => ({ createClient: (...a: unknown[]) => createClient(...a) }));

import { AuthUnavailable, guarded, signedIn, userFromToken, verifyLocally } from "@/lib/server-auth";

const SECRET = "super-secret-jwt-token-with-at-least-32-characters";
const NOW = Date.parse("2026-12-11T10:00:00Z");
const enc = (o: unknown) => Buffer.from(JSON.stringify(o)).toString("base64url");
function jwt(claims: Record<string, unknown>, o: { secret?: string; alg?: string } = {}) {
  const h = enc({ alg: o.alg ?? "HS256", typ: "JWT" });
  const p = enc({ sub: "user-1", role: "authenticated", aud: "authenticated", exp: NOW / 1000 + 3600, ...claims });
  const sig = createHmac("sha256", o.secret ?? SECRET).update(`${h}.${p}`).digest("base64url");
  return `${h}.${p}.${sig}`;
}

describe("verifyLocally (sign-in tokens checked without a network call)", () => {
  it("accepts a valid, unexpired token for a signed-in user", () => expect(verifyLocally(jwt({}), SECRET, NOW)).toEqual({ id: "user-1" }));
  it("also accepts aud as a list", () => expect(verifyLocally(jwt({ aud: ["authenticated", "x"] }), SECRET, NOW)).toEqual({ id: "user-1" }));
  it.each([
    ["signed with another secret", jwt({}, { secret: "someone-elses-secret-someone-elses-secret" })],
    ["expired", jwt({ exp: NOW / 1000 - 1 })],
    ["no expiry", jwt({ exp: undefined })],
    ["the logged-out anon key", jwt({ role: "anon", aud: "authenticated" })],
    ["the wrong audience", jwt({ aud: "something-else" })],
    ["no user", jwt({ sub: "" })],
    ["changed after signing", (() => { const [h, , s] = jwt({}).split("."); return `${h}.${enc({ sub: "admin", role: "authenticated", aud: "authenticated", exp: NOW / 1000 + 3600 })}.${s}`; })()],
    ["not a token", "abc.def"],
    ["garbage", "a.b.c"],
  ])("refuses a token that is %s", (_why, token) => expect(verifyLocally(token, SECRET, NOW)).toBeNull());
  it("leaves it to Supabase when there's no secret, or the token uses another kind of key", () => {
    expect(verifyLocally(jwt({}), undefined, NOW)).toBeUndefined();
    expect(verifyLocally(jwt({}, { alg: "ES256" }), SECRET, NOW)).toBeUndefined();
  });
});

describe("userFromToken", () => {
  const sb = (user: { id: string } | null) => ({ auth: { getUser: vi.fn(async () => ({ data: { user } })) } });
  afterEach(() => void delete process.env.SUPABASE_JWT_SECRET);

  it("without a secret, asks Supabase (as before)", async () => {
    const client = sb({ id: "u9" });
    expect(await userFromToken("t", client)).toEqual({ id: "u9" });
    expect(client.auth.getUser).toHaveBeenCalledWith("t");
    expect(await userFromToken("t", sb(null))).toBeNull();
  });
  it("with a secret, a valid token needs no network call, and a bad one is refused without one", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
    process.env.SUPABASE_JWT_SECRET = SECRET;
    const client = sb({ id: "never" });
    expect(await userFromToken(jwt({}), client)).toEqual({ id: "user-1" });
    expect(await userFromToken(jwt({ exp: NOW / 1000 - 5 }), client)).toBeNull();
    expect(client.auth.getUser).not.toHaveBeenCalled();
  });
});

describe("userFromToken when Supabase Auth is having trouble", () => {
  const sbReturning = (res: unknown) => ({ auth: { getUser: vi.fn(async () => res as never) } });
  it("says 'unavailable' (not 'bad token') if the call throws", async () => {
    const sb = { auth: { getUser: vi.fn(async () => Promise.reject(new TypeError("fetch failed"))) } };
    await expect(userFromToken("t", sb)).rejects.toBeInstanceOf(AuthUnavailable);
  });
  it.each([
    ["a dropped connection (no status)", { name: "AuthRetryableFetchError", status: undefined }],
    ["status 0", { name: "AuthRetryableFetchError", status: 0 }],
    ["Supabase being down (503)", { name: "AuthApiError", status: 503 }],
    ["Supabase erroring (500)", { name: "AuthApiError", status: 500 }],
    ["a retryable error", { name: "AuthRetryableFetchError", status: 400 }],
  ])("says 'unavailable' for %s: a blip must not sign people out", async (_n, error) => {
    await expect(userFromToken("t", sbReturning({ data: { user: null }, error }))).rejects.toBeInstanceOf(AuthUnavailable);
  });
  it.each([
    ["an invalid token (401)", { name: "AuthApiError", status: 401 }],
    ["a forbidden token (403)", { name: "AuthApiError", status: 403 }],
    ["an expired token (400)", { name: "AuthApiError", status: 400 }],
    ["no error detail at all", null],
  ])("still says 'not signed in' (null) for %s", async (_n, error) => {
    expect(await userFromToken("t", sbReturning({ data: { user: null }, error }))).toBeNull();
  });
  it("a good answer wins even if an error field is present", async () => {
    expect(await userFromToken("t", sbReturning({ data: { user: { id: "u1" } }, error: { status: 500 } }))).toEqual({ id: "u1" });
  });
});

describe("signedIn", () => {
  const req = (auth?: string) => new Request("http://x/api", { headers: auth ? { authorization: auth } : {} });
  const ENV = { ...process.env };
  beforeEach(() => {
    getUser.mockReset();
    createClient.mockClear();
    process.env.NEXT_PUBLIC_SUPABASE_URL = "https://x.supabase.co";
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = "anon";
    delete process.env.SUPABASE_JWT_SECRET;
  });
  afterEach(() => void (process.env = { ...ENV }));

  it("asks to sign in again with no token", async () => {
    expect((await signedIn(req())).error?.status).toBe(401);
    expect(getUser).not.toHaveBeenCalled();
  });
  it("asks to sign in again when the token isn't valid", async () => {
    getUser.mockResolvedValueOnce({ data: { user: null } });
    expect((await signedIn(req("Bearer bad"))).error?.status).toBe(401);
  });
  it("gives back a client that acts as the person, using their own token", async () => {
    getUser.mockResolvedValueOnce({ data: { user: { id: "u1" } } });
    const r = await signedIn(req("bearer tok123"));
    expect(r.user?.id).toBe("u1");
    expect(getUser).toHaveBeenLastCalledWith("tok123");
    const opts = createClient.mock.calls.at(-1)![2] as { global: { headers: { Authorization: string } }; auth: { persistSession: boolean } };
    expect(opts.global.headers.Authorization).toBe("Bearer tok123");
    expect(opts.auth.persistSession).toBe(false);
  });
  it("says 503 (try again), not 401 (sign in again), when Supabase Auth is unreachable", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    getUser.mockRejectedValueOnce(new TypeError("fetch failed"));
    const r = await signedIn(req("Bearer tok"));
    expect(r.error?.status).toBe(503);
    expect(r.error?.headers.get("Retry-After")).toBe("5");
    expect(JSON.stringify(await r.error?.json())).not.toMatch(/fetch failed/); // no internals
  });
  it("says 503 when Supabase Auth answers with a server error", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    getUser.mockResolvedValueOnce({ data: { user: null }, error: { name: "AuthApiError", status: 502 } });
    expect((await signedIn(req("Bearer tok"))).error?.status).toBe(503);
  });
  it.each(["NEXT_PUBLIC_SUPABASE_URL", "NEXT_PUBLIC_SUPABASE_ANON_KEY"])("says 500 with a clear message, instead of crashing, when %s is missing", async (name) => {
    delete process.env[name];
    const r = await signedIn(req("Bearer tok"));
    expect(r.error?.status).toBe(500);
    expect((await r.error!.json()).error).toMatch(/Supabase settings/);
    expect(createClient).not.toHaveBeenCalled();
  });
  it("treats ANY failure of the sign-in check as 'try again', never as 'signed out'", async () => {
    getUser.mockRejectedValueOnce(new RangeError("anything at all"));
    vi.spyOn(console, "error").mockImplementation(() => {});
    expect((await signedIn(req("Bearer tok"))).error?.status).toBe(503);
  });
});

describe("guarded", () => {
  const spy = () => vi.spyOn(console, "error").mockImplementation(() => {});
  it("passes a normal response straight through", async () => {
    const res = await guarded(async () => Response.json({ ok: 1 }, { status: 201 }))(new Request("http://x/api/y"));
    expect(res.status).toBe(201);
    expect(await res.json()).toEqual({ ok: 1 });
  });
  it("turns an unexpected crash into a JSON 500 the app can read, and logs it", async () => {
    const log = spy();
    const res = await guarded(async () => {
      throw new Error("secret internal detail");
    })(new Request("http://x/api/y"));
    expect(res.status).toBe(500);
    const body = await res.json();
    expect(body.error).toMatch(/Try again/);
    expect(JSON.stringify(body)).not.toContain("secret internal detail");
    expect(log).toHaveBeenCalledWith(expect.stringContaining("/api/y"), expect.any(Error));
  });
  it("also catches a crash from a rejected promise", async () => {
    spy();
    const res = await guarded(() => Promise.reject("just a string"))(new Request("http://x/api/z"));
    expect(res.status).toBe(500);
  });
});
