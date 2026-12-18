"use client";

import Link from "next/link";
import { useMemo, useState, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { Check, ChefHat, ChevronRight, CircleCheck, CircleHelp, PencilLine, Plus, Receipt, ScanLine, Search, ShoppingBasket, ShoppingCart, Timer, X } from "lucide-react";
import { AnswerCard } from "@/components/answer-card";
import { useCapture } from "@/components/capture";
import { checkInItems } from "@/components/check-in-banner";
import { useCommandBar } from "@/components/command-bar";
import { ItemPhoto } from "@/components/item-photo";
import { LOCATION_UI } from "@/components/location-ui";
import { LevelButtons } from "@/components/level-control";
import { TodayMenu } from "@/components/today-menu"; // not ./meal-plan: that would pull the whole planner into this page
import { Button, buttonClass } from "@/components/ui";
import { answerFor, isQuestion } from "@/lib/answer";
import { useAuth } from "@/lib/auth";
import { memberName, useHousehold } from "@/lib/household";
import { useItemDialog } from "@/components/item-dialog";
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
  | { k: "use"; items: Item[] }
  | { k: "start" };

function greeting() {
  const h = new Date().getHours();
  return h < 12 ? "Good morning" : h < 18 ? "Good afternoon" : "Good evening";
}

export default function TodayPage() {
  const { user } = useAuth();
  const { data: hh } = useHousehold();
  const { data } = useItems();
  const items = useMemo(() => data ?? [], [data]);
  const { data: list = [] } = useShoppingList();
  const receipts = useReceiptQueue();
  const { recipes } = useRecipes();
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
    // Brand new (or emptied) kitchen: the one thing to do is get food in.
    if (!items.length && !out.length) out.push({ k: "start" });
    return out.slice(0, 3);
  }, [items, receipts, recipes, kitchen, dinnerPlanned]);

  const toBuy = list.filter((e) => !e.checked).length;
  const shelves = LOCATIONS.filter((l) => l !== "other" || items.some((i) => i.location === "other")).map((loc) => {
    const its = items.filter((i) => i.location === loc);
    return { loc, n: its.length, low: its.filter((i) => stockOf(i).status !== "ok").length };
  });

  return (
    <div className="pt-2 md:pt-0">
      <p className="text-xs font-bold tracking-wide text-emerald-800 dark:text-emerald-300">{new Date().toLocaleDateString(undefined, { weekday: "long", day: "numeric", month: "long" })}</p>
      <h1 className="mt-1 max-w-2xl text-4xl font-extrabold leading-[0.98] tracking-[-0.045em] md:text-5xl">
        {greeting()}
        {firstName ? `, ${titleCase(firstName)}` : ""}
      </h1>

      {/* The main question, right here: type it and the answer appears under it. */}
      {items.length > 0 && <AskBar items={items} list={list} />}

      {/* One thing to do next (everything else follows, all visible: nothing hides behind a swipe). */}
      <NextUp cards={cards} />

      {/* Quieter shortcuts */}
      <div className="mt-5 grid grid-cols-1 gap-3 md:grid-cols-2">
        <TodayMenu className="h-full" />
        <ShopLink toBuy={toBuy} className="h-full" />
      </div>

      {items.length > 0 && (
        <>
          <div className="mb-3 mt-8 flex items-center gap-3">
            <h2 className="font-display text-lg font-extrabold tracking-tight">Your kitchen</h2>
            <span className="h-px flex-1 bg-zinc-200 dark:bg-zinc-800" aria-hidden />
          </div>
          <div className={cn("grid grid-cols-2 gap-2.5", shelves.length === 4 ? "sm:grid-cols-4" : "sm:grid-cols-3")}>
            {shelves.map((s) => {
              const { icon: Icon, tint } = LOCATION_UI[s.loc];
              return (
                <Link
                  key={s.loc}
                  href={`/kitchen?shelf=${s.loc}`}
                  className={cn(
                    "group rounded-2xl border bg-white p-3.5 text-left transition hover:-translate-y-0.5 hover:border-zinc-300 hover:shadow-[3px_3px_0_0_rgba(6,37,36,0.08)] dark:bg-zinc-900 dark:hover:border-zinc-700",
                    s.low ? "border-amber-300/70 dark:border-amber-500/30" : "border-zinc-200/90 dark:border-zinc-800",
                  )}
                >
                  <span className="flex items-center gap-2">
                    <span className={cn("grid size-8 shrink-0 place-items-center rounded-lg", tint)}>
                      <Icon className="size-4" aria-hidden />
                    </span>
                    <span className="font-display text-base font-extrabold leading-tight">{LOCATION_LABEL[s.loc]}</span>
                  </span>
                  <span className="mt-2.5 block text-sm text-zinc-500">{s.n} item{s.n === 1 ? "" : "s"}</span>
                  <span className={cn("mt-1 block text-xs font-bold", s.low ? "text-amber-700 dark:text-amber-400" : "text-emerald-700 dark:text-emerald-400")}>
                    {s.low ? `${s.low} running low` : "All good"}
                  </span>
                </Link>
              );
            })}
          </div>
        </>
      )}
    </div>
  );
}

