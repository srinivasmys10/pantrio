"use client";

/**
 * Weekly menu, shared by the household. Works offline like the shopping list: changes show
 * instantly, are saved on the device and synced in the background, and everyone sees them live.
 * Each week is loaded (and cached on the device) on its own.
 */

import { useMemo, useSyncExternalStore } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useAuth } from "./auth";
import { enqueueMany, readOps, requestSync, uuid, type Op } from "./offline";
import { summarize, useRecipes, type KitchenIndex } from "./recipes";
import { stockOf, trackingOf } from "./stock";
import { isOnList } from "./shopping";
import { supabase } from "./supabase";
import type { Item, ListEntry, Meal, PlanEntry, PlanKind, PlanPatch, Recipe } from "./types";
import { addDays, containsWords, emojiFor, nameKey, titleCase, toISODate } from "./utils";

/* ---------------------------------------------------------------- meals */

export const MEALS: Meal[] = ["breakfast", "lunch", "dinner"];
export const DEFAULT_MEALS: Meal[] = ["lunch", "dinner"]; // nothing chosen: one dish for lunch and dinner
export const MEAL_LABEL: Record<Meal, string> = { breakfast: "Breakfast", lunch: "Lunch", dinner: "Dinner" };

/** In breakfast → lunch → dinner order, without repeats. Empty or unknown = lunch and dinner. */
export function normalizeMeals(meals: readonly string[] | null | undefined): Meal[] {
  const set = new Set(meals ?? []);
  const out = MEALS.filter((m) => set.has(m));
  return out.length ? out : [...DEFAULT_MEALS];
}

/** "Lunch & dinner", "Breakfast", "Breakfast, lunch & dinner" */
export function mealsLabel(meals: readonly Meal[]) {
  const names = normalizeMeals(meals).map((m, i) => (i === 0 ? MEAL_LABEL[m] : MEAL_LABEL[m].toLowerCase()));
  return names.length === 1 ? names[0] : `${names.slice(0, -1).join(", ")} & ${names[names.length - 1]}`;
}

/** An emoji for a dish typed in by hand ("Spaghetti bolognese" → 🍝), or a plate. */
export function dishEmoji(title: string) {
  const e = emojiFor(title);
  return e === "🛒" ? "🍽️" : e;
}

/* ---------------------------------------------------------------- weeks */

export type WeekStart = "monday" | "sunday";
const WEEK_START_KEY = "pantrio:week-start"; // per device, like the theme

const parse = (iso: string) => {
  const [y, m, d] = iso.split("-").map(Number);
  return new Date(y, m - 1, d);
};

/** First day of the week that `iso` is in. */
export function weekStartOf(iso: string, start: WeekStart) {
  const first = start === "sunday" ? 0 : 1;
  return addDays(iso, -((parse(iso).getDay() - first + 7) % 7));
}

export const weekDays = (start: string) => Array.from({ length: 7 }, (_, i) => addDays(start, i));

/** "7–13 Dec" (or "29 Dec 2026 – 4 Jan 2027" across a year), in the device's language. */
export function weekLabel(start: string) {
  const s = parse(start);
  const e = parse(addDays(start, 6));
  const thisYear = new Date().getFullYear();
  const opts: Intl.DateTimeFormatOptions = { day: "numeric", month: "short" };
  if (s.getFullYear() !== thisYear || e.getFullYear() !== thisYear) opts.year = "numeric";
  const fmt = new Intl.DateTimeFormat(undefined, opts);
  try {
    return fmt.formatRange(s, e);
  } catch {
    return `${fmt.format(s)} – ${fmt.format(e)}`;
  }
}

/** "This week", "Next week", "Last week", "In 3 weeks", "3 weeks ago" */
export function weekName(start: string, today: string, pref: WeekStart) {
  const diff = Math.round((parse(start).getTime() - parse(weekStartOf(today, pref)).getTime()) / (7 * 86_400_000));
  if (diff === 0) return "This week";
  if (diff === 1) return "Next week";
  if (diff === -1) return "Last week";
  return diff > 0 ? `In ${diff} weeks` : `${-diff} weeks ago`;
}

