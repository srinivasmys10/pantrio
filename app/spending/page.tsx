"use client";

import Link from "next/link";
import { useMemo, useState, type ReactNode } from "react";
import { ChevronDown, Receipt, ScanLine, Search, ShoppingBag, Store, TrendingDown, TrendingUp, Wallet, type LucideIcon } from "lucide-react";
import { Avatar } from "@/components/avatar";
import { useItemDialog } from "@/components/item-dialog";
import { Badge, Card, buttonClass } from "@/components/ui";
import { useAuth } from "@/lib/auth";
import { memberName, useHousehold } from "@/lib/household";
import { useItems } from "@/lib/inventory";
import { newestFirst } from "@/lib/purchases";
import { PERIODS, inRange, lineTotal, periodRange, tripKey, useAllPurchases, type Period } from "@/lib/spending";
import type { Item, Purchase } from "@/lib/types";
import { cn, emojiFor, formatMoney, formatQty, formatShortDate, matchesQuery, nameKey, toISODate } from "@/lib/utils";

type Row = { key: string; label: string; amount: number; count: number; lead?: ReactNode };

type Trip = { key: string; date: string; store: string | null; userId: string | null; total: number; lines: Purchase[] };

type PriceRow = {
  key: string;
  name: string;
  item?: Item;
  category: string;
  last: Purchase;
  change: number | null;
  lowest: Purchase;
  count: number;
};

const sum = (xs: number[]) => Math.round(xs.reduce((s, x) => s + x, 0) * 100) / 100;

function groupTotals(rows: Purchase[], keyOf: (p: Purchase) => string): { key: string; amount: number; count: number }[] {
  const map = new Map<string, { amount: number; count: number }>();
  for (const p of rows) {
    const amount = lineTotal(p);
    if (amount === null) continue;
    const k = keyOf(p);
    const g = map.get(k) ?? { amount: 0, count: 0 };
    g.amount += amount;
    g.count += 1;
    map.set(k, g);
  }
  return [...map.entries()].map(([key, g]) => ({ key, amount: Math.round(g.amount * 100) / 100, count: g.count })).sort((a, b) => b.amount - a.amount);
}

