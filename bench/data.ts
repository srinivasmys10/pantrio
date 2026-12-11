import { makeItem } from "../tests/helpers/factories";
import type { Item } from "../lib/types";
import type { Op } from "../lib/offline";

const BASE = ["Milk", "Eggs", "Chicken Breast", "Rice", "Pasta", "Tomatoes", "Onions", "Cheese", "Yoghurt", "Butter", "Bread", "Apples", "Bananas", "Flour", "Sugar", "Olive Oil", "Beans", "Tuna", "Frozen Peas", "Ice Cream", "Coffee", "Tea", "Cereal", "Lentils", "Spinach"];
const MOD = ["Organic", "Full Cream", "Free Range", "Lite", "Greek", "Wholemeal", "Smoked", "Fresh", "Frozen", "Family Pack", "Bulk", "Natural", "Crunchy", "Salted", "Unsalted"];
const CATS = ["Produce", "Dairy & Eggs", "Meat & Seafood", "Pantry Staples", "Bakery", "Beverages", "Frozen"];
const LOCS = ["fridge", "freezer", "pantry", "other"] as const;

let seed = 42;
const rnd = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32);
const pick = <T,>(a: readonly T[]) => a[Math.floor(rnd() * a.length)];

export function makeKitchen(n: number): Item[] {
  seed = 42;
  const items: Item[] = [];
  for (let i = 0; i < n; i++) {
    items.push(
      makeItem({
        name: `${pick(MOD)} ${pick(BASE)} ${i}`,
        category: pick(CATS),
        location: pick(LOCS),
        quantity: Math.floor(rnd() * 5),
        unit: rnd() > 0.5 ? "500 g" : null,
        purchase_date: "2026-11-" + String(1 + Math.floor(rnd() * 28)).padStart(2, "0"),
        usage_days: rnd() > 0.5 ? 3 + Math.floor(rnd() * 20) : null,
        last_store: pick(["Coles", "Woolworths", "Aldi", "IGA"]),
      }),
    );
  }
  return items;
}

/** What an offline shopping trip leaves in the outbox: receipt inserts + purchases + a pile of +/- taps. */
export function makeOutbox(items: Item[], n: number): Op[] {
  const ops: Op[] = [];
  for (let i = 0; i < n; i++) {
    const it = items[Math.floor(rnd() * items.length)];
    const r = rnd();
    if (r < 0.5) ops.push({ id: `op${i}`, kind: "delta", itemId: it.id, delta: rnd() > 0.5 ? 1 : -1 });
    else if (r < 0.8) ops.push({ id: `op${i}`, kind: "update", itemId: it.id, patch: { confirmed_at: "2026-12-11T00:00:00Z" } });
    else if (r < 0.9) ops.push({ id: `op${i}`, kind: "set_qty", itemId: it.id, quantity: 2 });
    else ops.push({ id: `op${i}`, kind: "insert", row: makeItem({ name: `New Thing ${i}` }) });
  }
  return ops;
}
