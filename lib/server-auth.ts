// Server only: imported by the API routes. Never import this from a client component.
import { createHmac, timingSafeEqual } from "node:crypto";

export type TokenUser = { id: string };
type AuthClient = { auth: { getUser(token: string): PromiseLike<{ data: { user: { id: string } | null } | null }> } };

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
  const { data } = await sb.auth.getUser(token);
  return data?.user ? { id: data.user.id } : null;
}
