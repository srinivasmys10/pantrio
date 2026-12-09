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
export const resetApiMocks = () => {
  for (const m of [getUser, generateContent, takeAiQuota, giveBack, geminiCtor]) m.mockReset();
  signedInAs();
  allowQuota();
};

/** The AI provider's error shape (the app only looks at `status`). */
export const providerError = (status: number) => Object.assign(new Error(`provider ${status}`), { status });

export const bearer = (token = "good-token") => ({ authorization: `Bearer ${token}` });
