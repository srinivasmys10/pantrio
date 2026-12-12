import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { lookupBarcode } from "@/lib/barcode";

const fetchMock = vi.fn();
beforeEach(() => {
  fetchMock.mockReset();
  vi.stubGlobal("fetch", fetchMock);
});
afterEach(() => void vi.stubGlobal("fetch", undefined));
const reply = (product: Record<string, unknown> | null, status = 1, http = 200) =>
  fetchMock.mockResolvedValue(new Response(JSON.stringify({ status, product }), { status: http }));

describe("lookupBarcode", () => {
  it("asks Open Food Facts for just the fields it needs, with the code URL-encoded", async () => {
    reply({ product_name: "Milk" });
    await lookupBarcode("93 00/1");
    const url = String(fetchMock.mock.calls[0][0]);
    expect(url).toMatch(/^https:\/\/world\.openfoodfacts\.org\/api\/v2\/product\/93%2000%2F1\.json\?fields=/);
    expect(url).toContain("product_name");
    expect(url).toContain("categories_tags");
  });
  it("cancels the request in flight when the caller's signal is aborted, so a slow lookup can be abandoned", async () => {
    fetchMock.mockImplementation((_u: unknown, init: RequestInit) => new Promise((_r, rej) => init.signal!.addEventListener("abort", () => rej(new DOMException("x", "AbortError")))));
    const ctl = new AbortController();
    const p = lookupBarcode("1", ctl.signal).catch((e) => e);
    ctl.abort();
    expect((await p).name).toBe("AbortError");
    expect(fetchMock).toHaveBeenCalledTimes(1); // and no retry
  });
  it("builds a product from the answer", async () => {
    reply({
      product_name: "Full Cream Milk", brands: "Pauls, Other", quantity: "2 L", image_front_small_url: "https://img/small.jpg", image_front_url: "https://img/big.jpg",
      categories_tags: ["en:dairies", "en:milks"],
    });
    expect(await lookupBarcode("9300")).toEqual({ code: "9300", name: "Full Cream Milk", brand: "Pauls", unit: "2 L", image: "https://img/small.jpg", category: "Dairy & Eggs", location: "fridge" });
  });
  it("prefers the English name, then the product name, then the generic name", async () => {
    reply({ product_name_en: "English", product_name: "Autre", generic_name: "Generic" });
    expect((await lookupBarcode("1"))!.name).toBe("English");
    reply({ product_name: "Autre", generic_name: "Generic" });
    expect((await lookupBarcode("1"))!.name).toBe("Autre");
    reply({ product_name: "  ", generic_name: "Generic" });
    expect((await lookupBarcode("1"))!.name).toBe("Generic");
  });
  it("falls back to the larger picture, and to nothing", async () => {
    reply({ product_name: "X", image_front_url: "https://img/big.jpg" });
    expect((await lookupBarcode("1"))!.image).toBe("https://img/big.jpg");
    reply({ product_name: "X" });
    expect((await lookupBarcode("1"))!.image).toBeNull();
  });
  it("cuts a very long name to 120 characters", async () => {
    reply({ product_name: "n".repeat(300) });
    expect((await lookupBarcode("1"))!.name).toHaveLength(120);
  });
  it.each([
    [["en:frozen-foods", "en:ice-creams"], "Frozen", "freezer"], [["en:meats"], "Meat & Seafood", "fridge"], [["en:breads"], "Bakery", "pantry"],
    [["en:fruits-and-vegetables"], "Produce", "pantry"], [["en:snacks"], "Snacks", "pantry"], [["en:beverages"], "Beverages", "pantry"],
    [["en:pastas"], "Pantry Staples", "pantry"], [["en:cleaning-products"], "Household", "pantry"], [["en:shampoos"], "Personal Care", "pantry"],
  ])("tags %j -> %s, kept in the %s", async (tags, category, location) => {
    reply({ product_name: "Thing", categories_tags: tags });
    expect(await lookupBarcode("1")).toMatchObject({ category, location });
  });
  it("frozen wins over other tags (frozen peas are in the freezer)", async () => {
    reply({ product_name: "Peas", categories_tags: ["en:vegetables", "en:frozen-vegetables"] });
    expect(await lookupBarcode("1")).toMatchObject({ category: "Frozen", location: "freezer" });
  });
  it("guesses from the name when there are no useful tags", async () => {
    reply({ product_name: "Cheddar Cheese" });
    expect(await lookupBarcode("1")).toMatchObject({ category: "Dairy & Eggs", location: "fridge" });
    reply({ product_name: "Mystery", categories_tags: ["en:unknown-thing"] });
    expect(await lookupBarcode("1")).toMatchObject({ category: "Other", location: "pantry" });
  });
  it("copes with tags that aren't a list", async () => {
    reply({ product_name: "Cheddar Cheese", categories_tags: "oops" });
    expect(await lookupBarcode("1")).toMatchObject({ category: "Dairy & Eggs" });
  });
  it.each([["20 ml", "20 ml"], ["2 L", "2 L"], ["2 l", "2 L"], ["500 G", "500 g"], ["1  KG", "1 kg"], ["12 x 375 ml", "12 x 375 ml"], ["", null]])("unit %j is tidied to %j", async (qty, want) => {
    reply({ product_name: "X", quantity: qty });
    expect((await lookupBarcode("1"))!.unit).toBe(want);
  });
  it("cuts a long unit to 20 characters", async () => {
    reply({ product_name: "X", quantity: "q".repeat(50) });
    expect((await lookupBarcode("1"))!.unit).toHaveLength(20);
  });
  it("takes the first brand", async () => {
    reply({ product_name: "X", brands: " First , Second " });
    expect((await lookupBarcode("1"))!.brand).toBe("First");
    reply({ product_name: "X" });
    expect((await lookupBarcode("1"))!.brand).toBeNull();
  });
  it("finds nothing for an unknown product, a nameless one, or a failed request", async () => {
    reply(null, 0);
    expect(await lookupBarcode("1")).toBeNull();
    reply({ brands: "NoName" });
    expect(await lookupBarcode("1")).toBeNull();
    reply({ product_name: "X" }, 0);
    expect(await lookupBarcode("1")).toBeNull();
    reply({ product_name: "X" }, 1, 500);
    expect(await lookupBarcode("1")).toBeNull();
  });
  it("lets a network failure be handled by the caller", async () => {
    fetchMock.mockRejectedValue(new TypeError("offline"));
    await expect(lookupBarcode("1")).rejects.toThrow("offline");
  });
});

