/**
 * Shared by the server (to build the AI prompt) and the app (to show what ideas are based on).
 * Pure functions only: no browser or server APIs.
 */

import { daysBetween, isInStock, localDate, stockOf } from "./stock";
import type { Item } from "./types";

export const RECENT_FRESH_DAYS = 10; // "recently bought" fresh food
export const RECIPE_TTL_DAYS = 56; // unsaved ideas are deleted after 8 weeks
const MAX_FRESH = 20;
const MAX_STAPLES = 25;
const MAX_OTHER = 40;
const NOT_FOOD = new Set(["Household", "Personal Care"]);

export const RECIPE_TAGS = ["quick", "vegetarian", "vegan", "one-pot", "kid-friendly", "high-protein", "spicy", "make-ahead"] as const;

export const TAG_LABEL: Record<string, string> = {
  quick: "⚡ Quick",
  vegetarian: "🥦 Vegetarian",
  vegan: "🌱 Vegan",
  "one-pot": "🍲 One pot",
  "kid-friendly": "🧒 Kid-friendly",
  "high-protein": "💪 High protein",
  spicy: "🌶️ Spicy",
  "make-ahead": "📦 Make ahead",
};

export type PantryPick = {
  /** Fresh food at home, newest first: bought in the last 10 days if there is any, otherwise whatever fresh food is left */
  fresh: { item: Item; daysAgo: number }[];
  freshIsRecent: boolean;
  /** Staples with something left (Full / Half / Low) */
  staples: { item: Item; level: number; estimated: boolean }[];
  /** Packs and everything else in stock (cans, sauces, spices…) */
  other: Item[];
};

export function pickIngredients(items: Item[], today: string): PantryPick {
  const fresh: PantryPick["fresh"] = [];
  const staples: PantryPick["staples"] = [];
  const other: Item[] = [];

  for (const item of items) {
    if (NOT_FOOD.has(item.category)) continue;
    const s = stockOf(item, today);
    if (!isInStock(s)) continue; // finished or probably finished: don't cook with it
    if (s.tracking === "perishable") {
      const bought = item.purchase_date ?? localDate(item.created_at);
      fresh.push({ item, daysAgo: bought ? Math.max(0, daysBetween(bought, today)) : 99 });
    } else if (s.tracking === "staple") {
      if ((s.level ?? 0) > 0) staples.push({ item, level: s.level ?? 0, estimated: s.estimated });
    } else {
      other.push(item);
    }
  }

  fresh.sort((a, b) => a.daysAgo - b.daysAgo || a.item.name.localeCompare(b.item.name));
  const recent = fresh.filter((f) => f.daysAgo <= RECENT_FRESH_DAYS);
  return {
    fresh: (recent.length ? recent : fresh).slice(0, MAX_FRESH),
    freshIsRecent: recent.length > 0,
    staples: staples.sort((a, b) => a.item.name.localeCompare(b.item.name)).slice(0, MAX_STAPLES),
    other: other.sort((a, b) => a.name.localeCompare(b.name)).slice(0, MAX_OTHER),
  };
}

/** When fresh food last arrived (ms). Ideas older than this are "out of date". */
export function freshSignal(pick: PantryPick) {
  let latest = 0;
  for (const { item } of pick.fresh) {
    const added = Date.parse(item.created_at) || 0;
    const bought = item.purchase_date ? new Date(`${item.purchase_date}T00:00:00`).getTime() : 0;
    latest = Math.max(latest, added, bought);
  }
  return latest;
}
