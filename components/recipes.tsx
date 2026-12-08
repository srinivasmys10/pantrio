"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { AnimatePresence, m as motion } from "framer-motion";
import { Bookmark, BookmarkCheck, Camera, Check, ChefHat, ChevronRight, Clock, ListPlus, Mic, Pencil, Plus, Trash2, Users, X } from "lucide-react";
import { toast } from "sonner";
import { useAuth } from "@/lib/auth";
import { RECIPE_TTL_DAYS, TAG_LABEL, freshSignal, pickIngredients } from "@/lib/recipes-core";
import { isOwn, summarize, useRecipeActions, type IngredientRow, type KitchenIndex } from "@/lib/recipes";
import { isOnList, useShoppingActions, useShoppingList } from "@/lib/shopping";
import { ago, daysBetween, localDate, trackingOf } from "@/lib/stock";
import { LOCATION_LABEL, type Item, type Recipe } from "@/lib/types";
import { cn, titleCase, todayISO } from "@/lib/utils";
import { CookPanel } from "./cook-panel";
import { EditRecipeSheet } from "./recipe-form";
import { FADE, SHEET_IN, SHEET_OUT, useSheetBehaviour } from "./sheet";
import { Badge, Button } from "./ui";

/* ---------------------------------------------------------------- helpers */

const listName = (r: IngredientRow) => r.state.item?.name ?? titleCase(r.ing.name);

/** "Kept for 5 more weeks" for unsaved ideas. */
export function keptFor(recipe: Recipe) {
  const created = localDate(recipe.created_at) ?? todayISO();
  const left = RECIPE_TTL_DAYS - daysBetween(created, todayISO());
  if (left <= 1) return "Deleted tomorrow unless saved or on your menu";
  if (left < 14) return `Deleted in ${left} days unless saved or on your menu`;
  return `Kept for ${Math.floor(left / 7)} more weeks (longer if it's on your menu)`;
}

/** Adds ingredients to the shopping list, noting which recipe they're for. */
function useAddToList() {
  const shopping = useShoppingActions();
  const router = useRouter();
  return (recipe: Recipe, rows: IngredientRow[]) => {
    let added = 0;
    let already = 0;
    for (const r of rows) {
      const res = shopping.add(listName(r), { item: r.state.item ?? null, note: `For ${recipe.title}` });
      if (res === "added") added++;
      else if (res === "exists") already++;
    }
    if (added) {
      toast.success(`Added ${added} item${added === 1 ? "" : "s"} to your shopping list`, {
        description: already ? `${already} ${already === 1 ? "was" : "were"} already on it.` : undefined,
        action: { label: "View", onClick: () => router.push("/shopping") },
      });
    } else if (already) {
      toast("Already on your shopping list");
    }
    return added;
  };
}

/** 🎙️ for dictated recipes, 📷 for ones read from a photo. */
function OwnIcon({ recipe, className }: { recipe: Pick<Recipe, "source">; className?: string }) {
  return recipe.source === "photo" ? <Camera className={className} /> : <Mic className={className} />;
}

function useSaveToggle() {
  const actions = useRecipeActions();
  return async (recipe: Recipe) => {
    try {
      const saved = await actions.toggleSave(recipe);
      toast.success(saved ? "Recipe saved" : "Removed from saved", {
        description: saved ? "Saved recipes are kept until you delete them." : `It will be deleted ${RECIPE_TTL_DAYS / 7} weeks after it was suggested, unless it's on your weekly menu.`,
      });
    } catch (err) {
      toast.error("Couldn't update the recipe", { description: err instanceof Error ? err.message : undefined });
    }
  };
}

/* ---------------------------------------------------------------- card */

