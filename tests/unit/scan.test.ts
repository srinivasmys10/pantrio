import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setOnline } from "../setup";

const getSession = vi.fn();
const loadAliases = vi.fn();
vi.mock("@/lib/supabase", () => ({ supabase: { auth: { getSession: (...a: unknown[]) => getSession(...a) }, from: vi.fn(), rpc: vi.fn(), channel: vi.fn() } }));
vi.mock("@/lib/inventory", async (orig) => ({ ...(await orig<typeof import("@/lib/inventory")>()), loadAliases: (...a: unknown[]) => loadAliases(...a) }));

import { ScanError, aliasesToSave, isGeneric, isRenamed, matchKitchen, scanReceipt, splitResult, toReviewRows } from "@/lib/scan";
import type { ScanResult } from "@/lib/types";

const fetchMock = vi.fn();
const photo = new Blob([new Uint8Array(10)], { type: "image/jpeg" });
const result = (o: Partial<ScanResult> = {}): ScanResult => ({
  store: "Coles", date: "2026-12-05", total: 12, items: [{ raw_text: "FULL CRM MILK", name: "Full Cream Milk", quantity: 1, unit: "2 L", price: 3, category: "Dairy & Eggs", location: "fridge" }], ...o,
});
const reply = (body: unknown, status = 200) => fetchMock.mockResolvedValue(new Response(typeof body === "string" ? body : JSON.stringify(body), { status }));
const failure = async (p: Promise<unknown>) => p.then(() => { throw new Error("expected it to fail"); }, (e: ScanError) => e);

beforeEach(() => {
  fetchMock.mockReset();
  getSession.mockReset();
  loadAliases.mockReset();
  getSession.mockResolvedValue({ data: { session: { access_token: "tok" } } });
  vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"] });
  vi.setSystemTime(new Date(2026, 11, 8, 12));
  vi.stubGlobal("fetch", fetchMock);
  reply(result());
});
afterEach(() => {
  vi.stubGlobal("fetch", undefined);
  delete (navigator as { language?: string }).language;
});

describe("ScanError", () => {
  it("carries what kind of problem it was, and when to try again", () => {
    const e = new ScanError("limited", "Daily limit", 12345);
    expect(e).toBeInstanceOf(Error);
    expect(e).toMatchObject({ name: "ScanError", kind: "limited", message: "Daily limit", retryAt: 12345 });
    expect(new ScanError("offline", "x").retryAt).toBeUndefined();
  });
});

describe("scanReceipt: sending", () => {
  it("won't try while offline", async () => {
    setOnline(false);
    const e = await failure(scanReceipt(photo));
    expect(e).toMatchObject({ kind: "offline" });
    expect(fetchMock).not.toHaveBeenCalled();
  });
  it("waits to sign in again when there's no session", async () => {
    getSession.mockResolvedValue({ data: { session: null } });
    expect(await failure(scanReceipt(photo))).toMatchObject({ kind: "temporary", message: "Waiting to sign in again" });
    expect(fetchMock).not.toHaveBeenCalled();
  });
  it("sends the photo with the person's own token, the day it was taken and the phone's language", async () => {
    (navigator as { language?: string }).language = "fr-FR";
    await scanReceipt(photo, { today: "2026-11-30" });
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe("/api/scan");
    expect(init.method).toBe("POST");
    expect(init.headers).toEqual({ Authorization: "Bearer tok" });
    const form = init.body as FormData;
    expect((form.get("image") as File).name).toBe("receipt.jpg");
    expect((form.get("image") as File).size).toBe(10);
    expect(form.get("today")).toBe("2026-11-30");
    expect(form.get("locale")).toBe("fr-FR");
  });
  it("uses today's date and an Australian default language when none are given", async () => {
    await scanReceipt(photo);
    const form = fetchMock.mock.calls[0][1].body as FormData;
    expect(form.get("today")).toBe("2026-12-08");
    expect(form.get("locale")).toBe("en-AU");
  });
  it("gives up after 45 seconds", async () => {
    let signal!: AbortSignal;
    fetchMock.mockImplementation((_u, init) => { signal = init.signal; return new Promise((_r, rej) => init.signal.addEventListener("abort", () => rej(new DOMException("aborted", "AbortError")))); });
    const p = failure(scanReceipt(photo));
    await vi.advanceTimersByTimeAsync(44_900);
    expect(signal.aborted).toBe(false);
    await vi.advanceTimersByTimeAsync(200);
    expect(signal.aborted).toBe(true);
    expect(await p).toMatchObject({ kind: "temporary", message: "The connection dropped" });
  });
  it("doesn't leave the timeout running after a normal answer", async () => {
    let signal!: AbortSignal;
    fetchMock.mockImplementation(async (_u, init) => { signal = init.signal; return new Response(JSON.stringify(result())); });
    await scanReceipt(photo);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(signal.aborted).toBe(false);
  });
  it("a dropped connection while online is temporary; while offline it's just offline", async () => {
    fetchMock.mockRejectedValue(new TypeError("Failed to fetch"));
    expect(await failure(scanReceipt(photo))).toMatchObject({ kind: "temporary", message: "The connection dropped" });
    fetchMock.mockImplementation(async () => { setOnline(false); throw new TypeError("Failed to fetch"); });
    expect(await failure(scanReceipt(photo))).toMatchObject({ kind: "offline" });
  });
});

