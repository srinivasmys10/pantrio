"use client";

import { useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import { useAuth } from "./auth";
import { PURCHASES_KEY } from "./inventory";
import { usePendingPurchases } from "./offline";
import { kvSet, readDeviceCache } from "./kv";
import { supabase } from "./supabase";
import type { Purchase } from "./types";
import { toISODate } from "./utils";

/* ---------------------------------------------------------------- periods */

export type Period = "month" | "last_month" | "3m" | "12m";

export const PERIODS: { id: Period; label: string }[] = [
  { id: "month", label: "This month" },
  { id: "last_month", label: "Last month" },
  { id: "3m", label: "3 months" },
  { id: "12m", label: "12 months" },
];

export type DateRange = { start: string; end: string };
export type PeriodRange = { current: DateRange; previous: DateRange; compareLabel: string };

/** Local calendar date; JavaScript handles month/day overflow (month -1 = December last year). */
const day = (y: number, m: number, d: number) => toISODate(new Date(y, m, d));

export function periodRange(p: Period, now = new Date()): PeriodRange {
  const y = now.getFullYear();
  const m = now.getMonth();
  const today = toISODate(now);
  switch (p) {
    case "month": {
      const daysLastMonth = new Date(y, m, 0).getDate();
      return {
        current: { start: day(y, m, 1), end: today },
        previous: { start: day(y, m - 1, 1), end: day(y, m - 1, Math.min(now.getDate(), daysLastMonth)) },
        compareLabel: "vs same time last month",
      };
    }
    case "last_month":
      return {
        current: { start: day(y, m - 1, 1), end: day(y, m, 0) },
        previous: { start: day(y, m - 2, 1), end: day(y, m - 1, 0) },
        compareLabel: "vs the month before",
      };
    case "3m":
      return {
        current: { start: day(y, m - 2, 1), end: today },
        previous: { start: day(y, m - 5, 1), end: day(y, m - 2, 0) },
        compareLabel: "vs previous 3 months",
      };
    case "12m":
    default:
      return {
        current: { start: day(y, m - 11, 1), end: today },
        previous: { start: day(y, m - 23, 1), end: day(y, m - 11, 0) },
        compareLabel: "vs previous 12 months",
      };
  }
}

export const inRange = (p: Purchase, r: DateRange) => p.purchased_on >= r.start && p.purchased_on <= r.end;

/** What a purchase line cost; null if no price was recorded. */
export function lineTotal(p: Purchase): number | null {
  if (p.total_price !== null && p.total_price !== undefined) return Number(p.total_price);
  if (p.unit_price !== null && p.unit_price !== undefined) return Math.round(Number(p.unit_price) * Number(p.quantity) * 100) / 100;
  return null;
}

/** Purchases from one shop: same receipt, or same day + store + person for manual adds. */
export const tripKey = (p: Purchase) => p.receipt_id ?? `${p.purchased_on}|${p.store ?? ""}|${p.user_id ?? ""}`;

/* ---------------------------------------------------------------- data */

const MONTHS_OF_DATA = 24; // enough to compare the last 12 months with the 12 before
const PAGE = 1000; // Supabase returns at most 1000 rows per request
const MAX_ROWS = 50_000;
const PARALLEL_PAGES = 4;
/** Everything the Spending page and price history use (not household_id, which every row shares). */
const PURCHASE_COLUMNS =
  "id,user_id,item_id,item_name,category,store,quantity,unit,unit_price,total_price,purchased_on,receipt_id,created_at";
const cacheKey = (uid: string) => `pantrio:spending:${uid}`;


/** Household purchases for the last 24 months (cached for offline), plus any not synced yet. */
export function useAllPurchases() {
  const uid = useAuth().user?.id;
  const queued = usePendingPurchases(uid); // changes only when a purchase is added or sent
  const since = useMemo(() => {
    const n = new Date();
    return day(n.getFullYear(), n.getMonth() - (MONTHS_OF_DATA - 1), 1);
  }, []);

  // The copy saved on this device (IndexedDB, read in the background), shown until the server answers
  // and when offline. Not under PURCHASES_KEY, so a sync doesn't reload it.
  const saved = useQuery({
    queryKey: ["device-cache", "spending", uid],
    enabled: !!uid,
    staleTime: Infinity,
    queryFn: () => readDeviceCache<Purchase[]>(cacheKey(uid!)),
  });

  const query = useQuery({
    queryKey: [...PURCHASES_KEY, "all", since],
    enabled: !!uid,
    queryFn: async () => {
      // Page 1 also says how many rows there are; the other pages are then fetched a few at a time in
      // parallel, instead of one after another (a big household's 24 months used to be ~10 round trips
      // in a row every time this reloaded).
      const page = (from: number, count?: "exact") =>
        supabase
          .from("purchases")
          .select(PURCHASE_COLUMNS, count ? { count } : undefined)
          .gte("purchased_on", since)
          .order("purchased_on", { ascending: false })
          .order("id")
          .range(from, from + PAGE - 1);

      const first = await page(0, "exact");
      if (first.error) throw first.error;
      const rows = [...(first.data as unknown as Purchase[])];
      const total = Math.min(first.count ?? MAX_ROWS, MAX_ROWS); // no count: keep going until a page comes back short
      const starts: number[] = [];
      if (rows.length === PAGE) for (let from = PAGE; from < total; from += PAGE) starts.push(from);
      for (let i = 0; i < starts.length; i += PARALLEL_PAGES) {
        const results = await Promise.all(starts.slice(i, i + PARALLEL_PAGES).map((from) => page(from)));
        let short = false;
        for (const r of results) {
          if (r.error) throw r.error;
          const got = r.data as unknown as Purchase[];
          rows.push(...got);
          short ||= got.length < PAGE;
        }
        if (short) break; // reached the end
      }
      void kvSet(cacheKey(uid!), rows.slice(0, 3000)); // in the background, off the main thread's disk path
      return rows;
    },
  });
  const base = query.data ?? saved.data ?? undefined;

  const purchases = useMemo(() => {
    const synced = base ?? [];
    const ids = new Set(synced.map((p) => p.id));
    const pending = queued.filter((p) => !ids.has(p.id));
    return pending.length ? [...pending, ...synced] : synced;
  }, [base, queued]);

  return {
    purchases,
    loading: query.isPending && purchases.length === 0,
    error: query.isError && !base,
  };
}