/** { weekday: "Mon", date: "7", long: "Monday 7 December" } */
export function dayParts(iso: string) {
  const d = parse(iso);
  return {
    weekday: d.toLocaleDateString(undefined, { weekday: "short" }),
    date: String(d.getDate()),
    long: d.toLocaleDateString(undefined, { weekday: "long", day: "numeric", month: "long" }),
  };
}

/* Meal plan preferences (Settings → Meal plan). Saved on this device only, shared across open tabs. */

function devicePref<T extends string>(key: string, fallback: T, valid: readonly T[]) {
  const listeners = new Set<() => void>();
  let unsaved = fallback; // when the browser blocks storage
  const read = (): T => {
    try {
      const v = localStorage.getItem(key);
      return valid.includes(v as T) ? (v as T) : fallback;
    } catch {
      return unsaved;
    }
  };
  const set = (value: T) => {
    unsaved = value;
    try {
      if (value === fallback) localStorage.removeItem(key);
      else localStorage.setItem(key, value);
    } catch {}
    listeners.forEach((l) => l());
  };
  if (typeof window !== "undefined") {
    window.addEventListener("storage", (e) => {
      if (e.key === key || e.key === null) listeners.forEach((l) => l());
    });
  }
  const subscribe = (cb: () => void) => {
    listeners.add(cb);
    return () => void listeners.delete(cb);
  };
  const usePref = () => useSyncExternalStore(subscribe, read, () => fallback);
  return { set, usePref };
}

const weekStartPref = devicePref<WeekStart>(WEEK_START_KEY, "monday", ["monday", "sunday"]);
export const setWeekStart = weekStartPref.set;
export const useWeekStart = weekStartPref.usePref;

/** How you move between weeks: arrows (one week at a time) or a month calendar. */
export type WeekNav = "arrows" | "calendar";
const weekNavPref = devicePref<WeekNav>("pantrio:week-nav", "arrows", ["arrows", "calendar"]);
export const setWeekNav = weekNavPref.set;
export const useWeekNav = weekNavPref.usePref;

/* ---------------------------------------------------------------- loading */

export const PLAN_KEY = ["meal-plan"];
const weekKey = (start: string) => [...PLAN_KEY, start];
const CACHE_PREFIX = (uid: string) => `pantrio:plan:${uid}:`;
const MAX_CACHED_WEEKS = 12;

const isPlanOp = (op: Op) => op.kind === "plan_insert" || op.kind === "plan_update" || op.kind === "plan_delete";

const mealRank = (e: PlanEntry) => MEALS.indexOf(normalizeMeals(e.meals)[0]);

/** Day, then breakfast → lunch → dinner, then the order they were added in. */
export function sortPlan(list: PlanEntry[]) {
  return [...list].sort(
    (a, b) => a.day.localeCompare(b.day) || mealRank(a) - mealRank(b) || a.position - b.position || a.created_at.localeCompare(b.created_at),
  );
}

/** Replays changes not synced yet on top of one week, and keeps only that week's dishes. */
export function applyPlanOps(list: PlanEntry[], ops: Op[], start: string): PlanEntry[] {
  const end = addDays(start, 6);
  let out = list;
  for (const op of ops) {
    if (op.kind === "plan_insert") {
      if (!out.some((e) => e.id === op.row.id)) out = [...out, op.row];
    } else if (op.kind === "plan_update") {
      if (out.some((e) => e.id === op.entryId)) out = out.map((e) => (e.id === op.entryId ? { ...e, ...op.patch } : e));
      else if (op.row) out = [...out, { ...op.row, ...op.patch }]; // moved here from another week
    } else if (op.kind === "plan_delete") {
      out = out.filter((e) => e.id !== op.entryId);
    }
  }
  return sortPlan(out.filter((e) => e.day >= start && e.day <= end));
}

function readCache(uid: string, start: string): PlanEntry[] | undefined {
  try {
    const raw = localStorage.getItem(CACHE_PREFIX(uid) + start);
    return raw ? (JSON.parse(raw) as PlanEntry[]) : undefined;
  } catch {
    return undefined;
  }
}

