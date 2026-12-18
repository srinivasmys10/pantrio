"use client";

import Link from "next/link";
import { useEffect, useMemo, useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { Check, Plus, ScanLine, Search, Sun, X } from "lucide-react";
import { toast } from "sonner";
import { AnswerCard } from "@/components/answer-card";
import { useCapture } from "@/components/capture";
import { FoodDisc } from "@/components/item-photo";
import { answerFor } from "@/lib/answer";
import { AISLES, aisleFor } from "@/lib/food";
import { buzz } from "@/lib/haptics";
import { useInventory, useItems } from "@/lib/inventory";
import { useShoppingActions, useShoppingList } from "@/lib/shopping";
import type { Item, ListEntry, NewItem } from "@/lib/types";
import { cn, formatMoney, formatQty, nameKey, todayISO } from "@/lib/utils";

type WakeLockSentinelLike = { release: () => Promise<void> };
type WakeLockNav = Navigator & { wakeLock?: { request: (type: "screen") => Promise<WakeLockSentinelLike> } };

/** Keeps the screen on while you shop (where the browser supports it). */
function useWakeLock() {
  const [on, setOn] = useState(false);
  useEffect(() => {
    let lock: WakeLockSentinelLike | null = null;
    let alive = true;
    const take = async () => {
      try {
        const nav = navigator as WakeLockNav;
        if (!nav.wakeLock || document.visibilityState !== "visible") return;
        lock = await nav.wakeLock.request("screen");
        if (alive) setOn(true);
      } catch {
        if (alive) setOn(false);
      }
    };
    const onVis = () => {
      if (document.visibilityState === "visible") void take();
    };
    void take();
    document.addEventListener("visibilitychange", onVis);
    return () => {
      alive = false;
      document.removeEventListener("visibilitychange", onVis);
      void lock?.release().catch(() => {});
    };
  }, []);
  return on;
}

/**
 * Store mode: what you need in the shop and nothing else. Big search, the list sorted by aisle,
 * large tick boxes, the screen stays on.
 */
export default function StorePage() {
  const router = useRouter();
  const { data: itemsData } = useItems();
  const items = useMemo(() => itemsData ?? [], [itemsData]);
  const { data: listData } = useShoppingList();
  const list = useMemo(() => listData ?? [], [listData]);
  const shopping = useShoppingActions();
  const inv = useInventory();
  const { openCapture } = useCapture();
  const awake = useWakeLock();
  const [q, setQ] = useState("");
  const [adding, setAdding] = useState("");

  const byId = useMemo(() => new Map(items.map((i) => [i.id, i])), [items]);
  const byName = useMemo(() => new Map(items.map((i) => [nameKey(i.name), i])), [items]);
  const itemFor = (e: ListEntry) => (e.item_id ? byId.get(e.item_id) : undefined) ?? byName.get(nameKey(e.name));

  const done = list.filter((e) => e.checked).length;
  const groups = useMemo(
    () =>
      AISLES.map((a) => ({
        aisle: a,
        rows: list.filter((e) => aisleFor(e.name, itemFor(e)) === a).sort((x, y) => Number(x.checked) - Number(y.checked) || x.created_at.localeCompare(y.created_at)),
      })).filter((g) => g.rows.length),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [list, byId, byName],
  );
  const answer = q.trim().length > 1 ? answerFor(items, q, list) : null;
  const estimate = list
    .filter((e) => !e.checked)
    .reduce((sum, e) => {
      const it = itemFor(e);
      return it?.last_price != null ? sum + Number(it.last_price) * Number(e.quantity) : sum;
    }, 0);

  function tick(e: ListEntry) {
    buzz(e.checked ? 6 : 12);
    shopping.toggle(e);
  }

  function add(ev: FormEvent) {
    ev.preventDefault();
    const name = adding.trim();
    if (!name) return;
    const match = byName.get(nameKey(name));
    if (shopping.add(match?.name ?? name, { item: match ?? null }) === "exists") toast(`${match?.name ?? name} is already on your list`);
    setAdding("");
  }

  /** Done without a receipt: restock everything in the trolley. */
  function finish(scan: boolean) {
    const trolley = list.filter((e) => e.checked);
    if (scan) return openCapture("receipt");
    if (!trolley.length) return router.push("/shopping");
    const rows: NewItem[] = [];
    for (const e of trolley) {
      const it: Item | undefined = itemFor(e);
      if (it) rows.push({ name: it.name, category: it.category, quantity: Number(e.quantity), unit: it.unit, location: it.location, expiry_date: null, purchase_date: todayISO() });
    }
    if (rows.length) inv.add(rows);
    shopping.removeMany(trolley);
    toast.success(`Restocked ${rows.length} item${rows.length === 1 ? "" : "s"}`, { description: "Scan the receipt later to add prices." });
    router.push("/");
  }

  return (
    <main className="min-h-dvh bg-emerald-950 text-emerald-50">
      <div className="mx-auto max-w-4xl px-4 pb-16 pt-[max(1rem,env(safe-area-inset-top))] md:px-8">
        <div className="flex items-center justify-between gap-2">
          <Link href="/shopping" className="inline-flex h-11 items-center gap-1.5 rounded-xl border border-emerald-100/25 px-3 text-sm font-bold transition hover:bg-white/10">
            <X className="size-4" aria-hidden /> Exit
          </Link>
          <span className={cn("inline-flex items-center gap-1.5 text-xs font-semibold", awake ? "text-white/75" : "text-white/60")}>
            <Sun className="size-4" aria-hidden /> {awake ? "Screen stays on" : "Screen may dim"}
          </span>
        </div>

        <h1 className="mt-6 font-display text-4xl font-extrabold leading-none tracking-[-0.045em] sm:text-5xl">At the shop</h1>
        <p className="mt-1 text-white/75">
          {done} of {list.length} in your trolley{estimate > 0 ? ` · about ${formatMoney(estimate)} to go` : ""}
        </p>
        <div
          className="mt-4 h-2 overflow-hidden rounded-md bg-white/15"
          role="progressbar"
          aria-label="Shopping progress"
          aria-valuemin={0}
          aria-valuemax={list.length}
          aria-valuenow={done}
        >
          <div className="h-full rounded-sm bg-amber-300 transition-all duration-300" style={{ width: `${list.length ? (done / list.length) * 100 : 0}%` }} />
        </div>

        <label className="mt-5 flex h-16 items-center gap-3 rounded-2xl bg-white px-4 text-emerald-950 shadow-[0_3px_0_0_rgba(0,0,0,0.35)]">
          <Search className="size-6 shrink-0 text-emerald-700" aria-hidden />
          <span className="sr-only">Check whether you have something, or search your list</span>
          <input
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="Do I have…?"
            autoComplete="off"
            inputMode="search"
            enterKeyHint="search"
            className="min-w-0 flex-1 bg-transparent text-xl font-bold outline-none placeholder:font-semibold placeholder:text-zinc-600 focus-visible:outline-none"
          />
          {q && (
            <button type="button" aria-label="Clear search" onClick={() => setQ("")} className="grid size-10 place-items-center rounded-lg text-emerald-800">
              <X className="size-5" aria-hidden />
            </button>
          )}
        </label>
        {answer && <AnswerCard answer={answer} dark className="mt-3" />}

        {list.length === 0 ? (
          <div className="mt-10 text-center text-white/70">
            <p className="text-lg font-bold text-white">Your list is empty</p>
            <p className="mt-1 text-sm">Add things below, or use the search to check what&apos;s at home.</p>
          </div>
        ) : (
          <div className="mt-6 gap-8 md:columns-2">
            {groups.map(({ aisle, rows }) => (
              <section key={aisle} className="mb-6 break-inside-avoid">
                <h2 className="mb-2 flex items-center justify-between gap-2 px-1 font-display text-sm font-extrabold tracking-tight text-amber-300">
                  <span>{aisle}</span>
                  <span className="h-px flex-1 bg-emerald-100/20" aria-hidden />
                  <span className="rounded-md bg-emerald-100/10 px-1.5 py-0.5 text-xs font-bold tabular-nums text-emerald-100">{rows.filter((r) => !r.checked).length || "✓"}</span>
                </h2>
                <ul className="space-y-1.5">
                  {rows.map((e) => {
                    const it = itemFor(e);
                    return (
                      <li key={e.id}>
                        <button
                          type="button"
                          role="checkbox"
                          aria-checked={e.checked}
                          onClick={() => tick(e)}
                          className={cn(
                            "flex w-full items-center gap-3.5 rounded-xl border p-3.5 text-left transition active:scale-[0.99]",
                            e.checked
                              ? "border-emerald-100/10 bg-white/[0.03] text-emerald-100/60"
                              : "border-emerald-100/10 bg-white/[0.07] hover:border-amber-300/40 hover:bg-white/[0.1]",
                          )}
                        >
                          <span className={cn("grid size-8 shrink-0 place-items-center rounded-lg border-2 transition", e.checked ? "border-amber-300 bg-amber-300 text-emerald-950" : "border-emerald-100/45")}>
                            {e.checked && <Check className="size-5" strokeWidth={3} />}
                          </span>
                          <FoodDisc name={e.name} category={it?.category} image={it?.image_url} size={38} />
                          <span className="min-w-0 flex-1">
                            <span className={cn("block truncate text-lg font-bold", e.checked && "line-through")}>
                              {e.name}
                              {Number(e.quantity) > 1 && <span className="font-semibold text-white/60"> ×{formatQty(e.quantity)}</span>}
                            </span>
                            {(e.note || it?.last_price != null) && (
                              <span className="block truncate text-sm text-white/55">
                                {[e.note, it?.last_price != null ? `last ${formatMoney(it.last_price)}${it.last_store ? ` at ${it.last_store}` : ""}` : null].filter(Boolean).join(" · ")}
                              </span>
                            )}
                          </span>
                        </button>
                      </li>
                    );
                  })}
                </ul>
              </section>
            ))}
          </div>
        )}

        <form onSubmit={add} className="mt-2 flex gap-2">
          <label htmlFor="store-add" className="sr-only">
            Add something you forgot to the shopping list
          </label>
          <input
            id="store-add"
            value={adding}
            onChange={(e) => setAdding(e.target.value)}
            placeholder="Forgot something? Add it"
            list="pp-store-items"
            className="h-12 min-w-0 flex-1 rounded-2xl bg-white/10 px-4 text-base font-semibold text-white outline-none transition placeholder:text-white/50 focus:bg-white/15 focus-visible:outline focus-visible:outline-2 focus-visible:outline-emerald-300"
          />
          <datalist id="pp-store-items">
            {items.map((i) => (
              <option key={i.id} value={i.name} />
            ))}
          </datalist>
          <button type="submit" disabled={!adding.trim()} aria-label="Add to list" className="grid size-12 place-items-center rounded-xl border border-emerald-100/15 bg-white/10 transition hover:bg-white/20 disabled:opacity-40">
            <Plus className="size-5" aria-hidden />
          </button>
        </form>

        <div className="mt-8 rounded-2xl border border-emerald-100/10 bg-white/[0.06] p-4">
          <p className="font-display text-lg font-extrabold tracking-tight text-amber-300">Done shopping?</p>
          <p className="mt-0.5 text-sm text-white/60">Scanning the receipt restocks your kitchen with prices and clears the trolley.</p>
          <div className="mt-3 flex flex-wrap gap-2">
            <button type="button" onClick={() => finish(true)} className="inline-flex h-11 items-center gap-2 rounded-xl bg-amber-400 px-4 text-sm font-extrabold text-emerald-950 shadow-[0_2px_0_0_rgba(0,0,0,0.35)] transition active:translate-y-px">
              <ScanLine className="size-4" /> Scan receipt
            </button>
            <button type="button" onClick={() => finish(false)} className="inline-flex h-11 items-center rounded-xl border border-emerald-100/15 bg-white/10 px-4 text-sm font-bold transition hover:bg-white/20">
              Restock without receipt
            </button>
          </div>
        </div>
      </div>
    </main>
  );
}
