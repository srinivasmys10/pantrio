"use client";

import { useMemo } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { buzz } from "./haptics";
import { ITEMS_KEY, useInventory } from "./inventory";
import { useShoppingActions } from "./shopping";
import { levelLabel, stockOf } from "./stock";
import type { Item, NewItem } from "./types";
import { formatQty } from "./utils";

const isWeighed = (item: Item) => /^(kg|g)$/i.test(item.unit?.trim() ?? "") || !Number.isInteger(Number(item.quantity));

/**
 * One-tap actions used by swipes, Today cards, the command bar, voice and barcode scans.
 * Each shows a short message with Undo, which puts back every item it changed, removes
 * anything it added, and takes off list entries it added.
 */
export function useQuickActions() {
  const qc = useQueryClient();
  const inv = useInventory();
  const shopping = useShoppingActions();

  return useMemo(() => {
    const items = () => qc.getQueryData<Item[]>(ITEMS_KEY) ?? [];

    /* ----- raw changes (no message) ----- */
    const raw = {
      /** "Used one" (packs, fresh), "used some" (weighed: halves it), staples drop a level. Returns what happened. */
      usedOne(item: Item): string {
        const s = stockOf(item);
        const qty = Number(item.quantity) || 0;
        if (s.tracking === "staple") {
          const lv = s.level ?? 1;
          const next = lv >= 1 ? 0.5 : lv >= 0.5 ? 0.25 : 0;
          inv.setLevel(item, next);
          return next === 0 ? `${item.name} finished` : `${item.name}: now ${levelLabel(next).toLowerCase()}`;
        }
        if (qty <= 0) {
          inv.markFinished(item);
          return `${item.name} finished`;
        }
        if (isWeighed(item)) {
          const left = qty <= 0.15 ? 0 : Math.round((qty / 2) * 100) / 100;
          inv.setRemaining(item, left);
          return left ? `Used some ${item.name} · about ${formatQty(left)}${item.unit ? ` ${item.unit}` : ""} left` : `${item.name} finished`;
        }
        inv.adjust(item.id, -1);
        return qty - 1 <= 0 ? `Used the last ${item.name}` : `Used one ${item.name} · ${formatQty(qty - 1)} left`;
      },
      finished(item: Item) {
        inv.markFinished(item);
      },
      stillHave(item: Item, level?: number) {
        const s = stockOf(item);
        inv.confirmHave(item, level ?? (s.tracking === "staple" ? (s.level ?? undefined) : undefined));
        shopping.removeAutoFor(item.id);
      },
      setLevel(item: Item, level: number) {
        inv.setLevel(item, level);
        if (level > 0) shopping.removeAutoFor(item.id);
      },
      addToList(name: string, opts: { item?: Item | null; quantity?: number; note?: string | null } = {}) {
        return shopping.add(name, opts);
      },
      addToKitchen(rows: NewItem[]) {
        return inv.add(rows);
      },
    };

    /**
     * Runs `fn`, then shows a message with an Undo that reverses everything `fn` changed.
     * `label` can be a function of what `fn` returned.
     */
    function batch<T>(
      label: string | ((result: T) => string),
      fn: () => T,
      opts: { description?: string; extraUndo?: () => (() => void) | null } = {},
    ) {
      const beforeItems = new Map(items().map((i) => [i.id, i]));
      const beforeList = new Set(shopping.entries().map((e) => e.id));
      const result = fn();
      const text = typeof label === "function" ? label(result) : label;
      buzz();
      const after = items();
      const changed = after.filter((i) => beforeItems.has(i.id) && beforeItems.get(i.id) !== i).map((i) => beforeItems.get(i.id)!);
      const created = after.filter((i) => !beforeItems.has(i.id));
      const added = shopping.entries().filter((e) => !beforeList.has(e.id));
      const extra = opts.extraUndo?.() ?? null; // e.g. dishes put on the weekly menu
      if (!changed.length && !created.length && !added.length && !extra) {
        toast(text, { id: "pp-quick", description: opts.description });
        return result;
      }
      toast.success(text, {
        id: "pp-quick",
        description: opts.description,
        action: {
          label: "Undo",
          onClick: () => {
            changed.forEach((b) => {
              inv.restore(b);
              shopping.removeAutoFor(b.id);
            });
            created.forEach((c) => inv.remove(c.id));
            if (added.length) shopping.removeMany(added);
            extra?.();
            buzz(6);
            toast("Undone", { id: "pp-quick" });
          },
        },
      });
      return result;
    }

    return {
      raw,
      batch,
      usedOne(item: Item) {
        batch((msg: string) => msg, () => raw.usedOne(item));
      },
      finished(item: Item) {
        batch(`${item.name} finished`, () => raw.finished(item), { description: "It goes on your shopping list." });
      },
      stillHave(item: Item, level?: number) {
        batch(`Got it, you still have ${item.name}`, () => raw.stillHave(item, level));
      },
      setLevel(item: Item, level: number) {
        batch(`${item.name}: ${levelLabel(level).toLowerCase()}`, () => raw.setLevel(item, level));
      },
      addToList(name: string, opts: { item?: Item | null; quantity?: number; note?: string | null } = {}) {
        batch(
          (res: string) => (res === "exists" ? `${name} is already on your list` : `${name} added to your list`),
          () => raw.addToList(name, opts),
        );
      },
      addItemToList(item: Item) {
        batch(
          (res: string) => (res === "exists" ? `${item.name} is already on your list` : `${item.name} added to your list`),
          () => raw.addToList(item.name, { item }),
        );
      },
    };
  }, [qc, inv, shopping]);
}
