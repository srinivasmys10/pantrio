// Server only: imported by the API routes. Never import this from a client component.
import { createHmac, timingSafeEqual } from "node:crypto";
import { NextResponse } from "next/server";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";

export type TokenUser = { id: string };
type AuthError = { status?: number; name?: string } | null;
type AuthClient = {
  auth: { getUser(token: string): PromiseLike<{ data: { user: { id: string } | null } | null; error?: AuthError }> };
};

/** Supabase Auth couldn't be reached or is having trouble. Says nothing about whether the token is good. */
export class AuthUnavailable extends Error {
  override name = "AuthUnavailable";
}

const b64url = (s: string) => Buffer.from(s.replace(/-/g, "+").replace(/_/g, "/"), "base64");

/**
 * Checks a sign-in token WITHOUT a network call, when the server knows the project's JWT secret
 * (SUPABASE_JWT_SECRET, Supabase -> Project settings -> JWT). Returns the user, `null` for a bad or
 * expired token, or `undefined` when it can't decide here (no secret set, or a token signed with a
 * key type this doesn't handle) and the caller should ask Supabase instead.
 */
export function verifyLocally(token: string, secret = process.env.SUPABASE_JWT_SECRET?.trim(), now = Date.now()): TokenUser | null | undefined {
  if (!secret) return undefined;
  const parts = token.split(".");
  if (parts.length !== 3) return null;
  const [h, p, sig] = parts;
  let header: { alg?: unknown };
  let claims: { sub?: unknown; exp?: unknown; role?: unknown; aud?: unknown };
  try {
    header = JSON.parse(b64url(h).toString("utf8"));
    claims = JSON.parse(b64url(p).toString("utf8"));
  } catch {
    return null;
  }
  if (header.alg !== "HS256") return undefined; // e.g. a project using asymmetric signing keys: let Supabase check it
  const expected = createHmac("sha256", secret).update(`${h}.${p}`).digest();
  const given = b64url(sig);
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) return null;
  if (typeof claims.exp !== "number" || claims.exp * 1000 <= now) return null;
  const aud = Array.isArray(claims.aud) ? claims.aud : [claims.aud];
  if (claims.role !== "authenticated" || !aud.includes("authenticated")) return null;
  if (typeof claims.sub !== "string" || !claims.sub) return null;
  return { id: claims.sub };
}

/**
 * The signed-in user behind a token. Checked locally when possible (saves a round trip to Supabase
 * Auth on every AI request), otherwise asked of Supabase as before.
 *
 * Trade-off of the local check: a token stays valid until it expires (an hour by default) even if
 * that person signed out elsewhere. Every database read the routes do still goes through Supabase,
 * which checks the token itself.
 */
export async function userFromToken(token: string, sb: AuthClient): Promise<TokenUser | null> {
  const local = verifyLocally(token);
  if (local !== undefined) return local;
  let res;
  try {
    res = await sb.auth.getUser(token);
  } catch (err) {
    throw new AuthUnavailable(err instanceof Error ? err.message : "Supabase Auth unreachable");
  }
  if (res.data?.user) return { id: res.data.user.id };
  // A dropped connection or a Supabase 5xx is not "bad token": don't sign people out for it.
  const e = res.error;
  if (e && (e.status === undefined || e.status === 0 || e.status >= 500 || /Retryable/.test(e.name ?? ""))) {
    throw new AuthUnavailable(e.name ?? "Supabase Auth error");
  }
  return null;
}

const bearerToken = (req: Request) => req.headers.get("authorization")?.replace(/^Bearer\s+/i, "") || null;

export type SignedIn =
  | { error: NextResponse; sb?: undefined; user?: undefined }
  | { error?: undefined; sb: SupabaseClient; user: TokenUser };

/** Signed-in users only. Returns a database client that acts as them (Row Level Security applies). */
export async function signedIn(req: Request): Promise<SignedIn> {
  const token = bearerToken(req);
  if (!token) return { error: NextResponse.json({ error: "Please sign in again" }, { status: 401 }) };
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const anon = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!url || !anon) return { error: NextResponse.json({ error: "Server is missing its Supabase settings" }, { status: 500 }) };

  const sb: SupabaseClient = createClient(url, anon, {
    auth: { persistSession: false, autoRefreshToken: false },
    global: { headers: { Authorization: `Bearer ${token}` } },
  });
  try {
    const user = await userFromToken(token, sb);
    if (!user) return { error: NextResponse.json({ error: "Please sign in again" }, { status: 401 }) };
    return { sb, user };
  } catch (err) {
    if (!(err instanceof AuthUnavailable)) throw err;
    console.error("sign-in check unavailable:", err.message);
    return { error: NextResponse.json({ error: "Couldn't check your sign-in right now. Try again shortly." }, { status: 503, headers: { "Retry-After": "5" } }) };
  }
}

/** Wraps a route so an unexpected crash is logged and answered with JSON (the app can read that) instead of an empty 500. */
export function guarded(handler: (req: Request) => Promise<Response>) {
  return async (req: Request): Promise<Response> => {
    try {
      return await handler(req);
    } catch (err) {
      console.error(`${new URL(req.url).pathname} crashed:`, err);
      return NextResponse.json({ error: "Something went wrong on our side. Try again." }, { status: 500 });
    }
  };
}
