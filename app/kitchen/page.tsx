"use client";

import Link from "next/link";
import { Suspense, startTransition, useDeferredValue, useEffect, useMemo, useRef, useState } from "react";
import { useSearchParams } from "next/navigation";
import { Hand, LayoutGrid, List, Plus, ScanLine, Search, X } from "lucide-react";
import { AnswerCard } from "@/components/answer-card";
import { useCapture } from "@/components/capture";
import { useItemDialog } from "@/components/item-dialog";
import { RingSwatch } from "@/components/item-photo";
import { ItemRow, ItemTile, QuickSheet } from "@/components/kitchen-item";
import { LOCATION_UI } from "@/components/location-ui";
import { UseFirstBed } from "@/components/use-first-bed";
import { Button } from "@/components/ui";
import { answerFor, isQuestion } from "@/lib/answer";
import { useItems } from "@/lib/inventory";
import { useShoppingList } from "@/lib/shopping";
import { stockOf } from "@/lib/stock";
import { LOCATIONS, LOCATION_LABEL, type Item, type ListEntry, type StorageLocation } from "@/lib/types";
import { byName, cn, isExpiringSoon, queryMatcher } from "@/lib/utils";

type Shelf = "all" | StorageLocation;
type Filter = "everything" | "low" | "expiring";
const VIEW_KEY = "pantrio:kitchen-view";
const RANK = { ok: 0, low: 1, probably: 2, out: 3 } as const;
const NO_LIST: ListEntry[] = [];
/** How many items are drawn straight away (about two phone screens). Lists up to SMALL are drawn whole. */
const FIRST_PAINT = 48;
const SMALL = 160;

/**
 * Draws the first screenful at once and the rest in small slices while the browser is idle, instead of
 * putting every tile on the page in one go (3,000 tiles meant ~5 s before anything showed on a phone).
 * Starts over when the person changes what they are looking at (search, shelf, filter); a tap or a
 * background refresh keeps however much is already on the page.
 */
function useProgressive(total: number, resetKey: unknown) {
  const [shown, setShown] = useState(FIRST_PAINT);
  const [lastKey, setLastKey] = useState(resetKey);
  if (lastKey !== resetKey) {
    setLastKey(resetKey);
    setShown(FIRST_PAINT);
  }
  useEffect(() => {
    if (shown >= total || total <= SMALL) return;
    // Each slice doubles what's on the page, so a long list takes a handful of slices, not dozens
    // (every slice re-checks the tiles already there).
    const more = () => startTransition(() => setShown((n) => n * 2));
    const ric = (window as { requestIdleCallback?: (cb: () => void, o?: { timeout: number }) => number }).requestIdleCallback;
    const id = ric ? ric(more, { timeout: 150 }) : window.setTimeout(more, 16);
    return () => (ric ? window.cancelIdleCallback(id) : window.clearTimeout(id));
  }, [shown, total]);
  return total <= SMALL ? total : shown;
}

export default function KitchenPage() {
  return (
    <Suspense fallback={null}>
      <Kitchen />
    </Suspense>
  );
}

