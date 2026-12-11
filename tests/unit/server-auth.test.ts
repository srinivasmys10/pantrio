import { createHmac } from "node:crypto";
import { afterEach, describe, expect, it, vi } from "vitest";
import { userFromToken, verifyLocally } from "@/lib/server-auth";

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