/* ---------------------------------------------------------------- "Do I have…?" */

/** Said as an instruction rather than asked ("used the last of the milk"): the command bar handles those. */
const ACTION = /^(add|used|use|finished|bought|buy|plan|put|remove|took|take|threw|ate|cooked|had|we (used|ate|bought|finished|ran)|i (used|ate|bought|finished|ran))\b/i;

/**
 * The home screen's main action. It is a real input (it used to be a button that opened a pop-up before you
 * could type), and the answer shows right under it with its next step: add to list, still have it.
 * Instructions ("used the last of the milk") go to the command bar with your words already filled in.
 */
function AskBar({ items, list }: { items: Item[]; list: ReturnType<typeof useShoppingList>["data"] }) {
  const { openCommand } = useCommandBar();
  const [q, setQ] = useState("");
  const text = q.trim();
  const isAction = text.length > 1 && !isQuestion(text) && ACTION.test(text);
  const answer = useMemo(() => (text.length > 1 && !isAction ? answerFor(items, text, list ?? []) : null), [items, text, list, isAction]);

  return (
    <div className="mt-5">
      <form
        role="search"
        onSubmit={(e) => {
          e.preventDefault();
          if (isAction) openCommand(text);
          else (document.activeElement as HTMLElement | null)?.blur(); // answer is already showing: put the keyboard away
        }}
        className="relative"
      >
        <div className="flex items-center gap-2 rounded-2xl border-[1.5px] border-emerald-950/20 bg-white p-1.5 shadow-[0_2px_0_0_rgba(6,37,36,0.12)] transition focus-within:border-emerald-700 focus-within:ring-2 focus-within:ring-emerald-700/15 dark:border-zinc-700 dark:bg-zinc-900">
          <span className="grid size-10 shrink-0 place-items-center rounded-lg bg-amber-100 text-emerald-900 dark:bg-amber-400/15 dark:text-amber-300">
            <Search className="size-5" aria-hidden />
          </span>
          <input
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="Do I have…?  eggs, milk, rice"
            aria-label="Do I have…? Type what you're looking for"
            inputMode="search"
            enterKeyHint="search"
            autoComplete="off"
            className="h-11 min-w-0 flex-1 bg-transparent pr-1 text-base font-semibold outline-none placeholder:font-normal placeholder:text-zinc-500 focus-visible:outline-none"
          />
          {q && (
            <button type="button" aria-label="Clear search" onClick={() => setQ("")} className="grid size-9 shrink-0 place-items-center rounded-lg text-zinc-500 hover:bg-zinc-100 dark:hover:bg-zinc-800">
              <X className="size-4" aria-hidden />
            </button>
          )}
        </div>
      </form>
      {answer && <AnswerCard answer={answer} className="mt-3" />}
      {isAction && (
        <button
          type="button"
          onClick={() => openCommand(text)}
          className="mt-3 flex w-full items-center gap-3 rounded-2xl border border-emerald-200 bg-emerald-50 p-4 text-left font-bold text-emerald-900 dark:border-emerald-500/20 dark:bg-emerald-500/10 dark:text-emerald-100"
        >
          <PencilLine className="size-5 shrink-0" />
          <span className="min-w-0 flex-1 truncate">Do this: “{text}”</span>
          <ChevronRight className="size-5 shrink-0 opacity-60" />
        </button>
      )}
    </div>
  );
}