function writeCache(uid: string, start: string, rows: PlanEntry[]) {
  try {
    localStorage.setItem(CACHE_PREFIX(uid) + start, JSON.stringify(rows));
    // Keep the weeks closest to now; drop the rest so the cache can't grow forever.
    const today = toISODate(new Date());
    const keys = Object.keys(localStorage).filter((k) => k.startsWith(CACHE_PREFIX(uid)));
    if (keys.length > MAX_CACHED_WEEKS) {
      const distance = (k: string) => Math.abs(parse(k.slice(CACHE_PREFIX(uid).length)).getTime() - parse(today).getTime());
      keys.sort((a, b) => distance(a) - distance(b)).slice(MAX_CACHED_WEEKS).forEach((k) => localStorage.removeItem(k));
    }
  } catch {}
}

/** The dishes planned for the week starting on `start`. Cached so it also shows offline. */
export function useWeekPlan(start: string) {
  const uid = useAuth().user?.id;
  return useQuery({
    queryKey: weekKey(start),
    enabled: !!uid,
    queryFn: async () => {
      const { data, error } = await supabase
        .from("meal_plan")
        .select("*")
        .gte("day", start)
        .lte("day", addDays(start, 6))
        .order("day")
        .order("position");
      if (error) throw error;
      const rows = (data as PlanEntry[]).map((e) => ({ ...e, meals: normalizeMeals(e.meals) }));
      writeCache(uid!, start, rows);
      return applyPlanOps(rows, readOps(uid!), start);
    },
    initialData: () => {
      if (!uid) return undefined;
      const base = readCache(uid, start);
      const ops = readOps(uid);
      return base || ops.some(isPlanOp) ? applyPlanOps(base ?? [], ops, start) : undefined;
    },
    initialDataUpdatedAt: 0,
  });
}

/** Days between `from` and `to` that have something planned: the dots on the calendar. */
export function usePlannedDays(from: string, to: string) {
  const uid = useAuth().user?.id;
  return useQuery({
    queryKey: [...PLAN_KEY, "days", from, to],
    enabled: !!uid,
    staleTime: 60_000,
    queryFn: async () => {
      const { data, error } = await supabase.from("meal_plan").select("day").gte("day", from).lte("day", to).limit(1000);
      if (error) throw error;
      return [...new Set((data as { day: string }[]).map((r) => r.day))];
    },
  });
}

/**
 * The recipes a week's dishes link to. Includes older ideas the recipe list no longer loads
 * (ideas stay in the database while they're on the menu).
 */
export function usePlanRecipes(entries: PlanEntry[]) {
  const { data: loaded } = useRecipes();
  const missing = useMemo(() => {
    const have = new Set((loaded ?? []).map((r) => r.id));
    return [...new Set(entries.map((e) => e.recipe_id).filter((id): id is string => !!id && !have.has(id)))].sort();
  }, [entries, loaded]);

  const extra = useQuery({
    queryKey: ["plan-recipes", missing.join(",")],
    enabled: missing.length > 0 && !!loaded,
    staleTime: 5 * 60_000,
    queryFn: async () => {
      const { data, error } = await supabase.from("recipes").select("*").in("id", missing);
      if (error) throw error;
      return data as Recipe[];
    },
  });

  return useMemo(() => {
    const map = new Map<string, Recipe>();
    for (const r of loaded ?? []) map.set(r.id, r);
    for (const r of extra.data ?? []) map.set(r.id, r);
    return map;
  }, [loaded, extra.data]);
}

/** After a recipe is renamed: its dishes on the menu (every week) show the new name and icon. */
export async function syncRecipeDishes(recipeId: string, title: string, emoji: string | null) {
  const { error } = await supabase
    .from("meal_plan")
    .update({ title, emoji: emoji || dishEmoji(title) })
    .eq("recipe_id", recipeId)
    .eq("kind", "recipe");
  return !error; // not critical: the dish still opens the right recipe
}

/* ---------------------------------------------------------------- smart hints */

