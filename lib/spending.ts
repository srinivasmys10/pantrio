"use client";

import { useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import { useAuth } from "./auth";
import { PURCHASES_KEY } from "./inventory";
import { useOutbox } from "./offline";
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
const cacheKey = (uid: string) => `pantrypal:spending:${uid}`;

function readCache(uid: string): Purchase[] | undefined {
  try {
    const raw = localStorage.getItem(cacheKey(uid));
    return raw ? (JSON.parse(raw) as Purchase[]) : undefined;
  } catch {
    return undefined;
  }
}

/** Household purchases for the last 24 months (cached for offline), plus any not synced yet. */
export function useAllPurchases() {
  const uid = useAuth().user?.id;
  const ops = useOutbox(uid);
  const since = useMemo(() => {
    const n = new Date();
    return day(n.getFullYear(), n.getMonth() - (MONTHS_OF_DATA - 1), 1);
  }, []);

  const query = useQuery({
    queryKey: [...PURCHASES_KEY, "all", since],
    enabled: !!uid,
    queryFn: async () => {
      const rows: Purchase[] = [];
      for (let from = 0; from < 50_000; from += PAGE) {
        const { data, error } = await supabase
          .from("purchases")
          .select("*")
          .gte("purchased_on", since)
          .order("purchased_on", { ascending: false })
          .order("id")
          .range(from, from + PAGE - 1);
        if (error) throw error;
        rows.push(...(data as Purchase[]));
        if (data.length < PAGE) break;
      }
      try {
        localStorage.setItem(cacheKey(uid!), JSON.stringify(rows.slice(0, 3000)));
      } catch {}
      return rows;
    },
    initialData: () => (uid ? readCache(uid) : undefined),
    initialDataUpdatedAt: 0,
  });

  const purchases = useMemo(() => {
    const synced = query.data ?? [];
    const ids = new Set(synced.map((p) => p.id));
    const pending = ops.flatMap((o) => (o.kind === "purchase" && !ids.has(o.row.id) ? [o.row] : []));
    return pending.length ? [...pending, ...synced] : synced;
  }, [query.data, ops]);

  return {
    purchases,
    loading: query.isPending && purchases.length === 0,
    error: query.isError && !query.data,
  };
}
