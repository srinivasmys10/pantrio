"use client";

import { useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import { useAuth } from "./auth";
import { PURCHASES_KEY } from "./inventory";
import { useOutbox } from "./offline";
import { supabase } from "./supabase";
import type { Purchase } from "./types";

const cacheKey = (uid: string, itemId: string) => `pantrypal:purchases:${uid}:${itemId}`;
const EMPTY: Purchase[] = [];

function readCache(uid: string, itemId: string): Purchase[] | undefined {
  try {
    const raw = localStorage.getItem(cacheKey(uid, itemId));
    return raw ? (JSON.parse(raw) as Purchase[]) : undefined;
  } catch {
    return undefined;
  }
}

function writeCache(uid: string, itemId: string, rows: Purchase[]) {
  try {
    localStorage.setItem(cacheKey(uid, itemId), JSON.stringify(rows));
  } catch {}
}

export const newestFirst = (a: Purchase, b: Purchase) =>
  b.purchased_on.localeCompare(a.purchased_on) || b.created_at.localeCompare(a.created_at);

/** Purchase history for one item: server rows (cached for offline) plus anything not synced yet. */
export function usePurchases(itemId: string | null) {
  const uid = useAuth().user?.id;
  const ops = useOutbox(uid);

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
      writeCache(uid!, itemId!, data as Purchase[]);
      return data as Purchase[];
    },
    initialData: () => (uid && itemId ? readCache(uid, itemId) : undefined),
    initialDataUpdatedAt: 0,
  });

  const purchases = useMemo(() => {
    if (!itemId) return EMPTY;
    const synced = query.data ?? [];
    const ids = new Set(synced.map((p) => p.id));
    const pending = ops.flatMap((o) => (o.kind === "purchase" && o.itemId === itemId && !ids.has(o.row.id) ? [o.row] : []));
    return [...pending, ...synced].sort(newestFirst);
  }, [query.data, ops, itemId]);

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
