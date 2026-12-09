import type { Item, ListEntry, Purchase } from "@/lib/types";

let n = 0;
const id = () => `00000000-0000-4000-8000-${String(++n).padStart(12, "0")}`;

/** A complete Item with sensible defaults; override only what the test is about. */
export function makeItem(o: Partial<Item> = {}): Item {
  return {
    id: id(), user_id: "u1", name: "Milk", category: "Dairy & Eggs", quantity: 1, unit: null, location: "fridge",
    low_threshold: 0, purchase_date: null, expiry_date: null, barcode: null, image_url: null, receipt_id: null,
    last_store: null, last_price: null, tracking: null, level: null, confirmed_at: null, usage_days: null,
    usage_samples: 0, list_dismissed_at: null, created_at: "2026-12-01T00:00:00.000Z", updated_at: "2026-12-01T00:00:00.000Z",
    ...o,
  };
}

export function makePurchase(o: Partial<Purchase> = {}): Purchase {
  return {
    id: id(), user_id: "u1", item_id: null, item_name: "Milk", category: "Dairy & Eggs", store: "Coles", quantity: 1,
    unit: null, unit_price: 2, total_price: 2, purchased_on: "2026-12-01", receipt_id: null, created_at: "2026-12-01T00:00:00.000Z",
    ...o,
  };
}

export const makeId = id;
export type { ListEntry };

import type { PlanEntry, Recipe, RecipeIngredient } from "@/lib/types";

export function makeIngredient(o: Partial<RecipeIngredient> = {}): RecipeIngredient {
  return { name: "Onion", amount: null, item_id: null, item_name: null, basic: false, optional: false, ...o };
}

export function makeRecipe(o: Partial<Recipe> = {}): Recipe {
  return {
    id: id(), created_by: null, batch_id: id(), title: "Soup", summary: null, emoji: "🍲", minutes: 20, servings: 2,
    ingredients: [], steps: [], tags: [], based_on: [], saved: false, saved_by: null, saved_at: null, cooked_count: 0,
    last_cooked_at: null, source: "ai", created_at: "2026-12-01T00:00:00.000Z", ...o,
  };
}

export function makePlan(o: Partial<PlanEntry> = {}): PlanEntry {
  return {
    id: id(), day: "2026-12-08", meals: ["dinner"], kind: "custom", recipe_id: null, title: "Pasta", emoji: null, note: null,
    position: 0, cook_id: null, cooked_at: null, added_by: null, created_at: "2026-12-01T00:00:00Z", ...o,
  };
}