/** Kitchen items a planned (not yet cooked) dish will use, from `fromDay` on. */
function plannedItemIds(entries: PlanEntry[], recipes: Map<string, Recipe>, kitchen: KitchenIndex, fromDay: string) {
  const ids = new Set<string>();
  for (const e of entries) {
    if (e.day < fromDay || e.cooked_at || e.kind === "eating_out") continue;
    const r = e.recipe_id ? recipes.get(e.recipe_id) : undefined;
    if (r) {
      for (const row of summarize(r, kitchen).have) if (row.state.item) ids.add(row.state.item.id);
    } else {
      // A dish typed in: "Spinach pie" counts as using the spinach
      for (const item of kitchen.inStock) if (containsWords(e.title, item.name)) ids.add(item.id);
    }
  }
  return ids;
}

export type UseUpItem = { item: Item; by: string | null }; // by: use-by date, or null for "probably soon"

/**
 * Fresh food that will go off by the end of the week and isn't in any planned dish yet.
 * Uses the use-by date when you entered one, otherwise "usually finished by now" from your history.
 * Frozen food is left out.
 */
export function toUseUp(entries: PlanEntry[], recipes: Map<string, Recipe>, kitchen: KitchenIndex, today: string, weekEnd: string): UseUpItem[] {
  const planned = plannedItemIds(entries, recipes, kitchen, today);
  const out: UseUpItem[] = [];
  for (const item of kitchen.inStock) {
    if (planned.has(item.id) || item.location === "freezer") continue;
    const exp = item.expiry_date;
    if (exp) {
      if (exp >= today && exp <= weekEnd) out.push({ item, by: exp });
    } else if (trackingOf(item) === "perishable" && stockOf(item, today).check === "soon") {
      out.push({ item, by: null });
    }
  }
  return out.sort((a, b) => (a.by ?? "9999").localeCompare(b.by ?? "9999") || a.item.name.localeCompare(b.item.name)).slice(0, 6);
}

export type Defrost = { item: Item; dishes: string[] };

/** Frozen ingredients that `day`'s dishes need: take them out the night before. */
export function defrostFor(entries: PlanEntry[], day: string, recipes: Map<string, Recipe>, kitchen: KitchenIndex): Defrost[] {
  const out = new Map<string, Defrost>();
  for (const e of entries) {
    if (e.day !== day || e.cooked_at || !e.recipe_id) continue;
    const r = recipes.get(e.recipe_id);
    if (!r) continue;
    for (const row of summarize(r, kitchen).have) {
      const item = row.state.item;
      if (!item || item.location !== "freezer") continue;
      const d = out.get(item.id) ?? { item, dishes: [] };
      if (!d.dishes.includes(e.title)) d.dishes.push(e.title);
      out.set(item.id, d);
    }
  }
  return [...out.values()];
}

/** Frozen food tomorrow's dishes need (tomorrow can be in next week). */
export function useDefrostTomorrow(kitchen: KitchenIndex) {
  const pref = useWeekStart();
  const tomorrow = addDays(toISODate(new Date()), 1);
  const { data } = useWeekPlan(weekStartOf(tomorrow, pref));
  const entries = useMemo(() => (data ?? []).filter((e) => e.day === tomorrow), [data, tomorrow]);
  const recipes = usePlanRecipes(entries);
  const list = useMemo(() => defrostFor(entries, tomorrow, recipes, kitchen), [entries, tomorrow, recipes, kitchen]);
  return { tomorrow, list };
}

/** Days from `fromDay` to the end of the week with no lunch or dinner planned (breakfast-only days count as empty). */
export function emptyDays(days: string[], entries: PlanEntry[], fromDay: string) {
  const covered = new Set(entries.filter((e) => e.meals.some((m) => m !== "breakfast")).map((e) => e.day));
  return days.filter((d) => d >= fromDay && !covered.has(d));
}

/** The week as plain text, for sharing in a message. */
export function weekText(start: string, entries: PlanEntry[], memberName: (id: string) => string | null) {
  const lines = [`🗓️ Our menu · ${weekLabel(start)}`, ""];
  for (const day of weekDays(start)) {
    const dishes = entries.filter((e) => e.day === day);
    const { weekday, date } = dayParts(day);
    if (!dishes.length) {
      lines.push(`${weekday} ${date}: –`);
      continue;
    }
    const parts = dishes.map((e) => {
      const what = e.kind === "leftovers" && e.title !== "Leftovers" ? `Leftovers: ${e.title}` : e.title;
      const cook = e.cook_id ? memberName(e.cook_id) : null;
      return `${e.emoji ?? "🍽️"} ${what} (${mealsLabel(e.meals).toLowerCase()}${cook ? `, ${cook} cooking` : ""})`;
    });
    lines.push(`${weekday} ${date}: ${parts.join(" · ")}`);
  }
  lines.push("", "Planned with Pantrio");
  return lines.join("\n");
}

