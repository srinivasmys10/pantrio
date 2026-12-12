// Server only: imported by the API routes. Never import this from a client component.
import { NextResponse } from "next/server";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { retry } from "./retry";

export type AiKind = "scan" | "recipes" | "command" | "dictate" | "card";

/** Per person, per day. Override with the env vars below; 0 turns a feature off. */
const DEFAULTS: Record<AiKind, number> = { scan: 30, recipes: 15, command: 100, dictate: 20, card: 30 };
const ENV: Record<AiKind, string> = {
  scan: "AI_DAILY_SCANS",
  recipes: "AI_DAILY_RECIPES",
  command: "AI_DAILY_COMMANDS",
  dictate: "AI_DAILY_DICTATIONS",
  card: "AI_DAILY_CARDS",
};
const LABEL: Record<AiKind, string> = {
  scan: "receipt scans",
  recipes: "recipe requests",
  command: "smart commands",
  dictate: "recipes added by voice or photo", // dictation and photos share one allowance
  card: "engineer's cards",
};

function readInt(name: string): number | null {
  const raw = process.env[name]?.trim();
  if (!raw) return null;
  const n = Number(raw);
  return Number.isFinite(n) && n >= 0 ? Math.floor(n) : null;
}

/**
 * One cap for everyone together, so open sign-up can't run up your AI bill. Default 2,000 calls a day.
 * Set AI_DAILY_LIMIT_ALL_USERS to a number to change it, or to "off" to remove it.
 */
export const DEFAULT_GLOBAL_LIMIT = 2000;
function globalLimit(): number | null {
  const raw = process.env.AI_DAILY_LIMIT_ALL_USERS?.trim().toLowerCase();
  if (raw === "off" || raw === "none" || raw === "unlimited") return null;
  return readInt("AI_DAILY_LIMIT_ALL_USERS") ?? DEFAULT_GLOBAL_LIMIT;
}

/** The day resets at midnight here. Defaults to Sydney, like the app's other defaults (AUD, day-first dates). */
function limitTimeZone() {
  const tz = process.env.AI_LIMIT_TIMEZONE?.trim() || "Australia/Sydney";
  try {
    new Intl.DateTimeFormat("en", { timeZone: tz });
    return tz;
  } catch {
    return "UTC";
  }
}

let admin: SupabaseClient | null = null;
function adminClient() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) return null;
  admin ??= createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
  return admin;
}

type TakeResult = { ok: boolean; reason?: "user" | "global"; used: number; limit: number; resets_at: string };

export type Quota = { ok: true; giveBack: () => Promise<void> } | { ok: false; response: NextResponse };

/**
 * Takes one AI call from this person's daily allowance. Call it after validating the request
 * and right before calling the AI. If the AI provider turns out to be busy, call giveBack().
 */
export async function takeAiQuota(userId: string, kind: AiKind): Promise<Quota> {
  const sb = adminClient();
  if (!sb) {
    return { ok: false, response: NextResponse.json({ error: "Server is missing SUPABASE_SERVICE_ROLE_KEY" }, { status: 500 }) };
  }
  const tz = limitTimeZone();
  // Not retried: taking an allowance isn't safe to repeat if the first call got through but its answer was lost.
  const { data, error } = await Promise.resolve(
    sb.rpc("ai_quota_take", {
      p_user: userId,
      p_kind: kind,
      p_limit: readInt(ENV[kind]) ?? DEFAULTS[kind],
      p_global_limit: globalLimit(),
      p_tz: tz,
    }),
  ).catch((err: unknown) => ({ data: null, error: err }));
  if (error || !data) {
    console.error("ai quota check failed", error);
    return { ok: false, response: NextResponse.json({ error: "Couldn't check your daily limit. Try again shortly." }, { status: 503 }) };
  }

  const r = data as TakeResult;
  if (!r.ok) {
    const retryAfter = Math.max(60, Math.ceil((Date.parse(r.resets_at) - Date.now()) / 1000) || 3600);
    const error =
      r.reason === "global"
        ? "Pantrio's AI helper has reached its limit for today. Try again tomorrow."
        : r.limit === 0
          ? `${LABEL[kind][0].toUpperCase()}${LABEL[kind].slice(1)} are turned off.`
          : `You've used today's ${r.limit} ${LABEL[kind]}. More tomorrow.`;
    return {
      ok: false,
      response: NextResponse.json(
        { error, code: "daily_limit", resets_at: r.resets_at },
        { status: 429, headers: { "Retry-After": String(retryAfter) } },
      ),
    };
  }

  return {
    ok: true,
    // Best effort, but tried twice: a blip here would otherwise cost the person an allowance for nothing.
    giveBack: async () => {
      try {
        await retry(
          async () => {
            const { error } = await sb.rpc("ai_quota_give_back", { p_user: userId, p_kind: kind, p_tz: tz });
            if (error) throw error;
          },
          { tries: 2, baseMs: 200 },
        );
      } catch (err) {
        console.error("ai quota give-back failed", err);
      }
    },
  };
}

/** The AI provider was overloaded or rate-limited, so the call did nothing and shouldn't count. */
export const providerBusy = (err: unknown) => {
  const status = (err as { status?: number } | null)?.status;
  return status === 429 || status === 500 || status === 503 || status === 504;
};
