"use client";

import Link from "next/link";
import { useMemo, useState, type FormEvent } from "react";
import { m as motion, useMotionValue, useTransform } from "framer-motion";
import { Check, ChevronDown, ChevronRight, ListPlus, Minus, Plus, ScanLine, Share2, ShoppingBasket, Sparkles, Trash2, X } from "lucide-react";
import { toast } from "sonner";
import { useItemDialog } from "@/components/item-dialog";
import { Badge, Button, Card, Input, buttonClass } from "@/components/ui";
import { useInventory, useItems } from "@/lib/inventory";
import { listSuggestions, useShoppingActions, useShoppingList } from "@/lib/shopping";
import { levelLabel, stockOf, type Stock } from "@/lib/stock";
import type { Item, ListEntry, NewItem } from "@/lib/types";
import { cn, emojiFor, expiryLabel, formatMoney, formatQty, isExpiringSoon, nameKey, todayISO } from "@/lib/utils";

const lastBought = (i: Item) =>
  i.last_price != null ? `${formatMoney(i.last_price)}${i.last_store ? ` at ${i.last_store}` : ""}` : i.last_store ? `from ${i.last_store}` : null;

function stockText(i: Item, s: Stock) {
  if (s.status === "out") return "Finished";
  if (s.status === "probably") return "Probably finished";
  if (s.tracking === "staple") return `${s.estimated ? "About " : ""}${levelLabel(s.level ?? 0).toLowerCase()} left`;
  return `Have ${formatQty(i.quantity)}`;
}

