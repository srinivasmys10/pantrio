"use client";

import { useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import { useAuth } from "./auth";
import { PURCHASES_KEY } from "./inventory";
import { usePendingPurchases } from "./offline";
import { kvSet, readDeviceCache } from "./kv";
import { supabase } from "./supabase";
import type { Purchase } from "./types";

const cacheKey = (uid: string, itemId: string) => `pantrio:purchases:${uid}:${itemId}`;
const EMPTY: Purchase[] = [];


export const newestFirst = (a: Purchase, b: Purchase) =>
  b.purchased_on.localeCompare(a.purchased_on) || b.created_at.localeCompare(a.created_at);

/** Purchase history for one item: server rows (cached for offline) plus anything not synced yet. */
export function usePurchases(itemId: string | null) {
  const uid = useAuth().user?.id;
  const queued = usePendingPurchases(uid); // changes only when a purchase is added or sent

  // This item's history as saved on this device (IndexedDB), shown until the server answers and offline.
  const saved = useQuery({
    queryKey: ["device-cache", "purchases", uid, itemId],
    enabled: !!uid && !!itemId,
    staleTime: Infinity,
    queryFn: () => readDeviceCache<Purchase[]>(cacheKey(uid!, itemId!)),
  });

  const query = useQuery({
    queryKey: [...PURCHASES_KEY, itemId ?? "none"],
    enabled: !!uid && !!itemId,
    queryFn: async () => {
      const { data, error } = await supabase
        .from("purchases")
        .select("*")
        .eq("item_id", itemId!)
        .order("purchased_on", { ascending: false })
        .order("created_at", { ascending: false })
        .limit(100);
      if (error) throw error;
      void kvSet(cacheKey(uid!, itemId!), data);
      return data as Purchase[];
    },
  });
  const base = query.data ?? saved.data ?? undefined;

  const purchases = useMemo(() => {
    if (!itemId) return EMPTY;
    const synced = base ?? [];
    const ids = new Set(synced.map((p) => p.id));
    const pending = queued.filter((p) => p.item_id === itemId && !ids.has(p.id));
    return [...pending, ...synced].sort(newestFirst);
  }, [base, queued, itemId]);

  return { purchases, loading: !!itemId && query.isPending && purchases.length === 0 };
}

export type PriceStats = {
  last: Purchase;
  change: number | null; // vs the previous priced purchase, e.g. 0.12 = 12% more
  lowest: Purchase;
  average: number;
  count: number;
  series: number[]; // oldest -> newest, for the sparkline
};

export function priceStats(purchases: Purchase[]): PriceStats | null {
  const priced = purchases.filter((p) => p.unit_price !== null && p.unit_price !== undefined);
  if (!priced.length) return null;
  const price = (p: Purchase) => Number(p.unit_price);
  const [last, prev] = priced;
  return {
    last,
    change: prev && price(prev) > 0 ? (price(last) - price(prev)) / price(prev) : null,
    lowest: priced.reduce((m, p) => (price(p) < price(m) ? p : m)),
    average: priced.reduce((s, p) => s + price(p), 0) / priced.length,
    count: priced.length,
    series: priced.map(price).reverse(),
  };
}
