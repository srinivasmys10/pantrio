"use client";

import Link from "next/link";
import { useDeferredValue, useEffect, useMemo, useRef, useState } from "react";
import { Boxes, Check, CircleAlert, CircleCheck, CircleHelp, Clock, Plus, ScanLine, Search, ShoppingCart, X, type LucideIcon } from "lucide-react";
import { toast } from "sonner";
import { ItemCard } from "@/components/item-card";
import { useItemDialog } from "@/components/item-dialog";
import { CheckInBanner } from "@/components/check-in-banner";
import { ReadyReceiptsBanner } from "@/components/receipt-queue-list";
import { RecipeTeaser } from "@/components/recipes";
import { LOCATION_UI } from "@/components/location-ui";
import { Button } from "@/components/ui";
import { useHousehold } from "@/lib/household";
import { useInventory, useItems } from "@/lib/inventory";
import { isOnList, useShoppingActions, useShoppingList } from "@/lib/shopping";
import { isInStock, levelLabel, stockOf, type Stock } from "@/lib/stock";
import { LOCATIONS, LOCATION_LABEL, type Item, type StorageLocation } from "@/lib/types";
import { cn, formatMoney, formatQty, isExpiringSoon, matchesQuery, titleCase } from "@/lib/utils";

type Filter = "all" | StorageLocation | "low" | "expiring";

const FILTERS: { id: Filter; label: string }[] = [
  { id: "all", label: "All" },
  { id: "fridge", label: "Fridge" },
  { id: "freezer", label: "Freezer" },
  { id: "pantry", label: "Pantry" },
  { id: "other", label: "Other" },
  { id: "low", label: "Low & finished" },
  { id: "expiring", label: "Expiring soon" },
];

function passes(i: Item, f: Filter) {
  if (f === "all") return true;
  if (f === "low") return stockOf(i).status !== "ok";
  if (f === "expiring") return isExpiringSoon(i);
  return i.location === f;
}

const RANK = { ok: 0, low: 0, probably: 1, out: 2 } as const;
const outLast = (a: Item, b: Item) => RANK[stockOf(a).status] - RANK[stockOf(b).status];

