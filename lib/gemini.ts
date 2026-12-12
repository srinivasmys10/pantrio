// Server only: the one place the AI provider is called from. Never import this from a client component.
import { TimeoutError, isTransient, retry } from "./retry";

/** The schema vocabulary the Gemini API expects for `responseSchema`. */
export const Type = { OBJECT: "OBJECT", ARRAY: "ARRAY", STRING: "STRING", NUMBER: "NUMBER", INTEGER: "INTEGER", BOOLEAN: "BOOLEAN" } as const;
export type Schema = {
  type: (typeof Type)[keyof typeof Type];
  nullable?: boolean;
  description?: string;
  enum?: string[];
  properties?: Record<string, Schema>;
  items?: Schema;
  required?: string[];
};

export type GenerateRequest = {
  model: string;
  /** What to send: `[{ role: "user", parts: [{ text } | { inlineData: { mimeType, data } }] }]`. */
  contents: unknown[];
  config?: { responseSchema?: Schema; temperature?: number };
};

export type GenerateOptions = {
  apiKey: string;
  /** Everything (all attempts) must finish within this many ms. Keep it under the route's `maxDuration`. */
  budgetMs: number;
  /** Longest a single attempt may take. Default: the whole budget. */
  attemptMs?: number;
};

const ENDPOINT = "https://generativelanguage.googleapis.com/v1beta/models";
/** A retry is only worth starting if this much of the budget is left. */
const MIN_USEFUL_MS = 3_000;

/** Fast tests: `GEMINI_RETRY_BASE_MS=0`. In production the default backoff applies. */
const backoffMs = () => {
  const n = Number(process.env.GEMINI_RETRY_BASE_MS);
  return process.env.GEMINI_RETRY_BASE_MS !== undefined && Number.isFinite(n) && n >= 0 ? n : 400;
};

/**
 * Asks the model for JSON and returns it parsed. Each attempt has a timeout (covering the whole answer, not just
 * its start), and busy / rate-limited / dropped-connection failures are retried with backoff while there is time left.
 * Throws the last error; timeouts and connection drops get status 504 so callers treat them like "provider busy".
 */
export async function generateJson(req: GenerateRequest, opts: GenerateOptions): Promise<unknown> {
  const deadline = Date.now() + opts.budgetMs;
  const body = JSON.stringify({
    contents: req.contents,
    generationConfig: {
      responseMimeType: "application/json",
      ...req.config,
      // Receipts and recipes don't need deep reasoning; turning thinking off makes 2.5 Flash much faster.
      ...(req.model.includes("2.5-flash") ? { thinkingConfig: { thinkingBudget: 0 } } : {}),
    },
  });

  const text = await retry(
    async () => {
      const ctrl = new AbortController();
      const ms = Math.max(1_000, Math.min(opts.attemptMs ?? opts.budgetMs, deadline - Date.now()));
      const timer = setTimeout(() => ctrl.abort(), ms);
      try {
        const res = await fetch(`${ENDPOINT}/${encodeURIComponent(req.model)}:generateContent`, {
          method: "POST",
          headers: { "content-type": "application/json", "x-goog-api-key": opts.apiKey },
          body,
          signal: ctrl.signal,
        });
        if (!res.ok) throw Object.assign(new Error(`Gemini answered ${res.status}`), { status: res.status });
        const json = (await res.json()) as { candidates?: { content?: { parts?: { text?: string }[] } }[] };
        return (json.candidates?.[0]?.content?.parts ?? []).map((p) => p.text ?? "").join("") || "{}";
      } catch (err) {
        if (ctrl.signal.aborted) throw Object.assign(new TimeoutError(`The AI didn't answer within ${Math.round(ms / 1000)} s`), { status: 504 });
        throw isTransient(err) && typeof (err as { status?: unknown }).status !== "number" ? Object.assign(err as Error, { status: 504 }) : err;
      } finally {
        clearTimeout(timer);
      }
    },
    { tries: 3, baseMs: backoffMs(), deadline: deadline - MIN_USEFUL_MS, shouldRetry: isTransient },
  );
  return JSON.parse(text);
}
