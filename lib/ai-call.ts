// Server only. One AI call for a signed-in person, the same way in every route:
// take their daily allowance, ask the AI, and if it was only busy, give the allowance back.
import { NextResponse } from "next/server";
import { providerBusy, takeAiQuota, type AiKind } from "./ai-limits";
import { generateJson, type GenerateOptions, type GenerateRequest } from "./gemini";

export type AskAi = {
  userId: string;
  kind: AiKind;
  /** Names the call in the server log. */
  label: string;
  request: GenerateRequest;
  apiKey: string;
  timing: Pick<GenerateOptions, "budgetMs" | "attemptMs">;
  /** What the person is told when the AI was too busy / when it failed for another reason. */
  messages: { busy: string; failed: string };
  /** Status for the busy answer. Default 503. */
  busyStatus?: number;
};

/** Returns the AI's parsed JSON, or a ready error `response` (daily limit, busy, or failed). Call it after validating the request. */
export async function askAi(a: AskAi): Promise<{ data: unknown; response?: undefined } | { response: NextResponse; data?: undefined }> {
  const quota = await takeAiQuota(a.userId, a.kind);
  if (!quota.ok) return { response: quota.response };
  try {
    return { data: await generateJson(a.request, { apiKey: a.apiKey, ...a.timing }) };
  } catch (err) {
    console.error(`${a.label} failed`, err);
    const busy = providerBusy(err);
    if (busy) await quota.giveBack(); // nothing was produced, so it doesn't count
    return busy
      ? { response: NextResponse.json({ error: a.messages.busy }, { status: a.busyStatus ?? 503 }) }
      : { response: NextResponse.json({ error: a.messages.failed }, { status: 502 }) };
  }
}