export default function SpendingPage() {
  const [period, setPeriod] = useState<Period>("month");
  const { purchases, loading, error } = useAllPurchases();
  const { data: itemsData } = useItems();
  const items = useMemo(() => itemsData ?? [], [itemsData]);
  const { data: hh } = useHousehold();
  const me = useAuth().user?.id;
  const { openItem } = useItemDialog();

  const range = useMemo(() => periodRange(period), [period]);
  const itemsById = useMemo(() => new Map(items.map((i) => [i.id, i])), [items]);
  const names = useMemo(() => new Map((hh?.members ?? []).map((m) => [m.user_id, memberName(m)])), [hh]);
  const shared = (hh?.members.length ?? 0) > 1;
  const personName = (id: string | null) => (!id ? "Former member" : id === me ? "You" : names.get(id) ?? "Former member");

  const stats = useMemo(() => {
    const categoryOf = (p: Purchase) => p.category ?? (p.item_id ? itemsById.get(p.item_id)?.category : undefined) ?? "Other";
    const cur = purchases.filter((p) => inRange(p, range.current));
    const prev = purchases.filter((p) => inRange(p, range.previous));
    const priced = cur.filter((p) => lineTotal(p) !== null);
    const total = sum(priced.map((p) => lineTotal(p)!));
    const prevTotal = sum(prev.map((p) => lineTotal(p) ?? 0));

    const tripMap = new Map<string, Trip>();
    for (const p of priced) {
      const k = tripKey(p);
      const t = tripMap.get(k) ?? { key: k, date: p.purchased_on, store: p.store, userId: p.user_id, total: 0, lines: [] };
      t.total = Math.round((t.total + lineTotal(p)!) * 100) / 100;
      t.lines.push(p);
      tripMap.set(k, t);
    }
    const trips = [...tripMap.values()].sort((a, b) => b.date.localeCompare(a.date) || b.total - a.total);

    return {
      total,
      prevTotal,
      change: prevTotal > 0 ? (total - prevTotal) / prevTotal : null,
      trips,
      itemsBought: priced.length,
      unpriced: cur.length - priced.length,
      stores: groupTotals(priced, (p) => p.store ?? ""),
      categories: groupTotals(priced, categoryOf),
      people: groupTotals(priced, (p) => p.user_id ?? ""),
    };
  }, [purchases, range, itemsById]);

  // Last 12 months, always shown, with the selected period highlighted.
  const months = useMemo(() => {
    const now = new Date();
    const totals = new Map<string, number>();
    for (const p of purchases) {
      const amount = lineTotal(p);
      if (amount === null) continue;
      const k = p.purchased_on.slice(0, 7);
      totals.set(k, (totals.get(k) ?? 0) + amount);
    }
    return Array.from({ length: 12 }, (_, i) => {
      const d = new Date(now.getFullYear(), now.getMonth() - (11 - i), 1);
      const key = toISODate(d).slice(0, 7);
      return {
        key,
        label: d.toLocaleDateString(undefined, { month: "short" }),
        long: d.toLocaleDateString(undefined, { month: "long", year: "numeric" }),
        amount: Math.round((totals.get(key) ?? 0) * 100) / 100,
        active: key >= range.current.start.slice(0, 7) && key <= range.current.end.slice(0, 7),
      };
    });
  }, [purchases, range]);

  // Price history for every item you've bought with a price (all time we have, not just this period).
  const prices = useMemo(() => {
    const groups = new Map<string, Purchase[]>();
    for (const p of purchases) {
      if (p.unit_price === null || p.unit_price === undefined) continue;
      const k = p.item_id ?? `name:${nameKey(p.item_name)}`;
      const list = groups.get(k) ?? [];
      list.push(p);
      groups.set(k, list);
    }
    const rows: PriceRow[] = [...groups.entries()].map(([key, list]) => {
      list.sort(newestFirst);
      const [last, prev] = list;
      const lp = Number(last.unit_price);
      const pp = prev ? Number(prev.unit_price) : null;
      const item = last.item_id ? itemsById.get(last.item_id) : undefined;
      return {
        key,
        name: item?.name ?? last.item_name,
        item,
        category: item?.category ?? last.category ?? "Other",
        last,
        change: pp && pp > 0 && Math.abs(lp - pp) >= 0.01 ? (lp - pp) / pp : null,
        lowest: list.reduce((m, r) => (Number(r.unit_price) < Number(m.unit_price) ? r : m)),
        count: list.length,
      };
    });
    // Biggest recent price changes first, then most recently bought.
    return rows.sort(
      (a, b) =>
        Math.abs(b.change ?? 0) - Math.abs(a.change ?? 0) ||
        b.last.purchased_on.localeCompare(a.last.purchased_on) ||
        a.name.localeCompare(b.name),
    );
  }, [purchases, itemsById]);

  if (loading) return <PageSkeleton />;

  if (error) {
    return (
      <Card className="mx-auto mt-8 max-w-md border-2 border-dashed text-center">
        <div className="mx-auto grid size-14 place-items-center rounded-xl bg-amber-100 text-3xl dark:bg-amber-400/15">📊</div>
        <h1 className="mt-3 font-display text-xl font-extrabold tracking-tight">Spending needs a database update</h1>
        <p className="mt-2 text-sm text-zinc-500">
          Run the latest <code className="rounded bg-zinc-100 px-1 dark:bg-zinc-800">supabase/schema.sql</code> in Supabase&apos;s SQL Editor (safe to re-run), then reload. If you&apos;re offline, reconnect first.
        </p>
      </Card>
    );
  }

  const anyPrices = purchases.some((p) => lineTotal(p) !== null);
  if (!anyPrices) {
    return (
      <div>
        <Header />
        <Card className="mx-auto mt-8 max-w-md border-2 border-dashed py-10 text-center">
          <span className="mx-auto grid size-16 place-items-center rounded-xl bg-emerald-50 text-emerald-700 dark:bg-emerald-500/10 dark:text-emerald-300">
            <Wallet className="size-8" aria-hidden />
          </span>
          <h2 className="mt-4 font-display text-xl font-extrabold tracking-tight">No spending recorded yet</h2>
          <p className="mt-1 text-sm text-zinc-500">
            Scan a receipt (or add a price when you add an item) and you&apos;ll see what you spend, where, and how prices change.
          </p>
          <Link href="/scan" className={cn(buttonClass("primary"), "mt-6")}>
            <ScanLine className="size-4" /> Scan a receipt
          </Link>
        </Card>
      </div>
    );
  }

  const avgTrip = stats.trips.length ? stats.total / stats.trips.length : 0;
  const total = stats.total || 1;

  return (
    <div className="space-y-5">
      <Header />

      <div className="no-scrollbar -mx-4 flex gap-2 overflow-x-auto px-4 md:mx-0 md:px-0">
        {PERIODS.map((p) => (
          <button
            key={p.id}
            type="button"
            aria-pressed={period === p.id}
            onClick={() => setPeriod(p.id)}
            className={cn(
              "min-h-9 shrink-0 rounded-lg border-[1.5px] px-3.5 py-1.5 text-sm font-bold transition",
              period === p.id
                ? "border-emerald-950 bg-emerald-950 text-white dark:border-emerald-300 dark:bg-emerald-300 dark:text-emerald-950"
                : "border-zinc-300 bg-white text-zinc-600 hover:border-zinc-400 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-300",
            )}
          >
            {p.label}
          </button>
        ))}
      </div>

      {/* KPIs */}
      <div className="grid grid-cols-2 gap-2 sm:gap-3 lg:grid-cols-4">
        <Kpi icon={Wallet} label="Spent" value={formatMoney(stats.total)} tint="bg-emerald-50 text-emerald-600 dark:bg-emerald-500/10 dark:text-emerald-400">
          {stats.change !== null ? (
            <span className={cn("inline-flex items-center gap-0.5", stats.change > 0 ? "text-rose-700 dark:text-rose-400" : "text-emerald-600 dark:text-emerald-400")}>
              {stats.change > 0 ? <TrendingUp className="size-3" /> : <TrendingDown className="size-3" />}
              {Math.round(Math.abs(stats.change) * 100)}% {range.compareLabel}
            </span>
          ) : (
            <span>Nothing to compare yet</span>
          )}
        </Kpi>
        <Kpi icon={Receipt} label="Shopping trips" value={String(stats.trips.length)} tint="bg-sky-50 text-sky-600 dark:bg-sky-500/10 dark:text-sky-400">
          {stats.stores.length} store{stats.stores.length === 1 ? "" : "s"}
        </Kpi>
        <Kpi icon={ShoppingBag} label="Average trip" value={formatMoney(avgTrip)} tint="bg-amber-50 text-amber-600 dark:bg-amber-500/10 dark:text-amber-400">
          per shop
        </Kpi>
        <Kpi icon={Store} label="Top store" value={stats.stores[0] ? stats.stores[0].key || "Not recorded" : "—"} tint="bg-indigo-50 text-indigo-600 dark:bg-indigo-500/10 dark:text-indigo-400" small>
          {stats.stores[0] ? `${formatMoney(stats.stores[0].amount)} · ${Math.round((stats.stores[0].amount / total) * 100)}%` : "—"}
        </Kpi>
      </div>

      {/* Monthly chart */}
      <Card>
        <div className="flex items-baseline justify-between">
          <h2 className="font-display text-lg font-extrabold tracking-tight">Monthly spending</h2>
          <span className="text-xs text-zinc-500">Last 12 months</span>
        </div>
        <MonthlyBars months={months} />
      </Card>

      {stats.total === 0 ? (
        <Card className="text-center text-sm text-zinc-500">No priced purchases in this period. Try a longer period above.</Card>
      ) : (
        <>
          <div className="grid gap-5 md:grid-cols-2">
            <Card>
              <h2 className="font-display text-lg font-extrabold tracking-tight">By store</h2>
              <Breakdown
                total={stats.total}
                rows={stats.stores.slice(0, 8).map((r) => ({
                  ...r,
                  label: r.key || "Store not recorded",
                  lead: <Store className="size-4 text-zinc-500" />,
                }))}
              />
            </Card>
            <Card>
              <h2 className="font-display text-lg font-extrabold tracking-tight">By category</h2>
              <Breakdown
                total={stats.total}
                rows={stats.categories.slice(0, 8).map((r) => ({
                  ...r,
                  label: r.key,
                  lead: <span className="text-base leading-none">{emojiFor("", r.key)}</span>,
                }))}
              />
            </Card>
          </div>

          {shared && stats.people.length > 0 && (
            <Card>
              <h2 className="font-display text-lg font-extrabold tracking-tight">Who bought</h2>
              <Breakdown
                total={stats.total}
                rows={stats.people.map((r) => ({
                  ...r,
                  label: personName(r.key || null),
                  lead: <Avatar id={r.key || "x"} name={personName(r.key || null)} className="size-6 text-[11px]" />,
                }))}
              />
            </Card>
          )}
        </>
      )}

      <PriceHistoryCard rows={prices} onOpen={(item) => openItem(item, undefined, { tab: "history" })} />

      {stats.trips.length > 0 && <TripsCard trips={stats.trips} shared={shared} personName={personName} itemsById={itemsById} />}

      {stats.unpriced > 0 && (
        <p className="px-1 text-xs text-zinc-500">
          {stats.unpriced} purchase{stats.unpriced === 1 ? "" : "s"} in this period had no price and aren&apos;t included in the totals.
        </p>
      )}
    </div>
  );
}

