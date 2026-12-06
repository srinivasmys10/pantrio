"use client";

import { useMemo } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useAuth } from "./auth";
import { RECIPE_TTL_DAYS } from "./recipes-core";
import { enqueue, readOps, requestSync, uuid, type Op } from "./offline";
import { isInStock, stockOf } from "./stock";
import { supabase } from "./supabase";
import type { Item, Recipe, RecipeIngredient, RecipePrefs } from "./types";
import { addDays, matchesQuery, nameKey, todayISO } from "./utils";

export const RECIPES_KEY = ["recipes"];
const cacheKey = (uid: string) => `pantrio:recipes:${uid}`;

/** Unsaved ideas older than this are hidden (and deleted by the database). */
export const recipeCutoff = () => addDays(todayISO(), -RECIPE_TTL_DAYS);
const visible = (list: Recipe[]) => {
  const cutoff = recipeCutoff();
  return list.filter((r) => r.saved || r.created_at.slice(0, 10) >= cutoff);
};

function writeCache(uid: string | undefined, list: Recipe[] | undefined) {
  if (!uid || !list) return;
  try {
    localStorage.setItem(cacheKey(uid), JSON.stringify(list.slice(0, 120)));
  } catch {}
}

function readCache(uid: string): Recipe[] | undefined {
  try {
    const raw = localStorage.getItem(cacheKey(uid));
    return raw ? (JSON.parse(raw) as Recipe[]) : undefined;
  } catch {
    return undefined;
  }
}

/** Replays "I cooked this" changes that haven't synced yet. */
export function applyRecipeOps(list: Recipe[], ops: Op[]): Recipe[] {
  let out = list;
  for (const op of ops) {
    if (op.kind !== "recipe_cooked") continue;
    out = out.map((r) => {
      if (r.id !== op.recipeId) return r;
      const count = Math.max(0, (r.cooked_count ?? 0) + op.delta);
      return {
        ...r,
        cooked_count: count,
        last_cooked_at: op.delta > 0 ? new Date().toISOString() : count === 0 ? null : r.last_cooked_at,
        ...(op.saved === true ? { saved: true, saved_at: r.saved_at ?? new Date().toISOString() } : {}),
        ...(op.saved === false ? { saved: false, saved_at: null, saved_by: null } : {}),
      };
    });
  }
  return out;
}

/** Saved recipes and ideas from the last 8 weeks, newest first. Cached so they also show offline. */
export function useRecipes() {
  const uid = useAuth().user?.id;
  const query = useQuery({
    queryKey: RECIPES_KEY,
    enabled: !!uid,
    queryFn: async () => {
      const { data, error } = await supabase
        .from("recipes")
        .select("*")
        .or(`saved.eq.true,created_at.gte.${recipeCutoff()}`)
        .order("created_at", { ascending: false })
        .limit(150);
      if (error) throw error;
      const list = applyRecipeOps(data as Recipe[], readOps(uid!));
      writeCache(uid, list);
      return list;
    },
    initialData: () => (uid ? readCache(uid) : undefined),
    initialDataUpdatedAt: 0,
  });
  const recipes = useMemo(() => visible(query.data ?? []), [query.data]);
  return { ...query, recipes };
}

