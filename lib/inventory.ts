"use client";

import { useMemo } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { supabase } from "./supabase";
import { useAuth } from "./auth";
import {
  applyOps,
  enqueueMany,
  readBase,
  readOps,
  requestSync,
  round2,
  uuid,
  writeBase,
  type ItemPatch,
  type Op,
} from "./offline";
import type { Item, ItemFields, NewItem } from "./types";
import { defaultTracking, trackingOf } from "./stock";
import { mergeKey, todayISO } from "./utils";

export const ITEMS_KEY = ["items"];
export const PURCHASES_KEY = ["purchases"];

/* ---------- read: cached list first, then server truth with pending changes replayed on top ---------- */

export function useItems() {
  const uid = useAuth().user?.id;
  return useQuery({
    queryKey: ITEMS_KEY,
    enabled: !!uid,
    queryFn: async () => {
      const { data, error } = await supabase.from("items").select("*").order("name");
      if (error) throw error;
      writeBase(uid!, data as Item[]);
      return applyOps(data as Item[], readOps(uid!));
    },
    initialData: () => {
      if (!uid) return undefined;
      const base = readBase(uid);
      const ops = readOps(uid);
      return base || ops.length ? applyOps(base ?? [], ops) : undefined;
    },
    initialDataUpdatedAt: 0, // show cached data immediately, refresh in the background
  });
}

/* ---------- write: instant on screen, saved on the device, synced when online ---------- */

const cleanStore = (s?: string | null) => {
  const t = s?.trim().replace(/\s+/g, " ");
  return t ? t.slice(0, 80) : null;
};

const cleanMoney = (n?: number | null) =>
  n !== null && n !== undefined && Number.isFinite(Number(n)) && Number(n) >= 0 ? round2(Number(n)) : null;