function Header() {
  return (
    <div className="pt-2 md:pt-0">
      <h1 className="font-display text-4xl font-extrabold leading-[0.98] tracking-[-0.045em] md:text-5xl">Spending &amp; prices</h1>
      <p className="mt-1.5 text-sm text-zinc-500">From your scanned receipts and the prices you&apos;ve entered.</p>
    </div>
  );
}

function Kpi({
  icon: Icon,
  label,
  value,
  tint,
  small,
  children,
}: {
  icon: LucideIcon;
  label: string;
  value: string;
  tint: string;
  small?: boolean;
  children: ReactNode;
}) {
  return (
    <div className="rounded-2xl border border-zinc-200/90 bg-white p-3 sm:p-4 dark:border-zinc-800 dark:bg-zinc-900">
      <span className={cn("grid size-8 place-items-center rounded-lg", tint)}>
        <Icon className="size-4" aria-hidden />
      </span>
      <p className="mt-2 text-xs font-bold text-zinc-500">{label}</p>
      <p className={cn("truncate font-display font-extrabold tracking-tight tabular-nums", small ? "text-lg" : "text-2xl sm:text-[1.75rem]")}>{value}</p>
      <p className="mt-0.5 truncate text-xs text-zinc-500">{children}</p>
    </div>
  );
}

