"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState, type FormEvent, type Ref } from "react";
import { AnimatePresence } from "framer-motion";
import {
  BookOpen,
  CalendarDays,
  Camera,
  Check,
  ChefHat,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  CloudOff,
  Copy,
  LoaderCircle,
  Mic,
  Plus,
  RotateCcw,
  Search,
  Share2,
  ShoppingBasket,
  Snowflake,
  Sparkles,
  Trash2,
  Users,
} from "lucide-react";
import { toast } from "sonner";
import { useAuth } from "@/lib/auth";
import { memberName, useHousehold, type Member } from "@/lib/household";
import { useItems } from "@/lib/inventory";
import {
  DEFAULT_MEALS,
  MEALS,
  MEAL_LABEL,
  copyFromWeek,
  dayParts,
  emptyDays,
  mealsLabel,
  toUseUp,
  useDefrostTomorrow,
  usePlanActions,
  usePlanRecipes,
  useWeekPlan,
  useWeekNav,
  useWeekStart,
  weekDays,
  weekLabel,
  weekName,
  weekShopping,
  weekStartOf,
  weekText,
  type Defrost,
  type UseUpItem,
  type WeekShopping,
} from "@/lib/meal-plan";
import { useOnline } from "@/lib/offline";
import { kitchenIndex, summarize, useRecipeActions, useRecipes, type KitchenIndex } from "@/lib/recipes";
import { useShoppingActions, useShoppingList } from "@/lib/shopping";
import type { Item, Meal, PlanEntry, Recipe, RecipePrefs } from "@/lib/types";
import { addDays, cn, containsWords, emojiFor, matchesQuery, nameKey, toISODate, todayISO } from "@/lib/utils";
import { Avatar } from "./avatar";
import { CookPanel } from "./cook-panel";
import { DictateRecipeSheet } from "./dictate-recipe";
import { PhotoRecipeSheet } from "./photo-recipe";
import { RecipeSheet } from "./recipes";
import { Sheet, SheetHeader } from "./sheet";
import { WeekCalendar } from "./week-calendar";
import { Badge, Button, Card, Input, Label } from "./ui";

/* ---------------------------------------------------------------- week view */

