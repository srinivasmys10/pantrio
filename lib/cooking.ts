/**
 * "I cooked this": works out what's probably left of each kitchen item a recipe used,
 * from the recipe amounts and the item's size. Everything is only a suggestion; you confirm
 * or change each row before the kitchen is updated.
 */

import { summarize, type KitchenIndex } from "./recipes";
import { stockOf, toLevel } from "./stock";
import type { Item, Recipe } from "./types";
import { formatQty } from "./utils";

type Dim = "mass" | "vol" | "count" | "pack";
type Amount = { dim: Dim; value: number };

/* ---------------------------------------------------------------- reading amounts */

const UNITS: Record<string, [Dim, number]> = {
  g: ["mass", 1], gm: ["mass", 1], gram: ["mass", 1], grams: ["mass", 1],
  kg: ["mass", 1000], kgs: ["mass", 1000], kilo: ["mass", 1000], kilos: ["mass", 1000], kilogram: ["mass", 1000], kilograms: ["mass", 1000],
  ml: ["vol", 1], millilitre: ["vol", 1], millilitres: ["vol", 1], milliliter: ["vol", 1], milliliters: ["vol", 1],
  l: ["vol", 1000], lt: ["vol", 1000], litre: ["vol", 1000], litres: ["vol", 1000], liter: ["vol", 1000], liters: ["vol", 1000],
  cup: ["vol", 250], cups: ["vol", 250],
  tbsp: ["vol", 15], tbs: ["vol", 15], tablespoon: ["vol", 15], tablespoons: ["vol", 15],
  tsp: ["vol", 5], teaspoon: ["vol", 5], teaspoons: ["vol", 5],
};
const PACK_WORDS = new Set([
  "can", "cans", "tin", "tins", "pack", "packs", "packet", "packets", "jar", "jars", "bottle", "bottles",
  "carton", "cartons", "bag", "bags", "box", "boxes", "punnet", "punnets", "tub", "tubs", "block", "blocks",
]);
/** Measures that say nothing about how much of the pack is gone */
const VAGUE_WORDS = new Set([
  "clove", "cloves", "slice", "slices", "sprig", "sprigs", "handful", "handfuls", "pinch", "pinches", "dash", "dashes",
  "stalk", "stalks", "leaf", "leaves", "knob", "knobs", "rasher", "rashers", "drizzle", "splash", "sheet", "sheets", "cm", "inch", "inches",
]);
const FRACTIONS: Record<string, string> = { "½": " 1/2", "¼": " 1/4", "¾": " 3/4", "⅓": " 1/3", "⅔": " 2/3", "⅛": " 1/8" };

/** "300 g" → 300 g · "1½ cups" → 375 ml · "2 large" → 2 · "1 can" → 1 pack · "2 cloves" → null */
export function parseAmount(text?: string | null): Amount | null {
  if (!text) return null;
  const tokens = text
    .toLowerCase()
    .replace(/[½¼¾⅓⅔⅛]/g, (m) => FRACTIONS[m])
    .replace(/(\d),(\d)/g, "$1.$2") // "1,5 kg" → "1.5 kg"
    .replace(/(\d)([a-z])/g, "$1 $2") // "300g" → "300 g"
    .replace(/[(),]/g, " ")
    .trim()
    .split(/\s+/);

  let value = 0;
  let i = 0;
  let seen = false;
  while (i < tokens.length) {
    const t = tokens[i];
    let m: RegExpMatchArray | null;
    if ((m = t.match(/^(\d+(?:\.\d+)?)[-–](\d+(?:\.\d+)?)$/))) {
      value += parseFloat(m[2]); // "2-3": assume the larger amount
    } else if ((m = t.match(/^(\d+)\/(\d+)$/))) {
      value += +m[1] / +m[2];
    } else if (/^\d+(?:\.\d+)?$/.test(t)) {
      value += parseFloat(t);
    } else if ((t === "-" || t === "to") && seen && /^\d/.test(tokens[i + 1] ?? "")) {
      value = parseFloat(tokens[i + 1]); // "2 to 3"
      i += 2;
      continue;
    } else break;
    seen = true;
    i++;
  }
  if (!seen || value <= 0) return null;

  const word = (tokens[i] ?? "").replace(/\.$/, "");
  if (UNITS[word]) return { dim: UNITS[word][0], value: value * UNITS[word][1] };
  if (PACK_WORDS.has(word)) return { dim: "pack", value };
  if (VAGUE_WORDS.has(word)) return null;
  return { dim: "count", value }; // "2", "2 large", "3 eggs"
}