function MonthlyBars({ months }: { months: { key: string; label: string; long: string; amount: number; active: boolean }[] }) {
  const max = Math.max(...months.map((m) => m.amount), 1);
  const [hover, setHover] = useState<string | null>(null);
  const shown = months.find((m) => m.key === hover) ?? [...months].reverse().find((m) => m.active) ?? months[months.length - 1];

  return (
    <div className="mt-3">
      <p className="text-sm text-zinc-500">
        {shown.long}: <span className="font-semibold tabular-nums text-zinc-900 dark:text-zinc-100">{formatMoney(shown.amount)}</span>
      </p>
      <div className="mt-3 flex h-40 items-end gap-1 sm:gap-2" onMouseLeave={() => setHover(null)}>
        {months.map((m) => {
          const pct = m.amount > 0 ? Math.max(3, (m.amount / max) * 100) : 0;
          return (
            <button
              key={m.key}
              type="button"
              aria-label={`${m.label}: ${m.long}, ${formatMoney(m.amount)}`}
              onMouseEnter={() => setHover(m.key)}
              onFocus={() => setHover(m.key)}
              onClick={() => setHover(m.key)}
              className="group flex h-full flex-1 flex-col items-center justify-end gap-1.5"
            >
              <span className="flex w-full flex-1 items-end">
                <span
                  style={m.amount > 0 ? { height: `${pct}%` } : undefined}
                  className={cn(
                    "w-full rounded-t-md transition-all",
                    m.amount === 0 && "h-0.5 rounded bg-zinc-200 dark:bg-zinc-800",
                    m.amount > 0 && (m.active ? "bg-emerald-500" : "bg-zinc-200 group-hover:bg-zinc-300 dark:bg-zinc-800 dark:group-hover:bg-zinc-700"),
                    hover === m.key && m.amount > 0 && "ring-2 ring-emerald-500/40",
                  )}
                />
              </span>
              <span className={cn("text-[10px] sm:text-xs", m.active ? "font-medium text-zinc-700 dark:text-zinc-300" : "text-zinc-500")}>{m.label}</span>
            </button>
          );
        })}
      </div>
    </div>
  );
}