/** Store mode (big search, list by aisle). A quiet row: it's a shortcut, not the point of the screen. */
function ShopLink({ toBuy, className }: { toBuy: number; className?: string }) {
  return (
    <Link
      href="/store"
      className={cn(
        "flex w-full items-center gap-3 rounded-2xl border border-zinc-200/90 bg-white p-4 transition hover:-translate-y-0.5 hover:border-zinc-300 hover:shadow-[3px_3px_0_0_rgba(6,37,36,0.08)] md:p-5 dark:border-zinc-800 dark:bg-zinc-900 dark:hover:border-zinc-700",
        className,
      )}
    >
      <span className="grid size-11 shrink-0 place-items-center rounded-lg bg-amber-100 text-amber-800 dark:bg-amber-400/15 dark:text-amber-300">
        <ShoppingCart className="size-5" />
      </span>
      <span className="min-w-0 flex-1">
        <span className="block text-[11px] font-bold tracking-wide text-zinc-500">At the shop?</span>
        <span className="block truncate font-bold">{toBuy ? `${toBuy} thing${toBuy === 1 ? "" : "s"} to buy` : "Your list is empty"}</span>
      </span>
      <ChevronRight className="size-5 shrink-0 text-zinc-500" />
    </Link>
  );
}

/* ---------------------------------------------------------------- cards */

/** The first card is the one thing to do next; any others follow it, all in view. Laptops: side by side. */
function NextUp({ cards }: { cards: Card[] }) {
  if (!cards.length) {
    return (
      <div className="mt-5 flex items-center gap-3 rounded-2xl border-2 border-dashed border-zinc-300 bg-white p-4 dark:border-zinc-700 dark:bg-zinc-900">
        <CircleCheck className="size-6 shrink-0 text-emerald-600" />
        <p className="text-sm text-zinc-500">
          <span className="font-bold text-zinc-900 dark:text-zinc-100">You&apos;re all caught up.</span> Pantrio asks here when something might be finished.
        </p>
      </div>
    );
  }
  return (
    <section className="mt-5" aria-label="Next up">
      <h2 className="mb-3 flex items-center gap-3 font-display text-lg font-extrabold tracking-tight">
        <span>{cards[0].k === "start" ? "Get started" : "Next up"}</span>
        <span className="h-px flex-1 bg-zinc-200 dark:bg-zinc-800" aria-hidden />
      </h2>
      <div className={cn("grid grid-cols-1 gap-3 md:grid-cols-2", cards.length >= 3 && "lg:grid-cols-3")}>
        {cards.map((c, i) => (
          <TodayCard key={i} card={c} primary={i === 0} />
        ))}
      </div>
    </section>
  );
}

function Shell({ label, icon, tone = "brand", primary, children }: { label: string; icon: ReactNode; tone?: "brand" | "warn"; primary?: boolean; children: ReactNode }) {
  return (
    <div
      className={cn(
        "flex h-full flex-col gap-3 rounded-2xl border p-5",
        primary
          ? "label-lift border-emerald-950 bg-emerald-950 text-emerald-50"
          : "border-zinc-200/90 bg-white dark:border-zinc-800 dark:bg-zinc-900",
      )}
    >
      <span className={cn("flex items-center gap-1.5 text-xs font-extrabold tracking-wide", primary ? "text-amber-300" : tone === "warn" ? "text-amber-700 dark:text-amber-400" : "text-emerald-700 dark:text-emerald-400")}>
        {icon} {label}
      </span>
      {children}
    </div>
  );
}