export default function InventoryPage() {
  const { data, isPending } = useItems();
  const { data: household } = useHousehold();
  const sharedWith = (household?.members.length ?? 1) - 1;
  const items = useMemo(() => data ?? [], [data]);
  const [query, setQuery] = useState("");
  const q = useDeferredValue(query);
  const [filter, setFilter] = useState<Filter>("all");
  const { openItem } = useItemDialog();
  const searchRef = useRef<HTMLInputElement>(null);

  // Press "/" on a laptop to jump to search.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "/" && document.activeElement?.tagName !== "INPUT") {
        e.preventDefault();
        searchRef.current?.focus();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const counts = useMemo(() => {
    const c = Object.fromEntries(FILTERS.map((f) => [f.id, items.filter((i) => passes(i, f.id)).length])) as Record<Filter, number>;
    return { ...c, inStock: items.filter((i) => isInStock(stockOf(i))).length };
  }, [items]);

  const filtered = useMemo(
    () => items.filter((i) => passes(i, filter) && matchesQuery(`${i.name} ${i.category} ${i.last_store ?? ""}`, q)).sort(outLast),
    [items, filter, q],
  );

  const groups = useMemo(
    () => LOCATIONS.map((loc) => ({ loc, items: filtered.filter((i) => i.location === loc) })).filter((g) => g.items.length),
    [filtered],
  );

  if (!isPending && items.length === 0)
    return (
      <>
        <ReadyReceiptsBanner className="mt-4" />
        <EmptyState onAdd={() => openItem()} />
      </>
    );

  return (
    <div>
      <div className="pt-2 md:pt-0">
        <h1 className="text-2xl font-semibold tracking-tight md:text-3xl">
          {sharedWith > 0 && household ? household.name : "Your kitchen"}
        </h1>
        <p className="mt-1 text-sm text-zinc-500">
          {isPending ? "Loading…" : `${counts.inStock} items in stock`}
          {sharedWith > 0 && ` · shared with ${sharedWith} ${sharedWith === 1 ? "person" : "people"}`}
        </p>
      </div>

      <ReadyReceiptsBanner className="mt-5" />
      <CheckInBanner items={items} className="mt-3" />
      <RecipeTeaser items={items} className="mt-3" />

      <div className="mt-5 grid grid-cols-3 gap-2 sm:gap-3">
        <Stat icon={Boxes} label="In stock" value={counts.inStock} tint="bg-emerald-50 text-emerald-600 dark:bg-emerald-500/10 dark:text-emerald-400" active={filter === "all"} onClick={() => setFilter("all")} />
        <Stat icon={ShoppingCart} label="Low & finished" value={counts.low} tint="bg-amber-50 text-amber-600 dark:bg-amber-500/10 dark:text-amber-400" active={filter === "low"} onClick={() => setFilter("low")} />
        <Stat icon={Clock} label="Expiring" value={counts.expiring} tint="bg-rose-50 text-rose-600 dark:bg-rose-500/10 dark:text-rose-400" active={filter === "expiring"} onClick={() => setFilter("expiring")} />
      </div>

      {/* Sticky search + filters */}
      <div className="sticky top-0 z-20 -mx-4 mt-4 bg-zinc-50/85 px-4 py-3 backdrop-blur-xl md:-mx-8 md:px-8 dark:bg-zinc-950/85">
        <div className="relative">
          <Search className="pointer-events-none absolute left-4 top-1/2 size-5 -translate-y-1/2 text-zinc-400" />
          <input
            ref={searchRef}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Do I have… eggs, milk, rice? (or a store name)"
            inputMode="search"
            enterKeyHint="search"
            autoComplete="off"
            className="h-12 w-full rounded-2xl border border-zinc-200 bg-white pl-12 pr-10 text-base shadow-sm outline-none transition placeholder:text-zinc-400 focus:border-emerald-500 focus:ring-4 focus:ring-emerald-500/15 dark:border-zinc-800 dark:bg-zinc-900"
          />
          {query ? (
            <button type="button" aria-label="Clear search" onClick={() => setQuery("")} className="absolute right-3 top-1/2 -translate-y-1/2 rounded-full p-1.5 text-zinc-400 hover:bg-zinc-100 dark:hover:bg-zinc-800">
              <X className="size-4" />
            </button>
          ) : (
            <kbd className="absolute right-4 top-1/2 hidden -translate-y-1/2 rounded-md border border-zinc-200 px-1.5 text-xs text-zinc-400 md:block dark:border-zinc-700">/</kbd>
          )}
        </div>
        <div className="no-scrollbar -mx-4 mt-3 flex gap-2 overflow-x-auto px-4 md:mx-0 md:px-0">
          {FILTERS.map((f) => {
            const active = filter === f.id;
            return (
              <button
                key={f.id}
                type="button"
                onClick={() => setFilter(f.id)}
                className={cn(
                  "shrink-0 rounded-full border px-3.5 py-1.5 text-sm font-medium transition",
                  active
                    ? "border-emerald-600 bg-emerald-600 text-white"
                    : "border-zinc-200 bg-white text-zinc-600 hover:border-zinc-300 dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-300",
                )}
              >
                {f.label}
                <span className={cn("ml-1.5 tabular-nums", active ? "text-emerald-100" : "text-zinc-400")}>{counts[f.id]}</span>
              </button>
            );
          })}
        </div>
      </div>

      {q.trim() && <Answer query={q} items={items} onAdd={(name) => openItem(undefined, { name })} />}

      <div className="mt-2 space-y-6">
        {isPending ? (
          <Skeleton />
        ) : filtered.length === 0 ? (
          <p className="py-16 text-center text-sm text-zinc-500">Nothing matches this filter.</p>
        ) : filter === "all" ? (
          groups.map(({ loc, items: list }) => {
            const { icon: Icon, tint } = LOCATION_UI[loc];
            return (
              <section key={loc}>
                <h2 className="mb-2.5 flex items-center gap-2 text-sm font-semibold text-zinc-700 dark:text-zinc-300">
                  <span className={cn("grid size-7 place-items-center rounded-lg", tint)}>
                    <Icon className="size-4" />
                  </span>
                  {LOCATION_LABEL[loc]}
                  <span className="font-normal text-zinc-400">{list.length}</span>
                </h2>
                <Grid items={list} />
              </section>
            );
          })
        ) : (
          <Grid items={filtered} showLocation />
        )}
      </div>
    </div>
  );
}