/** How an item's quantity is measured: "500 g" packs, weighed "kg", "12 pk", or plain count. */
export function itemMeasure(item: Pick<Item, "unit">): { dim: Dim; perUnit: number; weighed: boolean } {
  const u = item.unit?.toLowerCase().trim() ?? "";
  if (!u) return { dim: "count", perUnit: 1, weighed: false };
  if (u === "kg" || u === "g") return { dim: "mass", perUnit: u === "kg" ? 1000 : 1, weighed: true }; // quantity = weight
  const multi = u.match(/^x\s*(\d+)$/); // "x6"
  if (multi) return { dim: "count", perUnit: Number(multi[1]), weighed: false };
  const size = parseAmount(u);
  if (size && (size.dim === "mass" || size.dim === "vol")) return { dim: size.dim, perUnit: size.value, weighed: false };
  if (size && size.dim === "count") return { dim: "count", perUnit: size.value, weighed: false }; // "12 pk" eggs
  return { dim: "count", perUnit: 1, weighed: false };
}

/** Recipe amount in the item's own base units (g, ml or pieces), or null if they can't be compared. */
function toBase(a: Amount, m: ReturnType<typeof itemMeasure>): number | null {
  if (a.dim === "pack") return m.weighed ? null : a.value * m.perUnit;
  if (a.dim === m.dim) return a.value;
  if (a.dim === "count" && !m.weighed && m.dim !== "count") return a.value * m.perUnit; // "1 tofu" = 1 pack
  return null;
}

/* ---------------------------------------------------------------- plan */

export type CookChoice = "used" | "some" | "none";

export type CookRow = {
  item: Item;
  ingredients: string[];
  staple: boolean;
  /** Suggested choice */
  choice: CookChoice;
  /** Non-staples: quantity left if "some" (in the item's own units) */
  left: number;
  /** Staples: level left if "some" */
  level: number;
  step: number; // stepper step for "left"
  unitLabel: string; // "kg", "packs", ""
  hint: string | null;
};

const round2 = (n: number) => Math.round(n * 100) / 100;

function haveText(item: Item, m: ReturnType<typeof itemMeasure>) {
  const qty = Number(item.quantity) || 0;
  if (m.weighed) return `${formatQty(qty)} ${item.unit}`;
  if (item.unit) return `${formatQty(qty)} × ${item.unit}`;
  return formatQty(qty);
}

export function planCooking(recipe: Recipe, kitchen: KitchenIndex): { rows: CookRow[]; notTracked: string[] } {
  const s = summarize(recipe, kitchen);

  // One row per kitchen item (a recipe can use the same item twice, e.g. "lime juice" and "lime zest").
  const groups = new Map<string, { item: Item; ings: typeof s.have }>();
  for (const row of s.have) {
    const item = row.state.item!;
    const g = groups.get(item.id) ?? { item, ings: [] };
    g.ings.push(row);
    groups.set(item.id, g);
  }

  const rows: CookRow[] = [...groups.values()].map(({ item, ings }) => {
    const stock = stockOf(item);
    const staple = stock.tracking === "staple";
    const qty = Number(item.quantity) || 0;
    const m = itemMeasure(item);
    const optional = ings.every((r) => r.ing.optional);
    const amounts = ings.map((r) => r.ing.amount).filter((a): a is string => !!a);

    let used: number | null = ings.length ? 0 : null;
    for (const r of ings) {
      const a = parseAmount(r.ing.amount);
      const base = a ? toBase(a, m) : null;
      if (base === null) {
        used = null;
        break;
      }
      used = (used ?? 0) + base;
    }

    const usesText = amounts.length ? `Recipe uses ${amounts.join(" + ")}` : null;
    const base = {
      item,
      ingredients: [...new Set(ings.map((r) => r.ing.name))],
      staple,
      step: m.weighed ? 0.05 : 1,
      unitLabel: m.weighed ? (item.unit ?? "") : "",
    };

    if (staple) {
      const before = stock.level ?? 1;
      const packTotal = m.perUnit * Math.max(1, qty);
      const after = used !== null && packTotal > 0 ? toLevel(before - used / packTotal) : before;
      return {
        ...base,
        choice: optional ? "none" : after <= 0 ? "used" : "some",
        left: qty,
        level: Math.max(0.25, after),
        hint: usesText,
      };
    }

    const total = qty * m.perUnit;
    let choice: CookChoice;
    let left: number;
    if (used !== null && total > 0) {
      const rem = total - used;
      if (rem <= total * 0.1) {
        choice = "used";
        left = 0;
      } else {
        choice = "some";
        left = m.weighed
          ? round2(rem / m.perUnit)
          : m.perUnit === 1
            ? Math.max(1, Math.round(rem))
            : Math.max(1, Math.ceil(rem / m.perUnit - 0.15)); // an opened pack still counts as a pack
      }
    } else if (stock.tracking === "perishable") {
      choice = qty <= 1 ? "used" : "some";
      left = qty <= 1 ? qty : qty - 1;
    } else {
      choice = "some"; // a bottle of soy sauce isn't finished by one recipe
      left = qty;
    }
    if (optional) choice = "none";

    return {
      ...base,
      choice,
      left: choice === "used" ? qty : Math.min(qty, Math.max(0, left)), // if you switch "used" to "some", start from what you had
      level: 1,
      hint: usesText ? `${usesText} · you had ${haveText(item, m)}` : null,
    };
  });

  const notTracked = [...s.toBuy, ...s.optional].map((r) => r.ing.name);
  return { rows, notTracked };
}
