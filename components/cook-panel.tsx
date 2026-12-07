"use client";

import { useMemo, useState } from "react";
import { ArrowLeft, Bookmark, Check, ChefHat, Minus, Plus } from "lucide-react";
import { toast } from "sonner";
import { planCooking, type CookChoice, type CookRow } from "@/lib/cooking";
import { useInventory } from "@/lib/inventory";
import { useRecipeActions, type KitchenIndex } from "@/lib/recipes";
import { useShoppingActions } from "@/lib/shopping";
import type { Item, Recipe } from "@/lib/types";
import { cn, emojiFor, formatQty, titleCase } from "@/lib/utils";
import { LevelControl } from "./level-control";
import { Button } from "./ui";

type Choice = { choice: CookChoice; left: number; level: number };

const CHOICES: { id: CookChoice; label: string }[] = [
  { id: "used", label: "Used up" },
  { id: "some", label: "Some left" },
  { id: "none", label: "Didn't use" },
];

/**
 * "I cooked this": confirm what's left of each kitchen item the recipe used, then update the
 * kitchen in one go. Used-up items go on the shopping list automatically. Works offline; has Undo.
 */
export function CookPanel({
  recipe,
  kitchen,
  onBack,
  onDone,
  onCooked,
  onUndo,
}: {
  recipe: Recipe;
  kitchen: KitchenIndex;
  onBack: () => void;
  onDone: () => void;
  /** Also runs when confirmed, e.g. to tick the dish off the weekly menu. */
  onCooked?: () => void;
  /** Runs when the toast's Undo is tapped. */
  onUndo?: () => void;
}) {
  const inv = useInventory();
  const shopping = useShoppingActions();
  const recipes = useRecipeActions();
  const plan = useMemo(() => planCooking(recipe, kitchen), [recipe, kitchen]);
  const [choices, setChoices] = useState<Record<string, Choice>>(() =>
    Object.fromEntries(plan.rows.map((r) => [r.item.id, { choice: r.choice, left: r.left, level: r.level }])),
  );
  const [save, setSave] = useState(!recipe.saved);

  const set = (id: string, patch: Partial<Choice>) => setChoices((c) => ({ ...c, [id]: { ...c[id], ...patch } }));

  function confirm() {
    const before: Item[] = [];
    const usedUp: string[] = [];
    let some = 0;

    for (const row of plan.rows) {
      const c = choices[row.item.id];
      if (!c || c.choice === "none") continue;
      before.push(row.item);
      if (c.choice === "used") {
        inv.markFinished(row.item);
        usedUp.push(row.item.id);
      } else if (row.staple) {
        inv.confirmHave(row.item, c.level);
        some++;
      } else {
        inv.setRemaining(row.item, c.left);
        some++;
      }
    }

    const savedNow = save && !recipe.saved;
    recipes.cooked(recipe, savedNow);
    onCooked?.();

    const parts = [usedUp.length && `${usedUp.length} used up`, some && `${some} with some left`].filter(Boolean);
    toast.success("Enjoy your meal! 🍽️", {
      id: "pp-cooked",
      duration: 8000,
      description: [
        parts.length ? `Kitchen updated: ${parts.join(", ")}.` : "Marked as cooked.",
        usedUp.length ? "Used-up items go on your shopping list." : null,
        savedNow ? "Recipe saved." : null,
      ]
        .filter(Boolean)
        .join(" "),
      action: {
        label: "Undo",
        onClick: () => {
          before.forEach((item) => inv.restore(item));
          usedUp.forEach((id) => shopping.removeAutoFor(id));
          recipes.uncooked(recipe, savedNow);
          onUndo?.();
          toast("Undone", { id: "pp-cooked" });
        },
      },
    });
    onDone();
  }

  return (
    <div>
      <div className="flex items-center gap-2">
        <Button variant="ghost" size="icon" aria-label="Back to recipe" onClick={onBack}>
          <ArrowLeft className="size-5" />
        </Button>
        <div className="min-w-0 flex-1">
          <h2 className="flex items-center gap-2 text-lg font-semibold">
            <ChefHat className="size-5 text-orange-500" /> I cooked this
          </h2>
          <p className="truncate text-sm text-zinc-500">{recipe.title}</p>
        </div>
      </div>

      {plan.rows.length === 0 ? (
        <p className="mt-5 rounded-2xl bg-zinc-50 p-4 text-sm text-zinc-600 dark:bg-zinc-800/50 dark:text-zinc-300">
          None of this recipe&apos;s ingredients are in your kitchen right now, so there&apos;s nothing to update. Pantrio will just note that you cooked it.
        </p>
      ) : (
        <>
          <p className="mt-4 text-sm text-zinc-600 dark:text-zinc-400">
            What&apos;s left? We&apos;ve guessed from the recipe amounts. Change anything that&apos;s off.
          </p>
          <ul className="mt-3 space-y-2">
            {plan.rows.map((row) => (
              <CookLine key={row.item.id} row={row} value={choices[row.item.id]} onChange={(p) => set(row.item.id, p)} />
            ))}
          </ul>
        </>
      )}

      {plan.notTracked.length > 0 && (
        <p className="mt-3 text-xs text-zinc-500">
          Not in your kitchen, so nothing to update: {plan.notTracked.map((n) => titleCase(n)).join(", ")}.
        </p>
      )}

      {!recipe.saved && (
        <label className="mt-5 flex cursor-pointer items-center gap-3 rounded-2xl border border-zinc-200 p-3 dark:border-zinc-800">
          <input type="checkbox" checked={save} onChange={(e) => setSave(e.target.checked)} className="size-5 accent-emerald-600" />
          <span className="min-w-0 flex-1">
            <span className="flex items-center gap-1.5 text-sm font-medium">
              <Bookmark className="size-4" /> Save this recipe
            </span>
            <span className="block text-xs text-zinc-500">Keep it for next time. Unsaved ideas are deleted after 8 weeks.</span>
          </span>
        </label>
      )}

      <div className="mt-6 flex items-center justify-end gap-2">
        <Button variant="secondary" onClick={onBack}>
          Cancel
        </Button>
        <Button onClick={confirm}>
          <Check className="size-4" /> {plan.rows.length ? "Update kitchen" : "Mark as cooked"}
        </Button>
      </div>
    </div>
  );
}

