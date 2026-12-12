import { vi } from "vitest";

/** Shared fakes for the API route tests: the signed-in check, the daily allowance and the AI provider. */
export const getUser = vi.fn();
export const generateContent = vi.fn();
export const takeAiQuota = vi.fn();
export const giveBack = vi.fn();
export const geminiCtor = vi.fn();

export const allowQuota = () => takeAiQuota.mockResolvedValue({ ok: true, giveBack });
export const signedInAs = (id = "user-1") => getUser.mockResolvedValue({ data: { user: { id } } });
export const geminiSays = (json: unknown) => generateContent.mockResolvedValue({ text: typeof json === "string" ? json : JSON.stringify(json) });

/**
 * Stands in for Gemini's HTTP API. Each call is turned back into the shape the tests read
 * ({ model, contents, config }) and handed to `generateContent`, whose answer or error becomes the HTTP response.
 */
export async function geminiFetch(url: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  const model = decodeURIComponent(new URL(String(url)).pathname.split("/models/")[1].replace(/:generateContent$/, ""));
  const body = JSON.parse(String(init?.body));
  geminiCtor({ apiKey: (init?.headers as Record<string, string>)["x-goog-api-key"] });
  try {
    const res = await generateContent({ model, contents: body.contents, config: { ...body.generationConfig, abortSignal: init?.signal } });
    return Response.json({ candidates: [{ content: { parts: res?.text === undefined ? [] : [{ text: res.text }] } }] });
  } catch (err) {
    const status = (err as { status?: number }).status;
    if (typeof status === "number") return new Response(JSON.stringify({ error: { message: "provider error" } }), { status });
    throw err; // a dropped connection, a bug...
  }
}

export const resetApiMocks = () => {
  vi.stubGlobal("fetch", geminiFetch);
  for (const m of [getUser, generateContent, takeAiQuota, giveBack, geminiCtor]) m.mockReset();
  signedInAs();
  allowQuota();
};

/** The AI provider's error shape (the app only looks at `status`). */
export const providerError = (status: number) => Object.assign(new Error(`provider ${status}`), { status });

export const bearer = (token = "good-token") => ({ authorization: `Bearer ${token}` });