function Kitchen() {
  const params = useSearchParams();
  const { data, isPending } = useItems();
  const items = useMemo(() => data ?? [], [data]);
  const { data: listData } = useShoppingList();
  const list = listData ?? NO_LIST; // a stable empty list, so the answer below isn't recomputed every render
  const { openItem } = useItemDialog();
  const { openCapture } = useCapture();
  const [shelf, setShelf] = useState<Shelf>("all");
  const [filter, setFilter] = useState<Filter>("everything");
  const [view, setView] = useState<"tiles" | "list">("tiles");
  const [query, setQuery] = useState("");
  const q = useDeferredValue(query);
  const [quick, setQuick] = useState<Item | null>(null);
  const searchRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const sh = params.get("shelf");
    if (sh && (LOCATIONS as readonly string[]).includes(sh)) setShelf(sh as Shelf);
    const f = params.get("filter");
    if (f === "low" || f === "expiring") setFilter(f);
  }, [params]);

  useEffect(() => {
    try {
      const v = localStorage.getItem(VIEW_KEY);
      if (v === "tiles" || v === "list") setView(v);
    } catch {}
  }, []);

  // "/" jumps to search on a laptop
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "/" && !(document.activeElement instanceof HTMLInputElement) && !(document.activeElement instanceof HTMLTextAreaElement)) {
        e.preventDefault();
        searchRef.current?.focus();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const pickView = (v: "tiles" | "list") => {
    setView(v);
    try {
      localStorage.setItem(VIEW_KEY, v);
    } catch {}
  };

  const shelves = useMemo(() => {
    const present = LOCATIONS.filter((l) => l !== "other" || items.some((i) => i.location === "other"));
    return [{ id: "all" as Shelf, label: "All", count: items.length }, ...present.map((l) => ({ id: l as Shelf, label: LOCATION_LABEL[l], count: items.filter((i) => i.location === l).length }))];
  }, [items]);

  const visible = useMemo(() => {
    // The typed words are worked out once here, not once per item.
    const match = q.trim() ? queryMatcher(isQuestion(q) ? q.replace(/^\s*(do (i|we) have|any|got)\s+/i, "").replace(/\?/g, "") : q) : null;
    return items
      .filter((i) => shelf === "all" || i.location === shelf)
      .filter((i) => (filter === "low" ? stockOf(i).status !== "ok" : filter === "expiring" ? isExpiringSoon(i) : true))
      .filter((i) => !match || match(`${i.name} ${i.category} ${i.last_store ?? ""}`))
      .sort((a, b) => RANK[stockOf(a).status] - RANK[stockOf(b).status] || byName(a.name, b.name));
  }, [items, shelf, filter, q]);

  const allGroups = useMemo(
    () =>
      shelf === "all"
        ? LOCATIONS.map((loc) => ({ loc, items: visible.filter((i) => i.location === loc) })).filter((g) => g.items.length)
        : [{ loc: shelf as StorageLocation, items: visible }],
    [visible, shelf],
  );
  // Only the first `shown` items (across all shelves, in order) are on the page; the rest follow when idle.
  const shown = useProgressive(visible.length, `${shelf}|${filter}|${q}`); // not `items`: a tap must not collapse the list
  const groups = useMemo(() => {
    let room = shown;
    return allGroups.map((g) => {
      const part = g.items.slice(0, Math.max(0, room));
      room -= part.length;
      return { ...g, items: part, total: g.items.length };
    }).filter((g) => g.items.length);
  }, [allGroups, shown]);

  const answer = useMemo(() => (q.trim().length > 1 ? answerFor(items, q, list) : null), [items, q, list]);
  const lowCount = items.filter((i) => stockOf(i).status !== "ok").length;
  const expCount = items.filter(isExpiringSoon).length;

  if (!isPending && items.length === 0) {
    return (
      <div className="mx-auto mt-10 max-w-md rounded-2xl border-2 border-dashed border-zinc-300 bg-white p-10 text-center md:mt-20 dark:border-zinc-700 dark:bg-zinc-900">
        <span className="mx-auto grid size-14 place-items-center rounded-xl bg-amber-100 text-amber-800 dark:bg-amber-400/15 dark:text-amber-300">
          <ScanLine className="size-7" aria-hidden />
        </span>
        <h1 className="mt-4 font-display text-2xl font-extrabold tracking-tight">Your kitchen is empty</h1>
        <p className="mt-2 text-sm text-zinc-500">Scan your last grocery receipt and everything goes in at once.</p>
        <div className="mt-6 flex flex-col gap-2 sm:flex-row sm:justify-center">
          <Button onClick={() => openCapture("receipt")}>
            <ScanLine className="size-4" /> Scan a receipt
          </Button>
          <Button variant="secondary" onClick={() => openItem()}>
            <Plus className="size-4" /> Add by hand
          </Button>
        </div>
      </div>
    );
  }

  return (
    <div>
      <div className="flex items-end justify-between gap-3 border-b-2 border-emerald-950 pb-4 pt-2 dark:border-emerald-300 md:pt-0">
        <div className="min-w-0">
          <p className="folio text-emerald-800 dark:text-emerald-300">The pantry index</p>
          <h1 className="mt-2 font-display text-[2.6rem] font-semibold leading-none tracking-[-0.025em] md:text-[3.35rem]">Kitchen</h1>
          <p className="mt-2 text-sm text-zinc-500">
            {items.length} item{items.length === 1 ? "" : "s"} on {Math.max(0, shelves.length - 1)} shelf{Math.max(0, shelves.length - 1) === 1 ? "" : "s"}
          </p>
        </div>
        <div className="flex shrink-0 rounded-xl border-[1.5px] border-zinc-300 bg-white p-1 dark:border-zinc-700 dark:bg-zinc-900" role="group" aria-label="View">
          {(
            [
              ["tiles", LayoutGrid, "Tiles"],
              ["list", List, "List"],
            ] as const
          ).map(([v, Icon, label]) => (
            <button
              key={v}
              type="button"
              aria-pressed={view === v}
              aria-label={label}
              onClick={() => pickView(v)}
              className={cn("grid h-10 w-11 place-items-center rounded-lg transition", view === v ? "bg-emerald-950 text-white dark:bg-emerald-300 dark:text-emerald-950" : "text-zinc-500 hover:bg-zinc-100 dark:hover:bg-zinc-800")}
            >
              <Icon className="size-[18px]" aria-hidden />
            </button>
          ))}
        </div>
      </div>

      {/* Search + shelves */}
      <div className="sticky top-0 z-20 -mx-4 mt-4 bg-zinc-50/95 px-4 pb-3 pt-2 md:-mx-8 md:px-8 md:pb-4 dark:bg-zinc-950/95">
        <div>
          <label htmlFor="kitchen-search" className="sr-only">
            Search your kitchen, or ask “Do I have…?”
          </label>
          <div className="flex items-center gap-2 rounded-2xl border-[1.5px] border-zinc-300 bg-white p-1.5 shadow-[0_2px_0_0_rgba(6,37,36,0.1)] transition focus-within:border-emerald-700 focus-within:ring-2 focus-within:ring-emerald-700/15 dark:border-zinc-700 dark:bg-zinc-900">
            <span className="grid size-10 shrink-0 place-items-center rounded-lg bg-emerald-50 text-emerald-800 dark:bg-emerald-500/10 dark:text-emerald-300">
              <Search className="size-5" aria-hidden />
            </span>
            <input
              ref={searchRef}
              id="kitchen-search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Do I have… eggs, milk, rice?"
              inputMode="search"
              enterKeyHint="search"
              autoComplete="off"
              className="h-11 min-w-0 flex-1 bg-transparent pr-1 text-base outline-none placeholder:text-zinc-500 focus-visible:outline-none"
            />
            {query ? (
              <button type="button" aria-label="Clear search" onClick={() => setQuery("")} className="grid size-9 shrink-0 place-items-center rounded-lg text-zinc-500 hover:bg-zinc-100 dark:hover:bg-zinc-800">
                <X className="size-4" aria-hidden />
              </button>
            ) : (
              <kbd aria-hidden className="mr-2 hidden rounded-md border border-zinc-300 px-1.5 text-xs text-zinc-500 md:block dark:border-zinc-700">/</kbd>
            )}
          </div>
        </div>

        <div role="group" aria-label="Shelf" className="no-scrollbar -mx-4 mt-3 flex gap-1.5 overflow-x-auto px-4 md:mx-0 md:px-0">
          {shelves.map((s) => {
            const active = shelf === s.id;
            return (
              <button
                key={s.id}
                type="button"
                aria-pressed={active}
                onClick={() => setShelf(s.id)}
                className={cn(
                  "flex min-h-10 shrink-0 items-baseline gap-1.5 rounded-t-lg border border-b-[3px] px-4 pb-2 pt-2.5 text-sm font-bold transition",
                  active
                    ? "border-zinc-300 border-b-emerald-700 bg-white text-emerald-900 dark:border-zinc-700 dark:border-b-emerald-400 dark:bg-zinc-900 dark:text-emerald-200"
                    : "border-transparent border-b-zinc-200 bg-zinc-100/70 text-zinc-600 hover:bg-white hover:text-zinc-900 dark:border-b-zinc-800 dark:bg-zinc-900/60 dark:text-zinc-400 dark:hover:text-zinc-100",
                )}
              >
                {s.label}
                <span className="text-xs font-semibold text-zinc-500 dark:text-zinc-400">{s.count}</span>
              </button>
            );
          })}
        </div>

        <div className="mt-2.5 flex flex-wrap items-center gap-x-4 gap-y-2">
          <div role="group" aria-label="Filter" className="flex gap-1.5">
            {(
              [
                ["everything", "Everything", null],
                ["low", "Running low", lowCount],
                ["expiring", "Expiring", expCount],
              ] as const
            ).map(([id, label, n]) => (
              <button
                key={id}
                type="button"
                aria-pressed={filter === id}
                onClick={() => setFilter(id)}
                className={cn(
                  "min-h-9 rounded-lg border-[1.5px] px-3 py-1 text-xs font-bold transition",
                  filter === id
                    ? "border-emerald-950 bg-emerald-950 text-white dark:border-emerald-300 dark:bg-emerald-300 dark:text-emerald-950"
                    : "border-zinc-300 bg-white text-zinc-600 hover:border-zinc-400 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-300",
                )}
              >
                {label}
                {n ? <span className="ml-1 opacity-70">{n}</span> : null}
              </button>
            ))}
          </div>
          <div className="flex gap-3 text-xs text-zinc-600 dark:text-zinc-400">
            <span className="inline-flex items-center gap-1.5"><RingSwatch f={0.9} /> Plenty</span>
            <span className="inline-flex items-center gap-1.5"><RingSwatch f={0.3} /> Running low</span>
            <span className="inline-flex items-center gap-1.5"><RingSwatch f={0} dashed /> Probably finished</span>
          </div>
        </div>
      </div>

      {/* What the current search/filter shows, announced politely to screen readers. */}
      <p role="status" className="sr-only">
        {visible.length} item{visible.length === 1 ? "" : "s"} shown
      </p>

      {answer && <AnswerCard answer={answer} className="mb-4" />}

      {!q.trim() && shelf === "all" && filter === "everything" && <UseFirstBed items={items} />}

      {view === "list" && visible.length > 0 && (
        <p className="mb-3 flex items-center gap-1.5 text-xs text-zinc-500">
          <Hand className="size-3.5" aria-hidden /> Swipe right: used one · left: add to list · hold: more
          <span className="hidden md:inline"> · ← / → keys work too</span>
        </p>
      )}

      {isPending && !data ? (
        <div className="grid grid-cols-3 gap-4 sm:grid-cols-4 lg:grid-cols-6">
          {Array.from({ length: 12 }, (_, i) => (
            <div key={i} className="mx-auto size-[76px] animate-pulse rounded-full bg-zinc-200/70 dark:bg-zinc-800/70" />
          ))}
        </div>
      ) : visible.length === 0 ? (
        <div className="mx-auto mt-6 max-w-sm rounded-2xl border-2 border-dashed border-zinc-300 bg-white p-8 text-center dark:border-zinc-700 dark:bg-zinc-900">
          <span className="mx-auto grid size-12 place-items-center rounded-xl bg-zinc-100 text-zinc-500 dark:bg-zinc-800">
            <Search className="size-6" aria-hidden />
          </span>
          <p className="mt-3 font-bold">{query ? "Nothing matches that search" : "Nothing here"}</p>
          <p className="mt-1 text-sm text-zinc-500">
            {query ? `No item in this shelf matches “${query.trim()}”.` : "Try another shelf or filter."}
          </p>
          {(query || shelf !== "all" || filter !== "everything") && (
            <Button
              variant="secondary"
              className="mt-4"
              onClick={() => {
                setQuery("");
                setShelf("all");
                setFilter("everything");
              }}
            >
              Clear search and filters
            </Button>
          )}
        </div>
      ) : (
        <div className="space-y-6">
          {groups.map(({ loc, items: list2, total }) => {
            const { icon: Icon, tint } = LOCATION_UI[loc];
            return (
              <section key={loc}>
                {shelf === "all" && (
                  <h2 className="mb-3 flex items-center gap-2.5 font-display text-xl font-semibold tracking-[-0.02em]">
                    <span className={cn("grid size-8 place-items-center rounded-lg", tint)}>
                      <Icon className="size-4" aria-hidden />
                    </span>
                    {LOCATION_LABEL[loc]}
                    <span className="rounded-md bg-zinc-100 px-1.5 py-0.5 text-xs font-bold tabular-nums text-zinc-600 dark:bg-zinc-800 dark:text-zinc-300">{total}</span>
                    <span className="h-px flex-1 bg-zinc-200 dark:bg-zinc-800" aria-hidden />
                  </h2>
                )}
                {view === "tiles" ? (
                  <div className="grid grid-cols-3 gap-x-2 gap-y-5 sm:grid-cols-4 lg:grid-cols-6">
                    {list2.map((i) => (
                      <ItemTile key={i.id} item={i} onQuick={setQuick} />
                    ))}
                  </div>
                ) : (
                  <ul className="grid gap-2 lg:grid-cols-2">
                    {list2.map((i) => (
                      <ItemRow key={i.id} item={i} onQuick={setQuick} />
                    ))}
                  </ul>
                )}
              </section>
            );
          })}
        </div>
      )}

      <p className="mt-8 text-center text-xs text-zinc-500">
        Tap an item for details · hold for quick actions ·{" "}
        <Link href="/check-in" className="font-semibold underline-offset-2 hover:underline">
          quick check
        </Link>
      </p>

      <QuickSheet item={quick ? (items.find((i) => i.id === quick.id) ?? null) : null} onClose={() => setQuick(null)} />
    </div>
  );
}
