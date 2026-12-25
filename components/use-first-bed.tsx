"use client";

import { useMemo } from "react";
import { Check, Sprout } from "lucide-react";
import { useQuickActions } from "@/lib/quick-actions";
import { stockOf } from "@/lib/stock";
import type { Item } from "@/lib/types";
import { cn, expiryLabel, isExpiringSoon } from "@/lib/utils";
import { useItemDialog } from "./item-dialog";
import { ItemPhoto } from "./item-photo";

/**
 * The one place Allotment's garden makes sense in Pantrio: a small, raised bed of the
 * few things closest to turning. It sits above the full shelf index, never replaces it —
 * the kitchen can hold hundreds of items, this bed only ever holds four.
 */
export function UseFirstBed({ items }: { items: Item[] }) {
  const qa = useQuickActions();
  const { openItem } = useItemDialog();

  const picks = useMemo(() => {
    const rank = { out: 3, probably: 0, low: 1, ok: 2 } as const;
    return items
      .map((item) => ({ item, stock: stockOf(item) }))
      .filter(({ item, stock }) => stock.status !== "out" && (isExpiringSoon(item) || stock.check === "soon"))
      .sort(
        (a, b) =>
          (a.item.expiry_date ?? "9999-12-31").localeCompare(b.item.expiry_date ?? "9999-12-31") ||
          rank[a.stock.status] - rank[b.stock.status] ||
          a.item.name.localeCompare(b.item.name),
      )
      .slice(0, 4);
  }, [items]);

  if (!picks.length) return null;

  const gridCols =
    picks.length >= 4 ? "grid-cols-2 sm:grid-cols-4" : picks.length === 3 ? "grid-cols-2 sm:grid-cols-3" : picks.length === 2 ? "grid-cols-2" : "grid-cols-1";
  const roomy = picks.length <= 2;

  return (
    <section
      aria-labelledby="use-first-title"
      className="relative mt-5 overflow-hidden rounded-xl border border-emerald-800 bg-emerald-950 text-emerald-50 shadow-[4px_4px_0_0_rgba(6,37,36,0.14)] dark:border-emerald-800"
    >
      <span aria-hidden className="dot-paper pointer-events-none absolute inset-0 opacity-[0.14]" />
      <div className="relative flex flex-wrap items-end justify-between gap-x-6 gap-y-2 border-b border-emerald-100/15 px-4 py-3.5 sm:px-5">
        <div>
          <p className="folio flex items-center gap-1.5 text-amber-300">
            <Sprout className="size-3.5" aria-hidden /> The use-first bed
          </p>
          <h2 id="use-first-title" className="mt-1.5 font-display text-2xl font-semibold leading-none tracking-[-0.02em] text-white">
            Eat these first.
          </h2>
        </div>
        <p className="max-w-sm text-sm text-emerald-100/75">The closest to turning. Use one now, or open it for details.</p>
      </div>
      <ul className={cn("relative grid gap-px bg-emerald-100/10", gridCols)}>
        {picks.map(({ item, stock }) => {
          const expiry = expiryLabel(item.expiry_date);
          const urgent = stock.status === "probably" || expiry?.tone === "red" || expiry?.tone === "amber";
          const note = expiry?.text ?? (stock.status === "probably" ? "Probably finished" : stock.check === "soon" ? "Likely running low" : "Running low");
          return (
            <li
              key={item.id}
              className={cn("flex min-w-0 flex-col bg-emerald-950 p-3 sm:p-4", roomy && "sm:flex-row sm:items-center sm:gap-4")}
            >
              <button
                type="button"
                onClick={() => openItem(item)}
                className="group flex min-w-0 flex-1 items-center gap-3 rounded-lg text-left outline-none focus-visible:ring-2 focus-visible:ring-amber-300"
              >
                <ItemPhoto item={item} size={50} stock={stock} className="transition group-hover:scale-105" />
                <span className="min-w-0 flex-1">
                  <span className="block font-display text-base font-semibold leading-tight text-white sm:text-lg">{item.name}</span>
                  <span className={cn("mt-1 block truncate text-xs font-bold", urgent ? "text-amber-300" : "text-emerald-200/75")}>{note}</span>
                </span>
              </button>
              <button
                type="button"
                onClick={() => qa.usedOne(item)}
                aria-label={`Use one ${item.name}`}
                className={cn(
                  "mt-3 inline-flex h-9 items-center justify-center gap-1.5 rounded-lg border border-amber-950/20 bg-amber-400 px-3 text-sm font-extrabold text-emerald-950 shadow-[0_2px_0_0_rgba(0,0,0,0.28)] transition hover:bg-amber-300 active:translate-y-px",
                  roomy && "sm:mt-0 sm:shrink-0",
                )}
              >
                <Check className="size-4" strokeWidth={2.6} aria-hidden /> Use one
              </button>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