describe("lookupBarcode on a flaky connection", () => {
  const ok = () => new Response(JSON.stringify({ status: 1, product: { product_name: "Milk" } }));
  it("tries once more when the service is briefly down (503), and returns the product", async () => {
    fetchMock.mockResolvedValueOnce(new Response("busy", { status: 503 })).mockResolvedValue(ok());
    expect((await lookupBarcode("1"))!.name).toBe("Milk");
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
  it("tries once more after a dropped connection", async () => {
    fetchMock.mockRejectedValueOnce(new TypeError("Failed to fetch")).mockResolvedValue(ok());
    expect((await lookupBarcode("1"))!.name).toBe("Milk");
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
  it("tries once more when it's rate limited (429)", async () => {
    fetchMock.mockResolvedValueOnce(new Response("slow down", { status: 429 })).mockResolvedValue(ok());
    expect((await lookupBarcode("1"))!.name).toBe("Milk");
  });
  it("tries only twice, then says 'not found' if the service keeps failing", async () => {
    fetchMock.mockImplementation(async () => new Response("down", { status: 503 }));
    expect(await lookupBarcode("1")).toBeNull();
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
  it("does NOT retry a plain 'not found' (404): the product just isn't there", async () => {
    fetchMock.mockResolvedValue(new Response("{}", { status: 404 }));
    expect(await lookupBarcode("1")).toBeNull();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
  it("copes with an answer that isn't JSON", async () => {
    fetchMock.mockResolvedValue(new Response("<html>Gateway error</html>", { status: 200 }));
    expect(await lookupBarcode("1")).toBeNull();
  });
  it("doesn't retry once the caller has cancelled", async () => {
    const ctl = new AbortController();
    fetchMock.mockImplementation(async () => {
      ctl.abort();
      throw new DOMException("aborted", "AbortError");
    });
    await expect(lookupBarcode("1", ctl.signal)).rejects.toThrow();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
  it("gives up on a lookup that hangs (instead of spinning forever) and lets the caller handle it", async () => {
    vi.useFakeTimers();
    fetchMock.mockImplementation((_u: unknown, init: RequestInit) => new Promise((_r, rej) => init.signal!.addEventListener("abort", () => rej(new DOMException("x", "AbortError")))));
    const p = lookupBarcode("1").catch((e) => e);
    await vi.runAllTimersAsync();
    const err = await p;
    expect(err.name).toBe("TimeoutError");
    expect(fetchMock).toHaveBeenCalledTimes(2); // one retry
    vi.useRealTimers();
  });
});