export function useInventory() {
  const qc = useQueryClient();
  const uid = useAuth().user?.id;

  return useMemo(() => {
    const current = () => qc.getQueryData<Item[]>(ITEMS_KEY) ?? [];
    const byId = (id: string) => current().find((i) => i.id === id);
    const nowISO = () => new Date().toISOString();

    const commit = (ops: Op[]) => {
      if (!uid || !ops.length) return;
      enqueueMany(uid, ops); // one write to the device for the whole change
      qc.setQueryData<Item[]>(ITEMS_KEY, (old) => applyOps(old ?? [], ops));
      requestSync();
    };

    /** Level change for a staple, keeping quantity consistent (Out = 0 packs, anything else ≥ 1). */
    const levelOps = (item: Item, level: number): Op[] => {
      const qty = Number(item.quantity) || 0;
      const ops: Op[] = [{ id: uuid(), kind: "update", itemId: item.id, patch: { level, confirmed_at: nowISO() } }];
      if (level <= 0 && qty > 0) ops.push({ id: uuid(), kind: "set_qty", itemId: item.id, quantity: 0 });
      if (level > 0 && qty <= 0) ops.push({ id: uuid(), kind: "set_qty", itemId: item.id, quantity: 1 });
      return ops;
    };

    /** "It's finished": staples go to Out, everything else to 0. */
    const finishedOps = (item: Item): Op[] =>
      trackingOf(item) === "staple"
        ? levelOps(item, 0)
        : [
            { id: uuid(), kind: "set_qty", itemId: item.id, quantity: 0 },
            { id: uuid(), kind: "update", itemId: item.id, patch: { confirmed_at: nowISO() } },
          ];

    return {
      /**
       * Adds items. Anything you already have (same name + location) is merged, not duplicated:
       *  - fresh items: the new purchase replaces the old one (it's been used up)
       *  - staples: back to Full
       *  - packs: added on top
       * Every add is also recorded in purchase history, with the store and price when known.
       */
      add(rows: NewItem[]) {
        if (!uid) return { inserted: 0, merged: 0 };
        const now = nowISO();
        const byKey = new Map(current().map((i) => [mergeKey(i.name, i.location), i]));
        const byBarcode = new Map(current().filter((i) => i.barcode).map((i) => [i.barcode as string, i]));
        const inserts = new Map<string, Item>();
        const merged = new Set<string>();
        const replaced = new Set<string>(); // fresh items already replaced in this batch: further lines add up
        const ops: Op[] = [];
        const purchases: Op[] = [];

        for (const row of rows) {
          const name = row.name.trim();
          if (!name) continue;
          const key = mergeKey(name, row.location);
          const qty = Math.max(0, Number(row.quantity) || 0);
          const purchasedOn = row.purchase_date ?? todayISO();
          const store = cleanStore(row.store);
          const unitPrice = cleanMoney(row.price);
          const total = cleanMoney(row.total_price) ?? (unitPrice !== null ? round2(unitPrice * qty) : null);
          const ex = (row.barcode ? byBarcode.get(row.barcode) : undefined) ?? byKey.get(key);
          let itemId: string;

          if (ex && inserts.has(ex.id)) {
            // Another line for an item that's new in this same batch
            ex.quantity = round2(Number(ex.quantity) + qty);
            if (store) ex.last_store = store;
            if (unitPrice !== null) ex.last_price = unitPrice;
            itemId = ex.id;
          } else if (ex) {
            const tracking = trackingOf(ex);
            const isNewer = !ex.purchase_date || purchasedOn >= ex.purchase_date; // an old receipt scanned late doesn't restock
            const next: Item = { ...ex };
            const patch: ItemPatch = {};

            if (tracking === "perishable" && isNewer && !replaced.has(ex.id)) {
              ops.push({ id: uuid(), kind: "set_qty", itemId: ex.id, quantity: qty });
              next.quantity = qty;
              replaced.add(ex.id);
            } else if (tracking !== "perishable" || isNewer) {
              if (qty) ops.push({ id: uuid(), kind: "delta", itemId: ex.id, delta: qty });
              next.quantity = round2(Number(ex.quantity) + qty);
            }

            if (row.barcode && !ex.barcode) patch.barcode = row.barcode;
            if (row.image_url && !ex.image_url) patch.image_url = row.image_url;
            if (isNewer) {
              if (tracking === "staple" && Number(ex.level ?? 0) !== 1) patch.level = 1;
              patch.confirmed_at = now;
              if (purchasedOn !== ex.purchase_date) patch.purchase_date = purchasedOn;
              if (store && store !== ex.last_store) patch.last_store = store;
              if (unitPrice !== null && (ex.last_price == null || unitPrice !== Number(ex.last_price))) patch.last_price = unitPrice;
              if (row.expiry_date && (tracking === "perishable" || !ex.expiry_date || Number(ex.quantity) <= 0)) {
                patch.expiry_date = row.expiry_date;
              }
            }
            if (Object.keys(patch).length) {
              ops.push({ id: uuid(), kind: "update", itemId: ex.id, patch });
              Object.assign(next, patch);
            }
            byKey.set(key, next);
            merged.add(ex.id);
            itemId = ex.id;
          } else {
            const tracking = row.tracking ?? null;
            const effective = tracking ?? defaultTracking(row.category, row.unit);
            const item: Item = {
              id: uuid(),
              user_id: uid,
              name,
              category: row.category,
              quantity: qty,
              unit: row.unit,
              location: row.location,
              low_threshold: row.low_threshold ?? 0,
              purchase_date: purchasedOn,
              expiry_date: row.expiry_date,
              barcode: row.barcode ?? null,
              image_url: row.image_url ?? null,
              receipt_id: row.receipt_id ?? null,
              last_store: store,
              last_price: unitPrice,
              tracking,
              level: effective === "staple" ? (row.level ?? (qty > 0 ? 1 : 0)) : null,
              confirmed_at: now,
              usage_days: null,
              usage_samples: 0,
              list_dismissed_at: null,
              created_at: now,
              updated_at: now,
            };
            inserts.set(item.id, item);
            byKey.set(key, item);
            if (item.barcode) byBarcode.set(item.barcode, item);
            itemId = item.id;
          }

          if (qty > 0 || unitPrice !== null) {
            purchases.push({
              id: uuid(),
              kind: "purchase",
              itemId,
              row: {
                id: uuid(),
                user_id: uid,
                item_id: itemId,
                item_name: name,
                category: row.category,
                store,
                quantity: qty,
                unit: row.unit,
                unit_price: unitPrice,
                total_price: total,
                purchased_on: purchasedOn,
                receipt_id: row.receipt_id ?? null,
                created_at: now,
              },
            });
          }
        }

        const insertOps = [...inserts.values()].map((row): Op => ({ id: uuid(), kind: "insert", row }));
        // Order matters: items must exist on the server before their history rows.
        commit([...insertOps, ...ops, ...purchases]);
        return { inserted: inserts.size, merged: merged.size };
      },

      /** Edits an item. A changed quantity is sent as a difference, so changes from other devices aren't lost. */
      update(item: Item, patch: Partial<ItemFields> & { quantity?: number }) {
        const { quantity, ...rest } = patch;
        const original = item as unknown as Record<string, unknown>;
        const changed = Object.fromEntries(
          Object.entries(rest).filter(([k, v]) => v !== undefined && v !== (original[k] ?? null)),
        ) as ItemPatch;
        if ("last_store" in changed) changed.last_store = cleanStore(changed.last_store);
        if ("last_price" in changed) changed.last_price = cleanMoney(changed.last_price);

        const ops: Op[] = [];
        if (quantity !== undefined) {
          const delta = round2(Math.max(0, Number(quantity) || 0) - Number(item.quantity));
          if (delta) ops.push({ id: uuid(), kind: "delta", itemId: item.id, delta });
        }
        if (Object.keys(changed).length) ops.push({ id: uuid(), kind: "update", itemId: item.id, patch: changed });
        commit(ops);
      },

      /** +1 / -1 buttons. Going to 0, or back up from 0, also counts as "checked". */
      adjust(id: string, delta: number) {
        if (!delta) return;
        const item = byId(id);
        const ops: Op[] = [{ id: uuid(), kind: "delta", itemId: id, delta: round2(delta) }];
        if (item) {
          const before = Number(item.quantity) || 0;
          const after = Math.max(0, before + delta);
          if ((before > 0) !== (after > 0)) {
            ops.push({ id: uuid(), kind: "update", itemId: id, patch: { confirmed_at: nowISO() } });
          }
        }
        commit(ops);
      },

      /** Staples: Full / Half / Low / Out. */
      setLevel(item: Item, level: number) {
        commit(levelOps(item, level));
      },

      /** "Still have it": resets the "probably finished" clock. Staples can pass the level they have. */
      confirmHave(item: Item, level?: number) {
        if (trackingOf(item) === "staple") {
          commit(levelOps(item, Math.max(0.25, level ?? Number(item.level ?? 1))));
          return;
        }
        const ops: Op[] = [{ id: uuid(), kind: "update", itemId: item.id, patch: { confirmed_at: nowISO() } }];
        if (Number(item.quantity) <= 0) ops.push({ id: uuid(), kind: "set_qty", itemId: item.id, quantity: 1 });
        commit(ops);
      },

      /** "It's finished". */
      markFinished(item: Item) {
        commit(finishedOps(item));
      },

      /** After cooking: this much is left, in the item's own units (0 = finished). Sent as a difference. */
      setRemaining(item: Item, left: number) {
        const l = Math.max(0, round2(left));
        if (l <= 0) return commit(finishedOps(item));
        const delta = round2(l - (Number(item.quantity) || 0));
        const ops: Op[] = [];
        if (delta) ops.push({ id: uuid(), kind: "delta", itemId: item.id, delta });
        ops.push({ id: uuid(), kind: "update", itemId: item.id, patch: { confirmed_at: nowISO() } });
        commit(ops);
      },

      /** Puts an item back exactly as it was (undo in the quick check). */
      restore(before: Item) {
        const now = byId(before.id);
        if (!now) return;
        const ops: Op[] = [];
        if (Number(now.quantity) !== Number(before.quantity)) {
          ops.push({ id: uuid(), kind: "set_qty", itemId: before.id, quantity: Number(before.quantity) });
        }
        ops.push({
          id: uuid(),
          kind: "update",
          itemId: before.id,
          patch: { level: before.level ?? null, confirmed_at: before.confirmed_at ?? null },
        });
        commit(ops);
      },

      remove(id: string) {
        commit([{ id: uuid(), kind: "delete", itemId: id }]);
      },
    };
  }, [qc, uid]);
}

/* ---------- receipt aliases: the app learns how your store abbreviates things ---------- */

export type Alias = { raw_text: string; name: string; category: string | null; location: string | null };

export const aliasKey = (raw: string) => raw.trim().toUpperCase().replace(/\s+/g, " ");

export async function loadAliases(rawTexts: string[]) {
  const map = new Map<string, Alias>();
  const keys = [...new Set(rawTexts.map(aliasKey))].filter(Boolean);
  if (!keys.length) return map;
  const { data } = await supabase.from("item_aliases").select("raw_text,name,category,location").in("raw_text", keys);
  (data as Alias[] | null)?.forEach((a) => map.set(a.raw_text, a));
  return map;
}

/** Shared with the whole household. */
export async function saveAliases(rows: { raw_text: string; name: string; category: string; location: string }[]) {
  const unique = new Map(rows.filter((r) => r.raw_text.trim()).map((r) => [aliasKey(r.raw_text), r]));
  if (!unique.size) return;
  await supabase.from("item_aliases").upsert(
    [...unique.entries()].map(([raw_text, r]) => ({
      raw_text,
      name: r.name.trim(),
      category: r.category,
      location: r.location,
    })),
    { onConflict: "household_id,raw_text" },
  );
}
