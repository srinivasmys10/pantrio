"use client";

import { useMemo } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useAuth } from "./auth";
import { enqueueMany, readOps, requestSync, round2, uuid, type Op } from "./offline";
import { readSaved, saveLater } from "./saved";
import { supabase } from "./supabase";
import type { Item, ListEntry } from "./types";
import { isDismissed, stockOf, type Stock } from "./stock";
import { containsWords, nameKey } from "./utils";

/**
 * Shared shopping list. Works offline like the inventory: changes show instantly, are saved
 * on the device and synced in the background, and everyone in the household sees them live.
 */

export const SHOPPING_KEY = ["shopping"];
const cacheKey = (uid: string) => `pantrio:shopping:${uid}`;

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

const readCache = (uid: string) => readSaved<ListEntry[]>(cacheKey(uid));

export function useShoppingList() {
  const uid = useAuth().user?.id;
  return useQuery({
    queryKey: SHOPPING_KEY,
    enabled: !!uid,
    queryFn: async () => {
      const { data, error } = await supabase.from("shopping_list").select("*").order("created_at");
      if (error) throw error;
      saveLater(cacheKey(uid!), data); // written when the browser is idle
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

/** Kitchen items worth suggesting: low or finished, not already listed, and not dismissed since the last buy/check. */
export function listSuggestions(items: Item[], entries: ListEntry[]): { item: Item; stock: Stock }[] {
  const listed = new Set(entries.map((e) => nameKey(e.name)));
  return items
    .map((item) => ({ item, stock: stockOf(item) }))
    .filter(({ item, stock }) => stock.status !== "ok" && !listed.has(nameKey(item.name)) && !isDismissed(item))
    .sort((a, b) => a.item.name.localeCompare(b.item.name));
}

export type AddResult = "added" | "exists" | "invalid";

export function useShoppingActions() {
  const qc = useQueryClient();
  const uid = useAuth().user?.id;

  return useMemo(() => {
    const current = () => qc.getQueryData<ListEntry[]>(SHOPPING_KEY) ?? [];

    const commit = (ops: Op[]) => {
      if (!uid || !ops.length) return;
      enqueueMany(uid, ops); // one write to the device for the whole change
      qc.setQueryData<ListEntry[]>(SHOPPING_KEY, (old) => applyListOps(old ?? [], ops));
      requestSync();
    };

    const entryFor = (
      name: string,
      item: Item | null | undefined,
      quantity = 1,
      autoKey: string | null = null,
      note: string | null = null,
    ): ListEntry => ({
      id: uuid(),
      added_by: uid ?? null,
      item_id: item?.id ?? null,
      name: name.trim().replace(/\s+/g, " ").slice(0, 120),
      quantity: Math.max(1, round2(quantity)),
      note: note?.trim().slice(0, 120) || null,
      checked: false,
      auto_key: autoKey,
      created_at: new Date().toISOString(),
    });

    return {
      /** The list as it is right now, including changes not synced yet. */
      entries: () => current(),

      /** Adds something to the list (does nothing if it's already there). */
      add(name: string, opts: { item?: Item | null; quantity?: number; note?: string | null } = {}): AddResult {
        const clean = name.trim();
        if (!uid || !clean) return "invalid";
        if (isOnList(current(), clean)) return "exists";
        commit([{ id: uuid(), kind: "list_insert", row: entryFor(clean, opts.item, opts.quantity, null, opts.note ?? null) }]);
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

      /** Pantrio adds things it thinks are finished. `key` stops the same "finished" being added twice. */
      addAuto(rows: { item: Item; key: string }[]) {
        const list = current();
        const seen = new Set(list.map((e) => nameKey(e.name)));
        const ops: Op[] = [];
        for (const { item, key } of rows) {
          const k = nameKey(item.name);
          if (seen.has(k)) continue;
          seen.add(k);
          ops.push({ id: uuid(), kind: "list_insert", row: entryFor(item.name, item, 1, key) });
        }
        commit(ops);
        return ops.length;
      },

      /** Undo a removal: puts the same entries back. */
      restore(entries: ListEntry[]) {
        const have = new Set(current().map((e) => e.id));
        commit(entries.filter((e) => !have.has(e.id)).map((e): Op => ({ id: uuid(), kind: "list_insert", row: e })));
      },

      /** Takes an item's automatic entry off the list (e.g. you said you still have it). */
      removeAutoFor(itemId: string) {
        const hits = current().filter((e) => e.auto_key && e.item_id === itemId && !e.checked);
        commit(hits.map((e): Op => ({ id: uuid(), kind: "list_delete", entryId: e.id })));
      },

      toggle(entry: ListEntry) {
        commit([{ id: uuid(), kind: "list_update", entryId: entry.id, patch: { checked: !entry.checked } }]);
      },

      /** Sets the ticked state from the latest entry, so a toast's Undo can't replay an old toggle. */
      setChecked(entry: ListEntry, checked: boolean) {
        const now = current().find((e) => e.id === entry.id);
        if (!now || now.checked === checked) return;
        commit([{ id: uuid(), kind: "list_update", entryId: entry.id, patch: { checked } }]);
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
        const hits = current().filter((e) => names.some((n) => containsWords(n, e.name)));
        commit(hits.map((e): Op => ({ id: uuid(), kind: "list_delete", entryId: e.id })));
        return hits.length;
      },
    };
  }, [qc, uid]);
}