export function RecipeCard({ recipe, kitchen, onOpen }: { recipe: Recipe; kitchen: KitchenIndex; onOpen: () => void }) {
  const s = summarize(recipe, kitchen);
  const toggleSave = useSaveToggle();
  const fresh = s.have.filter((r) => r.state.item && trackingOf(r.state.item) === "perishable").map((r) => r.state.item!.name);
  const total = s.have.length + s.toBuy.length;

  return (
    <motion.div
      initial={{ opacity: 0, y: 6 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.16 }}
      className="group relative flex flex-col rounded-3xl border border-zinc-200/80 bg-white p-4 transition hover:border-zinc-300 hover:shadow-lg dark:border-zinc-800 dark:bg-zinc-900 dark:hover:border-zinc-700"
    >
      {isOwn(recipe) ? (
        <span
          title="Your recipe: kept until you delete it"
          className="absolute right-3 top-3 z-10 grid size-9 place-items-center rounded-full bg-orange-50 text-orange-600 dark:bg-orange-500/10 dark:text-orange-300"
        >
          <OwnIcon recipe={recipe} className="size-4" />
          <span className="sr-only">Your recipe</span>
        </span>
      ) : (
      <button
        type="button"
        onClick={(e) => {
          e.stopPropagation();
          void toggleSave(recipe);
        }}
        aria-label={recipe.saved ? "Unsave recipe" : "Save recipe"}
        title={recipe.saved ? "Saved" : "Save to keep it"}
        className={cn(
          "absolute right-3 top-3 z-10 grid size-9 place-items-center rounded-full transition active:scale-90",
          recipe.saved
            ? "bg-emerald-50 text-emerald-600 dark:bg-emerald-500/10 dark:text-emerald-400"
            : "text-zinc-400 hover:bg-zinc-100 hover:text-zinc-700 dark:hover:bg-zinc-800 dark:hover:text-zinc-200",
        )}
      >
        {recipe.saved ? <BookmarkCheck className="size-5" /> : <Bookmark className="size-5" />}
      </button>
      )}

      <button type="button" onClick={onOpen} className="flex flex-1 flex-col text-left outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/60 rounded-2xl">
        <div className="flex items-start gap-3 pr-10">
          <span className="grid size-14 shrink-0 place-items-center rounded-2xl bg-orange-50 text-3xl dark:bg-orange-500/10">{recipe.emoji ?? "🍳"}</span>
          <div className="min-w-0">
            <h3 className="line-clamp-2 font-semibold leading-snug">{recipe.title}</h3>
            <p className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-zinc-500">
              {recipe.minutes && (
                <span className="inline-flex items-center gap-1">
                  <Clock className="size-3.5" /> {recipe.minutes} min
                </span>
              )}
              {recipe.servings && (
                <span className="inline-flex items-center gap-1">
                  <Users className="size-3.5" /> {recipe.servings}
                </span>
              )}
              {recipe.cooked_count > 0 && (
                <span className="inline-flex items-center gap-1 font-medium text-orange-700 dark:text-orange-300">
                  <ChefHat className="size-3.5" /> Cooked {recipe.cooked_count}×
                </span>
              )}
            </p>
          </div>
        </div>

        {recipe.summary && <p className="mt-3 line-clamp-2 text-sm text-zinc-600 dark:text-zinc-400">{recipe.summary}</p>}

        {fresh.length > 0 && (
          <p className="mt-3 line-clamp-1 text-xs text-zinc-500">
            Uses your <span className="font-medium text-emerald-700 dark:text-emerald-400">{fresh.slice(0, 3).join(", ")}</span>
            {fresh.length > 3 && ` +${fresh.length - 3}`}
          </p>
        )}

        <div className="mt-auto pt-3">
          <div className="flex items-center gap-2 text-xs font-medium">
            <span className="h-1.5 flex-1 overflow-hidden rounded-full bg-zinc-100 dark:bg-zinc-800">
              <span className="block h-full rounded-full bg-emerald-500" style={{ width: `${total ? (s.have.length / total) * 100 : 100}%` }} />
            </span>
            <span className="shrink-0 tabular-nums text-zinc-600 dark:text-zinc-300">
              {s.have.length}/{total} at home
            </span>
          </div>
          {s.toBuy.length > 0 ? (
            <div className="mt-2 flex flex-wrap gap-1.5">
              {s.toBuy.slice(0, 4).map((r) => (
                <Badge key={r.ing.name} tone="amber">
                  + {titleCase(r.ing.name)}
                </Badge>
              ))}
              {s.toBuy.length > 4 && <Badge tone="amber">+{s.toBuy.length - 4} more</Badge>}
            </div>
          ) : (
            <p className="mt-2 text-xs font-medium text-emerald-700 dark:text-emerald-400">✓ Nothing to buy</p>
          )}
        </div>
      </button>
    </motion.div>
  );
}

/* ---------------------------------------------------------------- full recipe */