function CookLine({ row, value, onChange }: { row: CookRow; value: Choice; onChange: (p: Partial<Choice>) => void }) {
  const qty = Number(row.item.quantity) || 0;
  const names = row.ingredients.filter((n) => n.toLowerCase() !== row.item.name.toLowerCase());

  return (
    <li className={cn("rounded-2xl border p-3 transition", value.choice === "none" ? "border-zinc-200 opacity-70 dark:border-zinc-800" : "border-zinc-200 dark:border-zinc-800")}>
      <div className="flex items-start gap-3">
        <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-zinc-100 text-xl dark:bg-zinc-800">{emojiFor(row.item.name, row.item.category)}</span>
        <div className="min-w-0 flex-1">
          <p className="truncate font-medium">
            {row.item.name}
            {names.length > 0 && <span className="font-normal text-zinc-500"> · for {names.join(", ")}</span>}
          </p>
          {row.hint && <p className="truncate text-xs text-zinc-500">{row.hint}</p>}
        </div>
      </div>

      <div className="mt-3 flex flex-wrap items-center gap-2">
        <div role="radiogroup" aria-label={`What's left of ${row.item.name}`} className="grid flex-1 grid-cols-3 rounded-xl bg-zinc-100 p-1 text-xs font-medium sm:flex-none dark:bg-zinc-800">
          {CHOICES.map((c) => (
            <button
              key={c.id}
              type="button"
              role="radio"
              aria-checked={value.choice === c.id}
              onClick={() => onChange({ choice: c.id })}
              className={cn(
                "rounded-lg px-2.5 py-1.5 transition",
                value.choice === c.id
                  ? c.id === "used"
                    ? "bg-white text-rose-700 shadow-sm dark:bg-zinc-900 dark:text-rose-300"
                    : "bg-white text-zinc-900 shadow-sm dark:bg-zinc-900 dark:text-zinc-100"
                  : "text-zinc-500 hover:text-zinc-700 dark:hover:text-zinc-300",
              )}
            >
              {c.label}
            </button>
          ))}
        </div>

        {value.choice === "some" &&
          (row.staple ? (
            <LevelControl level={value.level} name={row.item.name} onChange={(v) => onChange(v <= 0 ? { choice: "used" } : { level: v })} />
          ) : (
            qty > row.step / 2 && (
              <div className="flex items-center gap-1.5 text-sm">
                <span className="text-zinc-500">Left</span>
                <div className="flex items-center rounded-full bg-zinc-100 p-0.5 dark:bg-zinc-800">
                  <button
                    type="button"
                    aria-label="Less left"
                    disabled={value.left <= row.step}
                    onClick={() => onChange({ left: Math.max(row.step, Math.round((value.left - row.step) * 100) / 100) })}
                    className="grid size-7 place-items-center rounded-full disabled:opacity-30"
                  >
                    <Minus className="size-3.5" />
                  </button>
                  <span className="min-w-12 text-center font-semibold tabular-nums">
                    {formatQty(value.left)}
                    {row.unitLabel && <span className="text-xs font-normal text-zinc-500"> {row.unitLabel}</span>}
                  </span>
                  <button
                    type="button"
                    aria-label="More left"
                    disabled={value.left >= qty}
                    onClick={() => onChange({ left: Math.min(qty, Math.round((value.left + row.step) * 100) / 100) })}
                    className="grid size-7 place-items-center rounded-full disabled:opacity-30"
                  >
                    <Plus className="size-3.5" />
                  </button>
                </div>
              </div>
            )
          ))}
      </div>
    </li>
  );
}
