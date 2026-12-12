"use client";

import { useMemo } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useAuth } from "./auth";
import type { EngineerCard } from "./engineer-card";
import { RECIPE_TTL_DAYS } from "./recipes-core";
import { enqueue, readOps, requestSync, uuid, type Op } from "./offline";
import { isInStock, stockOf } from "./stock";
import { postToApi } from "./retry";
import { readSaved, saveLater } from "./saved";
import { supabase } from "./supabase";
import { accessToken } from "./token";
import type { DictatedDraft, Item, Recipe, RecipeIngredient, RecipePrefs, RecipeSource } from "./types";
import { addDays, nameKey, todayISO, tokens } from "./utils";

export const RECIPES_KEY = ["recipes"];
const cacheKey = (uid: string) => `pantrio:recipes:${uid}`;

/** Your own recipe (dictated, typed or from a photo): always kept, can't be "unsaved". */
export const isOwn = (r: Pick<Recipe, "source">) => r.source === "dictated" || r.source === "photo";

/** Unsaved ideas older than this are hidden (and deleted by the database). */
export const recipeCutoff = () => addDays(todayISO(), -RECIPE_TTL_DAYS);
const visible = (list: Recipe[]) => {
  const cutoff = recipeCutoff();
  return list.filter((r) => r.saved || isOwn(r) || r.created_at.slice(0, 10) >= cutoff);
};

/** Saved when the browser is idle: every recipe action rewrites the list, so several in a row become one save. */
function writeCache(uid: string | undefined, list: Recipe[] | undefined) {
  if (uid && list) saveLater(cacheKey(uid), list.slice(0, 120));
}

