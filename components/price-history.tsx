"use client";

import { useMemo, useState } from "react";
import { History, TrendingDown, TrendingUp } from "lucide-react";
import { useAuth } from "@/lib/auth";
import { memberName, useHousehold } from "@/lib/household";
import { priceStats, usePurchases } from "@/lib/purchases";
import type { Item, Purchase } from "@/lib/types";
import { cn, formatMoney, formatQty, formatShortDate } from "@/lib/utils";

const PREVIEW = 5;

export function PriceHistory({ item, bare = false }: { item: Item; bare?: boolean }) {
  const { purchases, loading } = usePurchases(item.id);
  const [showAll, setShowAll] = useState(false);
  const stats = priceStats(purchases);
  const list = showAll ? purchases : purchases.slice(0, PREVIEW);

  // In a shared household, show who bought each one.
  const me = useAuth().user?.id;
  const { data: hh } = useHousehold();
  const names = useMemo(() => new Map((hh?.members ?? []).map((m) => [m.user_id, memberName(m)])), [hh]);
  const shared = (hh?.members.length ?? 0) > 1;
  const buyer = (p: Purchase) =>
    !shared || !p.user_id ? null : p.user_id === me ? "You" : names.get(p.user_id) ?? "Former member";

  return (
    <section className={cn(bare ? "mt-5" : "mt-6 border-t border-zinc-200 pt-5 dark:border-zinc-800")}>
      {!bare && (
        <h3 className="flex items-center gap-2 text-sm font-semibold">
          <History className="size-4 text-zinc-500" /> Purchase history
        </h3>
      )}

      {loading ? (
        <div className="mt-3 h-20 animate-pulse rounded-xl bg-zinc-100 dark:bg-zinc-800" />
      ) : purchases.length === 0 ? (
        <p className="mt-2 text-sm text-zinc-500">
          Nothing recorded yet. Stores and prices from scanned receipts (or entered when adding) show up here.
        </p>
      ) : (
        <>
          {stats && (
            <div className="mt-3 grid grid-cols-3 gap-2">
              <Tile label="Last paid" value={formatMoney(stats.last.unit_price)} sub={stats.last.store} change={stats.change} />
              <Tile label="Lowest" value={formatMoney(stats.lowest.unit_price)} sub={stats.lowest.store} good />
              <Tile label="Average" value={formatMoney(stats.average)} sub={`${stats.count} price${stats.count === 1 ? "" : "s"}`} />
            </div>
          )}
          {stats && stats.series.length >= 2 && <Sparkline values={stats.series} />}

          <ul className="mt-3 divide-y divide-zinc-100 text-sm dark:divide-zinc-800">
            {list.map((p) => (
              <li key={p.id} className="flex items-center gap-3 py-2">
                <span className="w-[4.5rem] shrink-0 text-zinc-500">{formatShortDate(p.purchased_on)}</span>
                <span className="min-w-0 flex-1 truncate">
                  {p.store ?? <span className="text-zinc-500">Store not recorded</span>}
                  {buyer(p) && <span className="text-zinc-500"> · {buyer(p)}</span>}
                </span>
                <span className="shrink-0 tabular-nums text-zinc-500">{qtyText(p)}</span>
                <span className="w-16 shrink-0 text-right font-medium tabular-nums">
                  {p.total_price !== null ? formatMoney(p.total_price) : "—"}
                </span>
              </li>
            ))}
          </ul>
          {purchases.length > PREVIEW && (
            <button type="button" onClick={() => setShowAll((v) => !v)} className="mt-1 text-sm font-medium text-emerald-600 dark:text-emerald-400">
              {showAll ? "Show less" : `Show all ${purchases.length}`}
            </button>
          )}
        </>
      )}
    </section>
  );
}

function qtyText(p: Purchase) {
  const weighed = p.unit && /^(kg|g)$/i.test(p.unit.trim());
  const qty = `${formatQty(p.quantity)}${weighed ? ` ${p.unit}` : ""}`;
  return p.unit_price !== null ? `${qty} × ${formatMoney(p.unit_price)}` : `Qty ${qty}`;
}

function Tile({ label, value, sub, change, good }: { label: string; value: string; sub?: string | null; change?: number | null; good?: boolean }) {
  const up = change !== null && change !== undefined && change > 0.005;
  const down = change !== null && change !== undefined && change < -0.005;
  return (
    <div className={cn("rounded-xl border p-2.5", good ? "border-emerald-200 bg-emerald-50/60 dark:border-emerald-500/20 dark:bg-emerald-500/5" : "border-zinc-200 dark:border-zinc-800")}>
      <p className="text-[11px] font-medium uppercase tracking-wide text-zinc-500">{label}</p>
      <p className="mt-0.5 flex items-center gap-1 text-base font-semibold tabular-nums">
        {value}
        {(up || down) && (
          <span className={cn("inline-flex items-center text-[11px] font-medium", up ? "text-rose-700 dark:text-rose-400" : "text-emerald-600 dark:text-emerald-400")}>
            {up ? <TrendingUp className="size-3" /> : <TrendingDown className="size-3" />}
            {Math.round(Math.abs(change!) * 100)}%
          </span>
        )}
      </p>
      <p className="truncate text-xs text-zinc-500">{sub || "—"}</p>
    </div>
  );
}

function Sparkline({ values }: { values: number[] }) {
  const min = Math.min(...values);
  const max = Math.max(...values);
  const span = max - min || 1;
  const pts = values.map((v, i) => [(i / (values.length - 1)) * 100, 26 - ((v - min) / span) * 22] as const);
  const [lx, ly] = pts[pts.length - 1];
  return (
    <svg viewBox="0 0 100 30" preserveAspectRatio="none" className="mt-3 h-10 w-full overflow-visible" aria-hidden>
      <polyline
        points={pts.map(([x, y]) => `${x},${y}`).join(" ")}
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
        vectorEffect="non-scaling-stroke"
        strokeLinejoin="round"
        className="text-emerald-500"
      />
      <circle cx={lx} cy={ly} r="2.5" className="fill-emerald-500" vectorEffect="non-scaling-stroke" />
    </svg>
  );
}
