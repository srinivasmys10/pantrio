import { clsx, type ClassValue } from "clsx";
import { twMerge } from "tailwind-merge";
import type { Item } from "./types";

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

/* ---------- search ---------- */

export const normalize = (s: string) =>
  s
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();

/** Very small English stemmer so "tomatoes" finds "Tomato" and "eggs" finds "Egg". */
const stem = (w: string) =>
  w.length <= 3
    ? w
    : w
        .replace(/ies$/, "y")
        .replace(/(oes|ses|xes|ches|shes)$/, (m) => m.slice(0, -2))
        .replace(/s$/, "");

/** The stemmed words of a name: "Free-range Eggs" -> ["free", "range", "egg"]. */
export const tokens = (s: string) => normalize(s).split(" ").filter(Boolean).map(stem);

/**
 * For search boxes (typing as you go): every typed word must START a word in the text,
 * so "tom" finds "Tomatoes" but "tea" no longer finds "Steak" and "oil" no longer finds "Toilet Paper".
 * Don't use this to decide that two things are the same product: see containsWords / sameProduct.
 */
export function matchesQuery(text: string, query: string) {
  return queryMatcher(query)(text);
}

// The same item text is searched again on every keystroke: remember its words instead of normalising
// (NFKD + regexes) it every time. Bounded, so it can't grow without limit.
const wordsCache = new Map<string, string[]>();
function cachedTokens(text: string) {
  let w = wordsCache.get(text);
  if (!w) {
    w = tokens(text);
    if (wordsCache.size >= 20_000) wordsCache.clear();
    wordsCache.set(text, w);
  }
  return w;
}

/**
 * matchesQuery for a whole list: the typed words are worked out once, not once per item.
 * Use `const match = queryMatcher(q)` before filtering, then `items.filter((i) => match(i.name))`.
 */
export function queryMatcher(query: string): (text: string) => boolean {
  const q = tokens(query);
  if (q.length === 0) return () => true;
  return (text) => {
    const words = cachedTokens(text);
    return q.every((t) => words.some((w) => w.startsWith(t)));
  };
}

/** Sorts names the way `a.localeCompare(b)` does, without building a collator on every comparison. */
export const byName = new Intl.Collator().compare;

/**
 * Whole-word check for anything that changes data or answers "do I have it?":
 * every word of `words` must appear as a complete word in `text`
 * ("Full Cream Milk" contains "Milk"; "Peanut Butter" does not contain "Peas"). False if `words` is empty.
 */
export function containsWords(text: string, words: string) {
  const w = tokens(words);
  if (w.length === 0) return false;
  const have = new Set(tokens(text));
  return w.every((t) => have.has(t));
}

/** Same product in either direction: "Lite Milk" ~ "milk", but not "Toilet Paper" ~ "Oil". */
export const sameProduct = (a: string, b: string) => containsWords(a, b) || containsWords(b, a);

/** "Tomatoes", "tomato" and "TOMATO " all give the same key. */
export const nameKey = (name: string) => normalize(name).split(" ").map(stem).join(" ");

/** Two items are "the same thing" if their stemmed names and storage location match. */
export const mergeKey = (name: string, location: string) => `${nameKey(name)}|${location}`;

/* ---------- stock & expiry ---------- */

export type StockStatus = "ok" | "low" | "out";

/** Simple count-based status. Prefer stockOf() in lib/stock.ts, which also knows levels and predictions. */
export function stockStatus(item: Pick<Item, "quantity" | "low_threshold">): StockStatus {
  const q = Number(item.quantity);
  if (q <= 0) return "out";
  if (q <= Number(item.low_threshold ?? 0)) return "low";
  return "ok";
}

export function toISODate(dt: Date) {
  const p = (n: number) => String(n).padStart(2, "0");
  return `${dt.getFullYear()}-${p(dt.getMonth() + 1)}-${p(dt.getDate())}`;
}

/** Local (not UTC) date, so "today" is correct in Sydney too. */
export const todayISO = () => toISODate(new Date());

export function addDays(iso: string, days: number) {
  const [y, m, d] = iso.split("-").map(Number);
  return toISODate(new Date(y, m - 1, d + days));
}

export function daysUntil(date: string | null): number | null {
  if (!date) return null;
  const [y, m, d] = date.split("-").map(Number);
  const target = new Date(y, m - 1, d).getTime();
  const now = new Date();
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  return Math.round((target - today) / 86_400_000);
}

export function isExpiringSoon(item: Pick<Item, "expiry_date" | "quantity">) {
  const d = daysUntil(item.expiry_date);
  return d !== null && d <= 3 && Number(item.quantity) > 0;
}

export function expiryLabel(date: string | null): { text: string; tone: "red" | "amber" | "zinc" } | null {
  const days = daysUntil(date);
  if (days === null) return null;
  if (days < 0) return { text: `Expired ${-days}d ago`, tone: "red" };
  if (days === 0) return { text: "Expires today", tone: "red" };
  if (days <= 3) return { text: `${days}d left`, tone: "amber" };
  if (days <= 30) return { text: `${days}d left`, tone: "zinc" };
  const pretty = new Date(`${date}T00:00:00`).toLocaleDateString(undefined, { day: "numeric", month: "short" });
  return { text: `Exp ${pretty}`, tone: "zinc" };
}

export function formatQty(q: number) {
  const n = Number(q);
  return Number.isInteger(n) ? String(n) : String(Math.round(n * 100) / 100);
}