export default function ShoppingPage() {
  const { data: itemsData } = useItems();
  const items = useMemo(() => itemsData ?? [], [itemsData]);
  const { data: listData, isPending, isError } = useShoppingList();
  const list = useMemo(() => listData ?? [], [listData]);
  const shopping = useShoppingActions();
  const inv = useInventory();
  const [text, setText] = useState("");
  const [openRow, setOpenRow] = useState<string | null>(null);

  const byId = useMemo(() => new Map(items.map((i) => [i.id, i])), [items]);
  const byName = useMemo(() => new Map(items.map((i) => [nameKey(i.name), i])), [items]);
  const itemFor = (e: ListEntry) => (e.item_id ? byId.get(e.item_id) : undefined) ?? byName.get(nameKey(e.name));

  const toBuy = useMemo(() => list.filter((e) => !e.checked).sort((a, b) => a.created_at.localeCompare(b.created_at)), [list]);
  const inTrolley = useMemo(() => list.filter((e) => e.checked), [list]);
  const suggestions = useMemo(() => listSuggestions(items, list), [items, list]);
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

  /**
   * Removes entries, with Undo. Removing something Pantrio added automatically also tells it
   * not to add that item again until you next buy it.
   */
  function removeEntries(entries: ListEntry[], label?: string) {
    if (!entries.length) return;
    setOpenRow(null);
    const dismissed: { item: Item; before: string | null }[] = [];
    for (const e of entries) {
      const item = e.auto_key ? itemFor(e) : undefined;
      if (item) {
        dismissed.push({ item, before: item.list_dismissed_at ?? null });
        inv.update(item, { list_dismissed_at: new Date().toISOString() });
      }
    }
    shopping.removeMany(entries);
    toast(label ?? (entries.length === 1 ? `${entries[0].name} removed` : `${entries.length} items removed`), {
      id: "pp-list-remove",
      description: dismissed.length ? "Pantrio won't add these again until you next buy them." : undefined,
      action: {
        label: "Undo",
        onClick: () => {
          shopping.restore(entries);
          for (const d of dismissed) inv.update({ ...d.item, list_dismissed_at: "" }, { list_dismissed_at: d.before });
        },
      },
    });
  }

  /** Hide a suggestion for this cycle; it comes back after the item is next bought or confirmed. */
  function dismissSuggestion(item: Item) {
    const before = item.list_dismissed_at ?? null;
    inv.update(item, { list_dismissed_at: new Date().toISOString() });
    toast(`${item.name} hidden from suggestions`, {
      id: "pp-suggestion-dismiss",
      description: "We'll suggest it again after you next buy it.",
      action: {
        label: "Undo",
        onClick: () => inv.update({ ...item, list_dismissed_at: "" }, { list_dismissed_at: before }),
      },
    });
  }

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

  /** "Done shopping" without a receipt: restock the kitchen for everything ticked off. */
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
      <Card className="mx-auto mt-8 max-w-md border-2 border-dashed text-center">
        <div className="mx-auto grid size-14 place-items-center rounded-xl bg-amber-100 text-3xl dark:bg-amber-400/15">🛒</div>
        <h1 className="mt-3 font-display text-xl font-extrabold tracking-tight">The shopping list needs a database update</h1>
        <p className="mt-2 text-sm text-zinc-500">
          Run the latest <code className="rounded bg-zinc-100 px-1 dark:bg-zinc-800">supabase/schema.sql</code> in Supabase&apos;s SQL Editor (safe to re-run), then reload.
        </p>
      </Card>
    );
  }

  /** Ticking is deliberate (the checkbox only); moving sections gets an immediate Undo. */
  function toggleEntry(entry: ListEntry) {
    const next = !entry.checked;
    shopping.setChecked(entry, next);
    setOpenRow(null);
    if (next) {
      toast(`Ticked off ${entry.name}`, {
        id: "pp-list-tick",
        description: "Moved to your trolley.",
        action: { label: "Undo", onClick: () => shopping.setChecked(entry, false) },
      });
    }
  }

  const rowProps = (e: ListEntry) => ({
    entry: e,
    item: itemFor(e),
    expanded: openRow === e.id,
    onExpand: () => setOpenRow((id) => (id === e.id ? null : e.id)),
    onToggle: () => toggleEntry(e),
    onQty: (q: number) => shopping.setQuantity(e, q),
    onRemove: () => removeEntries([e]),
  });

  return (
    <div className="space-y-6">
      <div className="flex items-end justify-between gap-4 pt-2 md:pt-0">
        <div>
          <h1 className="font-display text-4xl font-extrabold tracking-[-0.045em] md:text-5xl">Shopping list</h1>
          <p className="mt-1 text-sm text-zinc-500">Tick off in the store. Tap an item to unfold it. Finished items are added for you.</p>
        </div>
        {toBuy.length > 0 && (
          <Button variant="secondary" onClick={share} aria-label="Share shopping list">
            <Share2 className="size-4" aria-hidden /> <span className="hidden sm:inline">Share</span>
          </Button>
        )}
      </div>

      <Link
        href="/store"
        className="label-lift relative flex items-center gap-3 overflow-hidden rounded-2xl border-2 border-emerald-950 bg-emerald-950 p-4 text-emerald-50 transition hover:-translate-y-0.5"
      >
        <span className="relative grid size-11 shrink-0 place-items-center rounded-lg bg-amber-400 text-emerald-950">
          <ShoppingBasket className="size-5" aria-hidden />
        </span>
        <span className="relative min-w-0 flex-1">
          <span className="block font-display text-base font-extrabold tracking-tight">I&apos;m at the shop</span>
          <span className="block truncate text-sm text-emerald-100/70">Bigger list sorted by aisle, screen stays on</span>
        </span>
        <ChevronRight className="relative size-5 shrink-0 text-amber-300" aria-hidden />
      </Link>

      <form onSubmit={addTyped} className="flex gap-2">
        <label htmlFor="add-to-list" className="sr-only">
          Add something to your shopping list
        </label>
        <Input
          id="add-to-list"
          list="pp-list-items"
          placeholder="Add something… e.g. milk"
          value={text}
          onChange={(e) => setText(e.target.value)}
          enterKeyHint="done"
          autoComplete="off"
          className="h-12 rounded-xl"
        />
        <datalist id="pp-list-items">
          {items.map((i) => (
            <option key={i.id} value={i.name} />
          ))}
        </datalist>
        <Button type="submit" size="lg" disabled={!text.trim()} aria-label="Add to list">
          <Plus className="size-5" aria-hidden /> <span className="hidden sm:inline">Add</span>
        </Button>
      </form>

      {/* To buy */}
      <section>
        <div className="mb-2.5 flex items-center justify-between gap-2">
          <SectionTitle title="To buy" count={toBuy.length} className="mb-0" />
          {toBuy.length > 1 && (
            <Button
              size="sm"
              variant="danger"
              onClick={() => {
                if (window.confirm(`Remove all ${toBuy.length} items from the list?`)) removeEntries(toBuy, "List cleared");
              }}
            >
              <Trash2 className="size-4" /> Clear list
            </Button>
          )}
        </div>
        {isPending && !listData ? (
          <div className="h-32 animate-pulse rounded-2xl bg-zinc-200/60 dark:bg-zinc-800/60" />
        ) : toBuy.length === 0 ? (
          <Card className="border-dashed py-8 text-center">
            <span className="mx-auto grid size-12 place-items-center rounded-xl bg-zinc-100 text-zinc-500 dark:bg-zinc-800">
              <ShoppingBasket className="size-6" aria-hidden />
            </span>
            <p className="mt-3 font-bold">{inTrolley.length ? "Everything's in the trolley 🎉" : "Your list is empty"}</p>
            <p className="mt-1 text-sm text-zinc-500">
              Add things above. Items you finish, or that are probably finished, are added automatically.
            </p>
          </Card>
        ) : (
          <>
            <ul className="divide-y divide-zinc-100 overflow-hidden rounded-2xl border border-zinc-200/80 bg-white dark:divide-zinc-800 dark:border-zinc-800 dark:bg-zinc-900">
              {toBuy.map((e) => (
                <EntryRow key={e.id} {...rowProps(e)} />
              ))}
            </ul>
            <p className="mt-2 px-1 text-xs text-zinc-500">
              Swipe left on an item, or unfold it to change quantity or remove it.
              {estimate.priced > 0 && (
                <>
                  {" "}
                  About <strong className="tabular-nums text-zinc-800 dark:text-zinc-200">{formatMoney(estimate.total)}</strong> based on what you last paid
                  {estimate.priced < toBuy.length && ` (${estimate.priced} of ${toBuy.length} have a price)`}.
                </>
              )}
            </p>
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
                <EntryRow key={e.id} {...rowProps(e)} />
              ))}
            </ul>
            <div className="border-t border-amber-200/70 bg-amber-50/70 p-4 dark:border-amber-500/20 dark:bg-amber-500/5">
              <p className="font-display text-base font-extrabold tracking-tight">Done shopping?</p>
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
                <Button size="sm" variant="ghost" onClick={() => removeEntries(inTrolley, "Trolley cleared")}>
                  Clear
                </Button>
              </div>
            </div>
          </div>
        </section>
      )}

      {/* Suggestions: low, or finished items you removed from the list */}
      {suggestions.length > 0 && (
        <section>
          <div className="mb-2.5 flex items-center justify-between">
            <SectionTitle title="Running low at home" count={suggestions.length} className="mb-0" />
            {suggestions.length > 1 && (
              <Button
                size="sm"
                variant="ghost"
                onClick={() => {
                  const n = shopping.addItems(suggestions.map((s) => s.item));
                  toast(`Added ${n} item${n === 1 ? "" : "s"} to your list`);
                }}
              >
                <ListPlus className="size-4" /> Add all
              </Button>
            )}
          </div>
          <ul className="divide-y divide-zinc-100 overflow-hidden rounded-2xl border border-zinc-200/80 bg-white dark:divide-zinc-800 dark:border-zinc-800 dark:bg-zinc-900">
            {suggestions.map(({ item: i, stock }) => {
              const last = lastBought(i);
              return (
                <li key={i.id} className="flex items-center gap-3 px-4 py-3">
                  <span className="grid size-10 shrink-0 place-items-center rounded-lg bg-zinc-100 text-2xl dark:bg-zinc-800">{emojiFor(i.name, i.category)}</span>
                  <div className="min-w-0 flex-1">
                    <p className="truncate font-medium">{i.name}</p>
                    <p className="mt-0.5 flex flex-wrap items-center gap-1.5 text-xs text-zinc-500">
                      <Badge tone={stock.status === "low" ? "amber" : "red"}>{stockText(i, stock)}</Badge>
                      {last && <span className="truncate">Last {last}</span>}
                    </p>
                  </div>
                  <Button size="sm" variant="secondary" onClick={() => shopping.add(i.name, { item: i })} className="shrink-0">
                    <Plus className="size-4" aria-hidden /> Add
                  </Button>
                  <Button
                    size="icon"
                    variant="ghost"
                    onClick={() => dismissSuggestion(i)}
                    aria-label={`Hide ${i.name} from suggestions`}
                    title="Hide suggestion"
                    className="shrink-0"
                  >
                    <X className="size-4" aria-hidden />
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
                <span key={i.id} className="inline-flex items-center gap-2 rounded-lg border border-zinc-200 bg-white py-1 pl-2 pr-3 text-sm dark:border-zinc-800 dark:bg-zinc-900">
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
    <h2 className={cn("mb-2.5 flex items-center gap-2 font-display text-lg font-extrabold tracking-tight", className)}>
      {title}
      <span className="rounded-md bg-zinc-100 px-1.5 py-0.5 text-xs font-bold tabular-nums text-zinc-600 dark:bg-zinc-800 dark:text-zinc-300">{count}</span>
    </h2>
  );
}

const SWIPE_DELETE = 96;

function EntryRow({
  entry,
  item,
  expanded,
  onExpand,
  onToggle,
  onQty,
  onRemove,
}: {
  entry: ListEntry;
  item?: Item;
  expanded: boolean;
  onExpand: () => void;
  onToggle: () => void;
  onQty: (q: number) => void;
  onRemove: () => void;
}) {
  const qty = Number(entry.quantity);
  const { openItem } = useItemDialog();
  const stock = item ? stockOf(item) : null;
  const last = item ? lastBought(item) : null;
  const base = item && stock ? [stockText(item, stock), last ? `last ${last}` : null].filter(Boolean).join(" · ") : "Not in your kitchen yet";
  const info = entry.note ? `${entry.note} · ${base}` : base;
  const panelId = `entry-panel-${entry.id}`;

  // Swipe left to delete (phones). The red "Remove" area is revealed underneath.
  const x = useMotionValue(0);
  const revealOpacity = useTransform(x, [-SWIPE_DELETE, -24, 0], [1, 0.6, 0]);

  return (
    <li className="relative overflow-hidden">
      <motion.div
        style={{ opacity: revealOpacity }}
        className="absolute inset-0 flex items-center justify-end gap-2 bg-rose-600 pr-5 text-sm font-semibold text-white"
        aria-hidden
      >
        <Trash2 className="size-4" /> Remove
      </motion.div>

      <motion.div
        style={{ x }}
        drag="x"
        dragDirectionLock
        dragConstraints={{ left: 0, right: 0 }}
        dragElastic={{ left: 0.6, right: 0 }}
        onDragEnd={(_, info) => {
          if (info.offset.x < -SWIPE_DELETE || info.velocity.x < -700) onRemove();
        }}
        className={cn("relative touch-pan-y", entry.checked ? "bg-zinc-50/80 dark:bg-zinc-800/40" : "bg-white dark:bg-zinc-900")}
      >
        <div className="flex items-start gap-2.5 px-3 py-3 sm:items-center sm:gap-3 sm:px-4 sm:py-2.5">
          <button
            type="button"
            role="checkbox"
            aria-checked={entry.checked}
            aria-label={entry.checked ? `Untick ${entry.name}` : `Tick off ${entry.name}`}
            onClick={onToggle}
            className={cn(
              "mt-0.5 grid size-10 shrink-0 place-items-center rounded-lg border-2 transition active:scale-90 sm:mt-0 sm:size-8",
              entry.checked
                ? "border-emerald-700 bg-emerald-700 text-white dark:border-emerald-500 dark:bg-emerald-500"
                : "border-zinc-300 hover:border-emerald-600 dark:border-zinc-600 dark:hover:border-emerald-400",
            )}
          >
            {entry.checked && <Check className="size-5 sm:size-4" strokeWidth={3} aria-hidden />}
          </button>

          <button
            type="button"
            onClick={onExpand}
            aria-expanded={expanded}
            aria-controls={panelId}
            title={expanded ? "Fold item" : "Unfold item"}
            className="flex min-w-0 flex-1 items-start gap-2.5 rounded-lg py-0.5 text-left outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/60 sm:items-center sm:gap-3"
          >
            <span aria-hidden className={cn("shrink-0 text-2xl leading-none", entry.checked && "opacity-50")}>
              {emojiFor(entry.name, item?.category)}
            </span>
            <span className="min-w-0 flex-1">
              <span className={cn("flex flex-wrap items-center gap-x-1.5 gap-y-1 text-[15px] font-bold leading-snug", entry.checked && "text-zinc-500 line-through")}>
                <span className="min-w-0 break-words [overflow-wrap:anywhere]">
                  {entry.name}
                  {entry.checked && qty > 1 && ` ×${formatQty(qty)}`}
                </span>
                {entry.auto_key && !entry.checked && (
                  <span
                    title="Added automatically because it's finished or probably finished"
                    className="inline-flex shrink-0 items-center gap-0.5 rounded-full bg-sky-100 px-1.5 py-0.5 text-[10px] font-semibold text-sky-700 no-underline dark:bg-sky-500/15 dark:text-sky-300"
                  >
                    <Sparkles className="size-2.5" aria-hidden /> Auto
                  </span>
                )}
              </span>
              {!entry.checked && (
                <span className="mt-0.5 block break-words text-xs leading-relaxed text-zinc-500 [overflow-wrap:anywhere]">{info}</span>
              )}
            </span>
            {!entry.checked && qty > 1 && (
              <span className="shrink-0 rounded-md bg-zinc-100 px-1.5 py-0.5 text-xs font-bold tabular-nums text-zinc-600 sm:hidden dark:bg-zinc-800 dark:text-zinc-300">
                ×{formatQty(qty)}
              </span>
            )}
            <ChevronDown
              className={cn("mt-1 size-4 shrink-0 text-zinc-400 transition-transform sm:mt-0", expanded && "rotate-180")}
              aria-hidden
            />
          </button>

          {!entry.checked && (
            <div className="hidden shrink-0 items-center rounded-lg border border-zinc-200 bg-zinc-50 p-0.5 sm:flex dark:border-zinc-700 dark:bg-zinc-800">
              <button
                type="button"
                aria-label={`Fewer ${entry.name}`}
                disabled={qty <= 1}
                onClick={() => onQty(qty - 1)}
                className="grid size-8 place-items-center rounded-md transition hover:bg-white disabled:opacity-30 dark:hover:bg-zinc-700"
              >
                <Minus className="size-3.5" aria-hidden />
              </button>
              <span className="w-6 text-center text-sm font-bold tabular-nums" aria-live="polite">{formatQty(qty)}</span>
              <button
                type="button"
                aria-label={`More ${entry.name}`}
                onClick={() => onQty(qty + 1)}
                className="grid size-8 place-items-center rounded-md transition hover:bg-white dark:hover:bg-zinc-700"
              >
                <Plus className="size-3.5" aria-hidden />
              </button>
            </div>
          )}
        </div>

        <div
          id={panelId}
          hidden={!expanded}
          className="border-t border-zinc-200/70 px-3 pb-3 pt-2.5 sm:px-4 dark:border-zinc-800"
        >
          {entry.checked && (
            <p className="mb-2 break-words text-xs leading-relaxed text-zinc-500 [overflow-wrap:anywhere]">{info}</p>
          )}
          <div className="flex flex-wrap items-center gap-2">
            {!entry.checked && (
              <div className="flex items-center rounded-lg border border-zinc-200 bg-zinc-50 p-0.5 dark:border-zinc-700 dark:bg-zinc-800 sm:hidden">
                <button
                  type="button"
                  aria-label={`Fewer ${entry.name}`}
                  disabled={qty <= 1}
                  onClick={() => onQty(qty - 1)}
                  className="grid size-9 place-items-center rounded-md transition hover:bg-white disabled:opacity-30 dark:hover:bg-zinc-700"
                >
                  <Minus className="size-4" aria-hidden />
                </button>
                <span className="w-7 text-center text-sm font-bold tabular-nums" aria-live="polite">{formatQty(qty)}</span>
                <button
                  type="button"
                  aria-label={`More ${entry.name}`}
                  onClick={() => onQty(qty + 1)}
                  className="grid size-9 place-items-center rounded-md transition hover:bg-white dark:hover:bg-zinc-700"
                >
                  <Plus className="size-4" aria-hidden />
                </button>
              </div>
            )}
            {item && (
              <Button
                size="sm"
                variant="secondary"
                onClick={() => openItem(item)}
                aria-label={`Open item details for ${entry.name}`}
              >
                <ChevronRight className="size-4" aria-hidden /> Open item
              </Button>
            )}
            <Button
              size="sm"
              variant="ghost"
              onClick={onRemove}
              aria-label={`Remove ${entry.name} from the list`}
              className="text-rose-700 hover:bg-rose-50 dark:text-rose-400 dark:hover:bg-rose-500/10"
            >
              <Trash2 className="size-4" aria-hidden /> Remove
            </Button>
            {!item && !entry.checked && (
              <span className="text-xs text-zinc-500">Not in your kitchen yet — tick it off here when it&apos;s in the trolley.</span>
            )}
          </div>
        </div>
      </motion.div>
    </li>
  );
}