const readCache = (uid: string) => readSaved<Recipe[]>(cacheKey(uid));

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
      async generate(prefs: RecipePrefs, count?: number): Promise<Recipe[]> {
        needOnline();
        const token = await accessToken();
        if (!token) throw new Error("Please sign in again");
        const res = await postToApi(
          "/api/recipes",
          {
            headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
            body: JSON.stringify({ ...prefs, ...(count ? { count } : {}), today: todayISO(), locale: navigator.language || "en-AU" }),
          },
          55_000, // the server gives up on the AI after 40 s
        );
        const json = (await res.json().catch(() => null)) as { recipes?: Recipe[]; error?: string } | null;
        if (!res.ok) throw new Error(json?.error ?? "Couldn't get recipe ideas. Try again.");
        const list = json?.recipes ?? [];
        set((old) => [...list, ...old.filter((o) => !list.some((n) => n.id === o.id))]);
        return list;
      },

      /** Reads a recipe you dictated (or typed in your own words). Returns a draft to check; nothing is saved yet. */
      async readDictated(text: string): Promise<{ recipe: DictatedDraft; unclear: string[] }> {
        needOnline();
        const token = await accessToken();
        if (!token) throw new Error("Please sign in again");
        const res = await postToApi(
          "/api/recipes/dictate",
          {
            headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
            body: JSON.stringify({ text, locale: navigator.language || "en-AU" }),
          },
          40_000,
        );
        const json = (await res.json().catch(() => null)) as { recipe?: DictatedDraft; unclear?: string[]; error?: string } | null;
        if (!res.ok || !json?.recipe) throw new Error(json?.error ?? "Couldn't read that recipe. Try again.");
        return { recipe: json.recipe, unclear: json.unclear ?? [] };
      },

      /**
       * Reads a recipe from photos (a cookbook page, a handwritten card). Several photos are pages of
       * the same recipe, in order. Returns a draft to check; nothing is saved yet.
       */
      async readPhotos(photos: Blob[], note?: string): Promise<{ recipe: DictatedDraft; unclear: string[]; others: string[] }> {
        needOnline();
        const token = await accessToken();
        if (!token) throw new Error("Please sign in again");
        const body = new FormData();
        photos.forEach((p, i) => body.append("image", p, `page-${i + 1}.jpg`));
        body.append("locale", navigator.language || "en-AU");
        if (note?.trim()) body.append("note", note.trim());
        const res = await postToApi("/api/recipes/photo", { headers: { Authorization: `Bearer ${token}` }, body }, 55_000);
        const json = (await res.json().catch(() => null)) as
          | { recipe?: DictatedDraft; unclear?: string[]; others?: string[]; error?: string }
          | null;
        if (!res.ok || !json?.recipe) {
          if (res.status === 413 && !json) throw new Error("The photos are too large. Try fewer pages, or one at a time.");
          throw new Error(json?.error ?? "Couldn't read that photo. Try again.");
        }
        return { recipe: json.recipe, unclear: json.unclear ?? [], others: json.others ?? [] };
      },

      /**
       * Turns a recipe into an engineer's card ("Cooking for Engineers" table). The server saves it on the recipe,
       * so the whole household sees it, also offline. `warning` is set when it couldn't be kept.
       */
      async makeCard(recipe: Recipe): Promise<{ card: EngineerCard; warning?: string }> {
        needOnline();
        const token = await accessToken();
        if (!token) throw new Error("Please sign in again");
        const res = await postToApi(
          "/api/recipes/card",
          {
            headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
            body: JSON.stringify({ recipeId: recipe.id, locale: navigator.language || "en-AU" }),
          },
          40_000, // the server gives up on the AI after 25 s
        );
        const json = (await res.json().catch(() => null)) as { card?: EngineerCard; warning?: string; error?: string } | null;
        if (!res.ok || !json?.card) throw new Error(json?.error ?? "Couldn't make the card. Try again.");
        const card = json.card;
        set((old) => old.map((r) => (r.id === recipe.id ? { ...r, engineer_card: card } : r)));
        return { card, warning: json.warning };
      },

      /** Saves your own recipe to the household's saved recipes. */
      async saveOwn(draft: DictatedDraft, source: Exclude<RecipeSource, "ai"> = "dictated"): Promise<Recipe> {
        needOnline();
        const now = new Date().toISOString();
        const { data, error } = await supabase
          .from("recipes")
          .insert({
            batch_id: uuid(),
            title: draft.title.trim().slice(0, 120),
            summary: draft.summary?.trim() || null,
            emoji: draft.emoji || null,
            minutes: draft.minutes,
            servings: draft.servings,
            ingredients: draft.ingredients,
            steps: draft.steps,
            tags: draft.tags,
            based_on: [],
            saved: true,
            saved_at: now,
            saved_by: uid ?? null,
            source,
          })
          .select("*")
          .single();
        if (error) {
          throw new Error(
            /source/.test(error.message)
              ? "Saving your own recipes needs a database update: run the latest supabase/schema.sql in Supabase (safe to re-run)."
              : error.message,
          );
        }
        const saved = data as Recipe;
        set((old) => [saved, ...old.filter((o) => o.id !== saved.id)]);
        return saved;
      },

      /**
       * Saves changes to a recipe, for the whole household. Editing an unsaved idea also saves it,
       * so the changes aren't deleted with it after 8 weeks.
       */
      async update(recipe: Recipe, draft: DictatedDraft): Promise<Recipe> {
        needOnline();
        const keep = recipe.saved || isOwn(recipe);
        const patch = {
          title: draft.title.trim().replace(/\s+/g, " ").slice(0, 120),
          summary: draft.summary?.trim() || null,
          emoji: draft.emoji?.trim() || null,
          minutes: draft.minutes,
          servings: draft.servings,
          tags: draft.tags,
          ingredients: draft.ingredients,
          steps: draft.steps,
          ...(keep ? {} : { saved: true, saved_at: new Date().toISOString(), saved_by: uid ?? null }),
        };
        set((old) => old.map((r) => (r.id === recipe.id ? { ...r, ...patch } : r)));
        const { data, error } = await supabase.from("recipes").update(patch).eq("id", recipe.id).select("*").single();
        if (error || !data) {
          set((old) => old.map((r) => (r.id === recipe.id ? recipe : r)));
          throw new Error(error?.code === "PGRST116" ? "This recipe isn't in your household any more." : (error?.message ?? "Try again."));
        }
        const updated = data as Recipe;
        set((old) => old.map((r) => (r.id === updated.id ? updated : r)));
        return updated;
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

/** An in-stock item with its name already normalised, so matching ingredients is a cheap compare. */
type KeyedItem = { item: Item; key: string; words: Set<string> };

export type KitchenIndex = {
  byId: Map<string, Item>;
  inStock: Item[];
  inStockIds: Set<string>;
  /** Filled in by kitchenIndex(); worked out on first use for an index built by hand. */
  keyed?: KeyedItem[];
};

const keyItems = (items: Item[]): KeyedItem[] => items.map((item) => ({ item, key: nameKey(item.name), words: new Set(tokens(item.name)) }));

// Several components build the index for the same item list on one screen (Today builds it 5 times):
// one per list (and day) is enough. Lists are never changed in place, and unused ones are let go.
const kitchenCache = new WeakMap<Item[], { today: string; index: KitchenIndex }>();

export function kitchenIndex(items: Item[]): KitchenIndex {
  const today = todayISO();
  const hit = kitchenCache.get(items);
  if (hit && hit.today === today) return hit.index;
  const inStock = items.filter((i) => isInStock(stockOf(i, today)));
  const index: KitchenIndex = {
    byId: new Map(items.map((i) => [i.id, i])),
    inStock,
    inStockIds: new Set(inStock.map((i) => i.id)),
    keyed: keyItems(inStock),
  };
  kitchenCache.set(items, { today, index });
  return index;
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
  // Same rules (and the same first match) as before, but each kitchen name is normalised once per
  // kitchen instead of once per ingredient, and the ingredient's name once per call.
  const byName = () => {
    const keyed = (k.keyed ??= keyItems(k.inStock));
    const key = nameKey(ing.name);
    const alt = ing.item_name ? nameKey(ing.item_name) : null;
    const want = tokens(ing.name); // containsWords(item name, ingredient name)
    return keyed.find((x) => x.key === key || (alt !== null && x.key === alt) || (want.length > 0 && want.every((w) => x.words.has(w))))?.item;
  };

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