describe("scanReceipt: understanding the answer", () => {
  it("returns what the server found", async () => expect(await scanReceipt(photo)).toEqual(result()));

  describe("today's allowance used up (429 with a daily_limit code)", () => {
    it("waits until the time the server gave", async () => {
      const resets = new Date(2026, 11, 9, 0, 0).toISOString();
      reply({ code: "daily_limit", error: "You've used today's 30 receipt scans.", resets_at: resets }, 429);
      const e = await failure(scanReceipt(photo));
      expect(e).toMatchObject({ kind: "limited", message: "You've used today's 30 receipt scans.", retryAt: Date.parse(resets) });
    });
    it("waits an hour if the time is missing or unreadable", async () => {
      reply({ code: "daily_limit" }, 429);
      expect(await failure(scanReceipt(photo))).toMatchObject({ kind: "limited", retryAt: Date.now() + 3_600_000, message: "Today's scan limit is reached" });
      reply({ code: "daily_limit", resets_at: "nonsense" }, 429);
      expect((await failure(scanReceipt(photo)) as ScanError).retryAt).toBe(Date.now() + 3_600_000);
    });
  });

  it.each([
    [401, "temporary", /sign in again/], [502, "unreadable", /Couldn't read this receipt/], [500, "temporary", /busy/], [503, "temporary", /busy/], [504, "temporary", /busy/],
    [408, "temporary", /busy/], [429, "temporary", /busy/], [413, "rejected", /can't be scanned/], [400, "rejected", /can't be scanned/], [415, "rejected", /can't be scanned/],
  ] as const)("a %i answer is '%s'", async (status, kind, message) => {
    reply({}, status);
    const e = await failure(scanReceipt(photo));
    expect(e).toMatchObject({ kind });
    expect(e.message).toMatch(message);
  });
  it("uses the server's own words when it gave some", async () => {
    reply({ error: "Image is too large (max 6 MB)" }, 413);
    expect((await failure(scanReceipt(photo))).message).toBe("Image is too large (max 6 MB)");
    reply({ error: "Couldn't read this receipt. Try again with a flatter, well-lit photo." }, 502);
    expect((await failure(scanReceipt(photo))).message).toMatch(/flatter, well-lit/);
  });
  it("an answer that isn't JSON (a hosting error page) is temporary, not a rejection", async () => {
    reply("<html>Bad gateway</html>", 404);
    expect(await failure(scanReceipt(photo))).toMatchObject({ kind: "temporary" });
    reply("<html>oops</html>", 200);
    expect(await failure(scanReceipt(photo))).toMatchObject({ kind: "unreadable" });
  });
  it("no items found means it wasn't readable", async () => {
    for (const body of [result({ items: [] }), { store: "X" }, { items: null }, {}]) {
      reply(body);
      expect(await failure(scanReceipt(photo))).toMatchObject({ kind: "unreadable", message: expect.stringMatching(/No grocery items found/) });
    }
  });
});

describe("toReviewRows (a scan you can edit before saving)", () => {
  const two = result({ items: [
    { raw_text: "FULL CRM MILK", name: "Full Cream Milk", quantity: 1, unit: "2 L", price: 3, category: "Dairy & Eggs", location: "fridge" },
    { raw_text: "BNLS CHKN", name: "Chicken", quantity: 0.5, unit: "kg", price: 8, category: "Meat & Seafood", location: "fridge" },
  ] });

  it("turns every line into a row that's ticked and has a stable key", async () => {
    loadAliases.mockResolvedValue(new Map());
    const rows = await toReviewRows(two);
    expect(rows).toHaveLength(2);
    expect(rows.map((r) => r.key)).toEqual(["0-FULL CRM MILK", "1-BNLS CHKN"]);
    expect(rows.every((r) => r.include)).toBe(true);
    expect(rows[1]).toMatchObject({ name: "Chicken", quantity: 0.5, unit: "kg", price: 8 });
  });
  it("applies names, categories and places you corrected on earlier receipts", async () => {
    loadAliases.mockResolvedValue(new Map([["FULL CRM MILK", { raw_text: "FULL CRM MILK", name: "Milk", category: "Beverages", location: "pantry" }]]));
    const [milk, chicken] = await toReviewRows(two);
    expect(milk).toMatchObject({ name: "Milk", category: "Beverages", location: "pantry" });
    expect(chicken).toMatchObject({ name: "Chicken", category: "Meat & Seafood", location: "fridge" });
  });
  it("keeps the AI's category or place where the saved correction has none", async () => {
    loadAliases.mockResolvedValue(new Map([["BNLS CHKN", { raw_text: "BNLS CHKN", name: "Chicken Breast", category: null, location: null }]]));
    const [, chicken] = await toReviewRows(two);
    expect(chicken).toMatchObject({ name: "Chicken Breast", category: "Meat & Seafood", location: "fridge" });
  });
  it("looks up each line as printed", async () => {
    loadAliases.mockResolvedValue(new Map());
    await toReviewRows(two);
    expect(loadAliases).toHaveBeenCalledWith(["FULL CRM MILK", "BNLS CHKN"]);
  });
  it("works without the saved names when they can't be fetched (offline)", async () => {
    loadAliases.mockRejectedValue(new Error("offline"));
    const rows = await toReviewRows(two);
    expect(rows.map((r) => r.name)).toEqual(["Full Cream Milk", "Chicken"]);
  });
  it("doesn't change the scan it was given", async () => {
    loadAliases.mockResolvedValue(new Map([["FULL CRM MILK", { raw_text: "FULL CRM MILK", name: "Milk", category: "Beverages", location: "pantry" }]]));
    const input = structuredClone(two);
    await toReviewRows(input);
    expect(input).toEqual(two);
  });
  it("an empty scan gives no rows", async () => {
    loadAliases.mockResolvedValue(new Map());
    expect(await toReviewRows(result({ items: [] }))).toEqual([]);
  });
});

describe("renaming lines on the review screen", () => {
  const line = (raw_text: string, name: string) => ({ raw_text, name, quantity: 1, unit: null, price: 2, category: "Produce", location: "fridge" as const });

  it("remembers what Pantrio suggested, so a rename can be undone", async () => {
    loadAliases.mockResolvedValue(new Map([["BNLS CHKN", { raw_text: "BNLS CHKN", name: "Chicken Breast", category: null, location: null }]]));
    const rows = await toReviewRows(result({ items: [line("BNLS CHKN", "Chicken"), line("MLK", "Milk")] }));
    expect(rows.map((r) => r.suggested)).toEqual(["Chicken Breast", "Milk"]);
  });
  it("doesn't remember names for text the store prints on several lines (a generic name)", async () => {
    loadAliases.mockResolvedValue(new Map());
    const rows = await toReviewRows(result({ items: [line("FRUIT & VEG", "Fruit"), line("BREAD", "Bread"), line(" fruit &  veg ", "Vegetables")] }));
    expect(rows.map((r) => r.remember)).toEqual([false, true, false]);
    expect(isGeneric(rows[0], rows)).toBe(true);
    expect(isGeneric(rows[1], rows)).toBe(false);
  });
  it("isRenamed: only a real change counts, not extra spaces", () => {
    expect(isRenamed({ name: "Bananas", suggested: "Fruit" })).toBe(true);
    expect(isRenamed({ name: " Fruit  ", suggested: "Fruit" })).toBe(false);
    expect(isRenamed({ name: "Anything" })).toBe(false); // saved by an older version: nothing to compare with
  });
  it("aliasesToSave: the lines being added, minus the ones you said not to remember", () => {
    const rows = [
      { key: "a", include: true, name: "Bananas", remember: true },
      { key: "b", include: true, name: "Apples", remember: false },
      { key: "c", include: false, name: "Pears", remember: true },
      { key: "d", include: true, name: "  ", remember: true },
      { key: "e", include: true, name: "Milk" }, // older saved receipt: remembered, as before
    ];
    expect(aliasesToSave(rows).map((r) => r.key)).toEqual(["a", "e"]);
  });

  describe("matchKitchen: renamed to something you already have", () => {
    const kitchen = [
      { name: "Bananas", category: "Produce", location: "pantry" as const },
      { name: "Full Cream Milk", category: "Dairy & Eggs", location: "fridge" as const },
      { name: "Tomatoes", category: "Produce", location: "fridge" as const },
      { name: "Tomatoes", category: "Pantry Staples", location: "pantry" as const },
    ];
    it("takes its spelling, category and place, so the purchase tops it up", () => {
      expect(matchKitchen({ name: "banana", category: "Other", location: "fridge" }, kitchen)).toEqual({ name: "Bananas", category: "Produce", location: "pantry" });
    });
    it("prefers the one in the place you already picked", () => {
      expect(matchKitchen({ name: "Tomatoes", category: "Other", location: "pantry" }, kitchen)).toEqual({ category: "Pantry Staples" });
    });
    it("changes nothing when it already matches, or there's no such item", () => {
      expect(matchKitchen({ name: "Full Cream Milk", category: "Dairy & Eggs", location: "fridge" }, kitchen)).toBeNull();
      expect(matchKitchen({ name: "Dragon fruit", category: "Produce", location: "fridge" }, kitchen)).toBeNull();
      expect(matchKitchen({ name: "  ", category: "Produce", location: "fridge" }, kitchen)).toBeNull();
    });
  });
});

describe("splitResult", () => {
  it("keeps the details about the receipt and drops the items", () => expect(splitResult(result())).toEqual({ store: "Coles", date: "2026-12-05", total: 12 }));
});