function Breakdown({ rows, total }: { rows: Row[]; total: number }) {
  return (
    <ul className="mt-4 space-y-3.5">
      {rows.map((r) => {
        const pct = total > 0 ? Math.round((r.amount / total) * 100) : 0;
        return (
          <li key={r.key || r.label}>
            <div className="flex items-center justify-between gap-3 text-sm">
              <span className="flex min-w-0 items-center gap-2">
                {r.lead}
                <span className="truncate font-medium">{r.label}</span>
              </span>
              <span className="shrink-0 tabular-nums">
                <span className="font-semibold">{formatMoney(r.amount)}</span>
                <span className="ml-2 inline-block w-9 text-right text-xs text-zinc-500">{pct}%</span>
              </span>
            </div>
            <div className="mt-1.5 h-2 overflow-hidden rounded-full bg-zinc-100 dark:bg-zinc-800">
              <div className="h-full rounded-full bg-emerald-500" style={{ width: `${Math.max(2, pct)}%` }} />
            </div>
          </li>
        );
      })}
    </ul>
  );
}

function PriceHistoryCard({ rows, onOpen }: { rows: PriceRow[]; onOpen: (item: Item) => void }) {
  const [query, setQuery] = useState("");
  const [showAll, setShowAll] = useState(false);
  const filtered = query.trim() ? rows.filter((r) => matchesQuery(r.name, query)) : rows;
  const list = showAll || query.trim() ? filtered : filtered.slice(0, 8);

  return (
    <Card>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="font-display text-lg font-extrabold tracking-tight">Price history</h2>
          <p className="text-xs text-zinc-500">Biggest recent price changes first. Tap an item for its full history.</p>
        </div>
        <div className="relative w-full sm:w-64">
          <label htmlFor="price-search" className="sr-only">
            Find an item in the price history
          </label>
          <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-zinc-500" aria-hidden />
          <input
            id="price-search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Find an item…"
            className="h-10 w-full rounded-xl border-[1.5px] border-zinc-300 bg-white pl-9 pr-3 text-base outline-none transition focus:border-emerald-700 focus:ring-2 focus:ring-emerald-700/15 sm:text-sm dark:border-zinc-700 dark:bg-zinc-900"
          />
        </div>
      </div>

      {rows.length === 0 ? (
        <p className="mt-4 text-sm text-zinc-500">No prices recorded yet.</p>
      ) : list.length === 0 ? (
        <p className="mt-4 text-sm text-zinc-500">No item matches “{query.trim()}”.</p>
      ) : (
        <ul className="mt-3 divide-y divide-zinc-100 dark:divide-zinc-800">
          {list.map((r) => {
            const up = r.change !== null && r.change > 0;
            const content = (
              <>
                <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-zinc-100 text-xl dark:bg-zinc-800">{emojiFor(r.name, r.category)}</span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-medium">{r.name}</span>
                  <span className="block truncate text-xs text-zinc-500">
                    Lowest {formatMoney(r.lowest.unit_price)}
                    {r.lowest.store && ` at ${r.lowest.store}`} · {r.count} price{r.count === 1 ? "" : "s"}
                  </span>
                </span>
                <span className="shrink-0 text-right">
                  <span className="block font-semibold tabular-nums">{formatMoney(r.last.unit_price)}</span>
                  <span className="block text-xs">
                    {r.change !== null ? (
                      <span className={cn("inline-flex items-center gap-0.5 font-medium", up ? "text-rose-700 dark:text-rose-400" : "text-emerald-600 dark:text-emerald-400")}>
                        {up ? <TrendingUp className="size-3" /> : <TrendingDown className="size-3" />}
                        {Math.max(1, Math.round(Math.abs(r.change) * 100))}%
                      </span>
                    ) : (
                      <span className="text-zinc-500">{formatShortDate(r.last.purchased_on)}</span>
                    )}
                  </span>
                </span>
              </>
            );
            return (
              <li key={r.key}>
                {r.item ? (
                  <button type="button" onClick={() => onOpen(r.item!)} className="flex w-full items-center gap-3 rounded-xl py-2.5 text-left transition hover:bg-zinc-50 dark:hover:bg-zinc-800/50">
                    {content}
                  </button>
                ) : (
                  <div className="flex items-center gap-3 py-2.5" title="This item is no longer in your kitchen">
                    {content}
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}
      {!query.trim() && filtered.length > 8 && (
        <button type="button" onClick={() => setShowAll((v) => !v)} className="mt-2 text-sm font-medium text-emerald-600 dark:text-emerald-400">
          {showAll ? "Show less" : `Show all ${filtered.length} items`}
        </button>
      )}
    </Card>
  );
}

function TripsCard({
  trips,
  shared,
  personName,
  itemsById,
}: {
  trips: Trip[];
  shared: boolean;
  personName: (id: string | null) => string;
  itemsById: Map<string, Item>;
}) {
  const [open, setOpen] = useState<string | null>(null);
  const [showAll, setShowAll] = useState(false);
  const list = showAll ? trips : trips.slice(0, 6);

  return (
    <Card>
      <h2 className="font-display text-lg font-extrabold tracking-tight">Shopping trips</h2>
      <ul className="mt-3 divide-y divide-zinc-100 dark:divide-zinc-800">
        {list.map((t) => {
          const expanded = open === t.key;
          return (
            <li key={t.key}>
              <button type="button" onClick={() => setOpen(expanded ? null : t.key)} className="flex w-full items-center gap-3 py-3 text-left">
                <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-zinc-100 text-zinc-500 dark:bg-zinc-800">
                  <Receipt className="size-5" />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-medium">{t.store ?? "Store not recorded"}</span>
                  <span className="block truncate text-xs text-zinc-500">
                    {formatShortDate(t.date)} · {t.lines.length} item{t.lines.length === 1 ? "" : "s"}
                    {shared && ` · ${personName(t.userId)}`}
                  </span>
                </span>
                <span className="shrink-0 font-semibold tabular-nums">{formatMoney(t.total)}</span>
                <ChevronDown className={cn("size-4 shrink-0 text-zinc-500 transition", expanded && "rotate-180")} />
              </button>
              {expanded && (
                <ul className="mb-3 ml-[3.25rem] space-y-1.5 text-sm">
                  {t.lines.map((p) => {
                    const item = p.item_id ? itemsById.get(p.item_id) : undefined;
                    return (
                      <li key={p.id} className="flex items-center gap-2">
                        <span>{emojiFor(item?.name ?? p.item_name, item?.category ?? p.category ?? undefined)}</span>
                        <span className="min-w-0 flex-1 truncate">{item?.name ?? p.item_name}</span>
                        <span className="shrink-0 text-xs tabular-nums text-zinc-500">
                          {formatQty(p.quantity)}
                          {p.unit && /^(kg|g)$/i.test(p.unit.trim()) ? ` ${p.unit}` : ""}
                        </span>
                        <span className="w-16 shrink-0 text-right tabular-nums">{formatMoney(lineTotal(p))}</span>
                      </li>
                    );
                  })}
                </ul>
              )}
            </li>
          );
        })}
      </ul>
      {trips.length > 6 && (
        <button type="button" onClick={() => setShowAll((v) => !v)} className="mt-1 text-sm font-medium text-emerald-600 dark:text-emerald-400">
          {showAll ? "Show less" : `Show all ${trips.length} trips`}
        </button>
      )}
      {trips.some((t) => !t.store) && (
        <p className="mt-3 flex items-center gap-1.5 text-xs text-zinc-500">
          <Badge>Tip</Badge> Add the store when you add items by hand to see it here.
        </p>
      )}
    </Card>
  );
}

function PageSkeleton() {
  return (
    <div className="space-y-5 pt-2 md:pt-0">
      <div className="h-9 w-52 animate-pulse rounded-xl bg-zinc-200/60 dark:bg-zinc-800/60" />
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {Array.from({ length: 4 }, (_, i) => (
          <div key={i} className="h-28 animate-pulse rounded-2xl bg-zinc-200/60 dark:bg-zinc-800/60" />
        ))}
      </div>
      <div className="h-56 animate-pulse rounded-2xl bg-zinc-200/60 dark:bg-zinc-800/60" />
    </div>
  );
}
