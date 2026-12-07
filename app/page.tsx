"use client";

import Link from "next/link";
import { useMemo, useRef, useState, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { Check, ChefHat, ChevronRight, CircleCheck, CircleHelp, Plus, Receipt, ScanLine, Search, ShoppingBasket, ShoppingCart, Timer, X } from "lucide-react";
import { useCapture } from "@/components/capture";
import { checkInItems } from "@/components/check-in-banner";
import { useCommandBar } from "@/components/command-bar";
import { ItemPhoto } from "@/components/item-photo";
import { LevelButtons } from "@/components/level-control";
import { TodayMenu } from "@/components/meal-plan";
import { Button, buttonClass } from "@/components/ui";
import { useAuth } from "@/lib/auth";
import { memberName, useHousehold } from "@/lib/household";
import { useItems } from "@/lib/inventory";
import { useWeekPlan, useWeekStart, weekStartOf } from "@/lib/meal-plan";
import { useQuickActions } from "@/lib/quick-actions";
import { useReceiptQueue } from "@/lib/receipt-queue";
import { kitchenIndex, summarize, useRecipes } from "@/lib/recipes";
import { pickIngredients } from "@/lib/recipes-core";
import { isOnList, useShoppingList } from "@/lib/shopping";
import { stockOf, trackingOf } from "@/lib/stock";
import { LOCATIONS, LOCATION_LABEL, type Item, type Recipe } from "@/lib/types";
import { cn, isExpiringSoon, titleCase, todayISO } from "@/lib/utils";

type Card =
  | { k: "check"; item: Item; more: number }
  | { k: "receipts"; ids: string[]; items: number; stores: string[] }
  | { k: "recipe"; recipe: Recipe }
  | { k: "cook"; fresh: string[] }
  | { k: "use"; items: Item[] };

function greeting() {
  const h = new Date().getHours();
  return h < 12 ? "Good morning" : h < 18 ? "Good afternoon" : "Good evening";
}

export default function TodayPage() {
  const router = useRouter();
  const { user } = useAuth();
  const { data: hh } = useHousehold();
  const { data } = useItems();
  const items = useMemo(() => data ?? [], [data]);
  const { data: list = [] } = useShoppingList();
  const receipts = useReceiptQueue();
  const { recipes } = useRecipes();
  const { openCommand } = useCommandBar();
  const { openCapture } = useCapture();
  const kitchen = useMemo(() => kitchenIndex(items), [items]);
  const weekStart = useWeekStart();
  const { data: plan } = useWeekPlan(weekStartOf(todayISO(), weekStart));
  const dinnerPlanned = (plan ?? []).some((e) => e.day === todayISO() && e.meals.includes("dinner"));
  const me = hh?.members.find((m) => m.user_id === user?.id);
  const firstName = me ? memberName(me).split(" ")[0] : user?.email?.split("@")[0];

  const cards = useMemo<Card[]>(() => {
    const out: Card[] = [];
    const toCheck = checkInItems(items).sort((a, b) => (stockOf(b).status === "probably" ? 1 : 0) - (stockOf(a).status === "probably" ? 1 : 0));
    if (toCheck.length) out.push({ k: "check", item: toCheck[0], more: toCheck.length - 1 });

    const ready = receipts.filter((r) => r.status === "ready");
    if (ready.length)
      out.push({
        k: "receipts",
        ids: ready.map((r) => r.id).reverse(),
        items: ready.reduce((n, r) => n + (r.rows?.length ?? 0), 0),
        stores: [...new Set(ready.map((r) => r.meta?.store).filter((s): s is string => !!s))],
      });

    // Tonight: the recent idea you can make with the least shopping
    const recent = recipes.filter((r) => Date.now() - Date.parse(r.created_at) < 14 * 86_400_000 || r.saved);
    const best = recent
      .map((r) => ({ r, s: summarize(r, kitchen) }))
      .filter((x) => x.s.have.some((h) => h.state.item && trackingOf(h.state.item) === "perishable"))
      .sort((a, b) => a.s.toBuy.length - b.s.toBuy.length || b.s.have.length - a.s.have.length)[0];
    const pick = pickIngredients(items, todayISO());
    // Dinner is already on the menu: no need to suggest one.
    if (!dinnerPlanned) {
      if (best) out.push({ k: "recipe", recipe: best.r });
      else if (pick.freshIsRecent && pick.fresh.length) out.push({ k: "cook", fresh: pick.fresh.slice(0, 3).map((f) => f.item.name) });
    }

    const soon = items.filter((i) => isExpiringSoon(i) || (stockOf(i).check === "soon" && trackingOf(i) === "perishable"));
    if (soon.length && out.length < 3) out.push({ k: "use", items: soon.slice(0, 4) });
    return out.slice(0, 3);
  }, [items, receipts, recipes, kitchen, dinnerPlanned]);

  const toBuy = list.filter((e) => !e.checked).length;
  const shelves = LOCATIONS.filter((l) => l !== "other" || items.some((i) => i.location === "other")).map((loc) => {
    const its = items.filter((i) => i.location === loc);
    return { loc, n: its.length, low: its.filter((i) => stockOf(i).status !== "ok").length };
  });

  return (
    <div className="pt-2 md:pt-0">
      <p className="text-sm font-semibold text-zinc-500">{new Date().toLocaleDateString(undefined, { weekday: "long", day: "numeric", month: "long" })}</p>
      <h1 className="text-3xl font-bold">
        {greeting()}
        {firstName ? `, ${titleCase(firstName)}` : ""}
      </h1>

      <button
        type="button"
        onClick={() => openCommand()}
        className="mt-4 flex w-full items-center gap-3 rounded-2xl border border-zinc-200 bg-white px-4 py-3.5 text-left text-zinc-500 transition hover:border-zinc-300 md:px-5 md:py-4 dark:border-zinc-800 dark:bg-zinc-900"
      >
        <Search className="size-5 shrink-0" />
        <span className="min-w-0 flex-1 truncate">Do I have…? Or tell Pantrio what you did</span>
        <kbd className="hidden rounded-md border border-zinc-200 px-1.5 text-xs sm:block dark:border-zinc-700">⌘K</kbd>
      </button>

      {/* Phones: the menu here and "I'm at the shop" further down. Laptops: side by side, full width. */}
      <div className="mt-4 grid gap-3 md:grid-cols-2">
        <TodayMenu className="h-full" />
        <ShopLink toBuy={toBuy} className="hidden h-full md:flex" />
      </div>

      <div className="mb-3 mt-6 flex items-baseline justify-between">
        <h2 className="font-sans text-base font-extrabold tracking-normal">{cards.length ? "Needs you today" : "Today"}</h2>
      </div>
      <CardStack cards={cards} />

      <ShopLink toBuy={toBuy} className="mt-5 md:hidden" />

      <h2 className="mb-3 mt-7 font-sans text-base font-extrabold tracking-normal">Your kitchen</h2>
      {items.length === 0 ? (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-3xl border border-dashed border-zinc-300 bg-white p-5 dark:border-zinc-700 dark:bg-zinc-900">
          <p className="text-sm text-zinc-500">Nothing here yet. Scan a receipt and everything goes in at once.</p>
          <Button onClick={() => openCapture("receipt")}>
            <ScanLine className="size-4" /> Scan a receipt
          </Button>
        </div>
      ) : (
        <div className={cn("grid gap-2", shelves.length === 4 ? "grid-cols-2 sm:grid-cols-4" : "grid-cols-3")}>
          {shelves.map((s) => (
            <button
              key={s.loc}
              type="button"
              onClick={() => router.push(`/kitchen?shelf=${s.loc}`)}
              className="rounded-2xl border border-zinc-200/80 bg-white p-3 text-left transition hover:border-zinc-300 hover:shadow-md dark:border-zinc-800 dark:bg-zinc-900"
            >
              <span className="block font-bold">{LOCATION_LABEL[s.loc]}</span>
              <span className="block text-sm text-zinc-500">{s.n} items</span>
              <span className={cn("mt-1 block text-xs font-bold", s.low ? "text-amber-700 dark:text-amber-400" : "text-emerald-700 dark:text-emerald-400")}>
                {s.low ? `${s.low} running low` : "All good"}
              </span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

/** "I'm at the shop": opens store mode. */
function ShopLink({ toBuy, className }: { toBuy: number; className?: string }) {
  return (
    <Link
      href="/store"
      className={cn(
        "flex w-full items-center gap-3 rounded-3xl bg-zinc-900 p-4 text-white transition hover:bg-zinc-800 md:p-5 dark:bg-zinc-100 dark:text-zinc-900 dark:hover:bg-white",
        className,
      )}
    >
      <span className="grid size-11 shrink-0 place-items-center rounded-2xl bg-emerald-600 text-white">
        <ShoppingCart className="size-5" />
      </span>
      <span className="min-w-0 flex-1">
        <span className="block font-bold">I&apos;m at the shop</span>
        <span className="block truncate text-sm opacity-70">
          {toBuy ? `${toBuy} thing${toBuy === 1 ? "" : "s"} on your list` : "Your list is empty"} · big “Do I have…?” search
        </span>
      </span>
      <ChevronRight className="size-5 shrink-0 opacity-70" />
    </Link>
  );
}

/* ---------------------------------------------------------------- cards */

/** Phones: one card at a time, swipe sideways. Laptops: side by side. */
function CardStack({ cards }: { cards: Card[] }) {
  const ref = useRef<HTMLDivElement>(null);
  const [at, setAt] = useState(0);

  if (!cards.length) {
    return (
      <div className="flex items-start gap-3 rounded-3xl border border-zinc-200/80 bg-white p-5 dark:border-zinc-800 dark:bg-zinc-900">
        <CircleCheck className="size-7 shrink-0 text-emerald-600" />
        <div>
          <p className="font-display text-xl font-bold">You&apos;re all caught up</p>
          <p className="mt-1 text-sm text-zinc-500">Nothing needs you right now. Pantrio asks here when something might be finished.</p>
        </div>
      </div>
    );
  }

  return (
    <>
      <div
        ref={ref}
        onScroll={(e) => {
          const el = e.currentTarget;
          const w = el.firstElementChild instanceof HTMLElement ? el.firstElementChild.offsetWidth + 12 : el.clientWidth;
          setAt(Math.round(el.scrollLeft / w));
        }}
        className="no-scrollbar -mx-4 flex snap-x snap-mandatory gap-3 overflow-x-auto px-4 pb-1 md:mx-0 md:grid md:grid-cols-3 md:overflow-visible md:px-0"
      >
        {cards.map((c, i) => (
          <div key={i} className="w-[88%] shrink-0 snap-center md:w-auto">
            <TodayCard card={c} />
          </div>
        ))}
      </div>
      {cards.length > 1 && (
        <div className="mt-3 flex justify-center gap-1.5 md:hidden">
          {cards.map((_, i) => (
            <button
              key={i}
              type="button"
              aria-label={`Card ${i + 1}`}
              onClick={() => {
                const el = ref.current;
                const child = el?.children[i];
                if (child instanceof HTMLElement) el?.scrollTo({ left: child.offsetLeft - 16, behavior: "smooth" });
              }}
              className={cn("h-2 rounded-full transition-all", i === at ? "w-6 bg-emerald-600" : "w-2 bg-zinc-300 dark:bg-zinc-700")}
            />
          ))}
        </div>
      )}
    </>
  );
}

function Shell({ label, icon, tone = "brand", children }: { label: string; icon: ReactNode; tone?: "brand" | "warn"; children: ReactNode }) {
  return (
    <div className="flex h-full min-h-[236px] flex-col gap-2.5 rounded-3xl border border-zinc-200/80 bg-white p-5 dark:border-zinc-800 dark:bg-zinc-900">
      <span className={cn("flex items-center gap-1.5 text-xs font-extrabold uppercase tracking-wider", tone === "warn" ? "text-amber-700 dark:text-amber-400" : "text-emerald-700 dark:text-emerald-400")}>
        {icon} {label}
      </span>
      {children}
    </div>
  );
}

function TodayCard({ card }: { card: Card }) {
  const qa = useQuickActions();
  const router = useRouter();
  const { openCapture } = useCapture();
  const { data: items = [] } = useItems();
  const { data: list = [] } = useShoppingList();
  const kitchen = useMemo(() => kitchenIndex(items), [items]);

  if (card.k === "check") {
    const item = items.find((i) => i.id === card.item.id) ?? card.item;
    const s = stockOf(item);
    return (
      <Shell label="Quick check" icon={<CircleHelp className="size-4" />} tone="warn">
        <div className="flex items-center gap-4">
          <ItemPhoto item={item} size={68} stock={s} />
          <div className="min-w-0">
            <p className="font-display text-xl font-bold leading-tight">{s.tracking === "staple" ? `How much ${item.name} is left?` : `Still have ${item.name}?`}</p>
            {s.reason && <p className="mt-1 text-sm text-zinc-500">{s.reason}</p>}
          </div>
        </div>
        <div className="mt-auto">
          {s.tracking === "staple" ? (
            <LevelButtons value={null} suggested={s.level} onChange={(v) => qa.setLevel(item, v)} />
          ) : (
            <div className="flex gap-2">
              <Button variant="secondary" className="flex-1" onClick={() => qa.finished(item)}>
                <X className="size-4" /> Finished
              </Button>
              <Button className="flex-1" onClick={() => qa.stillHave(item)}>
                <Check className="size-4" /> Still have it
              </Button>
            </div>
          )}
          {card.more > 0 && (
            <Link href="/check-in" className="mt-2.5 block text-center text-sm font-bold text-zinc-500 hover:text-zinc-800 dark:hover:text-zinc-200">
              {card.more} more to check · swipe through them
            </Link>
          )}
        </div>
      </Shell>
    );
  }

  if (card.k === "receipts") {
    const n = card.ids.length;
    return (
      <Shell label="Receipts" icon={<Receipt className="size-4" />}>
        <p className="font-display text-xl font-bold leading-tight">
          {n} receipt{n === 1 ? "" : "s"} ready to review
        </p>
        <p className="text-sm text-zinc-500">
          {card.stores.length ? `${card.stores.join(", ")} · ` : ""}
          {card.items} item{card.items === 1 ? "" : "s"} found, with prices.
        </p>
        <div className="mt-auto flex gap-2">
          <Button className="flex-1" onClick={() => router.push(`/scan?review=${card.ids[0]}`)}>
            Review and add
          </Button>
        </div>
      </Shell>
    );
  }

  if (card.k === "recipe") {
    const r = card.recipe;
    const s = summarize(r, kitchen);
    const missing = s.toBuy.filter((x) => !isOnList(list, x.state.item?.name ?? titleCase(x.ing.name)));
    return (
      <Shell label="Tonight" icon={<ChefHat className="size-4" />}>
        <p className="font-display text-xl font-bold leading-tight">
          {r.emoji ? `${r.emoji} ` : ""}
          {r.title}
        </p>
        <p className="text-sm text-zinc-500">
          Uses {s.have.length} thing{s.have.length === 1 ? "" : "s"} you have{r.minutes ? ` · ${r.minutes} min` : ""}
        </p>
        <div className="flex flex-wrap gap-1.5">
          {s.have.slice(0, 4).map((h) => (
            <span key={h.ing.name} className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2 py-0.5 text-xs font-bold text-emerald-800 dark:bg-emerald-500/15 dark:text-emerald-300">
              <Check className="size-3" /> {titleCase(h.ing.name)}
            </span>
          ))}
          {s.toBuy.slice(0, 3).map((h) => (
            <span key={h.ing.name} className="inline-flex items-center gap-1 rounded-full bg-amber-50 px-2 py-0.5 text-xs font-bold text-amber-800 dark:bg-amber-500/15 dark:text-amber-300">
              <Plus className="size-3" /> {titleCase(h.ing.name)}
            </span>
          ))}
        </div>
        <div className="mt-auto flex gap-2">
          <Link href={`/recipes?open=${r.id}`} className={cn(buttonClass("secondary"), "flex-1")}>
            View recipe
          </Link>
          {missing.length > 0 && (
            <Button
              className="flex-1"
              onClick={() =>
                qa.batch(`${missing.length} ingredient${missing.length === 1 ? "" : "s"} added to your list`, () =>
                  missing.forEach((m) => qa.raw.addToList(m.state.item?.name ?? titleCase(m.ing.name), { item: m.state.item ?? null, note: `For ${r.title}` })),
                )
              }
            >
              <ShoppingBasket className="size-4" /> Add {missing.length}
            </Button>
          )}
        </div>
      </Shell>
    );
  }

  if (card.k === "cook") {
    return (
      <Shell label="Tonight" icon={<ChefHat className="size-4" />}>
        <p className="font-display text-xl font-bold leading-tight">What can you cook?</p>
        <p className="text-sm text-zinc-500">Ideas with your {card.fresh.join(", ")} and the staples you have.</p>
        <div className="mt-auto flex gap-2">
          <Link href="/recipes" className={cn(buttonClass("primary"), "flex-1")}>
            <ChefHat className="size-4" /> Get ideas
          </Link>
        </div>
      </Shell>
    );
  }

  const names = card.items.map((i) => i.name);
  return (
    <Shell label="Use soon" icon={<Timer className="size-4" />} tone="warn">
      <div className="flex -space-x-3">
        {card.items.map((i) => (
          <ItemPhoto key={i.id} item={i} size={52} className="rounded-full bg-white ring-2 ring-white dark:bg-zinc-900 dark:ring-zinc-900" />
        ))}
      </div>
      <p className="font-display text-xl font-bold leading-tight">
        {names.length === 1 ? `${names[0]} needs using` : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]} need using`}
      </p>
      <p className="text-sm text-zinc-500">Cook them in the next day or two.</p>
      <div className="mt-auto flex gap-2">
        <Link href="/recipes" className={cn(buttonClass("primary"), "flex-1")}>
          Recipe ideas
        </Link>
        <Button variant="secondary" onClick={() => openCapture("type")}>
          Used them
        </Button>
      </div>
    </Shell>
  );
}