/** This week's menu (or any other week), shared with the household. */
export function WeekPlan() {
  const today = todayISO();
  const pref = useWeekStart();
  const nav = useWeekNav(); // Settings → Meal plan → Pick weeks with
  const [calOpen, setCalOpen] = useState(false); // phones: the calendar starts folded away (always open on laptops)
  const thisWeek = weekStartOf(today, pref);
  const [start, setStart] = useState(thisWeek);
  useEffect(() => setStart((s) => weekStartOf(s, pref)), [pref]); // week start changed in Settings

  const days = useMemo(() => weekDays(start), [start]);
  const { data, isPending, isError } = useWeekPlan(start);
  const entries = useMemo(() => data ?? [], [data]);
  const recipes = usePlanRecipes(entries);
  const { data: items } = useItems();
  const kitchen = useMemo(() => kitchenIndex(items ?? []), [items]);
  const { data: hh } = useHousehold();
  const members = hh?.members ?? [];
  const online = useOnline();
  const actions = usePlanActions();
  const { data: list = [] } = useShoppingList();

  // Shop for the week: what's missing for the dishes still to cook (from today in this week).
  const pastWeek = addDays(start, 6) < today;
  const fromDay = start > today ? start : today;
  const shop = useMemo(() => weekShopping(entries, recipes, kitchen, list, fromDay), [entries, recipes, kitchen, list, fromDay]);

  // Copy last week: its dishes on the same weekdays, except ones already planned here.
  const prevStart = addDays(start, -7);
  const { data: prevData } = useWeekPlan(prevStart);
  const copyable = useMemo(() => copyFromWeek(prevData ?? [], entries), [prevData, entries]);

  // Smart hints (this week only): food to use up, and what to take out of the freezer tonight.
  const isThisWeek = start === thisWeek;
  const useUp = useMemo(
    () => (isThisWeek ? toUseUp(entries, recipes, kitchen, today, addDays(start, 6)) : []),
    [isThisWeek, entries, recipes, kitchen, today, start],
  );
  const defrost = useDefrostTomorrow(kitchen);
  const empty = useMemo(() => (pastWeek ? [] : emptyDays(days, entries, fromDay)), [pastWeek, days, entries, fromDay]);
  const nameOf = (id: string | null | undefined) => {
    const m = members.find((x) => x.user_id === id);
    return m ? memberName(m) : null;
  };

  const [adding, setAdding] = useState<{ day: string; focus?: Item } | null>(null);
  const [shopping, setShopping] = useState(false);
  const [filling, setFilling] = useState(false);
  const [dictateFor, setDictateFor] = useState<{ day: string; meals: Meal[]; cook: string | null; how: "voice" | "photo" } | null>(null);
  const [editing, setEditing] = useState<string | null>(null); // dish id
  const [openRecipe, setOpenRecipe] = useState<{ recipe: Recipe; entry: PlanEntry } | null>(null);
  const editingEntry = entries.find((e) => e.id === editing) ?? null;

  // Later in the week: bring today into view on phones.
  const todayRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (start !== thisWeek || days.indexOf(today) < 3) return;
    todayRef.current?.scrollIntoView({ block: "center" });
    // only when the week first opens
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [start]);

  function copyLastWeek() {
    const n = copyable.length;
    if (!n) return;
    const what = `${n} dish${n === 1 ? "" : "es"}`;
    if (!window.confirm(`Copy ${what} from ${weekLabel(prevStart)}?\n\nThey go on the same days this week, next to anything already planned.`)) return;
    const added = actions.addMany(copyable);
    toast.success(`Copied ${added.length} dish${added.length === 1 ? "" : "es"} from last week`, {
      action: { label: "Undo", onClick: () => actions.removeMany(added) },
    });
  }

  const weekTitle = (align: "start" | "center") => (
    <div className={cn("min-w-[8.5rem] px-1", align === "center" ? "text-center" : "text-left")}>
      <p className="text-xs font-bold uppercase tracking-wide text-zinc-500">{weekName(start, today, pref)}</p>
      <p className="font-display text-lg font-bold leading-tight">{weekLabel(start)}</p>
    </div>
  );

  async function share() {
    const text = weekText(start, entries, nameOf);
    try {
      if (typeof navigator.share === "function") await navigator.share({ title: `Our menu · ${weekLabel(start)}`, text });
      else {
        await navigator.clipboard.writeText(text);
        toast.success("Menu copied", { description: "Paste it into a message." });
      }
    } catch {
      /* cancelled */
    }
  }

  const actionsEl = (
    <div className="flex flex-wrap items-center gap-2">
      {start !== thisWeek && (
        <Button
          variant="secondary"
          size="sm"
          onClick={() => {
            setStart(thisWeek);
            setCalOpen(false);
          }}
        >
          <CalendarDays className="size-4" /> This week
        </Button>
      )}
      {copyable.length > 0 && (
        <Button variant="secondary" size="sm" onClick={copyLastWeek} title={`Copy ${copyable.length} from ${weekLabel(prevStart)}`}>
          <Copy className="size-4" /> Copy last week
        </Button>
      )}
      {empty.length > 0 && (
        <Button variant="secondary" size="sm" onClick={() => setFilling(true)} disabled={!online} title={online ? undefined : "Needs internet"}>
          <Sparkles className="size-4" /> Fill {empty.length === 1 ? "empty day" : `${empty.length} empty days`}
        </Button>
      )}
      {entries.length > 0 && (
        <Button variant="secondary" size="sm" onClick={() => void share()} aria-label="Share this week's menu" title="Share this week's menu">
          <Share2 className="size-4" />
        </Button>
      )}
      {!pastWeek && shop.dishes + shop.loading > 0 && (
        <Button size="sm" onClick={() => setShopping(true)}>
          <ShoppingBasket className="size-4" /> Shop for the week
          {shop.toAdd.length > 0 && <span className="rounded-full bg-white/25 px-1.5 text-xs font-bold tabular-nums">{shop.toAdd.length}</span>}
        </Button>
      )}
    </div>
  );
  const noteEl = (
    <p className="flex items-center gap-1.5 px-1 text-sm text-zinc-500">
      {!online ? (
        <>
          <CloudOff className="size-4 shrink-0 text-amber-500" /> You&apos;re offline. Changes are saved and sync when you&apos;re back.
        </>
      ) : members.length > 1 ? (
        <>
          <Users className="size-4 shrink-0" /> Shared with everyone in {hh?.name ?? "your household"}.
        </>
      ) : (
        <>
          <Users className="size-4 shrink-0" />
          <span>
            Plan together:{" "}
            <Link href="/settings#household" className="font-semibold text-emerald-700 hover:underline dark:text-emerald-400">
              invite your household
            </Link>
            .
          </span>
        </>
      )}
    </p>
  );

  if (isError && !data) {
    return (
      <Card className="mx-auto max-w-md text-center">
        <div className="text-4xl">🗓️</div>
        <h2 className="mt-3 text-lg font-semibold">The weekly menu needs a database update</h2>
        <p className="mt-2 text-sm text-zinc-500">
          Run the latest <code className="rounded bg-zinc-100 px-1 dark:bg-zinc-800">supabase/schema.sql</code> in Supabase&apos;s SQL Editor (safe to
          re-run), then reload.
        </p>
      </Card>
    );
  }

  return (
    <div className="space-y-4">
      {nav === "calendar" ? (
        // Laptops: the month on the left, always open, with the week and its actions beside it.
        // Phones: a button showing the week; tap it to open the calendar, and it folds away again after you pick.
        <div className="flex flex-col gap-3 md:flex-row md:items-start md:gap-4">
          <button
            type="button"
            aria-expanded={calOpen}
            aria-controls="week-calendar"
            onClick={() => setCalOpen((o) => !o)}
            className="flex w-full items-center gap-3 rounded-2xl border border-zinc-200/80 bg-white px-3 py-2 text-left transition hover:border-zinc-300 md:hidden dark:border-zinc-800 dark:bg-zinc-900"
          >
            <span className="grid size-9 shrink-0 place-items-center rounded-xl bg-emerald-50 text-emerald-700 dark:bg-emerald-500/10 dark:text-emerald-400">
              <CalendarDays className="size-5" />
            </span>
            <span className="min-w-0 flex-1">
              <span className="block text-xs font-bold uppercase tracking-wide text-zinc-500">{weekName(start, today, pref)}</span>
              <span className="block truncate font-display text-lg font-bold leading-tight">{weekLabel(start)}</span>
            </span>
            <span className="shrink-0 text-sm font-semibold text-emerald-700 dark:text-emerald-400">{calOpen ? "Close" : "Change"}</span>
            <ChevronDown className={cn("size-5 shrink-0 text-zinc-400 transition-transform", calOpen && "rotate-180")} aria-hidden />
          </button>
          <WeekCalendar
            id="week-calendar"
            start={start}
            today={today}
            pref={pref}
            entries={entries}
            onPick={(ws) => {
              setStart(ws);
              setCalOpen(false); // phones: fold away once a week is picked
            }}
            className={cn("w-full md:block md:w-80 md:shrink-0", !calOpen && "hidden")}
          />
          <div className="min-w-0 flex-1 space-y-3">
            <div className="hidden md:block">{weekTitle("start")}</div>
            {actionsEl}
            {noteEl}
          </div>
        </div>
      ) : (
        <>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-1">
              <Button variant="ghost" size="icon" aria-label="Previous week" onClick={() => setStart(addDays(start, -7))}>
                <ChevronLeft className="size-5" />
              </Button>
              {weekTitle("center")}
              <Button variant="ghost" size="icon" aria-label="Next week" onClick={() => setStart(addDays(start, 7))}>
                <ChevronRight className="size-5" />
              </Button>
            </div>
            {actionsEl}
          </div>
          {noteEl}
        </>
      )}

      {isThisWeek && (useUp.length > 0 || defrost.list.length > 0) && (
        <HeadsUp useUp={useUp} defrost={defrost.list} today={today} onUse={(item, day) => setAdding({ day, focus: item })} />
      )}

      <div className="space-y-2">
        {days.map((day) =>
          isPending && !data ? (
            <div key={day} className="h-24 animate-pulse rounded-3xl bg-zinc-200/60 dark:bg-zinc-800/60" />
          ) : (
            <DayRow
              key={day}
              day={day}
              today={today}
              rowRef={day === today ? todayRef : undefined}
              entries={entries.filter((e) => e.day === day)}
              recipes={recipes}
              kitchen={kitchen}
              members={members}
              onAdd={() => setAdding({ day })}
              onOpen={(e) => setEditing(e.id)}
            />
          ),
        )}
      </div>

      <AnimatePresence>
        {adding && (
          <AddDishSheet
            key="add"
            day={adding.day}
            focus={adding.focus}
            days={days.includes(adding.day) ? days : weekDays(weekStartOf(adding.day, pref))}
            entries={entries}
            members={members}
            onClose={() => setAdding(null)}
            onDictate={(d, how) => {
              setAdding(null);
              setDictateFor({ ...d, how });
            }}
          />
        )}
        {dictateFor &&
          (() => {
            const props = {
              saveLabel: `Save and add to ${shortDay(dictateFor.day)}`,
              onClose: () => setDictateFor(null),
              onSaved: (recipe: Recipe) => {
                const row = actions.add({ day: dictateFor.day, meals: dictateFor.meals, recipe, cookId: dictateFor.cook });
                return row ? `Added to ${shortDay(row.day)} · ${mealsLabel(row.meals).toLowerCase()}` : undefined;
              },
            };
            return dictateFor.how === "photo" ? <PhotoRecipeSheet key="photo" {...props} /> : <DictateRecipeSheet key="dictate" {...props} />;
          })()}
        {filling && <FillDaysSheet key="fill" days={empty} members={members} onClose={() => setFilling(false)} />}
        {shopping && <ShopWeekSheet key="shop" shop={shop} fromDay={fromDay} onClose={() => setShopping(false)} />}
        {editingEntry && (
          <DishSheet
            key={`edit-${editingEntry.id}`}
            entry={editingEntry}
            recipe={editingEntry.recipe_id ? recipes.get(editingEntry.recipe_id) ?? null : null}
            kitchen={kitchen}
            days={days}
            members={members}
            onClose={() => setEditing(null)}
            onOpenRecipe={(r) => {
              setEditing(null);
              setOpenRecipe({ recipe: r, entry: editingEntry });
            }}
          />
        )}
        {openRecipe && (
          <RecipeSheet
            key={`recipe-${openRecipe.recipe.id}`}
            recipe={recipes.get(openRecipe.recipe.id) ?? openRecipe.recipe /* up to date after Edit */}
            kitchen={kitchen}
            onClose={() => setOpenRecipe(null)}
            /* Cooking from the recipe ticks the dish on the menu too */
            onCooked={() => actions.setCooked(openRecipe.entry, true)}
            onUndoCooked={() => actions.setCooked(openRecipe.entry, false)}
          />
        )}
      </AnimatePresence>
    </div>
  );
}

