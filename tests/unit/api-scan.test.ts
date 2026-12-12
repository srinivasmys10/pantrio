import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { photoBytes } from "../helpers/images";
import { bearer, generateContent, geminiCtor, geminiSays, getUser, giveBack, providerError, resetApiMocks, takeAiQuota } from "../helpers/api-mocks";

vi.mock("@supabase/supabase-js", () => ({ createClient: () => ({ auth: { getUser: (...a: unknown[]) => getUser(...a) } }) }));
vi.mock("@/lib/ai-limits", async (orig) => ({ ...(await orig<typeof import("@/lib/ai-limits")>()), takeAiQuota: (...a: unknown[]) => takeAiQuota(...a) }));

const ENV = { ...process.env };
let POST: (req: Request) => Promise<Response>;
const load = async () => void (POST = (await import("@/app/api/scan/route")).POST);

beforeEach(async () => {
  resetApiMocks();
  process.env.GEMINI_API_KEY = "test-key";
  delete process.env.GEMINI_MODEL;
  delete process.env.RECEIPT_DATE_ORDER;
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date(Date.UTC(2026, 11, 8, 3, 0, 0)));
  vi.resetModules();
  await load();
});
afterEach(() => void (process.env = { ...ENV }));

const image = (size = 1000, type = "image/jpeg") => new Blob([photoBytes(size, type)], { type });
const call = (o: { headers?: Record<string, string>; fields?: Record<string, string | Blob | null>; body?: BodyInit } = {}) => {
  const form = new FormData();
  const fields = { image: image(), ...o.fields };
  for (const [k, v] of Object.entries(fields)) if (v !== null) form.set(k, v as string | Blob);
  return POST(new Request("http://localhost/api/scan", { method: "POST", headers: o.headers ?? bearer(), body: o.body ?? form }));
};
const json = async (r: Response) => r.json();

describe("who can scan", () => {
  it("needs the server to have its AI key", async () => {
    delete process.env.GEMINI_API_KEY;
    const r = await call();
    expect(r.status).toBe(500);
    expect((await json(r)).error).toMatch(/GEMINI_API_KEY/);
  });
  it("asks you to sign in again when there's no token", async () => {
    const r = await call({ headers: {} });
    expect(r.status).toBe(401);
    expect(getUser).not.toHaveBeenCalled();
  });
  it("...or when the token isn't valid", async () => {
    getUser.mockResolvedValue({ data: { user: null } });
    expect((await call()).status).toBe(401);
    getUser.mockResolvedValue({ data: null });
    expect((await call()).status).toBe(401);
  });
  it("checks the exact token that was sent, however 'Bearer' is capitalised", async () => {
    await call({ headers: { authorization: "bearer abc.def" } });
    expect(getUser).toHaveBeenCalledWith("abc.def");
  });
  it("never uses the AI or the allowance for someone who isn't signed in", async () => {
    await call({ headers: {} });
    expect(takeAiQuota).not.toHaveBeenCalled();
    expect(generateContent).not.toHaveBeenCalled();
  });
});

describe("bad requests don't use up today's allowance", () => {
  it.each([
    ["no form at all", { body: "not a form" }, 400],
    ["no image field", { fields: { image: null } }, 400],
    ["the image is just text", { fields: { image: "hello" } }, 400],
  ])("%s -> %i", async (_n, o, status) => {
    const r = await call(o as never);
    expect(r.status).toBe(status);
    expect((await json(r)).error).toMatch(/No image/);
    expect(takeAiQuota).not.toHaveBeenCalled();
  });
  it("refuses an image over 6 MB", async () => {
    const r = await call({ fields: { image: image(6 * 1024 * 1024 + 1) } });
    expect(r.status).toBe(413);
    expect(takeAiQuota).not.toHaveBeenCalled();
    expect(generateContent).not.toHaveBeenCalled();
  });
  it("accepts an image of exactly 6 MB", async () => {
    geminiSays({ items: [] });
    expect((await call({ fields: { image: image(6 * 1024 * 1024) } })).status).toBe(200);
  });
});