function Grid({ items, showLocation }: { items: Item[]; showLocation?: boolean }) {
  return (
    <div className="grid gap-2.5 sm:grid-cols-2 xl:grid-cols-3">
      {items.map((i) => (
        <ItemCard key={i.id} item={i} showLocation={showLocation} />
      ))}
    </div>
  );
}

const lastPaid = (i: Item) =>
  i.last_price != null ? ` Last paid ${formatMoney(i.last_price)}${i.last_store ? ` at ${i.last_store}` : ""}.` : "";

const haveText = (i: Item, st: Stock) =>
  st.tracking === "staple" ? `${i.name}: ${st.estimated ? "about " : ""}${levelLabel(st.level ?? 0).toLowerCase()}` : `${formatQty(i.quantity)} × ${i.name}`;

/** The in-store question, answered in one glance. */
function Answer({ query, items, onAdd }: { query: string; items: Item[]; onAdd: (name: string) => void }) {
  const inv = useInventory();
  const shopping = useShoppingActions();
  const matches = items.filter((i) => matchesQuery(i.name, query)).map((i) => ({ item: i, stock: stockOf(i) }));
  const inStock = matches.filter((m) => isInStock(m.stock));
  const probably = matches.filter((m) => m.stock.status === "probably");

  if (inStock.length) {
    return (
      <div className="mb-4 rounded-2xl border border-emerald-200 bg-emerald-50 p-4 dark:border-emerald-500/20 dark:bg-emerald-500/10">
        <p className="flex items-center gap-2 font-semibold text-emerald-800 dark:text-emerald-300">
          <CircleCheck className="size-5" /> Yes, you have it
        </p>
        <p className="mt-1 text-sm text-emerald-900/80 dark:text-emerald-200/80">
          {inStock.slice(0, 4).map(({ item, stock }) => `${haveText(item, stock)} (${LOCATION_LABEL[item.location]})`).join(" · ")}
          {inStock.length > 4 && ` +${inStock.length - 4} more`}
        </p>
      </div>
    );
  }

  // Not certain either way: say so, and make answering one tap.
  if (probably.length) {
    const { item, stock } = probably[0];
    return (
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-amber-200 bg-amber-50 p-4 dark:border-amber-500/20 dark:bg-amber-500/10">
        <div className="min-w-0">
          <p className="flex items-center gap-2 font-semibold text-amber-900 dark:text-amber-200">
            <CircleHelp className="size-5" /> Probably not
          </p>
          <p className="mt-1 text-sm text-amber-900/80 dark:text-amber-200/80">
            {item.name}: {stock.reason?.toLowerCase()}.{lastPaid(item)}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <AddToListButton name={item.name} item={item} />
          <Button
            size="sm"
            variant="secondary"
            onClick={() => {
              inv.confirmHave(item);
              shopping.removeAutoFor(item.id);
              toast.success(`Got it, you still have ${item.name}`);
            }}
          >
            <Check className="size-4" /> Still have it
          </Button>
        </div>
      </div>
    );
  }

  const ranOut = matches.length > 0;
  return (
    <div className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-rose-200 bg-rose-50 p-4 dark:border-rose-500/20 dark:bg-rose-500/10">
      <div>
        <p className="flex items-center gap-2 font-semibold text-rose-800 dark:text-rose-300">
          <CircleAlert className="size-5" /> {ranOut ? "You've run out" : "Not at home"}
        </p>
        <p className="mt-1 text-sm text-rose-900/80 dark:text-rose-200/80">
          {ranOut ? `${matches[0].item.name} is finished. Worth buying.${lastPaid(matches[0].item)}` : `No “${query.trim()}” in your inventory.`}
        </p>
      </div>
      <div className="flex flex-wrap gap-2">
        <AddToListButton name={ranOut ? matches[0].item.name : titleCase(query.trim())} item={ranOut ? matches[0].item : null} />
        {!ranOut && (
          <Button size="sm" variant="secondary" onClick={() => onAdd(titleCase(query.trim()))}>
            <Plus className="size-4" /> Add to kitchen
          </Button>
        )}
      </div>
    </div>
  );
}