/* ---------------------------------------------------------------- changes */

export type NewDish = {
  day: string;
  meals?: Meal[];
  recipe?: Recipe | null;
  recipeId?: string | null; // instead of `recipe`, e.g. when copying a week
  title?: string; // for a dish typed in, leftovers or eating out
  emoji?: string | null;
  note?: string | null;
  kind?: PlanKind;
  cookId?: string | null; // who's cooking
};

/** A week's dishes moved `days` on (7 = the next week), skipping ones already planned on that day. */
export function copyFromWeek(source: PlanEntry[], existing: PlanEntry[], days = 7): NewDish[] {
  const have = new Set(existing.map((e) => `${e.day}|${nameKey(e.title)}`));
  const out: NewDish[] = [];
  for (const e of source) {
    const day = addDays(e.day, days);
    const key = `${day}|${nameKey(e.title)}`;
    if (have.has(key)) continue;
    have.add(key);
    out.push({ day, meals: e.meals, recipeId: e.recipe_id, title: e.title, emoji: e.emoji, note: e.note, kind: e.kind, cookId: e.cook_id });
  }
  return out;
}

/* ---------------------------------------------------------------- shopping for the week */

export type ShopLine = {
  key: string;
  name: string;
  item: Item | null; // kitchen item it's for, if any (finished since)
  amounts: string[]; // "200 g", "1 cup"
  meals: string[]; // "Thu dinner", "Sat lunch & dinner"
  onList: boolean;
};

export type WeekShopping = {
  lines: ShopLine[];
  toAdd: ShopLine[]; // not on the shopping list yet
  dishes: number; // dishes with a recipe that were checked
  noRecipe: PlanEntry[]; // typed-in dishes: add their ingredients yourself
  loading: number; // recipes not loaded yet
};

/**
 * What's missing for the dishes still to cook from `fromDay` on. Each ingredient appears once,
 * with every meal it's for. Leftovers, eating out and dishes already cooked are skipped.
 */
export function weekShopping(
  entries: PlanEntry[],
  recipes: Map<string, Recipe>,
  kitchen: KitchenIndex,
  list: ListEntry[],
  fromDay: string,
): WeekShopping {
  const lines = new Map<string, ShopLine>();
  const noRecipe: PlanEntry[] = [];
  let dishes = 0;
  let loading = 0;

  for (const e of sortPlan(entries)) {
    if (e.day < fromDay || e.cooked_at || e.kind === "leftovers" || e.kind === "eating_out") continue;
    if (!e.recipe_id) {
      noRecipe.push(e);
      continue;
    }
    const recipe = recipes.get(e.recipe_id);
    if (!recipe) {
      loading++;
      continue;
    }
    dishes++;
    const label = `${dayParts(e.day).weekday} ${mealsLabel(e.meals).toLowerCase()}`;
    for (const row of summarize(recipe, kitchen).toBuy) {
      const name = row.state.item?.name ?? titleCase(row.ing.name);
      const key = nameKey(name);
      const line = lines.get(key) ?? { key, name, item: row.state.item ?? null, amounts: [], meals: [], onList: isOnList(list, name) };
      if (row.ing.amount && !line.amounts.includes(row.ing.amount)) line.amounts.push(row.ing.amount);
      if (!line.meals.includes(label)) line.meals.push(label);
      lines.set(key, line);
    }
  }

  const all = [...lines.values()].sort((a, b) => Number(a.onList) - Number(b.onList) || a.name.localeCompare(b.name));
  return { lines: all, toAdd: all.filter((l) => !l.onList), dishes, noRecipe, loading };
}