describe("the daily allowance", () => {
  it("is taken for this person, for scans, after the request has been checked", async () => {
    geminiSays({ items: [] });
    await call();
    expect(takeAiQuota).toHaveBeenCalledWith("user-1", "scan");
  });
  it("when it's used up, the person is told and the AI isn't called", async () => {
    const limited = new Response(JSON.stringify({ code: "daily_limit" }), { status: 429 });
    takeAiQuota.mockResolvedValue({ ok: false, response: limited });
    const r = await call();
    expect(r.status).toBe(429);
    expect(generateContent).not.toHaveBeenCalled();
  });
  it("is given back when the AI provider was too busy to read anything", async () => {
    for (const status of [429, 500, 503, 504]) {
      giveBack.mockClear();
      generateContent.mockRejectedValue(providerError(status));
      const r = await call();
      expect(r.status, `provider ${status}`).toBe(503);
      expect(giveBack).toHaveBeenCalledTimes(1);
      expect((await json(r)).error).toMatch(/busy/i);
    }
  });
  it("is kept when the AI answered but the photo couldn't be read", async () => {
    generateContent.mockRejectedValue(providerError(400));
    const r = await call();
    expect(r.status).toBe(502);
    expect(giveBack).not.toHaveBeenCalled();
    expect((await json(r)).error).toMatch(/flatter, well-lit/);
  });
  it("is kept when the answer isn't valid JSON", async () => {
    geminiSays("this is not json");
    expect((await call()).status).toBe(502);
    expect(giveBack).not.toHaveBeenCalled();
  });
});

describe("what's sent to the AI", () => {
  beforeEach(() => geminiSays({ items: [] }));
  it("is the photo as base64 with its own type, and the instructions", async () => {
    await call({ fields: { image: image(3, "image/png") } });
    const req = generateContent.mock.calls[0][0];
    const [photo, prompt] = req.contents[0].parts;
    expect(photo.inlineData).toEqual({ mimeType: "image/png", data: Buffer.from(photoBytes(3, "image/png")).toString("base64") });
    expect(prompt.text).toMatch(/grocery receipts/);
    expect(req.config).toMatchObject({ responseMimeType: "application/json", temperature: 0.1 });
  });
  it("passes on the type the browser sent", async () => {
    await call({ fields: { image: image(3, "image/webp") } });
    expect(generateContent.mock.calls[0][0].contents[0].parts[0].inlineData.mimeType).toBe("image/webp");
  });
  it("uses the configured API key and model", async () => {
    process.env.GEMINI_MODEL = "gemini-9-pro";
    vi.resetModules();
    await load();
    await call();
    expect(geminiCtor).toHaveBeenCalledWith({ apiKey: "test-key" });
    expect(generateContent.mock.calls[0][0].model).toBe("gemini-9-pro");
    expect(generateContent.mock.calls[0][0].config).not.toHaveProperty("thinkingConfig");
  });
  it("turns off thinking for the default fast model, to be quicker", async () => {
    await call();
    expect(generateContent.mock.calls[0][0].model).toBe("gemini-2.5-flash");
    expect(generateContent.mock.calls[0][0].config.thinkingConfig).toEqual({ thinkingBudget: 0 });
  });
});

