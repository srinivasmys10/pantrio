import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { generateContent, geminiCtor as ctor, geminiFetch } from "../helpers/api-mocks";

import { generateJson } from "@/lib/gemini";
import { providerBusy } from "@/lib/ai-limits";

const err = (status?: number) => Object.assign(new Error(`provider ${status}`), status === undefined ? {} : { status });
type Failure = Error & { status?: number };
/** Waits for a promise that must fail, and returns what it failed with. */
const failure = (p: Promise<unknown>) =>
  p.then(
    () => {
      throw new Error("expected a failure");
    },
    (e: unknown) => e as Failure,
  );
const says = (json: unknown) => ({ text: typeof json === "string" ? json : JSON.stringify(json) });
const req = { model: "gemini-2.5-flash", contents: [{ role: "user", parts: [{ text: "hi" }] }], config: { temperature: 0.3 } };
const opts = { apiKey: "key-1", budgetMs: 25_000, attemptMs: 10_000 };

beforeEach(() => {
  vi.stubGlobal("fetch", geminiFetch);
  generateContent.mockReset();
  ctor.mockReset();
  process.env.GEMINI_RETRY_BASE_MS = "0";
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("generateJson: the request", () => {
  it("returns the model's JSON, parsed", async () => {
    generateContent.mockResolvedValue(says({ items: [1] }));
    await expect(generateJson(req, opts)).resolves.toEqual({ items: [1] });
  });
  it("uses the API key it was given", async () => {
    generateContent.mockResolvedValue(says({}));
    await generateJson(req, opts);
    expect(ctor).toHaveBeenCalledWith({ apiKey: "key-1" });
  });
  it("calls Gemini's generateContent endpoint for the requested model, with the key in a header (never in the URL)", async () => {
    const spy = vi.fn(geminiFetch);
    vi.stubGlobal("fetch", spy);
    generateContent.mockResolvedValue(says({}));
    await generateJson({ ...req, model: "gemini-9-pro" }, opts);
    expect(String(spy.mock.calls[0][0])).toBe("https://generativelanguage.googleapis.com/v1beta/models/gemini-9-pro:generateContent");
    expect(String(spy.mock.calls[0][0])).not.toContain("key-1");
    expect((spy.mock.calls[0][1]!.headers as Record<string, string>)["x-goog-api-key"]).toBe("key-1");
  });
  it("joins an answer that comes back in several parts", async () => {
    vi.stubGlobal("fetch", async () => Response.json({ candidates: [{ content: { parts: [{ text: '{"a":' }, { text: "1}" }] } }] }));
    await expect(generateJson(req, opts)).resolves.toEqual({ a: 1 });
  });
  it.each([[{}], [{ candidates: [] }], [{ candidates: [{ content: { parts: [] } }] }], [{ promptFeedback: { blockReason: "SAFETY" } }]])("treats an answer with no text (%j) as an empty object", async (body) => {
    vi.stubGlobal("fetch", async () => Response.json(body));
    await expect(generateJson(req, opts)).resolves.toEqual({});
  });
  it("asks for JSON, keeps the caller's settings and adds a way to cancel", async () => {
    generateContent.mockResolvedValue(says({}));
    await generateJson(req, opts);
    const sent = generateContent.mock.calls[0][0];
    expect(sent.model).toBe("gemini-2.5-flash");
    expect(sent.contents).toEqual(req.contents);
    expect(sent.config).toMatchObject({ responseMimeType: "application/json", temperature: 0.3 });
    expect(sent.config.abortSignal).toBeInstanceOf(AbortSignal);
  });
  it("turns thinking off for 2.5 Flash only", async () => {
    generateContent.mockResolvedValue(says({}));
    await generateJson(req, opts);
    expect(generateContent.mock.calls[0][0].config.thinkingConfig).toEqual({ thinkingBudget: 0 });
    await generateJson({ ...req, model: "gemini-9-pro" }, opts);
    expect(generateContent.mock.calls[1][0].config).not.toHaveProperty("thinkingConfig");
  });
  it("treats an empty answer as an empty object", async () => {
    generateContent.mockResolvedValue({ text: undefined });
    await expect(generateJson(req, opts)).resolves.toEqual({});
  });
});

describe("generateJson: retries", () => {
  it.each([429, 500, 503, 504])("retries a %i and returns the next good answer", async (status) => {
    generateContent.mockRejectedValueOnce(err(status)).mockResolvedValue(says({ ok: true }));
    await expect(generateJson(req, opts)).resolves.toEqual({ ok: true });
    expect(generateContent).toHaveBeenCalledTimes(2);
  });
  it("retries a dropped connection", async () => {
    generateContent.mockRejectedValueOnce(new TypeError("fetch failed")).mockResolvedValue(says({ ok: true }));
    await expect(generateJson(req, opts)).resolves.toEqual({ ok: true });
  });
  it("tries three times in all, then throws the provider's error", async () => {
    generateContent.mockRejectedValue(err(503));
    await expect(generateJson(req, opts)).rejects.toMatchObject({ status: 503 });
    expect(generateContent).toHaveBeenCalledTimes(3);
  });
  it.each([400, 401, 403, 404])("does NOT retry a %i: it would fail the same way again", async (status) => {
    generateContent.mockRejectedValue(err(status));
    await expect(generateJson(req, opts)).rejects.toMatchObject({ status });
    expect(generateContent).toHaveBeenCalledTimes(1);
  });
  it("does NOT retry an answer that isn't JSON (and doesn't call it 'busy')", async () => {
    generateContent.mockResolvedValue(says("not json {"));
    const e = await failure(generateJson(req, opts));
    expect(e).toBeInstanceOf(SyntaxError);
    expect(providerBusy(e)).toBe(false);
    expect(generateContent).toHaveBeenCalledTimes(1);
  });
  it("does not retry a programming error", async () => {
    generateContent.mockRejectedValue(new RangeError("bug"));
    await expect(generateJson(req, opts)).rejects.toThrow("bug");
    expect(generateContent).toHaveBeenCalledTimes(1);
  });
  it("gives a dropped connection a 504 status, so the routes treat it as 'provider busy' and refund the allowance", async () => {
    generateContent.mockRejectedValue(new TypeError("fetch failed"));
    const e = await failure(generateJson(req, opts));
    expect(e.status).toBe(504);
    expect(providerBusy(e)).toBe(true);
  });
});

describe("generateJson: timeouts and the time budget", () => {
  /** An AI call that never answers by itself, but stops when told to. */
  const hang = () =>
    generateContent.mockImplementation(
      (r: { config: { abortSignal: AbortSignal } }) =>
        new Promise((_res, rej) => r.config.abortSignal.addEventListener("abort", () => rej(new DOMException("aborted", "AbortError")))),
    );

  it("gives up on a call that hangs, instead of waiting for the platform to kill the request", async () => {
    vi.useFakeTimers();
    hang();
    const p = failure(generateJson(req, { apiKey: "k", budgetMs: 100_000, attemptMs: 10_000 }));
    await vi.runAllTimersAsync(); // each of the 3 attempts waits its full 10 s, then is cancelled
    const e = await p;
    expect(e.name).toBe("TimeoutError");
    expect(e.status).toBe(504);
    expect(providerBusy(e)).toBe(true);
    expect(generateContent).toHaveBeenCalledTimes(3);
  });

  it("a retry after a timeout can succeed", async () => {
    vi.useFakeTimers();
    generateContent.mockImplementationOnce(
      (r: { config: { abortSignal: AbortSignal } }) => new Promise((_res, rej) => r.config.abortSignal.addEventListener("abort", () => rej(new DOMException("x", "AbortError")))),
    );
    generateContent.mockResolvedValue(says({ ok: 1 }));
    const p = generateJson(req, { apiKey: "k", budgetMs: 30_000, attemptMs: 8_000 });
    await vi.runAllTimersAsync();
    await expect(p).resolves.toEqual({ ok: 1 });
    expect(generateContent).toHaveBeenCalledTimes(2);
  });

  it("never lets one attempt run past what's left of the budget", async () => {
    vi.useFakeTimers();
    hang();
    const t0 = Date.now();
    const p = failure(generateJson(req, { apiKey: "k", budgetMs: 5_000, attemptMs: 60_000 }));
    await vi.advanceTimersByTimeAsync(5_000);
    expect((await p).name).toBe("TimeoutError");
    expect(Date.now() - t0).toBeLessThanOrEqual(5_000);
  });

  it("doesn't start a retry when too little of the budget is left to be useful", async () => {
    generateContent.mockRejectedValue(err(503));
    await expect(generateJson(req, { apiKey: "k", budgetMs: 2_000 })).rejects.toMatchObject({ status: 503 });
    expect(generateContent).toHaveBeenCalledTimes(1);
  });
});
