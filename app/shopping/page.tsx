"use client";

import Link from "next/link";
import { useMemo, useState, type FormEvent } from "react";
import { Check, ListPlus, Minus, Plus, ScanLine, Share2, ShoppingBasket, X } from "lucide-react";
import { toast } from "sonner";
import { Badge, Button, Card, Input, buttonClass } from "@/components/ui";
import { useInventory, useItems } from "@/lib/inventory";
import { useShoppingActions, useShoppingList } from "@/lib/shopping";
import type { Item, ListEntry, NewItem } from "@/lib/types";
import { cn, emojiFor, expiryLabel, formatMoney, formatQty, isExpiringSoon, nameKey, stockStatus, todayISO } from "@/lib/utils";

const lastBought = (i: Item) =>
  i.last_price != null ? `${formatMoney(i.last_price)}${i.last_store ? ` at ${i.last_store}` : ""}` : i.last_store ? `from ${i.last_store}` : null;

export default function ShoppingPage() {
  const { data: itemsData } = useItems();
  const items = useMemo(() => itemsData ?? [], [itemsData]);
  const { data: listData, isPending, isError } = useShoppingList();
  const list = useMemo(() => listData ?? [], [listData]);
  const shopping = useShoppingActions();
  const inv = useInventory();
  const [text, setText] = useState("");

  const byId = useMemo(() => new Map(items.map((i) => [i.id, i])), [items]);
  const byName = useMemo(() => new Map(items.map((i) => [nameKey(i.name), i])), [items]);
  const itemFor = (e: ListEntry) => (e.item_id ? byId.get(e.item_id) : undefined) ?? byName.get(nameKey(e.name));

  const toBuy = useMemo(() => list.filter((e) => !e.checked).sort((a, b) => a.created_at.localeCompare(b.created_at)), [list]);
  const inTrolley = useMemo(() => list.filter((e) => e.checked), [list]);
  const listed = useMemo(() => new Set(list.map((e) => nameKey(e.name))), [list]);
  const suggestions = useMemo(
    () =>
      items
        .filter((i) => stockStatus(i) !== "ok" && !listed.has(nameKey(i.name)))
        .sort((a, b) => Number(a.quantity) - Number(b.quantity) || a.name.localeCompare(b.name)),
    [items, listed],
  );
  const useSoon = useMemo(() => items.filter(isExpiringSoon), [items]);

  const estimate = useMemo(() => {
    let total = 0;
    let priced = 0;
    for (const e of toBuy) {
      const it = (e.item_id ? byId.get(e.item_id) : undefined) ?? byName.get(nameKey(e.name));
      if (it?.last_price != null) {
        total += Number(it.last_price) * Number(e.quantity);
        priced++;
      }
    }
    return { total, priced };
  }, [toBuy, byId, byName]);

  function addTyped(e: FormEvent) {
    e.preventDefault();
    const typed = text.trim();
    if (!typed) return;
    const match = byName.get(nameKey(typed));
    const res = shopping.add(match?.name ?? typed, { item: match ?? null });
    if (res === "exists") toast(`${match?.name ?? typed} is already on your list`);
    setText("");
  }

  async function share() {
    const lines = toBuy.map((e) => `• ${e.name}${Number(e.quantity) > 1 ? ` ×${formatQty(e.quantity)}` : ""}`);
    const textToShare = `Shopping list\n${lines.join("\n")}`;
    try {
      if (typeof navigator.share === "function") await navigator.share({ title: "Shopping list", text: textToShare });
      else {
        await navigator.clipboard.writeText(textToShare);
        toast.success("Copied to clipboard");
      }
    } catch {
      /* cancelled */
    }
  }

  /** "Done shopping" without a receipt: top up the kitchen for everything ticked off. */
  function restock() {
    const rows: NewItem[] = [];
    let unknown = 0;
    for (const e of inTrolley) {
      const it = itemFor(e);
      if (!it) {
        unknown++;
        continue;
      }
      rows.push({
        name: it.name,
        category: it.category,
        quantity: Number(e.quantity),
        unit: it.unit,
        location: it.location,
        expiry_date: null,
        purchase_date: todayISO(),
      });
    }
    if (rows.length) inv.add(rows);
    shopping.removeMany(inTrolley);
    toast.success(rows.length ? `Restocked ${rows.length} item${rows.length === 1 ? "" : "s"} in your kitchen` : "List cleared", {
      description: unknown
        ? `${unknown} new thing${unknown === 1 ? " isn't" : "s aren't"} in your kitchen yet. Add ${unknown === 1 ? "it" : "them"} from Inventory or scan the receipt.`
        : undefined,
    });
  }

  if (isError && !listData) {
    return (
      <Card className="mx-auto mt-8 max-w-md text-center">
        <div className="text-4xl">🛒</div>
        <h1 className="mt-3 text-lg font-semibold">The shopping list needs a database update</h1>
        <p className="mt-2 text-sm text-zinc-500">
          Run the latest <code className="rounded bg-zinc-100 px-1 dark:bg-zinc-800">supabase/schema.sql</code> in Supabase&apos;s SQL Editor (safe to re-run), then reload.
        </p>
      </Card>
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex items-end justify-between gap-4 pt-2 md:pt-0">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight md:text-3xl">Shopping list</h1>
          <p className="mt-1 text-sm text-zinc-500">Add what you need, then tap items to tick them off in the store.</p>
        </div>
        {toBuy.length > 0 && (
          <Button variant="secondary" onClick={share}>
            <Share2 className="size-4" /> <span className="hidden sm:inline">Share</span>
          </Button>
        )}
      </div>

      <form onSubmit={addTyped} className="flex gap-2">
        <Input
          list="pp-list-items"
          placeholder="Add something… e.g. milk"
          value={text}
          onChange={(e) => setText(e.target.value)}
          enterKeyHint="done"
          autoComplete="off"
          className="h-12 rounded-2xl"
        />
        <datalist id="pp-list-items">
          {items.map((i) => (
            <option key={i.id} value={i.name} />
          ))}
        </datalist>
        <Button type="submit" size="lg" disabled={!text.trim()}>
          <Plus className="size-5" /> <span className="hidden sm:inline">Add</span>
        </Button>
      </form>

      {/* To buy */}
      <section>
        <SectionTitle title="To buy" count={toBuy.length} />
        {isPending && !listData ? (
          <div className="h-32 animate-pulse rounded-2xl bg-zinc-200/60 dark:bg-zinc-800/60" />
        ) : toBuy.length === 0 ? (
          <Card className="py-8 text-center">
            <ShoppingBasket className="mx-auto size-8 text-zinc-300 dark:text-zinc-600" />
            <p className="mt-2 font-medium">{inTrolley.length ? "Everything's in the trolley 🎉" : "Your list is empty"}</p>
            <p className="mt-1 text-sm text-zinc-500">
              {suggestions.length ? "Add things above, or pick from what's running low below." : "Add things above, or from any item in your kitchen."}
            </p>
          </Card>
        ) : (
          <>
            <ul className="divide-y divide-zinc-100 overflow-hidden rounded-2xl border border-zinc-200/80 bg-white dark:divide-zinc-800 dark:border-zinc-800 dark:bg-zinc-900">
              {toBuy.map((e) => (
                <EntryRow key={e.id} entry={e} item={itemFor(e)} onToggle={() => shopping.toggle(e)} onQty={(q) => shopping.setQuantity(e, q)} onRemove={() => shopping.remove(e)} />
              ))}
            </ul>
            {estimate.priced > 0 && (
              <p className="mt-2 px-1 text-sm text-zinc-500">
                About <strong className="tabular-nums text-zinc-800 dark:text-zinc-200">{formatMoney(estimate.total)}</strong> based on what you last paid
                {estimate.priced < toBuy.length && ` (${estimate.priced} of ${toBuy.length} have a price)`}.
              </p>
            )}
          </>
        )}
      </section>

      {/* In the trolley */}
      {inTrolley.length > 0 && (
        <section>
          <SectionTitle title="In your trolley" count={inTrolley.length} />
          <div className="overflow-hidden rounded-2xl border border-zinc-200/80 bg-white dark:border-zinc-800 dark:bg-zinc-900">
            <ul className="divide-y divide-zinc-100 dark:divide-zinc-800">
              {inTrolley.map((e) => (
                <EntryRow key={e.id} entry={e} item={itemFor(e)} onToggle={() => shopping.toggle(e)} onQty={(q) => shopping.setQuantity(e, q)} onRemove={() => shopping.remove(e)} />
              ))}
            </ul>
            <div className="border-t border-zinc-100 bg-zinc-50 p-4 dark:border-zinc-800 dark:bg-zinc-800/40">
              <p className="text-sm font-medium">Done shopping?</p>
              <p className="mt-0.5 text-xs text-zinc-500">
                Scanning your receipt restocks your kitchen, records prices and clears these off the list.
              </p>
              <div className="mt-3 flex flex-wrap gap-2">
                <Link href="/scan" className={buttonClass("primary", "sm")}>
                  <ScanLine className="size-4" /> Scan receipt
                </Link>
                <Button size="sm" variant="secondary" onClick={restock}>
                  Restock without receipt
                </Button>
                <Button size="sm" variant="ghost" onClick={() => shopping.removeMany(inTrolley)}>
                  Clear
                </Button>
              </div>
            </div>
          </div>
        </section>
      )}

      {/* Suggestions */}
      {suggestions.length > 0 && (
        <section>
          <div className="mb-2.5 flex items-center justify-between">
            <SectionTitle title="Running low at home" count={suggestions.length} className="mb-0" />
            {suggestions.length > 1 && (
              <Button
                size="sm"
                variant="ghost"
                onClick={() => {
                  const n = shopping.addItems(suggestions);
                  toast.success(`Added ${n} item${n === 1 ? "" : "s"} to your list`);
                }}
              >
                <ListPlus className="size-4" /> Add all
              </Button>
            )}
          </div>
          <ul className="divide-y divide-zinc-100 overflow-hidden rounded-2xl border border-zinc-200/80 bg-white dark:divide-zinc-800 dark:border-zinc-800 dark:bg-zinc-900">
            {suggestions.map((i) => {
              const last = lastBought(i);
              return (
                <li key={i.id} className="flex items-center gap-3 px-4 py-3">
                  <span className="text-2xl">{emojiFor(i.name, i.category)}</span>
                  <div className="min-w-0 flex-1">
                    <p className="truncate font-medium">{i.name}</p>
                    <p className="mt-0.5 flex flex-wrap items-center gap-1.5 text-xs text-zinc-500">
                      {Number(i.quantity) <= 0 ? <Badge tone="red">Out</Badge> : <Badge tone="amber">{formatQty(i.quantity)} left</Badge>}
                      {last && <span className="truncate">Last {last}</span>}
                    </p>
                  </div>
                  <Button size="sm" variant="secondary" onClick={() => shopping.add(i.name, { item: i })}>
                    <Plus className="size-4" /> Add
                  </Button>
                </li>
              );
            })}
          </ul>
        </section>
      )}

      {useSoon.length > 0 && (
        <section>
          <SectionTitle title="Use these first" count={useSoon.length} />
          <div className="flex flex-wrap gap-2">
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

function SectionTitle({ title, count, className }: { title: string; count: number; className?: string }) {
  return (
    <h2 className={cn("mb-2.5 text-sm font-semibold text-zinc-700 dark:text-zinc-300", className)}>
      {title} <span className="font-normal text-zinc-400">{count}</span>
    </h2>
  );
}

function EntryRow({
  entry,
  item,
  onToggle,
  onQty,
  onRemove,
}: {
  entry: ListEntry;
  item?: Item;
  onToggle: () => void;
  onQty: (q: number) => void;
  onRemove: () => void;
}) {
  const qty = Number(entry.quantity);
  const last = item ? lastBought(item) : null;
  const info = item ? `Have ${formatQty(item.quantity)}${last ? ` · last ${last}` : ""}` : "Not in your kitchen yet";

  return (
    <li className="flex items-center gap-3 px-3 py-2.5 sm:px-4">
      <button
        type="button"
        role="checkbox"
        aria-checked={entry.checked}
        aria-label={entry.checked ? `Untick ${entry.name}` : `Tick off ${entry.name}`}
        onClick={onToggle}
        className={cn(
          "grid size-7 shrink-0 place-items-center rounded-full border-2 transition active:scale-90",
          entry.checked ? "border-emerald-600 bg-emerald-600 text-white" : "border-zinc-300 hover:border-emerald-500 dark:border-zinc-600",
        )}
      >
        {entry.checked && <Check className="size-4" strokeWidth={3} />}
      </button>
      <button type="button" onClick={onToggle} className="flex min-w-0 flex-1 items-center gap-3 py-1 text-left">
        <span className={cn("text-2xl", entry.checked && "opacity-50")}>{emojiFor(entry.name, item?.category)}</span>
        <span className="min-w-0">
          <span className={cn("block truncate font-medium", entry.checked && "text-zinc-400 line-through")}>
            {entry.name}
            {entry.checked && qty > 1 && ` ×${formatQty(qty)}`}
          </span>
          {!entry.checked && <span className="block truncate text-xs text-zinc-500">{info}</span>}
        </span>
      </button>
      {!entry.checked && (
        <div className="flex shrink-0 items-center rounded-full bg-zinc-100 p-0.5 dark:bg-zinc-800">
          <button type="button" aria-label="Fewer" disabled={qty <= 1} onClick={() => onQty(qty - 1)} className="grid size-7 place-items-center rounded-full disabled:opacity-30">
            <Minus className="size-3.5" />
          </button>
          <span className="w-6 text-center text-sm font-semibold tabular-nums">{formatQty(qty)}</span>
          <button type="button" aria-label="More" onClick={() => onQty(qty + 1)} className="grid size-7 place-items-center rounded-full">
            <Plus className="size-3.5" />
          </button>
        </div>
      )}
      <button
        type="button"
        aria-label={`Remove ${entry.name}`}
        onClick={onRemove}
        className="grid size-8 shrink-0 place-items-center rounded-full text-zinc-400 transition hover:bg-zinc-100 hover:text-rose-600 dark:hover:bg-zinc-800"
      >
        <X className="size-4" />
      </button>
    </li>
  );
}