export function RecipeSheet({
  recipe,
  kitchen,
  onClose,
  onCooked,
  onUndoCooked,
}: {
  recipe: Recipe;
  kitchen: KitchenIndex;
  onClose: () => void;
  /** Opened from the weekly menu: also tick the dish when "I cooked this" is confirmed (and untick on Undo). */
  onCooked?: () => void;
  onUndoCooked?: () => void;
}) {
  const actions = useRecipeActions();
  const toggleSave = useSaveToggle();
  const addToList = useAddToList();
  const { data: list = [] } = useShoppingList();
  const s = summarize(recipe, kitchen);
  const onList = (r: IngredientRow) => isOnList(list, listName(r));
  const missing = s.toBuy.filter((r) => !onList(r));
  const [view, setView] = useState<"recipe" | "cook">("recipe");
  const [editing, setEditing] = useState(false);
  const sheetRef = useRef<HTMLDivElement>(null);
  const go = (v: "recipe" | "cook") => {
    setView(v);
    sheetRef.current?.scrollTo({ top: 0 });
  };

  const present = useSheetBehaviour(onClose); // Escape closes it, unless Edit is open on top

  async function remove() {
    if (!window.confirm(`Delete “${recipe.title}”?`)) return;
    try {
      await actions.remove(recipe);
      toast("Recipe deleted");
      onClose();
    } catch (err) {
      toast.error("Couldn't delete the recipe", { description: err instanceof Error ? err.message : undefined });
    }
  }

  return (
    <motion.div
      className={cn("fixed inset-0 z-50 flex items-end justify-center sm:items-center sm:p-4", !present && "pointer-events-none")}
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      transition={FADE}
    >
      <div className="absolute inset-0 bg-zinc-950/45" onClick={onClose} />
      <motion.div
        ref={sheetRef}
        role="dialog"
        aria-label={recipe.title}
        initial={{ y: 32, opacity: 0 }}
        animate={{ y: 0, opacity: 1, transition: SHEET_IN }}
        exit={{ y: 32, opacity: 0, transition: SHEET_OUT }}
        className="relative max-h-[92dvh] w-full overflow-y-auto overscroll-contain rounded-t-3xl bg-white p-5 pb-[max(1.25rem,env(safe-area-inset-bottom))] shadow-2xl sm:max-w-2xl sm:rounded-3xl sm:p-7 dark:bg-zinc-900"
      >
        <div className="mx-auto mb-4 h-1.5 w-10 rounded-full bg-zinc-200 sm:hidden dark:bg-zinc-700" />

        {view === "cook" ? (
          <CookPanel recipe={recipe} kitchen={kitchen} onBack={() => go("recipe")} onDone={onClose} onCooked={onCooked} onUndo={onUndoCooked} />
        ) : (
          <>

        <div className="flex items-start gap-4">
          <span className="grid size-16 shrink-0 place-items-center rounded-2xl bg-orange-50 text-4xl dark:bg-orange-500/10">{recipe.emoji ?? "🍳"}</span>
          <div className="min-w-0 flex-1">
            <h2 className="text-xl font-semibold leading-snug tracking-tight">{recipe.title}</h2>
            <p className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-zinc-500">
              {recipe.minutes && (
                <span className="inline-flex items-center gap-1">
                  <Clock className="size-4" /> {recipe.minutes} min
                </span>
              )}
              {recipe.servings && (
                <span className="inline-flex items-center gap-1">
                  <Users className="size-4" /> Serves {recipe.servings}
                </span>
              )}
              {recipe.cooked_count > 0 && (
                <span className="inline-flex items-center gap-1 text-orange-700 dark:text-orange-300">
                  <ChefHat className="size-4" /> Cooked {recipe.cooked_count}×
                  {recipe.last_cooked_at && ` · last ${ago(Math.max(0, Math.round((Date.now() - Date.parse(recipe.last_cooked_at)) / 86_400_000)))}`}
                </span>
              )}
            </p>
            {recipe.tags.length > 0 && (
              <div className="mt-2 flex flex-wrap gap-1.5">
                {recipe.tags.map((t) => (
                  <Badge key={t}>{TAG_LABEL[t] ?? t}</Badge>
                ))}
              </div>
            )}
          </div>
          <Button variant="ghost" size="icon" aria-label="Close" onClick={onClose}>
            <X className="size-5" />
          </Button>
        </div>

        {recipe.summary && <p className="mt-4 text-zinc-600 dark:text-zinc-400">{recipe.summary}</p>}

        <div className="mt-4 flex flex-wrap gap-2">
          <Button onClick={() => go("cook")}>
            <ChefHat className="size-4" /> I cooked this
          </Button>
          {isOwn(recipe) ? (
            <span className="inline-flex h-11 items-center gap-2 rounded-xl bg-orange-50 px-4 text-sm font-medium text-orange-800 dark:bg-orange-500/10 dark:text-orange-200">
              <OwnIcon recipe={recipe} className="size-4" /> Your recipe
            </span>
          ) : (
            <Button variant="secondary" onClick={() => void toggleSave(recipe)}>
              {recipe.saved ? <BookmarkCheck className="size-4 text-emerald-600" /> : <Bookmark className="size-4" />}
              {recipe.saved ? "Saved" : "Save recipe"}
            </Button>
          )}
          <Button variant="secondary" onClick={() => setEditing(true)}>
            <Pencil className="size-4" /> Edit
          </Button>
        </div>

        {/* Ingredients */}
        <section className="mt-6">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="font-semibold">Ingredients</h3>
            <span className="text-sm text-zinc-500">
              {s.have.length} at home{s.toBuy.length > 0 && ` · ${s.toBuy.length} to buy`}
            </span>
          </div>

          <ul className="mt-3 space-y-1">
            {s.have.map((r) => (
              <IngredientLine key={`h-${r.ing.name}`} row={r} tone="have" detail={haveDetail(r.state.item!, r.ing.name)} />
            ))}
            {[...s.toBuy, ...s.optional].map((r) => (
              <IngredientLine
                key={`n-${r.ing.name}`}
                row={r}
                tone="need"
                detail={
                  r.state.status === "used"
                    ? `Your ${r.state.item!.name} is finished`
                    : r.ing.optional
                      ? "Optional · not in your kitchen"
                      : "Not in your kitchen"
                }
                action={<ListButton onList={onList(r)} onAdd={() => addToList(recipe, [r])} />}
              />
            ))}
            {s.basics.map((r) => (
              <IngredientLine
                key={`b-${r.ing.name}`}
                row={r}
                tone="basic"
                detail="Basic: assumed you have it"
                action={<ListButton onList={onList(r)} onAdd={() => addToList(recipe, [r])} subtle />}
              />
            ))}
          </ul>

          {s.toBuy.length > 0 ? (
            <Button className="mt-4 w-full sm:w-auto" disabled={!missing.length} onClick={() => addToList(recipe, missing)}>
              {missing.length ? <ListPlus className="size-4" /> : <Check className="size-4" />}
              {missing.length
                ? `Add ${missing.length} missing item${missing.length === 1 ? "" : "s"} to shopping list`
                : "Everything missing is on your list"}
            </Button>
          ) : (
            <p className="mt-4 rounded-2xl bg-emerald-50 px-4 py-3 text-sm font-medium text-emerald-800 dark:bg-emerald-500/10 dark:text-emerald-300">
              ✓ You have everything for this. No shopping needed.
            </p>
          )}
        </section>

        {/* Method */}
        <section className="mt-7">
          <h3 className="font-semibold">Method</h3>
          {recipe.steps.length === 0 ? (
            <p className="mt-2 text-sm text-zinc-500">
              No steps yet.{" "}
              <button type="button" onClick={() => setEditing(true)} className="font-semibold text-emerald-700 dark:text-emerald-400">
                Add them
              </button>
            </p>
          ) : (
            <ol className="mt-3 space-y-3">
              {recipe.steps.map((step, i) => (
                <li key={i} className="flex gap-3">
                  <span className="grid size-7 shrink-0 place-items-center rounded-full bg-zinc-100 text-sm font-semibold tabular-nums dark:bg-zinc-800">{i + 1}</span>
                  <p className="pt-0.5 leading-relaxed">{step}</p>
                </li>
              ))}
            </ol>
          )}
        </section>

        <div className="mt-7 flex flex-wrap items-center gap-2 border-t border-zinc-100 pt-4 dark:border-zinc-800">
          <Button variant="danger" onClick={remove}>
            <Trash2 className="size-4" /> Delete
          </Button>
          <p className="flex-1 text-right text-xs text-zinc-500">
            {isOwn(recipe) ? "Your recipe: kept until you delete it." : recipe.saved ? "Saved: kept until you delete it." : keptFor(recipe)}
          </p>
          <Button onClick={() => go("cook")}>
            <ChefHat className="size-4" /> I cooked this
          </Button>
        </div>
          </>
        )}
      </motion.div>
      <AnimatePresence>{editing && <EditRecipeSheet key="edit" recipe={recipe} onClose={() => setEditing(false)} />}</AnimatePresence>
    </motion.div>
  );
}

