/**
 * What's left at home, without you having to delete things.
 *
 * - perishable (milk, bread, fruit): buying it again replaces the old one. After your usual
 *   number of days it becomes "probably finished".
 * - staple (rice, oil, flour): tracked as Full / Half / Low / Out. The level drops slowly
 *   based on how long a pack usually lasts you.
 * - count (cans, toilet paper): packs add up, as before.
 *
 * "Usual number of days" comes from your own purchase history (median gap between purchases,
 * after 3 purchases on different days). With less history nothing is predicted.
 */

import type { Item, Tracking } from "./types";
import { addDays, toISODate, todayISO } from "./utils";

/* ---------------------------------------------------------------- tracking */

const PERISHABLE_CATEGORIES = new Set(["Produce", "Dairy & Eggs", "Meat & Seafood", "Bakery"]);

/** Pantry staples bought in bulk sizes (≥ 500 g / 500 ml, or any kg / L) are tracked by level. */
function isBulk(unit: string | null | undefined) {
  const m = unit?.toLowerCase().match(/(\d+(?:[.,]\d+)?)?\s*(kg|g|l|ml|litres?|liters?)\b/);
  if (!m) return false;
  const amount = m[1] ? parseFloat(m[1].replace(",", ".")) : 1;
  return m[2] === "g" || m[2] === "ml" ? amount >= 500 : true;
}

export function defaultTracking(category: string, unit: string | null | undefined): Tracking {
  if (PERISHABLE_CATEGORIES.has(category)) return "perishable";
  if (category === "Pantry Staples" && isBulk(unit)) return "staple";
  return "count";
}

export const trackingOf = (i: Pick<Item, "tracking" | "category" | "unit">): Tracking =>
  i.tracking ?? defaultTracking(i.category, i.unit);

export const TRACKING_INFO: Record<Tracking, { label: string; hint: string; emoji: string }> = {
  perishable: { label: "Fresh", hint: "A new one replaces the old", emoji: "🥛" },
  staple: { label: "Staple", hint: "Track Full · Half · Low", emoji: "🍚" },
  count: { label: "Packs", hint: "New packs add up", emoji: "📦" },
};

/* ---------------------------------------------------------------- levels */

export const LEVELS = [
  { value: 1, label: "Full" },
  { value: 0.5, label: "Half" },
  { value: 0.25, label: "Low" },
  { value: 0, label: "Out" },
] as const;

/** Rounds an estimate to the nearest level people actually use. */
export function toLevel(x: number): number {
  if (x >= 0.75) return 1;
  if (x >= 0.375) return 0.5;
  if (x > 0.08) return 0.25;
  return 0;
}

export const levelLabel = (v: number) => LEVELS.find((l) => l.value === toLevel(v))?.label ?? "Out";

/* ---------------------------------------------------------------- dates */

/** Local calendar date of a date or timestamp. */
export const localDate = (v?: string | null) => (!v ? null : v.length === 10 ? v : toISODate(new Date(v)));

/** Whole days from a to b (both YYYY-MM-DD). */
export function daysBetween(a: string, b: string) {
  const [y1, m1, d1] = a.split("-").map(Number);
  const [y2, m2, d2] = b.split("-").map(Number);
  return Math.round((new Date(y2, m2 - 1, d2).getTime() - new Date(y1, m1 - 1, d1).getTime()) / 86_400_000);
}

const later = (a: string | null, b: string | null) => (!a ? b : !b ? a : a > b ? a : b);

export function ago(days: number) {
  if (days <= 0) return "today";
  if (days === 1) return "yesterday";
  if (days < 14) return `${days} days ago`;
  if (days < 60) return `${Math.round(days / 7)} weeks ago`;
  return `${Math.round(days / 30)} months ago`;
}

export function spanText(days: number) {
  const d = Math.max(1, Math.round(days));
  if (d < 14) return `${d} day${d === 1 ? "" : "s"}`;
  if (d < 60) return `${Math.round(d / 7)} weeks`;
  return `${Math.round(d / 30)} months`;
}

/* ---------------------------------------------------------------- stock */

export type StockStatus = "ok" | "low" | "probably" | "out";
export type CheckReason = "probably" | "soon" | "level" | "stale";

export type Stock = {
  tracking: Tracking;
  status: StockStatus;
  /** Staples: level to show now (estimated if it has dropped since it was last confirmed) */
  level: number | null;
  estimated: boolean;
  usageDays: number | null;
  /** Short explanation, e.g. "Bought 6 days ago · usually lasts ~5 days" */
  reason: string | null;
  /** Why it should be in the quick check (null = no need to ask) */
  check: CheckReason | null;
};

const STALE_DAYS: Record<Tracking, number> = { perishable: 21, staple: 60, count: 60 };
const RECENT_CONFIRM_DAYS = 2;

/**
 * Cached per item object (and day). Items are never changed in place (every change makes a new
 * object), so an unchanged item gives the same answer; the cache lets go of items no longer used.
 * Called for every tile, ring, sort comparison and banner on every render, so this matters.
 */
const stockCache = new WeakMap<Item, { today: string; stock: Stock }>();

export function stockOf(item: Item, today = todayISO()): Stock {
  const hit = stockCache.get(item);
  if (hit && hit.today === today) return hit.stock;
  const stock = computeStock(item, today);
  stockCache.set(item, { today, stock });
  return stock;
}