describe("reading the answer safely", () => {
  const scan = async (answer: unknown, fields: Record<string, string> = {}) => {
    geminiSays(answer);
    const r = await call({ fields });
    return { status: r.status, body: await json(r) };
  };

  it("turns a good answer into the app's format", async () => {
    const { status, body } = await scan({
      store: "  Woolworths  ", date_text: "05/12/26", total: 24.5,
      items: [{ raw_text: "FULL CRM MILK 2L", name: "Full Cream Milk", quantity: 2, unit: "2 L", price: 6.4, category: "Dairy & Eggs", location: "fridge" }],
    });
    expect(status).toBe(200);
    expect(body).toEqual({
      store: "Woolworths", date: "2026-12-05", total: 24.5,
      items: [{ raw_text: "FULL CRM MILK 2L", name: "Full Cream Milk", quantity: 2, unit: "2 L", price: 6.4, category: "Dairy & Eggs", location: "fridge" }],
    });
  });
  it("copes with an empty or odd answer", async () => {
    for (const answer of ["{}", "null", "[]", '{"items":"nope"}', '{"items":null}']) {
      const { status, body } = await scan(answer);
      expect(status, answer).toBe(200);
      expect(body).toEqual({ store: null, date: null, total: null, items: [] });
    }
  });
  it("drops lines with no name and cuts the list to 150 items", async () => {
    const items = [{ name: "" }, { name: "   " }, { nope: 1 }, null, ...Array.from({ length: 200 }, (_, i) => ({ name: `Item ${i}` }))];
    const { body } = await scan({ items });
    expect(body.items).toHaveLength(150);
    expect(body.items[0].name).toBe("Item 0");
  });
  it("fills in sensible defaults", async () => {
    const { body } = await scan({ items: [{ name: "Mystery" }] });
    expect(body.items[0]).toEqual({ raw_text: "Mystery", name: "Mystery", quantity: 1, unit: null, price: null, category: "Other", location: "pantry" });
  });
  it("clamps quantities: at least 0.01, rounded to 2 places", async () => {
    const { body } = await scan({ items: [{ name: "A", quantity: 0 }, { name: "B", quantity: -5 }, { name: "C", quantity: 0.756 }, { name: "D", quantity: "3" }, { name: "E", quantity: NaN }] });
    expect(body.items.map((i: { quantity: number }) => i.quantity)).toEqual([0.01, 0.01, 0.76, 1, 1]);
  });
  it("only keeps believable prices", async () => {
    const { body } = await scan({ total: "12", items: [{ name: "A", price: -1 }, { name: "B", price: 0 }, { name: "C", price: "3" }, { name: "D", price: 2.5 }] });
    expect(body.items.map((i: { price: number | null }) => i.price)).toEqual([null, 0, null, 2.5]);
    expect(body.total).toBeNull();
  });
  it("only accepts known categories and places", async () => {
    const { body } = await scan({ items: [{ name: "A", category: "Weapons", location: "garage" }, { name: "B", category: "Produce", location: "freezer" }, { name: "C", category: 7, location: null }] });
    expect(body.items.map((i: { category: string; location: string }) => [i.category, i.location])).toEqual([["Other", "pantry"], ["Produce", "freezer"], ["Other", "pantry"]]);
  });
  it("cuts overlong text", async () => {
    const { body } = await scan({ store: "s".repeat(200), items: [{ name: "n".repeat(300), raw_text: "r".repeat(300), unit: "u".repeat(50) }] });
    expect(body.store).toHaveLength(80);
    expect(body.items[0].name).toHaveLength(120);
    expect(body.items[0].raw_text).toHaveLength(120);
    expect(body.items[0].unit).toHaveLength(20);
  });
  it("can't be made to return extra fields", async () => {
    const { body } = await scan({ household_id: "evil", items: [{ name: "A", user_id: "evil", receipt_id: "evil" }] });
    expect(Object.keys(body).sort()).toEqual(["date", "items", "store", "total"]);
    expect(Object.keys(body.items[0]).sort()).toEqual(["category", "location", "name", "price", "quantity", "raw_text", "unit"]);
  });
  it("says there are no items when the photo isn't a receipt", async () => expect((await scan({ items: [] })).body.items).toEqual([]));

  describe("reading the date", () => {
    const dateOf = async (date_text: string, fields: Record<string, string> = {}) => (await scan({ date_text, items: [] }, fields)).body.date;
    it("day-first by default", async () => expect(await dateOf("03/04/26")).toBe("2026-04-03"));
    it("month-first when the phone's language says so", async () => {
      expect(await dateOf("03/04/26", { locale: "en-US" })).toBe("2026-03-04");
      expect(await dateOf("03/04/26", { locale: "en-AU" })).toBe("2026-04-03");
    });
    it("the server setting overrides the phone's language", async () => {
      process.env.RECEIPT_DATE_ORDER = "mdy";
      vi.resetModules();
      await load();
      expect(await dateOf("03/04/26", { locale: "en-AU" })).toBe("2026-03-04");
    });
    it("ignores a setting that isn't DMY or MDY", async () => {
      process.env.RECEIPT_DATE_ORDER = "YMD";
      vi.resetModules();
      await load();
      expect(await dateOf("03/04/26", { locale: "en-US" })).toBe("2026-03-04");
    });
    it("uses the phone's date as 'today' (the server runs in UTC) to rule out future dates", async () => {
      expect(await dateOf("20/12/26", { today: "2026-12-25" })).toBe("2026-12-20");
      expect(await dateOf("20/12/26", { today: "2026-12-08" })).toBeNull(); // in the future
    });
    it("falls back to the server's date when the phone's isn't a date", async () => {
      expect(await dateOf("08/12/26", { today: "yesterday" })).toBe("2026-12-08");
      expect(await dateOf("09/12/26", { today: "2026-12-8" })).toBe("2026-12-09");
    });
    it("is null when there's no date, or it can't be trusted", async () => {
      expect(await dateOf("")).toBeNull();
      expect(await dateOf("no date")).toBeNull();
      expect(await dateOf("05/12/2019")).toBeNull();
    });
  });
});

