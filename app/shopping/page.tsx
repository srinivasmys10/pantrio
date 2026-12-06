"use client";

import { useMemo } from "react";
import { Check, Share2 } from "lucide-react";
import { toast } from "sonner";
import { Badge, Button } from "@/components/ui";
import { useInventory, useItems } from "@/lib/inventory";
import type { Item } from "@/lib/types";
import { emojiFor, expiryLabel, formatMoney, formatQty, isExpiringSoon, stockStatus, todayISO } from "@/lib/utils";

const lastBought = (i: Item) =>
  i.last_price != null ? `${formatMoney(i.last_price)}${i.last_store ? ` at ${i.last_store}` : ""}` : i.last_store ? `from ${i.last_store}` : null;

export default function ShoppingPage() {
  const { data, isPending } = useItems();
  const items = useMemo(() => data ?? [], [data]);
  const inv = useInventory();

  const need = useMemo(
    () => items.filter((i) => stockStatus(i) !== "ok").sort((a, b) => a.category.localeCompare(b.category) || a.name.localeCompare(b.name)),
    [items],
  );
  const useSoon = useMemo(() => items.filter(isExpiringSoon), [items]);
  const estimate = useMemo(() => {
    const priced = need.filter((i) => i.last_price != null);
    return { total: priced.reduce((s, i) => s + Number(i.last_price), 0), priced: priced.length };
  }, [need]);

  async function share() {
    const text = need
      .map((i) => {
        const last = lastBought(i);
        return `• ${i.name}${i.unit ? ` (${i.unit})` : ""}${last ? ` (last ${last})` : ""}`;
      })
      .join("\n");
    try {
      if (typeof navigator.share === "function") await navigator.share({ title: "Shopping list", text });
      else {
        await navigator.clipboard.writeText(text);
        toast.success("Copied to clipboard");
      }
    } catch {
      /* user cancelled */
    }
  }

  function bought(i: Item) {
    // Tops up the item and records the purchase in its history (open the item to add the price).
    inv.add([{ name: i.name, category: i.category, quantity: 1, unit: i.unit, location: i.location, expiry_date: null, purchase_date: todayISO() }]);
    toast.success(`${i.name} restocked`);
  }

  return (
    <div>
      <div className="flex items-end justify-between gap-4 pt-2 md:pt-0">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight md:text-3xl">Shopping list</h1>
          <p className="mt-1 text-sm text-zinc-500">Everything you&apos;ve run out of or are running low on.</p>
        </div>
        {need.length > 0 && (
          <Button variant="secondary" onClick={share}>
            <Share2 className="size-4" /> Share
          </Button>
        )}
      </div>

      {estimate.priced > 0 && (
        <p className="mt-4 rounded-2xl bg-emerald-50 px-4 py-3 text-sm text-emerald-900 dark:bg-emerald-500/10 dark:text-emerald-200">
          About <strong className="tabular-nums">{formatMoney(estimate.total)}</strong> based on what you last paid
          {estimate.priced < need.length && ` (${estimate.priced} of ${need.length} items have a price)`}.
        </p>
      )}

      {isPending ? (
        <div className="mt-6 h-40 animate-pulse rounded-2xl bg-zinc-200/60 dark:bg-zinc-800/60" />
      ) : need.length === 0 ? (
        <div className="mt-10 text-center">
          <div className="text-5xl">🎉</div>
          <p className="mt-3 font-medium">Nothing to buy, you&apos;re fully stocked.</p>
          <p className="mt-1 text-sm text-zinc-500">Items appear here when you tap − down to zero.</p>
        </div>
      ) : (
        <ul className="mt-4 divide-y divide-zinc-200/80 overflow-hidden rounded-2xl border border-zinc-200/80 bg-white dark:divide-zinc-800 dark:border-zinc-800 dark:bg-zinc-900">
          {need.map((i) => {
            const last = lastBought(i);
            return (
              <li key={i.id} className="flex items-center gap-3 px-4 py-3">
                <span className="text-2xl">{emojiFor(i.name, i.category)}</span>
                <div className="min-w-0 flex-1">
                  <p className="truncate font-medium">{i.name}</p>
                  <p className="mt-0.5 flex flex-wrap items-center gap-1.5 text-xs text-zinc-500">
                    {i.category}
                    {Number(i.quantity) <= 0 ? <Badge tone="red">Out</Badge> : <Badge tone="amber">{formatQty(i.quantity)} left</Badge>}
                    {last && <span className="truncate">· Last {last}</span>}
                  </p>
                </div>
                <Button size="sm" variant="secondary" onClick={() => bought(i)}>
                  <Check className="size-4" /> Bought
                </Button>
              </li>
            );
          })}
        </ul>
      )}

      {useSoon.length > 0 && (
        <section className="mt-8">
          <h2 className="text-sm font-semibold text-zinc-700 dark:text-zinc-300">Use these first</h2>
          <div className="mt-3 flex flex-wrap gap-2">
            {useSoon.map((i) => {
              const exp = expiryLabel(i.expiry_date);
              return (
                <span key={i.id} className="inline-flex items-center gap-2 rounded-full border border-zinc-200 bg-white py-1 pl-2 pr-3 text-sm dark:border-zinc-800 dark:bg-zinc-900">
                  {emojiFor(i.name, i.category)} {i.name}
                  {exp && <Badge tone={exp.tone}>{exp.text}</Badge>}
                </span>
              );
            })}
          </div>
        </section>
      )}
    </div>
  );
}