function DayRow({
  day,
  today,
  rowRef,
  entries,
  recipes,
  kitchen,
  members,
  onAdd,
  onOpen,
}: {
  day: string;
  today: string;
  rowRef?: Ref<HTMLDivElement>;
  entries: PlanEntry[];
  recipes: Map<string, Recipe>;
  kitchen: KitchenIndex;
  members: Member[];
  onAdd: () => void;
  onOpen: (e: PlanEntry) => void;
}) {
  const isToday = day === today;
  const past = day < today;
  const { weekday, date, long } = dayParts(day);

  return (
    <div
      ref={rowRef}
      aria-label={long}
      className={cn(
        "rounded-3xl border bg-white p-3 sm:flex sm:gap-4 sm:p-4 dark:bg-zinc-900",
        isToday ? "border-emerald-500/70 ring-2 ring-emerald-500/15" : "border-zinc-200/80 dark:border-zinc-800",
      )}
    >
      <div className={cn("flex items-center gap-2 sm:w-20 sm:shrink-0 sm:flex-col sm:items-start sm:gap-1", past && "opacity-60")}>
        <p className={cn("text-sm font-bold uppercase tracking-wide", isToday ? "text-emerald-700 dark:text-emerald-400" : "text-zinc-500")}>{weekday}</p>
        <p className="font-display text-xl font-bold leading-none sm:text-2xl">{date}</p>
        {isToday && <Badge tone="emerald">Today</Badge>}
      </div>

      <div className="mt-2 min-w-0 flex-1 sm:mt-0">
        {entries.length > 0 && (
          <ul className="grid grid-cols-1 gap-2 lg:grid-cols-2">
            {entries.map((e) => (
              <EntryCard
                key={e.id}
                entry={e}
                recipe={e.recipe_id ? recipes.get(e.recipe_id) ?? null : null}
                kitchen={kitchen}
                members={members}
                onOpen={() => onOpen(e)}
              />
            ))}
          </ul>
        )}
        <div className={cn("flex items-center gap-2", entries.length > 0 && "mt-2")}>
          {entries.length === 0 && <span className="text-sm text-zinc-400 dark:text-zinc-500">Nothing planned</span>}
          <button
            type="button"
            onClick={onAdd}
            aria-label={`Add a dish for ${long}`}
            className="inline-flex items-center gap-1 rounded-xl px-2.5 py-1.5 text-sm font-semibold text-emerald-700 transition hover:bg-emerald-50 dark:text-emerald-400 dark:hover:bg-emerald-500/10"
          >
            <Plus className="size-4" /> Add dish
          </button>
        </div>
      </div>
    </div>
  );
}

function EntryCard({
  entry,
  recipe,
  kitchen,
  members,
  onOpen,
}: {
  entry: PlanEntry;
  recipe: Recipe | null;
  kitchen: KitchenIndex;
  members: Member[];
  onOpen: () => void;
}) {
  const cooked = !!entry.cooked_at;
  const s = recipe && !cooked ? summarize(recipe, kitchen) : null;
  const uid = useAuth().user?.id;
  const cook = members.length > 1 && entry.cook_id ? members.find((m) => m.user_id === entry.cook_id) : undefined;
  const adder = !cook && members.length > 1 ? members.find((m) => m.user_id === entry.added_by) : undefined;
  const tag = kindTag(entry);

  return (
    <li className="min-w-0">
      <button
        type="button"
        onClick={onOpen}
        title={entry.title}
        className="flex w-full min-w-0 items-center gap-3 rounded-2xl border border-zinc-200/80 bg-zinc-50/70 p-2.5 text-left transition hover:border-zinc-300 hover:bg-white dark:border-zinc-800 dark:bg-zinc-800/40 dark:hover:border-zinc-700 dark:hover:bg-zinc-800/70"
      >
        <span className="relative grid size-10 shrink-0 place-items-center rounded-xl bg-white text-2xl dark:bg-zinc-900">
          {entry.emoji ?? "🍽️"}
          {cooked && (
            <span className="absolute -bottom-1 -right-1 grid size-4 place-items-center rounded-full bg-emerald-600 text-white ring-2 ring-white dark:ring-zinc-900">
              <Check className="size-3" strokeWidth={3} />
            </span>
          )}
        </span>
        <span className="min-w-0 flex-1">
          <span className={cn("block truncate font-semibold", cooked && "text-zinc-500")}>{entry.title}</span>
          {/* One line: meal · status · cook · note, cut off with "…" when it's too long */}
          <span className="mt-0.5 block truncate text-xs text-zinc-500">
            <span className="font-bold text-zinc-600 dark:text-zinc-300">{mealsLabel(entry.meals)}</span>
            {tag && <> · {tag}</>}
            {cooked ? (
              <span className="font-semibold text-emerald-700 dark:text-emerald-400"> · Cooked</span>
            ) : (
              s &&
              (s.toBuy.length > 0 ? (
                <span className="text-amber-700 dark:text-amber-400"> · {s.toBuy.length} to buy</span>
              ) : (
                <span className="text-emerald-700 dark:text-emerald-400"> · Have everything</span>
              ))
            )}
            {cook && <span className="hidden sm:inline"> · {cook.user_id === uid ? "You're" : `${memberName(cook)}'s`} cooking</span>}
            {entry.note && <> · {entry.note}</>}
          </span>
        </span>
        {cook ? (
          <span className="relative shrink-0" title={`${memberName(cook)} is cooking`}>
            <Avatar id={cook.user_id} name={memberName(cook)} className="size-7 text-[11px] ring-2 ring-orange-400/70" />
            <ChefHat className="absolute -right-1.5 -top-1.5 size-3.5 rounded-full bg-white p-px text-orange-500 dark:bg-zinc-900" />
            <span className="sr-only">{memberName(cook)} is cooking</span>
          </span>
        ) : (
          adder && <Avatar id={adder.user_id} name={memberName(adder)} className="size-6 text-[10px] opacity-70" />
        )}
      </button>
    </li>
  );
}

/** "Leftovers" / "Eating out", unless that's already the dish's name. */
function kindTag(entry: PlanEntry) {
  if (entry.kind === "leftovers") return entry.title === "Leftovers" ? null : "Leftovers";
  if (entry.kind === "eating_out") return entry.title === "Eating out" ? null : "Eating out";
  return null;
}

/* ---------------------------------------------------------------- sheets */

const shortDay = (iso: string) => {
  const p = dayParts(iso);
  return `${p.weekday} ${p.date}`;
};

type AddTab = "saved" | "ideas" | "new" | "other";
type OtherKind = "leftovers" | "eating_out";