export function useRecipeActions() {
  const qc = useQueryClient();
  const uid = useAuth().user?.id;

  return useMemo(() => {
    const set = (fn: (old: Recipe[]) => Recipe[]) => {
      const next = fn(qc.getQueryData<Recipe[]>(RECIPES_KEY) ?? []);
      qc.setQueryData(RECIPES_KEY, next);
      writeCache(uid, next);
    };
    const needOnline = () => {
      if (!navigator.onLine) throw new Error("You're offline. This needs internet.");
    };

    return {
      /** Asks the AI for new ideas based on what's in the kitchen right now. */
      async generate(prefs: RecipePrefs): Promise<Recipe[]> {
        needOnline();
        const { data } = await supabase.auth.getSession();
        const token = data.session?.access_token;
        if (!token) throw new Error("Please sign in again");
        const res = await fetch("/api/recipes", {
          method: "POST",
          headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
          body: JSON.stringify({ ...prefs, today: todayISO(), locale: navigator.language || "en-AU" }),
        });
        const json = (await res.json().catch(() => null)) as { recipes?: Recipe[]; error?: string } | null;
        if (!res.ok) throw new Error(json?.error ?? "Couldn't get recipe ideas. Try again.");
        const list = json?.recipes ?? [];
        set((old) => [...list, ...old.filter((o) => !list.some((n) => n.id === o.id))]);
        return list;
      },

      /** Save keeps a recipe forever; unsave lets it expire 8 weeks after it was suggested. */
      async toggleSave(recipe: Recipe) {
        needOnline();
        const saved = !recipe.saved;
        const patch = { saved, saved_at: saved ? new Date().toISOString() : null, saved_by: saved ? (uid ?? null) : null };
        set((old) => old.map((r) => (r.id === recipe.id ? { ...r, ...patch } : r)));
        const { error } = await supabase.from("recipes").update(patch).eq("id", recipe.id);
        if (error) {
          set((old) => old.map((r) => (r.id === recipe.id ? recipe : r)));
          throw new Error(error.message);
        }
        return saved;
      },

      /** "I cooked this". Works offline: saved on the device and sent when there's a connection. */
      cooked(recipe: Recipe, save: boolean) {
        if (!uid) return;
        const op: Op = { id: uuid(), kind: "recipe_cooked", recipeId: recipe.id, delta: 1, saved: save ? true : null };
        enqueue(uid, op);
        set((old) => applyRecipeOps(old, [op]));
        requestSync();
      },

      /** Undo "I cooked this" (and the save it made, if any). */
      uncooked(recipe: Recipe, unsave: boolean) {
        if (!uid) return;
        const op: Op = { id: uuid(), kind: "recipe_cooked", recipeId: recipe.id, delta: -1, saved: unsave ? false : null };
        enqueue(uid, op);
        set((old) => applyRecipeOps(old, [op]));
        requestSync();
      },

      async remove(recipe: Recipe) {
        needOnline();
        set((old) => old.filter((r) => r.id !== recipe.id));
        const { error } = await supabase.from("recipes").delete().eq("id", recipe.id);
        if (error) {
          set((old) => [recipe, ...old].sort((a, b) => b.created_at.localeCompare(a.created_at)));
          throw new Error(error.message);
        }
      },
    };
  }, [qc, uid]);
}

/* ---------------------------------------------------------------- ingredient status (live) */

export type KitchenIndex = { byId: Map<string, Item>; inStock: Item[]; inStockIds: Set<string> };

export function kitchenIndex(items: Item[]): KitchenIndex {
  const today = todayISO();
  const inStock = items.filter((i) => isInStock(stockOf(i, today)));
  return { byId: new Map(items.map((i) => [i.id, i])), inStock, inStockIds: new Set(inStock.map((i) => i.id)) };
}

/**
 * have  · in your kitchen now
 * used  · it was at home when suggested, but it's finished since
 * need  · not in your kitchen: buy it
 * basic · water / salt / pepper / oil: assumed you have it
 */
export type IngredientStatus = "have" | "used" | "need" | "basic";
export type IngredientState = { status: IngredientStatus; item?: Item };

export function ingredientState(ing: RecipeIngredient, k: KitchenIndex): IngredientState {
  const byName = () =>
    k.inStock.find((i) => {
      const key = nameKey(i.name);
      return key === nameKey(ing.name) || (!!ing.item_name && key === nameKey(ing.item_name)) || matchesQuery(i.name, ing.name);
    });

  if (ing.item_id) {
    const item = k.byId.get(ing.item_id);
    if (item && k.inStockIds.has(item.id)) return { status: "have", item };
    const other = byName();
    if (other) return { status: "have", item: other };
    if (item) return { status: "used", item };
  } else {
    const other = byName();
    if (other) return { status: "have", item: other };
  }
  return { status: ing.basic ? "basic" : "need" };
}

export type IngredientRow = { ing: RecipeIngredient; state: IngredientState };

export function summarize(recipe: Recipe, k: KitchenIndex) {
  const rows: IngredientRow[] = recipe.ingredients.map((ing) => ({ ing, state: ingredientState(ing, k) }));
  const missing = (r: IngredientRow) => r.state.status === "need" || r.state.status === "used";
  return {
    rows,
    have: rows.filter((r) => r.state.status === "have"),
    toBuy: rows.filter((r) => missing(r) && !r.ing.optional),
    optional: rows.filter((r) => missing(r) && r.ing.optional),
    basics: rows.filter((r) => r.state.status === "basic"),
  };
}
