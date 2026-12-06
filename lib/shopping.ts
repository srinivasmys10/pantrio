"use client";

import { useMemo } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useAuth } from "./auth";
import { enqueue, readOps, requestSync, round2, uuid, type Op } from "./offline";
import { supabase } from "./supabase";
import type { Item, ListEntry } from "./types";
import { matchesQuery, nameKey } from "./utils";

/**
 * Shared shopping list. Works offline like the inventory: changes show instantly, are saved
 * on the device and synced in the background, and everyone in the household sees them live.
 */

export const SHOPPING_KEY = ["shopping"];
const cacheKey = (uid: string) => `pantrypal:shopping:${uid}`;

export function applyListOps(entries: ListEntry[], ops: Op[]): ListEntry[] {
  let out = entries;
  for (const op of ops) {
    if (op.kind === "list_insert") {
      if (!out.some((e) => e.id === op.row.id)) out = [...out, op.row];
    } else if (op.kind === "list_update") {
      out = out.map((e) => (e.id === op.entryId ? { ...e, ...op.patch } : e));
    } else if (op.kind === "list_delete") {
      out = out.filter((e) => e.id !== op.entryId);
    }
  }
  return out;
}

function readCache(uid: string): ListEntry[] | undefined {
  try {
    const raw = localStorage.getItem(cacheKey(uid));
    return raw ? (JSON.parse(raw) as ListEntry[]) : undefined;
  } catch {
    return undefined;
  }
}

export function useShoppingList() {
  const uid = useAuth().user?.id;
  return useQuery({
    queryKey: SHOPPING_KEY,
    enabled: !!uid,
    queryFn: async () => {
      const { data, error } = await supabase.from("shopping_list").select("*").order("created_at");
      if (error) throw error;
      try {
        localStorage.setItem(cacheKey(uid!), JSON.stringify(data));
      } catch {}
      return applyListOps(data as ListEntry[], readOps(uid!));
    },
    initialData: () => {
      if (!uid) return undefined;
      const base = readCache(uid);
      const ops = readOps(uid);
      return base || ops.length ? applyListOps(base ?? [], ops) : undefined;
    },
    initialDataUpdatedAt: 0,
  });
}

/** Is something with this name still to buy? */
export const isOnList = (entries: ListEntry[], name: string) => {
  const key = nameKey(name);
  return entries.some((e) => !e.checked && nameKey(e.name) === key);
};

export type AddResult = "added" | "exists" | "invalid";

export function useShoppingActions() {
  const qc = useQueryClient();
  const uid = useAuth().user?.id;

  return useMemo(() => {
    const current = () => qc.getQueryData<ListEntry[]>(SHOPPING_KEY) ?? [];

    const commit = (ops: Op[]) => {
      if (!uid || !ops.length) return;
      ops.forEach((op) => enqueue(uid, op));
      qc.setQueryData<ListEntry[]>(SHOPPING_KEY, (old) => applyListOps(old ?? [], ops));
      requestSync();
    };

    const entryFor = (name: string, item: Item | null | undefined, quantity = 1): ListEntry => ({
      id: uuid(),
      added_by: uid ?? null,
      item_id: item?.id ?? null,
      name: name.trim().replace(/\s+/g, " ").slice(0, 120),
      quantity: Math.max(1, round2(quantity)),
      note: null,
      checked: false,
      created_at: new Date().toISOString(),
    });

    return {
      /** Adds something to the list (does nothing if it's already there). */
      add(name: string, opts: { item?: Item | null; quantity?: number } = {}): AddResult {
        const clean = name.trim();
        if (!uid || !clean) return "invalid";
        if (isOnList(current(), clean)) return "exists";
        commit([{ id: uuid(), kind: "list_insert", row: entryFor(clean, opts.item, opts.quantity) }]);
        return "added";
      },

      /** Adds several inventory items at once. Returns how many were new to the list. */
      addItems(items: Item[]) {
        const list = current();
        const seen = new Set<string>();
        const ops: Op[] = [];
        for (const it of items) {
          const key = nameKey(it.name);
          if (seen.has(key) || isOnList(list, it.name)) continue;
          seen.add(key);
          ops.push({ id: uuid(), kind: "list_insert", row: entryFor(it.name, it) });
        }
        commit(ops);
        return ops.length;
      },

      toggle(entry: ListEntry) {
        commit([{ id: uuid(), kind: "list_update", entryId: entry.id, patch: { checked: !entry.checked } }]);
      },

      setQuantity(entry: ListEntry, quantity: number) {
        const q = Math.max(1, round2(quantity));
        if (q !== Number(entry.quantity))
          commit([{ id: uuid(), kind: "list_update", entryId: entry.id, patch: { quantity: q } }]);
      },

      remove(entry: ListEntry) {
        commit([{ id: uuid(), kind: "list_delete", entryId: entry.id }]);
      },

      removeMany(entries: ListEntry[]) {
        commit(entries.map((e): Op => ({ id: uuid(), kind: "list_delete", entryId: e.id })));
      },

      /**
       * After a receipt scan: takes everything you bought off the list.
       * "Milk" on the list matches "Full Cream Milk" on the receipt. Returns how many were removed.
       */
      removeBought(boughtNames: string[]) {
        const names = boughtNames.filter(Boolean);
        const hits = current().filter((e) => names.some((n) => matchesQuery(n, e.name)));
        commit(hits.map((e): Op => ({ id: uuid(), kind: "list_delete", entryId: e.id })));
        return hits.length;
      },
    };
  }, [qc, uid]);
}
