/**
 * Product lookup by barcode, from Open Food Facts (free, open database, no key needed).
 * https://world.openfoodfacts.org/data
 */
import { foodInfo, guessPlacement } from "./food";
import { fetchWithTimeout, isTransient, retry } from "./retry";
import type { StorageLocation } from "./types";

export type Product = {
  code: string;
  name: string;
  brand: string | null;
  unit: string | null; // "2 L", "500 g"
  image: string | null;
  category: string;
  location: StorageLocation;
};

const TAGS: [RegExp, string][] = [
  [/frozen/, "Frozen"],
  [/milk|dair|cheese|yogh?urt|egg|butter|cream/, "Dairy & Eggs"],
  [/meat|poultry|fish|seafood|sausage/, "Meat & Seafood"],
  [/bread|bakery|pastr|biscuits-and-cakes/, "Bakery"],
  [/fruit|vegetable|plant-based-foods-and-beverages\b/, "Produce"],
  [/snack|chocolate|confection|chip|crisps|sweet/, "Snacks"],
  [/beverage|drink|juice|water|coffee|tea|soda|wine|beer/, "Beverages"],
  [/cereal|pasta|rice|flour|grain|legume|sauce|condiment|canned|spread|oil|spice/, "Pantry Staples"],
  [/cleaning|household|detergent/, "Household"],
  [/hygiene|cosmetic|beauty|toothpaste|shampoo/, "Personal Care"],
];

function categoryFrom(tags: string[], name: string) {
  const joined = tags.join(" ");
  for (const [re, cat] of TAGS) if (re.test(joined)) return cat;
  return foodInfo(name).category ?? "Other";
}

const tidyUnit = (q?: string | null) => {
  const t = q?.trim().replace(/\s+/g, " ").replace(/\b(l|ml|g|kg)\b/gi, (u) => (u.toLowerCase() === "l" ? "L" : u.toLowerCase()));
  return t ? t.slice(0, 20) : null;
};

export async function lookupBarcode(code: string, signal?: AbortSignal): Promise<Product | null> {
  const fields = "product_name,product_name_en,generic_name,brands,quantity,image_front_small_url,image_front_url,categories_tags";
  const url = `https://world.openfoodfacts.org/api/v2/product/${encodeURIComponent(code)}.json?fields=${fields}`;
  // The free service is sometimes slow or briefly down: don't hang, and try once more before giving up.
  let res: Response;
  try {
    res = await retry(
      async () => {
        const r = await fetchWithTimeout(url, { signal }, 8_000);
        if (r.status === 429 || r.status >= 500) throw Object.assign(new Error(`Open Food Facts ${r.status}`), { status: r.status });
        return r;
      },
      { tries: 2, baseMs: 500, shouldRetry: (err) => !signal?.aborted && isTransient(err) },
    );
  } catch (err) {
    if (typeof (err as { status?: unknown }).status === "number") return null; // still failing after a retry: treat as "not found"
    throw err; // no connection / timed out: the caller decides
  }
  if (!res.ok) return null; // 404 = a product they don't have
  const json = (await res.json().catch(() => null)) as { status?: number; product?: Record<string, unknown> } | null;
  const p = json?.product;
  if (json?.status !== 1 || !p) return null;
  const str = (k: string) => (typeof p[k] === "string" && (p[k] as string).trim() ? (p[k] as string).trim() : null);
  const name = (str("product_name_en") ?? str("product_name") ?? str("generic_name"))?.slice(0, 120);
  if (!name) return null;
  const tags = Array.isArray(p.categories_tags) ? (p.categories_tags as string[]) : [];
  const category = categoryFrom(tags, name);
  const placed = guessPlacement(name);
  return {
    code,
    name,
    brand: str("brands")?.split(",")[0].trim() ?? null,
    unit: tidyUnit(str("quantity")),
    image: str("image_front_small_url") ?? str("image_front_url"),
    category,
    location: category === "Frozen" ? "freezer" : category === "Dairy & Eggs" || category === "Meat & Seafood" ? "fridge" : placed.location,
  };
}