function haveDetail(item: Item, ingName: string) {
  const sameName = item.name.toLowerCase() === ingName.toLowerCase();
  return `${sameName ? "In your" : `Your ${item.name}, in the`} ${LOCATION_LABEL[item.location].toLowerCase()}`;
}

function IngredientLine({
  row,
  tone,
  detail,
  action,
}: {
  row: IngredientRow;
  tone: "have" | "need" | "basic";
  detail: string;
  action?: ReactNode;
}) {
  return (
    <li
      className={cn(
        "flex items-center gap-3 rounded-xl px-2.5 py-2",
        tone === "need" && !row.ing.optional && "bg-amber-50 dark:bg-amber-500/10",
      )}
    >
      <span
        className={cn(
          "grid size-6 shrink-0 place-items-center rounded-full text-xs font-bold",
          tone === "have" && "bg-emerald-100 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300",
          tone === "need" && "bg-amber-200 text-amber-900 dark:bg-amber-500/25 dark:text-amber-200",
          tone === "basic" && "bg-zinc-100 text-zinc-500 dark:bg-zinc-800",
        )}
      >
        {tone === "have" ? <Check className="size-3.5" strokeWidth={3} /> : tone === "need" ? "!" : "·"}
      </span>
      <span className="min-w-0 flex-1">
        <span className="block">
          <span className="font-medium">{titleCase(row.ing.name)}</span>
          {row.ing.amount && <span className="text-zinc-500"> · {row.ing.amount}</span>}
        </span>
        <span className={cn("block truncate text-xs", tone === "need" ? "text-amber-800 dark:text-amber-300" : "text-zinc-500")}>{detail}</span>
      </span>
      {action}
    </li>
  );
}