export const titleCase = (s: string) => s.replace(/\b\w/g, (c) => c.toUpperCase());

/* ---------- money ---------- */

const CURRENCY = process.env.NEXT_PUBLIC_CURRENCY || "AUD";
let moneyFormat: Intl.NumberFormat | null = null;

function money() {
  if (!moneyFormat) {
    try {
      moneyFormat = new Intl.NumberFormat(undefined, { style: "currency", currency: CURRENCY, currencyDisplay: "narrowSymbol" });
    } catch {
      moneyFormat = new Intl.NumberFormat(undefined, { style: "currency", currency: CURRENCY });
    }
  }
  return moneyFormat;
}

export function formatMoney(n: number | string | null | undefined) {
  if (n === null || n === undefined || n === "") return "—";
  const v = Number(n);
  return Number.isFinite(v) ? money().format(v) : "—";
}

export const currencySymbol = () => money().formatToParts(0).find((p) => p.type === "currency")?.value ?? "$";

export const formatShortDate = (iso: string) =>
  new Date(`${iso}T00:00:00`).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "2-digit" });

/* ---------- emoji ---------- */

/**
 * Turns a list of keywords into a regex that only matches where a word STARTS, so "apple" is found in
 * "apple juice" but not in "pineapple", and "oil" is not found in "toilet". Where a keyword is short or has
 * look-alikes (egg/eggplant, rice/licorice) it also ends with \b so only the whole word counts.
 * Words that can be a compound (blueberry, strawberry) are written with \w* in front.
 */
export const atWordStart = (re: RegExp) =>
  new RegExp(re.source.split("|").map((t) => (t.startsWith("\\b") ? t : `\\b${t}`)).join("|"));

// Order matters (first match wins). When nothing matches with confidence, the category's emoji (or a basket) is used.
const KEYWORD_EMOJI: [RegExp, string][] = ([
  [/toilet|tissues?\b|paper towels?/, "🧻"],
  [/soap|shampoo|detergent|dishwash|body wash|hand wash/, "🧴"],
  [/pineapples?\b/, "🍍"], [/watermelons?\b/, "🍉"], [/eggs?\b/, "🥚"], [/milk/, "🥛"], [/bananas?\b/, "🍌"], [/apples?\b/, "🍎"],
  [/pears?\b/, "🍐"], [/chicken/, "🍗"], [/bacon/, "🥓"], [/beef|steak|mince|lamb|pork/, "🥩"],
  [/prawn|shrimp/, "🦐"], [/fish|salmon|tuna/, "🐟"], [/croissant/, "🥐"], [/bread|loaf|buns?\b|rolls?\b/, "🍞"],
  [/cheese/, "🧀"], [/peanut|almond|cashew|walnut|pistachio|nuts?\b/, "🥜"], [/butter/, "🧈"], [/rice\b/, "🍚"], [/pasta|spaghetti|noodle/, "🍝"],
  [/tomato/, "🍅"], [/carrot/, "🥕"], [/potato/, "🥔"], [/onion/, "🧅"], [/garlic/, "🧄"],
  [/avocado/, "🥑"], [/lemon\b|lemons\b|limes?\b/, "🍋"], [/orange|mandarin/, "🍊"], [/grape/, "🍇"],
  [/\w*berr/, "🍓"], [/broccoli/, "🥦"], [/lettuce|spinach|salad|kale/, "🥬"], [/cucumber/, "🥒"],
  // "pepper" alone could be black pepper or a capsicum, so only the unambiguous names get the bell pepper
  [/zucchini|courgette/, "🥒"], [/eggplant|aubergine/, "🍆"], [/popcorn/, "🍿"], [/capsicum|bell peppers?|red peppers?|green peppers?|yellow peppers?/, "🫑"], [/mushroom/, "🍄"], [/corn\b/, "🌽"], [/coffee/, "☕"], [/tea\b/, "🍵"],
  [/juice/, "🧃"], [/water\b/, "💧"], [/beer|wine/, "🍷"], [/chocolate/, "🍫"], [/ice cream/, "🍨"],
  [/yoghurt|yogurt/, "🥣"], [/cereal|oats?\b/, "🥣"], [/honey/, "🍯"], [/oil\b/, "🫒"], [/salt\b/, "🧂"],
  [/biscuit|cookie/, "🍪"], [/chips?\b|crisps?\b/, "🥔"],
] as [RegExp, string][]).map(([re, e]) => [atWordStart(re), e]);

const CATEGORY_EMOJI: Record<string, string> = {
  Produce: "🥦",
  "Dairy & Eggs": "🥛",
  "Meat & Seafood": "🥩",
  Bakery: "🍞",
  "Pantry Staples": "🥫",
  Frozen: "🧊",
  Snacks: "🍿",
  Beverages: "🧃",
  Household: "🧽",
  "Personal Care": "🧴",
  Other: "🛒",
};

// Same name, same emoji: remembered, so lists don't run ~50 regexes per row on every render.
const emojiCache = new Map<string, string>();

export function emojiFor(name: string, category?: string) {
  const key = `${category ?? ""}\u0000${name}`;
  let emoji = emojiCache.get(key);
  if (emoji === undefined) {
    const n = normalize(name);
    emoji = KEYWORD_EMOJI.find(([re]) => re.test(n))?.[1] ?? CATEGORY_EMOJI[category ?? ""] ?? "🛒";
    if (emojiCache.size >= 2000) emojiCache.clear(); // can't grow without limit
    emojiCache.set(key, emoji);
  }
  return emoji;
}