export function usePlanActions() {
  const qc = useQueryClient();
  const uid = useAuth().user?.id;
  const weekStart = useWeekStart();

  return useMemo(() => {
    /** Applies changes to every week on screen, saves them on the device and syncs them. */
    const commit = (ops: Op[]) => {
      if (!uid || !ops.length) return;
      enqueueMany(uid, ops); // one write to the device for the whole change
      for (const [key, data] of qc.getQueriesData<PlanEntry[]>({ queryKey: PLAN_KEY })) {
        const start = key[1];
        // Week lists only (["meal-plan", "2026-12-07"]); the calendar's day lists refresh from the server
        if (data && key.length === 2 && typeof start === "string" && /^\d{4}-\d{2}-\d{2}$/.test(start))
          qc.setQueryData<PlanEntry[]>(key, applyPlanOps(data, ops, start));
      }
      requestSync();
    };

    const dayEntries = (day: string) =>
      (qc.getQueryData<PlanEntry[]>(weekKey(weekStartOf(day, weekStart))) ?? []).filter((e) => e.day === day);
    const nextPosition = (day: string) => Math.max(-1, ...dayEntries(day).map((e) => e.position)) + 1;

    const build = (d: NewDish, position: number): PlanEntry | null => {
      const title = (d.recipe?.title ?? d.title ?? "").trim().replace(/\s+/g, " ").slice(0, 120);
      if (!uid || !title) return null;
      const recipeId = d.recipe?.id ?? d.recipeId ?? null;
      return {
        id: uuid(),
        day: d.day,
        meals: normalizeMeals(d.meals),
        kind: d.kind ?? (recipeId ? "recipe" : "custom"),
        recipe_id: recipeId,
        title,
        emoji: d.emoji || d.recipe?.emoji || dishEmoji(title),
        note: d.note?.trim().slice(0, 200) || null,
        position,
        cook_id: d.cookId ?? null,
        cooked_at: null,
        added_by: uid,
        created_at: new Date().toISOString(),
      };
    };

    return {
      /** Puts a dish on a day. Returns it, or null if there's nothing to add. */
      add(d: NewDish): PlanEntry | null {
        const row = build(d, nextPosition(d.day));
        if (row) commit([{ id: uuid(), kind: "plan_insert", row }]);
        return row;
      },

      /** Several dishes at once (e.g. copying last week). Returns the ones added. */
      addMany(list: NewDish[]): PlanEntry[] {
        const next = new Map<string, number>();
        const rows: PlanEntry[] = [];
        for (const d of list) {
          const position = next.get(d.day) ?? nextPosition(d.day);
          const row = build(d, position);
          if (!row) continue;
          next.set(d.day, position + 1);
          rows.push(row);
        }
        commit(rows.map((row): Op => ({ id: uuid(), kind: "plan_insert", row })));
        return rows;
      },

      /** Ticks a dish off as cooked (or not). */
      setCooked(entry: PlanEntry, cooked: boolean) {
        const cooked_at = cooked ? new Date().toISOString() : null;
        commit([{ id: uuid(), kind: "plan_update", entryId: entry.id, patch: { cooked_at }, row: { ...entry, cooked_at } }]);
      },

      /** Changes meals, note, name or day (moving it to the end of the new day). */
      update(entry: PlanEntry, patch: PlanPatch) {
        const clean: PlanPatch = { ...patch };
        if (clean.meals) clean.meals = normalizeMeals(clean.meals);
        if (clean.title !== undefined) clean.title = clean.title.trim().replace(/\s+/g, " ").slice(0, 120) || entry.title;
        if (clean.note !== undefined) clean.note = clean.note?.trim().slice(0, 200) || null;
        if (clean.day && clean.day !== entry.day) clean.position = nextPosition(clean.day);
        if (!Object.keys(clean).length) return;
        commit([{ id: uuid(), kind: "plan_update", entryId: entry.id, patch: clean, row: { ...entry, ...clean } }]);
      },

      remove(entry: PlanEntry) {
        commit([{ id: uuid(), kind: "plan_delete", entryId: entry.id }]);
      },

      removeMany(entries: PlanEntry[]) {
        commit(entries.map((e): Op => ({ id: uuid(), kind: "plan_delete", entryId: e.id })));
      },

      /** Undo a removal: puts the same dish back. */
      restore(entry: PlanEntry) {
        commit([{ id: uuid(), kind: "plan_insert", row: entry }]);
      },
    };
  }, [qc, uid, weekStart]);
}