/** Pick a dish (saved recipe, idea, typed in, leftovers or eating out), the meal and the day. */
function AddDishSheet({
  day,
  days,
  entries,
  members,
  focus,
  onClose,
  onDictate,
}: {
  day: string;
  days: string[];
  entries: PlanEntry[];
  members: Member[];
  focus?: Item; // "use it up": recipes with this come first
  onClose: () => void;
  onDictate?: (d: { day: string; meals: Meal[]; cook: string | null }, how: "voice" | "photo") => void;
}) {
  const { recipes } = useRecipes();
  const actions = usePlanActions();
  const uses = (r: Recipe) => !!focus && usesItem(r, focus);
  const byFocus = (a: Recipe, b: Recipe) => Number(uses(b)) - Number(uses(a));
  const saved = useMemo(
    () =>
      recipes
        .filter((r) => r.saved)
        .sort((a, b) => (b.last_cooked_at ?? b.saved_at ?? b.created_at).localeCompare(a.last_cooked_at ?? a.saved_at ?? a.created_at))
        .sort(byFocus),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [recipes, focus],
  );
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const ideas = useMemo(() => recipes.filter((r) => !r.saved).sort(byFocus), [recipes, focus]);
  const savedUsing = saved.filter(uses).length;
  const ideasUsing = ideas.filter(uses).length;

  const [tab, setTab] = useState<AddTab>(() =>
    focus ? (savedUsing ? "saved" : ideasUsing ? "ideas" : "new") : saved.length ? "saved" : ideas.length ? "ideas" : "new",
  );
  const [cook, setCook] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [picked, setPicked] = useState<Recipe | null>(null);
  const [name, setName] = useState("");
  const [meals, setMeals] = useState<Meal[]>(DEFAULT_MEALS);
  const [target, setTarget] = useState(day);
  const [note, setNote] = useState("");
  const [other, setOther] = useState<OtherKind>("leftovers");
  const [source, setSource] = useState<PlanEntry | null>(null);
  const [place, setPlace] = useState("");
  const autoNote = useRef(""); // the "From Mon" we filled in, so we only replace our own text

  const pool = tab === "saved" ? saved : ideas;
  const shown = query.trim() ? pool.filter((r) => matchesQuery(r.title, query)) : pool;
  const canSave = tab === "new" ? !!name.trim() : tab === "other" ? true : !!picked;

  // Leftovers of a dish planned on this day or earlier in the week
  const sources = useMemo(
    () =>
      entries
        .filter((e) => e.day <= target && (e.kind === "recipe" || e.kind === "custom"))
        .sort((a, b) => b.day.localeCompare(a.day) || b.position - a.position)
        .slice(0, 8),
    [entries, target],
  );
  useEffect(() => {
    if (source && !sources.some((s) => s.id === source.id)) pickSource(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sources]);

  function pickSource(e: PlanEntry | null) {
    setSource(e);
    const from = e ? `From ${dayParts(e.day).weekday}` : "";
    const ours = autoNote.current; // read now: the update below runs later
    setNote((n) => (n.trim() === "" || n === ours ? from : n));
    autoNote.current = from;
  }

  function switchTab(next: AddTab) {
    setTab(next);
    setPicked(null);
    if (next === "new" && !name && query.trim()) setName(query.trim());
  }

  function save(e?: FormEvent) {
    e?.preventDefault();
    if (!canSave) return;
    let row: PlanEntry | null;
    if (tab === "other") {
      row =
        other === "leftovers"
          ? actions.add({ day: target, meals, kind: "leftovers", title: source?.title ?? "Leftovers", emoji: source?.emoji ?? "🥡", note })
          : actions.add({ day: target, meals, kind: "eating_out", title: place.trim() || "Eating out", emoji: "🍴", note });
    } else {
      row = actions.add({ day: target, meals, recipe: tab === "new" ? null : picked, title: tab === "new" ? name : undefined, note, cookId: cook });
    }
    if (!row) return;
    toast.success(`${row.title} added to ${shortDay(target)}`, { description: mealsLabel(row.meals) });
    onClose();
  }

  const submitLabel =
    tab === "other"
      ? other === "leftovers"
        ? source
          ? `Add leftovers of ${source.title}`
          : "Add leftovers"
        : `Add ${place.trim() || "eating out"}`
      : canSave
        ? `Add ${tab === "new" ? name.trim() : picked!.title}`
        : tab === "new"
          ? "Type a dish name"
          : "Pick a recipe";

  return (
    <Sheet label="Add a dish" onClose={onClose}>
      <SheetHeader title={`Add a dish · ${shortDay(target)}`} onClose={onClose} />

      <form onSubmit={save} className="flex min-h-0 flex-1 flex-col">
        <div className="min-h-0 flex-1 overflow-y-auto px-5 pb-4 sm:px-6">
          {focus && (
            <p className="mb-3 flex items-start gap-2 rounded-2xl bg-amber-50 p-3 text-sm text-amber-900 dark:bg-amber-500/10 dark:text-amber-200">
              <span className="text-lg leading-none">{emojiFor(focus.name, focus.category)}</span>
              <span>
                Using up <b>{focus.name}</b>.{" "}
                {savedUsing + ideasUsing > 0
                  ? `${savedUsing + ideasUsing} of your recipes use it. They're at the top.`
                  : "None of your saved recipes or ideas use it, so type a dish that does."}
              </span>
            </p>
          )}
          <div role="tablist" className="grid w-full grid-cols-4 rounded-xl bg-zinc-100 p-1 text-sm font-medium dark:bg-zinc-800">
            {(
              [
                ["saved", "Saved"],
                ["ideas", "Ideas"],
                ["new", "New dish"],
                ["other", "Other"],
              ] as const
            ).map(([id, label]) => (
              <button
                key={id}
                type="button"
                role="tab"
                aria-selected={tab === id}
                onClick={() => switchTab(id)}
                className={cn(
                  "truncate rounded-lg px-2 py-1.5 transition",
                  tab === id ? "bg-white text-zinc-900 shadow-sm dark:bg-zinc-900 dark:text-zinc-100" : "text-zinc-500 hover:text-zinc-700 dark:hover:text-zinc-300",
                )}
              >
                {label}
              </button>
            ))}
          </div>

          {tab === "other" ? (
            <div className="mt-4 space-y-4">
              <div className="grid grid-cols-2 gap-2">
                {(
                  [
                    ["leftovers", "🥡", "Leftovers", "What's left of another dish"],
                    ["eating_out", "🍴", "Eating out", "Restaurant, takeaway or a friend's place"],
                  ] as const
                ).map(([id, emoji, label, hint]) => (
                  <button
                    key={id}
                    type="button"
                    aria-pressed={other === id}
                    onClick={() => setOther(id)}
                    className={cn(
                      "rounded-2xl border p-3 text-left transition",
                      other === id ? "border-emerald-500 bg-emerald-50 dark:bg-emerald-500/10" : "border-zinc-200 hover:border-zinc-300 dark:border-zinc-700",
                    )}
                  >
                    <span className="text-2xl leading-none">{emoji}</span>
                    <span className="mt-1.5 block text-sm font-semibold">{label}</span>
                    <span className="block text-xs text-zinc-500">{hint}</span>
                  </button>
                ))}
              </div>

              {other === "leftovers" ? (
                <div>
                  <p className="mb-1.5 text-xs font-medium uppercase tracking-wide text-zinc-500">Leftovers of (optional)</p>
                  {sources.length === 0 ? (
                    <p className="text-sm text-zinc-500">Nothing planned earlier this week, so it&apos;ll just say “Leftovers”.</p>
                  ) : (
                    <ul className="space-y-1.5">
                      {sources.map((e) => {
                        const on = source?.id === e.id;
                        return (
                          <li key={e.id}>
                            <button
                              type="button"
                              aria-pressed={on}
                              onClick={() => pickSource(on ? null : e)}
                              className={cn(
                                "flex w-full items-center gap-3 rounded-2xl border p-2 text-left transition",
                                on ? "border-emerald-500 bg-emerald-50 dark:bg-emerald-500/10" : "border-transparent hover:bg-zinc-50 dark:hover:bg-zinc-800/60",
                              )}
                            >
                              <span className="grid size-9 shrink-0 place-items-center rounded-xl bg-orange-50 text-xl dark:bg-orange-500/10">{e.emoji ?? "🍽️"}</span>
                              <span className="min-w-0 flex-1">
                                <span className="block truncate text-sm font-semibold">{e.title}</span>
                                <span className="block text-xs text-zinc-500">
                                  {shortDay(e.day)} · {mealsLabel(e.meals).toLowerCase()}
                                </span>
                              </span>
                            </button>
                          </li>
                        );
                      })}
                    </ul>
                  )}
                </div>
              ) : (
                <div>
                  <Label htmlFor="eat-out">Where (optional)</Label>
                  <Input id="eat-out" maxLength={120} placeholder="e.g. Thai place on King St" value={place} onChange={(e) => setPlace(e.target.value)} />
                </div>
              )}
              <p className="text-xs text-zinc-500">Shop for the week skips these, so nothing gets bought for them.</p>
            </div>
          ) : tab === "new" ? (
            <div className="mt-4">
              <Label htmlFor="dish-name">Dish</Label>
              <Input
                id="dish-name"
                autoFocus
                maxLength={120}
                placeholder="e.g. Spaghetti bolognese"
                value={name}
                onChange={(e) => setName(e.target.value)}
              />
              <p className="mt-1.5 text-xs text-zinc-500">For anything that isn&apos;t a saved recipe or an idea. Just the name is enough.</p>
              {onDictate && (
                <div className="mt-3 grid gap-2 sm:grid-cols-2">
                  {(
                    [
                      ["voice", Mic, "Dictate the whole recipe", "Say the ingredients and steps."],
                      ["photo", Camera, "Recipe from a photo", "A cookbook page, card or screenshot."],
                    ] as const
                  ).map(([how, Icon, label, hint]) => (
                    <button
                      key={how}
                      type="button"
                      onClick={() => onDictate({ day: target, meals, cook }, how)}
                      className="flex w-full items-center gap-3 rounded-2xl border border-dashed border-zinc-300 p-3 text-left transition hover:border-emerald-500 hover:bg-emerald-50/50 dark:border-zinc-700 dark:hover:bg-emerald-500/5"
                    >
                      <span className="grid size-9 shrink-0 place-items-center rounded-xl bg-orange-50 text-orange-600 dark:bg-orange-500/10 dark:text-orange-300">
                        <Icon className="size-4" />
                      </span>
                      <span className="min-w-0">
                        <span className="block text-sm font-semibold">{label}</span>
                        <span className="block text-xs text-zinc-500">{hint} Saved to your recipes and added here.</span>
                      </span>
                    </button>
                  ))}
                </div>
              )}
            </div>
          ) : (
            <div className="mt-4">
              <div className="relative">
                <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-zinc-400" />
                <Input
                  aria-label={tab === "saved" ? "Search saved recipes" : "Search recipe ideas"}
                  placeholder={tab === "saved" ? `Search ${saved.length} saved recipe${saved.length === 1 ? "" : "s"}` : `Search ${ideas.length} idea${ideas.length === 1 ? "" : "s"}`}
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  className="pl-9"
                />
              </div>
              {pool.length === 0 ? (
                <p className="mt-4 rounded-2xl bg-zinc-50 p-4 text-sm text-zinc-500 dark:bg-zinc-800/50">
                  {tab === "saved" ? "No saved recipes yet. Save ideas you like and they show up here." : "No recipe ideas right now. Get some on the Ideas tab."}{" "}
                  <button type="button" onClick={() => switchTab("new")} className="font-semibold text-emerald-700 dark:text-emerald-400">
                    Type a dish instead
                  </button>
                </p>
              ) : shown.length === 0 ? (
                <p className="mt-4 text-sm text-zinc-500">
                  Nothing matches.{" "}
                  <button type="button" onClick={() => switchTab("new")} className="font-semibold text-emerald-700 dark:text-emerald-400">
                    Add “{query.trim()}” as a new dish
                  </button>
                </p>
              ) : (
                <ul role="listbox" aria-label="Recipes" className="mt-3 max-h-64 space-y-1.5 overflow-y-auto">
                  {shown.map((r) => {
                    const on = picked?.id === r.id;
                    return (
                      <li key={r.id}>
                        <button
                          type="button"
                          role="option"
                          aria-selected={on}
                          onClick={() => setPicked(on ? null : r)}
                          className={cn(
                            "flex w-full items-center gap-3 rounded-2xl border p-2 text-left transition",
                            on
                              ? "border-emerald-500 bg-emerald-50 dark:bg-emerald-500/10"
                              : "border-transparent hover:bg-zinc-50 dark:hover:bg-zinc-800/60",
                          )}
                        >
                          <span className="grid size-9 shrink-0 place-items-center rounded-xl bg-orange-50 text-xl dark:bg-orange-500/10">{r.emoji ?? "🍳"}</span>
                          <span className="min-w-0 flex-1">
                            <span className="flex min-w-0 items-center gap-1.5">
                              <span className="min-w-0 truncate text-sm font-semibold">{r.title}</span>
                              {uses(r) && (
                                <Badge tone="amber" className="shrink-0">
                                  Uses {focus!.name.toLowerCase()}
                                </Badge>
                              )}
                            </span>
                            {(r.minutes || r.cooked_count > 0) && (
                              <span className="block text-xs text-zinc-500">
                                {[r.minutes ? `${r.minutes} min` : null, r.cooked_count > 0 ? `cooked ${r.cooked_count}×` : null].filter(Boolean).join(" · ")}
                              </span>
                            )}
                          </span>
                        </button>
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>
          )}

          <div className="mt-5 space-y-4 border-t border-zinc-100 pt-4 dark:border-zinc-800">
            <MealPicker value={meals} onChange={setMeals} />
            <DayPicker days={days} value={target} onChange={setTarget} />
            {tab !== "other" && <CookPicker members={members} value={cook} onChange={setCook} />}
            <div>
              <Label htmlFor="dish-note">Note (optional)</Label>
              <Input id="dish-note" maxLength={200} placeholder="e.g. double portion" value={note} onChange={(e) => setNote(e.target.value)} />
            </div>
          </div>
        </div>

        <div className="border-t border-zinc-100 px-5 py-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] sm:px-6 dark:border-zinc-800">
          <Button type="submit" size="lg" className="w-full" disabled={!canSave}>
            <Plus className="size-4 shrink-0" />
            <span className="truncate">{submitLabel}</span>
          </Button>
        </div>
      </form>
    </Sheet>
  );
}

/** One planned dish: cook it, change the meal, day or note, open its recipe, or remove it. */
function DishSheet({
  entry,
  recipe,
  kitchen,
  days,
  members,
  onClose,
  onOpenRecipe,
}: {
  entry: PlanEntry;
  recipe: Recipe | null;
  kitchen: KitchenIndex;
  days: string[];
  members: Member[];
  onClose: () => void;
  onOpenRecipe: (r: Recipe) => void;
}) {
  const actions = usePlanActions();
  const uid = useAuth().user?.id;
  const [view, setView] = useState<"details" | "cook">("details");
  const [meals, setMeals] = useState<Meal[]>(entry.meals);
  const [target, setTarget] = useState(entry.day);
  const [note, setNote] = useState(entry.note ?? "");
  const [title, setTitle] = useState(entry.title);
  const [cook, setCook] = useState<string | null>(entry.cook_id);
  const editableTitle = !entry.recipe_id;
  const cooked = !!entry.cooked_at;
  const cookedDay = entry.cooked_at ? toISODate(new Date(entry.cooked_at)) : null; // local day
  const cookable = entry.kind === "recipe" || entry.kind === "custom";
  const s = recipe && !cooked ? summarize(recipe, kitchen) : null;
  const adder = members.find((m) => m.user_id === entry.added_by);

  const changed =
    meals.join() !== entry.meals.join() ||
    target !== entry.day ||
    note.trim() !== (entry.note ?? "") ||
    cook !== entry.cook_id ||
    (editableTitle && title.trim() !== entry.title);

  function save(e?: FormEvent) {
    e?.preventDefault();
    if (!changed) return onClose();
    actions.update(entry, {
      ...(meals.join() !== entry.meals.join() ? { meals } : {}),
      ...(target !== entry.day ? { day: target } : {}),
      ...(note.trim() !== (entry.note ?? "") ? { note } : {}),
      ...(cook !== entry.cook_id ? { cook_id: cook } : {}),
      ...(editableTitle && title.trim() && title.trim() !== entry.title ? { title } : {}),
    });
    toast.success(target !== entry.day ? `Moved to ${shortDay(target)}` : "Saved");
    onClose();
  }

  /** For dishes without a recipe, or to undo a tick: just the menu, the kitchen isn't touched. */
  function markCooked(on: boolean) {
    actions.setCooked(entry, on);
    toast.success(on ? `${entry.title}: cooked` : `${entry.title}: not cooked yet`, {
      action: { label: "Undo", onClick: () => actions.setCooked(entry, !on) },
    });
    onClose();
  }

  function remove() {
    actions.remove(entry);
    toast(`${entry.title} removed from ${shortDay(entry.day)}`, {
      action: { label: "Undo", onClick: () => actions.restore(entry) },
    });
    onClose();
  }

  if (view === "cook" && recipe) {
    // The same "I cooked this" as on the recipe: updates the kitchen, and ticks the dish off here.
    return (
      <Sheet label={`I cooked ${entry.title}`} onClose={onClose}>
        <div className="min-h-0 flex-1 overflow-y-auto p-5 pb-[max(1.25rem,env(safe-area-inset-bottom))] sm:p-6">
          <CookPanel
            recipe={recipe}
            kitchen={kitchen}
            onBack={() => setView("details")}
            onDone={onClose}
            onCooked={() => actions.setCooked(entry, true)}
            onUndo={() => actions.setCooked(entry, false)}
          />
        </div>
      </Sheet>
    );
  }

  const status =
    entry.kind === "leftovers"
      ? "Leftovers"
      : entry.kind === "eating_out"
        ? "Eating out"
        : cooked
          ? null
          : s
            ? s.toBuy.length
              ? `${s.have.length} at home · ${s.toBuy.length} to buy`
              : "You have everything for this"
            : entry.recipe_id
              ? "Recipe not available right now"
              : "Typed in, no recipe";

  return (
    <Sheet label={entry.title} onClose={onClose}>
      <SheetHeader title={shortDay(entry.day)} onClose={onClose} />

      <form onSubmit={save} className="flex min-h-0 flex-1 flex-col">
        <div className="min-h-0 flex-1 overflow-y-auto px-5 pb-4 sm:px-6">
          <div className="flex items-start gap-3">
            <span className="grid size-14 shrink-0 place-items-center rounded-2xl bg-orange-50 text-3xl dark:bg-orange-500/10">{entry.emoji ?? "🍽️"}</span>
            <div className="min-w-0 flex-1">
              {editableTitle ? (
                <>
                  <Label htmlFor="dish-title" className="sr-only">
                    Dish
                  </Label>
                  <Input id="dish-title" maxLength={120} value={title} onChange={(e) => setTitle(e.target.value)} className="font-semibold" />
                </>
              ) : (
                <p className="text-lg font-semibold leading-snug">{entry.title}</p>
              )}
              <p className="mt-1 text-sm text-zinc-500">
                {cookedDay && (
                  <span className="font-semibold text-emerald-700 dark:text-emerald-400">
                    ✓ Cooked {cookedDay === todayISO() ? "today" : `on ${dayParts(cookedDay).weekday}`}
                  </span>
                )}
                {cooked && status && " · "}
                {status}
                {adder && ` · added by ${adder.user_id === uid ? "you" : memberName(adder)}`}
              </p>
            </div>
          </div>

          <div className="mt-4 flex flex-wrap gap-2">
            {cookable && !cooked && recipe && (
              <Button type="button" onClick={() => setView("cook")}>
                <ChefHat className="size-4" /> I cooked this
              </Button>
            )}
            {cookable && !cooked && !entry.recipe_id && (
              <Button type="button" onClick={() => markCooked(true)}>
                <Check className="size-4" /> Mark as cooked
              </Button>
            )}
            {cooked && (
              <Button type="button" variant="secondary" onClick={() => markCooked(false)}>
                <RotateCcw className="size-4" /> Not cooked yet
              </Button>
            )}
            {recipe && (
              <Button type="button" variant="secondary" onClick={() => onOpenRecipe(recipe)}>
                <BookOpen className="size-4" /> Open recipe
              </Button>
            )}
          </div>

          <div className="mt-5 space-y-4 border-t border-zinc-100 pt-4 dark:border-zinc-800">
            <MealPicker value={meals} onChange={setMeals} />
            <DayPicker days={days} value={target} onChange={setTarget} />
            {cookable && <CookPicker members={members} value={cook} onChange={setCook} />}
            <div>
              <Label htmlFor="dish-note-edit">Note</Label>
              <Input id="dish-note-edit" maxLength={200} placeholder="e.g. double portion" value={note} onChange={(e) => setNote(e.target.value)} />
            </div>
          </div>
        </div>

        <div className="flex gap-2 border-t border-zinc-100 px-5 py-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] sm:px-6 dark:border-zinc-800">
          <Button type="button" variant="danger" onClick={remove}>
            <Trash2 className="size-4" /> Remove
          </Button>
          <Button type="submit" variant={changed ? "primary" : "secondary"} className="flex-1" disabled={editableTitle && !title.trim()}>
            {changed ? "Save changes" : "Done"}
          </Button>
        </div>
      </form>
    </Sheet>
  );
}

/** Everything missing for the week's dishes, ready to add to the shopping list. */
function ShopWeekSheet({ shop, fromDay, onClose }: { shop: WeekShopping; fromDay: string; onClose: () => void }) {
  const router = useRouter();
  const shopping = useShoppingActions();
  const [off, setOff] = useState<Set<string>>(() => new Set());
  const chosen = shop.toAdd.filter((l) => !off.has(l.key));
  const onList = shop.lines.filter((l) => l.onList);
  const toggle = (key: string) =>
    setOff((s) => {
      const next = new Set(s);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });

  function add() {
    let added = 0;
    for (const l of chosen) if (shopping.add(l.name, { item: l.item, note: `For ${l.meals.join(", ")}` }) === "added") added++;
    toast.success(added ? `Added ${added} item${added === 1 ? "" : "s"} to your shopping list` : "Already on your shopping list", {
      action: { label: "View list", onClick: () => router.push("/shopping") },
    });
    onClose();
  }

  const from = fromDay === todayISO() ? "today" : dayParts(fromDay).long;

  return (
    <Sheet label="Shop for the week" onClose={onClose}>
      <SheetHeader title="Shop for the week" onClose={onClose} />
      <div className="min-h-0 flex-1 overflow-y-auto px-5 pb-4 sm:px-6">
        <p className="text-sm text-zinc-500">
          What&apos;s missing for {shop.dishes} dish{shop.dishes === 1 ? "" : "es"} from {from} on, checked against your kitchen.
        </p>

        {shop.lines.length === 0 ? (
          <div className="mt-5 rounded-2xl bg-emerald-50 p-4 text-sm text-emerald-900 dark:bg-emerald-500/10 dark:text-emerald-100">
            ✓ You have everything for the dishes with recipes. No shopping needed.
          </div>
        ) : (
          <>
            {shop.toAdd.length > 0 ? (
              <ul className="mt-4 space-y-1.5">
                {shop.toAdd.map((l) => {
                  const on = !off.has(l.key);
                  return (
                    <li key={l.key}>
                      <label className="flex cursor-pointer items-start gap-3 rounded-2xl border border-zinc-200 p-3 transition hover:border-zinc-300 dark:border-zinc-800 dark:hover:border-zinc-700">
                        <input type="checkbox" checked={on} onChange={() => toggle(l.key)} className="mt-0.5 size-5 shrink-0 accent-emerald-600" />
                        <span className="min-w-0 flex-1">
                          <span className={cn("block font-semibold", !on && "text-zinc-400 line-through")}>{l.name}</span>
                          <span className="block text-xs text-zinc-500">
                            For {l.meals.join(", ")}
                            {l.amounts.length > 0 && ` · ${l.amounts.join(", ")}`}
                          </span>
                        </span>
                      </label>
                    </li>
                  );
                })}
              </ul>
            ) : (
              <p className="mt-4 rounded-2xl bg-zinc-50 p-4 text-sm text-zinc-600 dark:bg-zinc-800/50 dark:text-zinc-300">
                Everything you need is already on your shopping list.
              </p>
            )}

            {onList.length > 0 && (
              <div className="mt-4">
                <p className="text-xs font-medium uppercase tracking-wide text-zinc-500">Already on your list</p>
                <p className="mt-1 text-sm text-zinc-500">{onList.map((l) => l.name).join(", ")}</p>
              </div>
            )}
          </>
        )}

        {(shop.noRecipe.length > 0 || shop.loading > 0) && (
          <div className="mt-4 space-y-1 text-xs text-zinc-500">
            {shop.noRecipe.length > 0 && (
              <p>
                No recipe, so add what you need yourself: {[...new Set(shop.noRecipe.map((e) => e.title))].join(", ")}.
              </p>
            )}
            {shop.loading > 0 && <p>{shop.loading} recipe{shop.loading === 1 ? " is" : "s are"} still loading. Try again in a moment for the full list.</p>}
            <p>Leftovers, eating out and dishes already cooked are skipped.</p>
          </div>
        )}
      </div>

      <div className="flex gap-2 border-t border-zinc-100 px-5 py-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] sm:px-6 dark:border-zinc-800">
        {chosen.length > 0 ? (
          <Button size="lg" className="w-full" onClick={add}>
            <ShoppingBasket className="size-4" /> Add {chosen.length} to shopping list
          </Button>
        ) : (
          <Button size="lg" variant="secondary" className="w-full" onClick={onClose}>
            Done
          </Button>
        )}
      </div>
    </Sheet>
  );
}

/** Does this recipe use that kitchen item? */
function usesItem(r: Recipe, item: Item) {
  const key = nameKey(item.name);
  return r.ingredients.some(
    (i) => i.item_id === item.id || nameKey(i.name) === key || (!!i.item_name && nameKey(i.item_name) === key) || containsWords(item.name, i.name),
  );
}

/** "Use it up" and "Defrost tonight": shown above the week. */
function HeadsUp({
  useUp,
  defrost,
  today,
  onUse,
}: {
  useUp: UseUpItem[];
  defrost: Defrost[];
  today: string;
  onUse: (item: Item, day: string) => void;
}) {
  const when = (by: string | null) => {
    if (!by) return "soon";
    if (by === today) return "today";
    if (by === addDays(today, 1)) return "tomorrow";
    return `by ${dayParts(by).weekday}`;
  };

  return (
    <Card className="space-y-3 border-amber-200/80 bg-amber-50/60 p-4 dark:border-amber-500/20 dark:bg-amber-500/5">
      {defrost.length > 0 && (
        <div className="flex items-start gap-3">
          <span className="grid size-9 shrink-0 place-items-center rounded-xl bg-sky-100 text-sky-700 dark:bg-sky-500/15 dark:text-sky-300">
            <Snowflake className="size-5" />
          </span>
          <div className="min-w-0">
            <p className="text-sm font-bold">Take out of the freezer tonight</p>
            <p className="text-sm text-zinc-600 dark:text-zinc-300">
              {defrost.map((d, i) => (
                <span key={d.item.id}>
                  {i > 0 && "; "}
                  <b>{d.item.name}</b> for tomorrow&apos;s {d.dishes.join(" and ")}
                </span>
              ))}
            </p>
          </div>
        </div>
      )}

      {useUp.length > 0 && (
        <div className="flex items-start gap-3">
          <span className="grid size-9 shrink-0 place-items-center rounded-xl bg-amber-100 text-lg dark:bg-amber-500/15">🥬</span>
          <div className="min-w-0 flex-1">
            <p className="text-sm font-bold">Use these up this week</p>
            <p className="text-xs text-zinc-500">Not in any dish yet. Tap one to plan a meal with it.</p>
            <div className="mt-2 flex flex-wrap gap-1.5">
              {useUp.map(({ item, by }) => (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => onUse(item, by && by > today ? by : today)}
                  className="inline-flex max-w-full items-center gap-1.5 rounded-full border border-amber-200 bg-white py-1 pl-2 pr-2.5 text-sm transition hover:border-amber-300 hover:shadow-sm dark:border-amber-500/20 dark:bg-zinc-900"
                >
                  <span className="shrink-0 leading-none">{emojiFor(item.name, item.category)}</span>
                  <span className="min-w-0 truncate font-semibold">{item.name}</span>
                  <span className={cn("shrink-0 text-xs", by === today ? "font-bold text-rose-600 dark:text-rose-400" : "text-amber-700 dark:text-amber-400")}>{when(by)}</span>
                </button>
              ))}
            </div>
          </div>
        </div>
      )}
    </Card>
  );
}

const PREF_CHIPS: { key: keyof RecipePrefs; label: string }[] = [
  { key: "quick", label: "⚡ 30 min or less" },
  { key: "vegetarian", label: "🥦 Vegetarian" },
  { key: "noExtras", label: "🛒 Nothing to buy" },
];
const MAX_FILL = 6; // recipe ideas per request

/** Asks the AI for ideas made from what's in the kitchen, and puts one on each empty day. */
function FillDaysSheet({ days, members, onClose }: { days: string[]; members: Member[]; onClose: () => void }) {
  const uid = useAuth().user?.id;
  const recipeActions = useRecipeActions();
  const planActions = usePlanActions();
  const online = useOnline();
  const [chosen, setChosen] = useState<string[]>(() => days.slice(0, MAX_FILL));
  const [meals, setMeals] = useState<Meal[]>(DEFAULT_MEALS);
  const [cook, setCook] = useState<string | null>(null);
  const [prefs, setPrefs] = useState<RecipePrefs>({ quick: false, vegetarian: false, noExtras: false });
  const [busy, setBusy] = useState(false);
  const prefsKey = uid ? `pantrio:recipe-prefs:${uid}` : null; // same as the Ideas tab

  useEffect(() => {
    if (!prefsKey) return;
    try {
      const raw = localStorage.getItem(prefsKey);
      if (raw) setPrefs((p) => ({ ...p, ...(JSON.parse(raw) as Partial<RecipePrefs>) }));
    } catch {}
  }, [prefsKey]);

  function togglePref(key: keyof RecipePrefs) {
    setPrefs((p) => {
      const next = { ...p, [key]: !p[key] };
      try {
        if (prefsKey) localStorage.setItem(prefsKey, JSON.stringify(next));
      } catch {}
      return next;
    });
  }

  function toggleDay(d: string) {
    setChosen((c) => (c.includes(d) ? c.filter((x) => x !== d) : c.length >= MAX_FILL ? c : [...c, d].sort()));
  }

  async function fill() {
    if (!chosen.length || busy) return;
    setBusy(true);
    try {
      const ideas = await recipeActions.generate(prefs, chosen.length);
      if (!ideas.length) throw new Error("No ideas came back. Try again.");
      const added = planActions.addMany(chosen.slice(0, ideas.length).map((day, i) => ({ day, meals, recipe: ideas[i], cookId: cook })));
      const short = chosen.length - added.length;
      toast.success(`Planned ${added.length} dish${added.length === 1 ? "" : "es"}`, {
        description: [
          added.map((e) => `${dayParts(e.day).weekday}: ${e.title}`).join(" · "),
          short > 0 ? `${short} day${short === 1 ? "" : "s"} still empty.` : null,
        ]
          .filter(Boolean)
          .join(" "),
        duration: 10_000,
        action: { label: "Undo", onClick: () => planActions.removeMany(added) },
      });
      onClose();
    } catch (err) {
      toast.error("Couldn't fill the week", { description: err instanceof Error ? err.message : undefined });
      setBusy(false);
    }
  }

  return (
    <Sheet label="Fill empty days" onClose={busy ? () => {} : onClose}>
      <SheetHeader title="Fill empty days" onClose={busy ? () => {} : onClose} />
      <div className="min-h-0 flex-1 overflow-y-auto px-5 pb-4 sm:px-6">
        <p className="text-sm text-zinc-500">
          Pantrio suggests a recipe for each day, made from the fresh food and staples in your kitchen. You can change any of them afterwards.
        </p>

        <div className="mt-4">
          <p className="mb-1.5 text-xs font-medium uppercase tracking-wide text-zinc-500">Days</p>
          <div className="flex flex-wrap gap-2">
            {days.map((d) => {
              const on = chosen.includes(d);
              const full = !on && chosen.length >= MAX_FILL;
              return (
                <button
                  key={d}
                  type="button"
                  aria-pressed={on}
                  disabled={full}
                  onClick={() => toggleDay(d)}
                  className={cn(
                    "rounded-full border px-3.5 py-1.5 text-sm font-semibold transition disabled:opacity-40",
                    on
                      ? "border-emerald-500 bg-emerald-50 text-emerald-800 dark:bg-emerald-500/10 dark:text-emerald-200"
                      : "border-zinc-200 text-zinc-600 hover:border-zinc-300 dark:border-zinc-700 dark:text-zinc-300",
                  )}
                >
                  {shortDay(d)}
                </button>
              );
            })}
          </div>
          {days.length > MAX_FILL && <p className="mt-1.5 text-xs text-zinc-500">Up to {MAX_FILL} days at a time.</p>}
        </div>

        <div className="mt-4">
          <p className="mb-1.5 text-xs font-medium uppercase tracking-wide text-zinc-500">Ideas should be</p>
          <div className="flex flex-wrap gap-2">
            {PREF_CHIPS.map((c) => (
              <button
                key={c.key}
                type="button"
                aria-pressed={prefs[c.key]}
                onClick={() => togglePref(c.key)}
                className={cn(
                  "rounded-full border px-3 py-1.5 text-sm font-medium transition",
                  prefs[c.key]
                    ? "border-orange-500 bg-orange-50 text-orange-800 dark:bg-orange-500/10 dark:text-orange-200"
                    : "border-zinc-200 text-zinc-600 hover:border-zinc-300 dark:border-zinc-700 dark:text-zinc-300",
                )}
              >
                {c.label}
              </button>
            ))}
          </div>
        </div>

        <div className="mt-4 space-y-4">
          <MealPicker value={meals} onChange={setMeals} />
          <CookPicker members={members} value={cook} onChange={setCook} />
        </div>

        <p className="mt-4 text-xs text-zinc-500">Uses one of today&apos;s recipe requests. The ideas also appear on the Ideas tab.</p>
      </div>

      <div className="border-t border-zinc-100 px-5 py-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] sm:px-6 dark:border-zinc-800">
        <Button size="lg" className="w-full" onClick={() => void fill()} disabled={!chosen.length || busy || !online}>
          {busy ? <LoaderCircle className="size-4 animate-spin" /> : <Sparkles className="size-4" />}
          {busy ? "Thinking…" : !online ? "Needs internet" : `Suggest ${chosen.length} dish${chosen.length === 1 ? "" : "es"}`}
        </Button>
      </div>
    </Sheet>
  );
}

/** Who's cooking: anyone, or one person in the household. Hidden when you're on your own. */
function CookPicker({ members, value, onChange }: { members: Member[]; value: string | null; onChange: (id: string | null) => void }) {
  const uid = useAuth().user?.id;
  if (members.length < 2) return null;
  const chip = (on: boolean) =>
    cn(
      "inline-flex items-center gap-1.5 rounded-full border py-1 pl-1 pr-3 text-sm font-semibold transition",
      on
        ? "border-emerald-500 bg-emerald-50 text-emerald-800 dark:bg-emerald-500/10 dark:text-emerald-200"
        : "border-zinc-200 text-zinc-600 hover:border-zinc-300 dark:border-zinc-700 dark:text-zinc-300",
    );
  return (
    <div>
      <p className="mb-1.5 text-xs font-medium uppercase tracking-wide text-zinc-500">Who&apos;s cooking</p>
      <div role="radiogroup" aria-label="Who's cooking" className="flex flex-wrap gap-2">
        <button type="button" role="radio" aria-checked={value === null} onClick={() => onChange(null)} className={cn(chip(value === null), "pl-3")}>
          Not decided
        </button>
        {members.map((m) => (
          <button key={m.user_id} type="button" role="radio" aria-checked={value === m.user_id} onClick={() => onChange(m.user_id)} className={chip(value === m.user_id)}>
            <Avatar id={m.user_id} name={memberName(m)} className="size-6 text-[10px]" />
            {m.user_id === uid ? "Me" : memberName(m).split(" ")[0]}
          </button>
        ))}
      </div>
    </div>
  );
}

/* ---------------------------------------------------------------- pickers */

/** Breakfast / Lunch / Dinner. Lunch & dinner unless you choose. At least one stays on. */
function MealPicker({ value, onChange }: { value: Meal[]; onChange: (m: Meal[]) => void }) {
  function toggle(m: Meal) {
    const next = value.includes(m) ? value.filter((x) => x !== m) : MEALS.filter((x) => x === m || value.includes(x));
    if (next.length) onChange(next);
  }
  const isDefault = value.join() === DEFAULT_MEALS.join();
  return (
    <div>
      <p className="mb-1.5 text-xs font-medium uppercase tracking-wide text-zinc-500">Meal</p>
      <div role="group" aria-label="Meal" className="flex flex-wrap gap-2">
        {MEALS.map((m) => {
          const on = value.includes(m);
          return (
            <button
              key={m}
              type="button"
              aria-pressed={on}
              onClick={() => toggle(m)}
              className={cn(
                "rounded-full border px-3.5 py-1.5 text-sm font-semibold transition",
                on
                  ? "border-emerald-500 bg-emerald-50 text-emerald-800 dark:bg-emerald-500/10 dark:text-emerald-200"
                  : "border-zinc-200 text-zinc-600 hover:border-zinc-300 dark:border-zinc-700 dark:text-zinc-300",
              )}
            >
              {MEAL_LABEL[m]}
            </button>
          );
        })}
      </div>
      <p className="mt-1.5 text-xs text-zinc-500">
        {isDefault ? "One dish for lunch and dinner. Change it if you like." : `For ${mealsLabel(value).toLowerCase()}.`}
      </p>
    </div>
  );
}

/** The days of the week on screen, plus any other date. */
function DayPicker({ days, value, onChange }: { days: string[]; value: string; onChange: (d: string) => void }) {
  const inWeek = days.includes(value);
  const today = todayISO();
  return (
    <div>
      <p className="mb-1.5 text-xs font-medium uppercase tracking-wide text-zinc-500">Day</p>
      <div role="group" aria-label="Day" className="grid grid-cols-7 gap-1">
        {days.map((d) => {
          const p = dayParts(d);
          const on = d === value;
          return (
            <button
              key={d}
              type="button"
              aria-pressed={on}
              aria-label={p.long}
              onClick={() => onChange(d)}
              className={cn(
                "flex flex-col items-center rounded-xl border py-1.5 text-xs transition",
                on
                  ? "border-emerald-500 bg-emerald-50 text-emerald-800 dark:bg-emerald-500/10 dark:text-emerald-200"
                  : "border-zinc-200 text-zinc-600 hover:border-zinc-300 dark:border-zinc-700 dark:text-zinc-300",
              )}
            >
              <span className={cn("font-semibold", d === today && !on && "text-emerald-700 dark:text-emerald-400")}>{p.weekday}</span>
              <span className="text-sm font-bold">{p.date}</span>
            </button>
          );
        })}
      </div>
      <label className="mt-2 flex items-center gap-2 text-xs text-zinc-500">
        {inWeek ? "Another week:" : <span className="font-semibold text-emerald-700 dark:text-emerald-400">{dayParts(value).long}</span>}
        <input
          type="date"
          value={value}
          onChange={(e) => e.target.value && onChange(e.target.value)}
          className="rounded-lg border border-zinc-200 bg-white px-2 py-1 text-xs text-zinc-700 outline-none focus:border-emerald-500 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-200"
        />
      </label>
    </div>
  );
}

/* ---------------------------------------------------------------- Today screen */

/** "On the menu today", for the Today screen: who's cooking, and what to take out of the freezer tonight. */
export function TodayMenu({ className }: { className?: string }) {
  const today = todayISO();
  const pref = useWeekStart();
  const uid = useAuth().user?.id;
  const { data, isError } = useWeekPlan(weekStartOf(today, pref));
  const { data: items } = useItems();
  const kitchen = useMemo(() => kitchenIndex(items ?? []), [items]);
  const defrost = useDefrostTomorrow(kitchen);
  const { data: hh } = useHousehold();
  if (isError && !data) return null; // database not updated yet
  const list = (data ?? []).filter((e) => e.day === today);
  const members = hh?.members ?? [];
  const cookName = (id: string | null) => {
    if (!id || members.length < 2) return null;
    if (id === uid) return "you";
    const m = members.find((x) => x.user_id === id);
    return m ? memberName(m).split(" ")[0] : null;
  };

  return (
    <Link
      href="/recipes?tab=week"
      className={cn(
        "flex w-full items-center gap-3 rounded-3xl border border-zinc-200/80 bg-white p-4 transition hover:border-zinc-300 hover:shadow-md md:p-5 dark:border-zinc-800 dark:bg-zinc-900",
        className,
      )}
    >
      <span className="grid size-11 shrink-0 place-items-center rounded-2xl bg-orange-50 text-2xl dark:bg-orange-500/10">{list[0]?.emoji ?? "🗓️"}</span>
      <span className="min-w-0 flex-1">
        <span className="block text-xs font-bold uppercase tracking-wide text-zinc-500">On the menu today</span>
        {list.length ? (
          <>
            {list.slice(0, 3).map((e) => {
              const cook = cookName(e.cook_id);
              return (
                <span key={e.id} className={cn("block truncate font-bold", e.cooked_at && "text-zinc-500")}>
                  {e.cooked_at && <Check className="mr-1 inline size-4 text-emerald-600" strokeWidth={3} />}
                  {e.title}{" "}
                  <span className="font-normal text-zinc-500">
                    · {mealsLabel(e.meals)}
                    {cook && ` · ${cook === "you" ? "you're" : `${cook}'s`} cooking`}
                  </span>
                </span>
              );
            })}
            {list.length > 3 && <span className="block text-sm text-zinc-500">+{list.length - 3} more</span>}
          </>
        ) : (
          <>
            <span className="block font-bold">Nothing planned yet</span>
            <span className="block truncate text-sm text-zinc-500">Plan the week&apos;s meals with your household</span>
          </>
        )}
        {defrost.list.length > 0 && (
          <span className="mt-1.5 flex items-start gap-1.5 text-sm font-semibold text-sky-700 dark:text-sky-300">
            <Snowflake className="mt-0.5 size-4 shrink-0" />
            <span className="min-w-0">
              Tonight, take out {defrost.list.map((d) => d.item.name).join(", ")} for tomorrow&apos;s {[...new Set(defrost.list.flatMap((d) => d.dishes))].join(" and ")}
            </span>
          </span>
        )}
      </span>
      <ChevronRight className="size-5 shrink-0 text-zinc-400" />
    </Link>
  );
}