describe("only photos are accepted (and a refusal doesn't use the allowance)", () => {
  it.each([["image/jpeg"], ["image/png"], ["image/webp"], ["image/heic"], ["image/heif"]])("accepts %s", async (type) => {
    geminiSays({ items: [] });
    expect((await call({ fields: { image: image(100, type) } })).status).toBe(200);
  });
  it.each([["text/plain"], ["application/pdf"], ["application/octet-stream"], ["image/gif"], ["image/svg+xml"], ["video/mp4"]])("refuses %s", async (type) => {
    const r = await call({ fields: { image: image(100, type) } });
    expect(r.status).toBe(415);
    expect((await json(r)).error).toMatch(/isn't a photo/);
    expect(takeAiQuota).not.toHaveBeenCalled();
    expect(generateContent).not.toHaveBeenCalled();
  });
  it("refuses a file with no type at all (it arrives as application/octet-stream)", async () => {
    expect((await call({ fields: { image: new Blob([new Uint8Array(100)]) } })).status).toBe(415);
    expect(takeAiQuota).not.toHaveBeenCalled();
  });
  it("checks the size first, so an oversized file of the wrong type says 'too large'", async () => {
    expect((await call({ fields: { image: image(6 * 1024 * 1024 + 1, "text/plain") } })).status).toBe(413);
  });
});

describe("when things go wrong along the way", () => {
  beforeEach(() => vi.spyOn(console, "error").mockImplementation(() => {}));
  afterEach(() => void vi.restoreAllMocks());

  it("a busy AI that recovers on the second try still gives the person their receipt, and costs one allowance", async () => {
    generateContent.mockRejectedValueOnce(providerError(503));
    geminiSays({ items: [{ name: "Milk", raw_text: "MILK", quantity: 1, category: "Dairy & Eggs", location: "fridge" }] });
    const r = await call();
    expect(r.status).toBe(200);
    expect((await json(r)).items[0].name).toBe("Milk");
    expect(generateContent).toHaveBeenCalledTimes(2);
    expect(takeAiQuota).toHaveBeenCalledTimes(1);
    expect(giveBack).not.toHaveBeenCalled();
  });
  it("a rate-limited AI is retried too", async () => {
    generateContent.mockRejectedValueOnce(providerError(429));
    geminiSays({ items: [] });
    expect((await call()).status).toBe(200);
    expect(generateContent).toHaveBeenCalledTimes(2);
  });
  it("an AI that stays busy: gives up after three tries, says 503 so the app queues the photo, and refunds the allowance once", async () => {
    generateContent.mockRejectedValue(providerError(503));
    const r = await call();
    expect(r.status).toBe(503);
    expect(generateContent).toHaveBeenCalledTimes(3);
    expect(giveBack).toHaveBeenCalledTimes(1);
  });
  it("a dropped connection to the AI is treated as 'busy' (503 + refund), not as an unreadable receipt", async () => {
    generateContent.mockRejectedValue(new TypeError("fetch failed"));
    const r = await call();
    expect(r.status).toBe(503);
    expect(giveBack).toHaveBeenCalledTimes(1);
  });
  it("an AI that rejects the request (400) isn't retried", async () => {
    generateContent.mockRejectedValue(providerError(400));
    expect((await call()).status).toBe(502);
    expect(generateContent).toHaveBeenCalledTimes(1);
  });
  it("answers 503 (not 'sign in again') when the sign-in check can't reach Supabase; nothing is spent", async () => {
    getUser.mockRejectedValue(new TypeError("fetch failed"));
    const r = await call();
    expect(r.status).toBe(503);
    expect(takeAiQuota).not.toHaveBeenCalled();
    expect(generateContent).not.toHaveBeenCalled();
  });
  it("answers 503 when the daily allowance can't be checked", async () => {
    takeAiQuota.mockResolvedValue({ ok: false, response: Response.json({ error: "Couldn't check your daily limit. Try again shortly." }, { status: 503 }) });
    expect((await call()).status).toBe(503);
    expect(generateContent).not.toHaveBeenCalled();
  });
  it("an unexpected crash comes back as JSON the app can read, not an empty 500", async () => {
    takeAiQuota.mockRejectedValue(new Error("kaboom"));
    const r = await call();
    expect(r.status).toBe(500);
    expect((await json(r)).error).toMatch(/Try again/);
  });
});

describe("the file really has to be a photo", () => {
  const fake = (bytes: Uint8Array<ArrayBuffer> | string, type = "image/jpeg") => new Blob([bytes], { type });
  it.each([
    ["text claiming to be a JPEG", "just some text"],
    ["a web page claiming to be a JPEG", "<html><script>alert(1)</script></html>"],
    ["a PDF claiming to be a JPEG", "%PDF-1.7 0123456789"],
  ])("refuses %s (415), before using the allowance or the AI", async (_n, content) => {
    const r = await call({ fields: { image: fake(content) } });
    expect(r.status).toBe(415);
    expect(takeAiQuota).not.toHaveBeenCalled();
    expect(generateContent).not.toHaveBeenCalled();
  });
  it("tells the AI what the file really is, not what the browser claimed", async () => {
    geminiSays({ items: [] });
    await call({ fields: { image: fake(photoBytes(50, "image/png"), "image/jpeg") } });
    expect(generateContent.mock.calls[0][0].contents[0].parts[0].inlineData.mimeType).toBe("image/png");
  });
});