function TodayCard({ card, primary }: { card: Card; primary?: boolean }) {
  const qa = useQuickActions();
  const router = useRouter();
  const { openCapture } = useCapture();
  const { openItem } = useItemDialog();
  const { data: items = [] } = useItems();
  const { data: list = [] } = useShoppingList();
  const kitchen = useMemo(() => kitchenIndex(items), [items]);
  const sub = primary ? "text-emerald-100/75" : "text-zinc-500";

  if (card.k === "check") {
    const item = items.find((i) => i.id === card.item.id) ?? card.item;
    const s = stockOf(item);
    return (
      <Shell label="Quick check" icon={<CircleHelp className="size-4" />} tone="warn" primary={primary}>
        <div className="flex items-center gap-4">
          <ItemPhoto item={item} size={68} stock={s} />
          <div className="min-w-0">
            <p className="font-display text-xl font-bold leading-tight">{s.tracking === "staple" ? `How much ${item.name} is left?` : `Still have ${item.name}?`}</p>
            {s.reason && <p className={cn("mt-1 text-sm", sub)}>{s.reason}</p>}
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
              <Button variant={primary ? "accent" : "primary"} className="flex-1" onClick={() => qa.stillHave(item)}>
                <Check className="size-4" /> Still have it
              </Button>
            </div>
          )}
          {card.more > 0 && (
            <Link href="/check-in" className={cn("mt-2.5 block text-center text-sm font-bold", primary ? "text-emerald-100/75 hover:text-white" : "text-zinc-500 hover:text-zinc-800 dark:hover:text-zinc-200")}>
              {card.more} more to check · swipe through them
            </Link>
          )}
        </div>
      </Shell>
    );
  }

  if (card.k === "start") {
    return (
      <Shell label="First step" icon={<ScanLine className="size-4" />} primary={primary}>
        <p className="font-display text-xl font-bold leading-tight">Scan your last receipt</p>
        <p className={cn("text-sm", sub)}>Everything on it goes into your kitchen at once, with prices. No typing.</p>
        <div className="mt-auto flex gap-2">
          <Button variant={primary ? "accent" : "primary"} className="flex-1" onClick={() => openCapture("receipt")}>
            <ScanLine className="size-4" /> Scan a receipt
          </Button>
          <Button variant="secondary" onClick={() => openItem()}>
            <PencilLine className="size-4" /> By hand
          </Button>
        </div>
      </Shell>
    );
  }

  if (card.k === "receipts") {
    const n = card.ids.length;
    return (
      <Shell label="Receipts" icon={<Receipt className="size-4" />} primary={primary}>
        <p className="font-display text-xl font-bold leading-tight">
          {n} receipt{n === 1 ? "" : "s"} ready to review
        </p>
        <p className={cn("text-sm", sub)}>
          {card.stores.length ? `${card.stores.join(", ")} · ` : ""}
          {card.items} item{card.items === 1 ? "" : "s"} found, with prices.
        </p>
        <div className="mt-auto flex gap-2">
          <Button variant={primary ? "accent" : "primary"} className="flex-1" onClick={() => router.push(`/scan?review=${card.ids[0]}`)}>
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
      <Shell label="Tonight" icon={<ChefHat className="size-4" />} primary={primary}>
        <p className="font-display text-xl font-bold leading-tight">
          {r.emoji ? `${r.emoji} ` : ""}
          {r.title}
        </p>
        <p className={cn("text-sm", sub)}>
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
              variant={primary ? "accent" : "primary"}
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
      <Shell label="Tonight" icon={<ChefHat className="size-4" />} primary={primary}>
        <p className="font-display text-xl font-bold leading-tight">What can you cook?</p>
        <p className={cn("text-sm", sub)}>Ideas with your {card.fresh.join(", ")} and the staples you have.</p>
        <div className="mt-auto flex gap-2">
          <Link href="/recipes" className={cn(buttonClass(primary ? "accent" : "primary"), "flex-1")}>
            <ChefHat className="size-4" /> Get ideas
          </Link>
        </div>
      </Shell>
    );
  }

  const names = card.items.map((i) => i.name);
  return (
    <Shell label="Use soon" icon={<Timer className="size-4" />} tone="warn" primary={primary}>
      <div className="flex -space-x-3">
        {card.items.map((i) => (
          <ItemPhoto
            key={i.id}
            item={i}
            size={52}
            className={cn("rounded-full ring-2", primary ? "bg-emerald-950 ring-emerald-950" : "bg-white ring-white dark:bg-zinc-900 dark:ring-zinc-900")}
          />
        ))}
      </div>
      <p className="font-display text-xl font-bold leading-tight">
        {names.length === 1 ? `${names[0]} needs using` : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]} need using`}
      </p>
      <p className={cn("text-sm", sub)}>Cook them in the next day or two.</p>
      <div className="mt-auto flex gap-2">
        <Link href="/recipes" className={cn(buttonClass(primary ? "accent" : "primary"), "flex-1")}>
          Recipe ideas
        </Link>
        <Button variant="secondary" onClick={() => openCapture("type")}>
          Used them
        </Button>
      </div>
    </Shell>
  );
}