function AddToListButton({ name, item }: { name: string; item: Item | null }) {
  const { data: list = [] } = useShoppingList();
  const shopping = useShoppingActions();
  const onList = isOnList(list, name);
  return (
    <Button
      size="sm"
      disabled={onList}
      onClick={() => {
        shopping.add(name, { item });
        toast.success(`${name} added to your shopping list`);
      }}
    >
      {onList ? <Check className="size-4" /> : <ShoppingCart className="size-4" />}
      {onList ? "On your list" : "Add to list"}
    </Button>
  );
}

function Stat({ icon: Icon, label, value, tint, active, onClick }: { icon: LucideIcon; label: string; value: number; tint: string; active: boolean; onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={cn(
        "rounded-2xl border bg-white p-3 text-left transition hover:shadow-md sm:p-4 dark:bg-zinc-900",
        active ? "border-emerald-500 ring-4 ring-emerald-500/10" : "border-zinc-200/80 dark:border-zinc-800",
      )}
    >
      <span className={cn("grid size-8 place-items-center rounded-lg", tint)}>
        <Icon className="size-4" />
      </span>
      <span className="mt-2 block text-2xl font-semibold tabular-nums">{value}</span>
      <span className="block text-xs text-zinc-500">{label}</span>
    </button>
  );
}

function Skeleton() {
  return (
    <div className="grid gap-2.5 sm:grid-cols-2 xl:grid-cols-3">
      {Array.from({ length: 9 }, (_, i) => (
        <div key={i} className="h-[70px] animate-pulse rounded-2xl bg-zinc-200/60 dark:bg-zinc-800/60" />
      ))}
    </div>
  );
}

function EmptyState({ onAdd }: { onAdd: () => void }) {
  return (
    <div className="mx-auto mt-10 max-w-md rounded-3xl border border-dashed border-zinc-300 bg-white p-10 text-center md:mt-20 dark:border-zinc-700 dark:bg-zinc-900">
      <div className="text-5xl">🧺</div>
      <h1 className="mt-4 text-xl font-semibold">Your pantry is empty</h1>
      <p className="mt-2 text-sm text-zinc-500">Scan your last grocery receipt and everything gets added in seconds.</p>
      <div className="mt-6 flex flex-col gap-2 sm:flex-row sm:justify-center">
        <Link
          href="/scan"
          className="inline-flex h-11 items-center justify-center gap-2 rounded-xl bg-emerald-600 px-4 text-sm font-medium text-white shadow-sm shadow-emerald-600/25 transition hover:bg-emerald-500"
        >
          <ScanLine className="size-4" /> Scan a receipt
        </Link>
        <Button variant="secondary" onClick={onAdd}>
          <Plus className="size-4" /> Add manually
        </Button>
      </div>
    </div>
  );
}