function ListButton({ onList, onAdd, subtle }: { onList: boolean; onAdd: () => void; subtle?: boolean }) {
  if (onList)
    return (
      <span className="inline-flex shrink-0 items-center gap-1 text-xs font-medium text-emerald-700 dark:text-emerald-400">
        <Check className="size-3.5" /> On list
      </span>
    );
  return (
    <Button size="sm" variant={subtle ? "ghost" : "secondary"} onClick={onAdd} aria-label="Add to shopping list" className="shrink-0">
      <Plus className="size-4" /> {!subtle && "List"}
    </Button>
  );
}

/* ---------------------------------------------------------------- inventory teaser */

/** Small link on the Inventory screen when you've bought fresh food recently. */
export function RecipeTeaser({ items, className }: { items: Item[]; className?: string }) {
  const uid = useAuth().user?.id;
  const pick = useMemo(() => pickIngredients(items, todayISO()), [items]);
  const signal = freshSignal(pick);
  const [hiddenFor, setHiddenFor] = useState<number | null>(null);

  useEffect(() => {
    if (!uid) return;
    setHiddenFor(Number(localStorage.getItem(`pantrio:recipe-teaser:${uid}`) ?? 0));
  }, [uid]);

  if (hiddenFor === null || !pick.freshIsRecent || !pick.fresh.length || signal <= hiddenFor) return null;
  const names = pick.fresh.slice(0, 3).map((f) => f.item.name);
  const more = pick.fresh.length - names.length;

  function hide() {
    if (uid) localStorage.setItem(`pantrio:recipe-teaser:${uid}`, String(signal)); // back when new fresh food arrives
    setHiddenFor(signal);
  }

  return (
    <div className={cn("flex items-center gap-2 rounded-2xl border border-orange-200 bg-orange-50 p-1.5 pl-3.5 dark:border-orange-500/20 dark:bg-orange-500/10", className)}>
      <Link href="/recipes" className="flex min-w-0 flex-1 items-center gap-3 py-1.5">
        <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-orange-500 text-white">
          <ChefHat className="size-5" />
        </span>
        <span className="min-w-0 flex-1">
          <span className="block font-medium text-orange-950 dark:text-orange-100">What can I cook?</span>
          <span className="block truncate text-sm text-orange-900/70 dark:text-orange-200/70">
            Ideas with your {names.join(", ")}
            {more > 0 && ` +${more} more`}
          </span>
        </span>
        <ChevronRight className="size-5 shrink-0 text-orange-700 dark:text-orange-300" />
      </Link>
      <button
        type="button"
        onClick={hide}
        aria-label="Hide until I buy more fresh food"
        title="Hide until I buy more fresh food"
        className="grid size-9 shrink-0 place-items-center rounded-full text-orange-800/60 transition hover:bg-orange-100 hover:text-orange-900 dark:text-orange-200/60 dark:hover:bg-orange-500/10"
      >
        <X className="size-4" />
      </button>
    </div>
  );
}
