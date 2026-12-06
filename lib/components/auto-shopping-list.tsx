"use client";

import { useEffect, useRef } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { useItems } from "@/lib/inventory";
import { useShoppingActions, useShoppingList } from "@/lib/shopping";
import { autoKey, isDismissed, shouldAutoList, stockOf } from "@/lib/stock";
import type { Item } from "@/lib/types";
import { nameKey, todayISO } from "@/lib/utils";

type Q = { isFetching: boolean; isFetched: boolean };
const settled = (q: Q) => !q.isFetching && (q.isFetched || (typeof navigator !== "undefined" && !navigator.onLine));

/**
 * Keeps the shopping list in step with the kitchen, in the background:
 *  - adds items that are finished or probably finished (once per "finished", never after you removed it by hand)
 *  - takes an automatic entry off again once someone confirms the item is back in stock
 */
export function AutoShoppingList() {
  const router = useRouter();
  const itemsQ = useItems();
  const listQ = useShoppingList();
  const shopping = useShoppingActions();
  const tried = useRef(new Set<string>());

  const items = itemsQ.data;
  const list = listQ.data;
  const ready = settled(itemsQ) && settled(listQ);

  useEffect(() => {
    if (!ready || !items || !list) return;
    const today = todayISO();
    const listed = new Set(list.map((e) => nameKey(e.name)));
    const byId = new Map(items.map((i) => [i.id, i]));

    const toAdd: { item: Item; key: string }[] = [];
    for (const item of items) {
      const key = autoKey(item);
      if (tried.current.has(key) || listed.has(nameKey(item.name)) || isDismissed(item)) continue;
      if (!shouldAutoList(item, stockOf(item, today), today)) continue;
      tried.current.add(key);
      toAdd.push({ item, key });
    }

    // Back in stock (someone confirmed it after the entry was added): take the automatic entry off.
    const stale = list.filter((e) => {
      if (!e.auto_key || e.checked || !e.item_id) return false;
      const item = byId.get(e.item_id);
      if (!item?.confirmed_at || Date.parse(item.confirmed_at) <= Date.parse(e.created_at)) return false;
      const s = stockOf(item, today).status;
      return s === "ok" || s === "low";
    });

    if (stale.length) shopping.removeMany(stale);
    if (toAdd.length) {
      const added = shopping.addAuto(toAdd);
      if (added) {
        const names = toAdd.slice(0, 3).map((r) => r.item.name).join(", ");
        toast("Added to your shopping list", {
          id: "pp-auto-list",
          description: `${names}${toAdd.length > 3 ? ` +${toAdd.length - 3} more` : ""}: finished or probably finished.`,
          action: { label: "View", onClick: () => router.push("/shopping") },
        });
      }
    }
  }, [ready, items, list, shopping, router]);

  return null;
}