function computeStock(item: Item, today: string): Stock {
  const tracking = trackingOf(item);
  const qty = Number(item.quantity) || 0;
  const usage = item.usage_days != null && Number(item.usage_days) > 0 ? Number(item.usage_days) : null;
  const bought = item.purchase_date ?? localDate(item.created_at);
  const confirmed = localDate(item.confirmed_at);
  const lastSignal = later(bought, confirmed);
  const since = lastSignal ? Math.max(0, daysBetween(lastSignal, today)) : 0;
  const recentlyConfirmed = !!confirmed && daysBetween(confirmed, today) <= RECENT_CONFIRM_DAYS;
  const base = { tracking, usageDays: usage, estimated: false, reason: null, check: null } as const;

  /* ----- staples: level ----- */
  if (tracking === "staple") {
    const setLevel = item.level != null ? toLevel(Number(item.level)) : qty > 0 ? 1 : 0;
    if (setLevel <= 0 || qty <= 0) return { ...base, status: "out", level: 0 };

    const days = since;
    const estimate = usage ? setLevel - days / usage : setLevel;
    const level = Math.min(setLevel, toLevel(estimate));
    const estimated = level < setLevel;
    const status: StockStatus = usage && level === 0 ? "probably" : level <= 0.25 ? "low" : "ok";
    const reason = usage
      ? `${levelLabel(setLevel)} ${ago(days)} · a pack usually lasts ~${spanText(usage)}`
      : days >= STALE_DAYS.staple
        ? `Last checked ${ago(days)}`
        : null;
    const check: CheckReason | null = recentlyConfirmed
      ? null
      : status === "probably"
        ? "probably"
        : estimated
          ? "level"
          : !usage && days >= STALE_DAYS.staple
            ? "stale"
            : null;
    return { ...base, status, level, estimated, reason, check };
  }

  /* ----- perishables & packs: count + predicted finish ----- */
  if (qty <= 0) return { ...base, status: "out", level: null };
  let status: StockStatus = qty <= Number(item.low_threshold ?? 0) ? "low" : "ok";
  let check: CheckReason | null = null;
  let reason: string | null = null;
  let estimated = false;

  if (usage && bought) {
    let due = addDays(bought, Math.max(1, Math.round(usage * 1.1)));
    // "Still have it" pushes the next question out a bit
    if (confirmed && confirmed > bought) {
      const snooze = addDays(confirmed, Math.max(2, Math.round(usage * 0.35)));
      if (snooze > due) due = snooze;
    }
    const untilDue = daysBetween(today, due);
    const window = Math.max(1, Math.round(usage * 0.2));
    reason = `Bought ${ago(daysBetween(bought, today))} · usually lasts ~${spanText(usage)}`;
    if (untilDue <= 0) {
      status = "probably";
      estimated = true;
      check = "probably";
    } else if (untilDue <= window && !recentlyConfirmed) {
      check = "soon";
    }
  } else if (since >= STALE_DAYS[tracking] && !recentlyConfirmed) {
    check = "stale";
    reason = confirmed && confirmed === lastSignal ? `Last checked ${ago(since)}` : `Bought ${ago(since)}`;
  }

  return { ...base, status, level: null, estimated, reason, check };
}

/** Counts as "at home" for "Do I have…?" and the In stock tile. */
export const isInStock = (s: Stock) => s.status === "ok" || s.status === "low";

/** For "Learning…" hints: how many purchases (on different days) are recorded. */
export const purchasesSeen = (item: Item) => (Number(item.usage_samples ?? 0) > 0 ? Number(item.usage_samples) + 1 : item.purchase_date ? 1 : 0);

/* ---------------------------------------------------------------- shopping-list automation */

/** Changes when the item is bought or checked again, so each "finished" cycle is added once. */
export const autoKey = (item: Item) =>
  `${item.id}:${item.purchase_date ?? ""}:${item.confirmed_at ? Date.parse(item.confirmed_at) : ""}`;

/** Removed from the list by hand since it was last bought or checked. */
export function isDismissed(item: Item) {
  if (!item.list_dismissed_at) return false;
  const dismissed = Date.parse(item.list_dismissed_at);
  const bought = item.purchase_date ? new Date(`${item.purchase_date}T00:00:00`).getTime() : 0;
  const confirmed = item.confirmed_at ? Date.parse(item.confirmed_at) : 0;
  return dismissed >= Math.max(bought, confirmed);
}

/** Probably finished, or marked out recently enough that you'd still want it. */
export function shouldAutoList(item: Item, s: Stock, today = todayISO()) {
  if (s.status === "probably") return true;
  if (s.status !== "out") return false;
  const last = later(item.purchase_date, localDate(item.confirmed_at));
  return !!last && daysBetween(last, today) <= 45; // don't flood the list with things finished long ago
}

/* ---------------------------------------------------------------- freshness rings */

/**
 * How full the ring around an item is (0–1), and whether it's drawn dashed ("probably finished").
 * Staples: their level. Fresh food and packs with a learned usage rate: time since purchase.
 * Otherwise: full, or a short ring when it's at or below its "remind me" level.
 */
export function freshness(item: Item, s: Stock = stockOf(item), today = todayISO()): { f: number; dashed: boolean } {
  if (s.status === "out" || s.status === "probably") return { f: 0, dashed: true };
  if (s.tracking === "staple") return { f: s.level ?? 1, dashed: false };
  if (s.status === "low") return { f: 0.25, dashed: false };
  const bought = item.purchase_date ?? localDate(item.created_at);
  if (s.usageDays && bought) {
    const used = Math.max(0, daysBetween(bought, today)) / s.usageDays;
    return { f: Math.min(1, Math.max(0.12, 1 - used)), dashed: false };
  }
  return { f: 1, dashed: false };
}
