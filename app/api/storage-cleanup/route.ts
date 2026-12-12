import { timingSafeEqual } from "node:crypto";
import { NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { retry } from "@/lib/retry";
import { AuthUnavailable, guarded, userFromToken } from "@/lib/server-auth";

export const runtime = "nodejs"; // node:crypto
export const maxDuration = 30;
const BATCH = 500; // the Storage API removes up to 1000 files per call

/**
 * Deletes receipt photos whose receipt is gone. The database queues them in `storage_trash`
 * (see schema.sql); files themselves can only be removed through the Storage API.
 *
 * Called by Vercel Cron once a day (GET, with CRON_SECRET) and by the app after someone joins
 * a household (POST, with their sign-in token). Safe to call any time: it only removes files
 * that are already marked for deletion.
 */
/** The details go to the server log; the caller (any signed-in person) only gets a plain message. */
function fail(message: string, cause: { message: string }, removed: number, status: number) {
  console.error(`storage-cleanup: ${message}:`, cause.message);
  return NextResponse.json({ error: message, removed }, { status });
}

type Failure = { message: string };
/** Runs a Supabase call, trying a second time if it fails. Every call here is safe to repeat. Returns the last answer. */
async function twice<T extends { error: Failure | null }>(call: () => PromiseLike<T>): Promise<T | { data: null; error: Failure }> {
  let last: T | { data: null; error: Failure } = { data: null, error: { message: "no answer" } };
  await retry(
    async () => {
      try {
        last = await call();
      } catch (err) {
        last = { data: null, error: { message: err instanceof Error ? err.message : String(err) } };
      }
      if (last.error) throw last.error;
    },
    { tries: 2, baseMs: 300 },
  ).catch(() => {});
  return last;
}

async function handle(req: Request) {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !serviceKey) {
    return NextResponse.json({ error: "Server is missing SUPABASE_SERVICE_ROLE_KEY" }, { status: 500 });
  }

  const token = req.headers.get("authorization")?.replace(/^Bearer\s+/i, "");
  if (!token) return NextResponse.json({ error: "Please sign in again" }, { status: 401 });

  const admin = createClient(url, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });
  const cronSecret = process.env.CRON_SECRET;
  if (!(cronSecret && sameSecret(token, cronSecret))) {
    try {
      if (!(await userFromToken(token, admin))) return NextResponse.json({ error: "Please sign in again" }, { status: 401 });
    } catch (err) {
      if (!(err instanceof AuthUnavailable)) throw err;
      return NextResponse.json({ error: "Couldn't check your sign-in right now. Try again shortly." }, { status: 503 });
    }
  }

  let removed = 0;
  for (let round = 0; round < 10; round++) {
    const { data: rows, error } = await twice(() => admin.from("storage_trash").select("path").order("trashed_at").limit(BATCH));
    if (error) return fail("Couldn't read the clean-up list", error, removed, 500);

    const paths = (rows ?? []).map((r) => r.path as string);
    if (!paths.length) break;

    // Files that are already gone are skipped without an error.
    const { error: removeError } = await twice(() => admin.storage.from("receipts").remove(paths));
    if (removeError) return fail("Couldn't remove the old photos", removeError, removed, 502);

    const { error: clearError } = await twice(() => admin.from("storage_trash").delete().in("path", paths));
    if (clearError) return fail("Couldn't update the clean-up list", clearError, removed, 500);

    removed += paths.length;
    if (paths.length < BATCH) break;
  }

  return NextResponse.json({ removed });
}

/** Compares in constant time, so the secret can't be guessed from how long a wrong answer takes. */
function sameSecret(a: string, b: string) {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

export const GET = guarded(handle); // Vercel Cron
export const POST = guarded(handle); // the app
