"use client";

import { useEffect, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import { AlertTriangle, Copy, LoaderCircle, Printer, RefreshCw, Workflow } from "lucide-react";
import { toast } from "sonner";
import { cardAsText, cardIsCurrent, layoutCard, readCard, type EngineerCard } from "@/lib/engineer-card";
import { ingredientState, useRecipeActions, type KitchenIndex } from "@/lib/recipes";
import type { Recipe, RecipeIngredient } from "@/lib/types";
import { cn, titleCase } from "@/lib/utils";
import { Button } from "./ui";

/**
 * "Engineer's card" section of a recipe: the whole recipe as one "Cooking for Engineers" table.
 * Ingredients run down the left; each box to their right is what you do to the rows it spans, and the
 * last column is the finished dish. Made by the AI on request, then saved with the recipe for the household.
 */
export function EngineerCardSection({ recipe, kitchen }: { recipe: Recipe; kitchen: KitchenIndex }) {
  const actions = useRecipeActions();
  const [busy, setBusy] = useState(false);
  // Kept here too, in case the database couldn't save it (older database): it still shows until the sheet closes.
  const [local, setLocal] = useState<EngineerCard | null>(null);

  const card = useMemo(
    () => (local ? readCard(local, recipe.ingredients.length) : null) ?? readCard(recipe.engineer_card, recipe.ingredients.length),
    [recipe.engineer_card, recipe.ingredients.length, local],
  );
  const current = card ? cardIsCurrent(card, recipe) : false;

  async function make() {
    setBusy(true);
    try {
      const { card: made, warning } = await actions.makeCard(recipe);
      setLocal(made);
      if (warning) toast.warning("Card made, but not saved", { description: warning });
    } catch (err) {
      toast.error("Couldn't make the card", { description: err instanceof Error ? err.message : undefined });
    } finally {
      setBusy(false);
    }
  }

  const noSteps = recipe.steps.length === 0;
  const [printing, setPrinting] = useState(false);

  async function copy() {
    if (!card) return;
    try {
      await navigator.clipboard.writeText(cardAsText(card, recipe));
      toast.success("Card copied", { description: "Paste it into a message or a note." });
    } catch {
      toast.error("Couldn't copy", { description: "Your browser didn't allow it. Try Print instead." });
    }
  }

  return (
    <section className="mt-7" aria-labelledby={`eng-${recipe.id}`}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 id={`eng-${recipe.id}`} className="font-semibold">
            Engineer&apos;s card
          </h3>
          <p className="text-xs text-zinc-500">The whole recipe on one card. Read it left to right.</p>
        </div>
        {card && current && (
          <Button size="sm" variant="ghost" onClick={make} disabled={busy} aria-label="Make the card again">
            {busy ? <LoaderCircle className="size-4 animate-spin" /> : <RefreshCw className="size-4" />} Remake
          </Button>
        )}
      </div>

      {!card ? (
        <div className="mt-3 rounded-2xl border border-dashed border-zinc-300 p-4 dark:border-zinc-700">
          <p className="text-sm text-zinc-600 dark:text-zinc-400">
            See the recipe as a table, the way <span className="italic">Cooking for Engineers</span> writes them: ingredients down the left, and
            each box to their right is what you do with the ones beside it. No more scrolling back up to check what goes in next.
          </p>
          <Button className="mt-3" variant="secondary" onClick={make} disabled={busy || noSteps}>
            {busy ? <LoaderCircle className="size-4 animate-spin" /> : <Workflow className="size-4" />}
            {busy ? "Making the card…" : noSteps ? "Add the steps first" : "Make engineer's card"}
          </Button>
        </div>
      ) : (
        <>
          {!current && (
            <div className="mt-3 flex flex-wrap items-center gap-2 rounded-2xl bg-amber-50 px-3 py-2 text-sm text-amber-900 dark:bg-amber-500/10 dark:text-amber-200">
              <AlertTriangle className="size-4 shrink-0" />
              <span className="flex-1">The recipe was edited after this card was made.</span>
              <Button size="sm" variant="secondary" onClick={make} disabled={busy || noSteps}>
                {busy ? <LoaderCircle className="size-4 animate-spin" /> : <RefreshCw className="size-4" />} Update card
              </Button>
            </div>
          )}
          <CardTable card={card} recipe={recipe} kitchen={kitchen} />
          <div className="mt-3 flex flex-wrap gap-2">
            <Button size="sm" variant="secondary" onClick={copy}>
              <Copy className="size-4" /> Copy as text
            </Button>
            <Button size="sm" variant="secondary" onClick={() => setPrinting(true)} disabled={printing}>
              <Printer className="size-4" /> Print
            </Button>
          </div>
          {printing && <PrintCard card={card} recipe={recipe} kitchen={kitchen} onDone={() => setPrinting(false)} />}
        </>
      )}
    </section>
  );
}

const amountAndName = (ing: RecipeIngredient, print = false) => (
  <>
    {ing.amount && <span className={cn("tabular-nums", print ? "text-zinc-600" : "text-zinc-500 dark:text-zinc-400")}>{ing.amount} </span>}
    <span className="font-medium">{titleCase(ing.name)}</span>
    {ing.optional && <span className={print ? "text-zinc-600" : "text-zinc-400"}> (optional)</span>}
  </>
);

/**
 * The card as a table. `print` draws it for paper: light colours only (even in dark mode), no scrolling,
 * and no "to buy" tint (what's in the kitchen changes; a printed card is kept).
 */
export function CardTable({ card, recipe, kitchen, print = false }: { card: EngineerCard; recipe: Recipe; kitchen: KitchenIndex; print?: boolean }) {
  const layout = useMemo(() => layoutCard(card, recipe.ingredients.length), [card, recipe.ingredients.length]);
  const border = print ? "border border-zinc-500" : "border border-emerald-600/35 dark:border-emerald-400/25";

  return (
    <div className={print ? "" : "mt-3"}>
      <div
        className={
          print
            ? "border-2 border-zinc-800"
            : "overflow-x-auto overscroll-x-contain rounded-2xl border-2 border-emerald-600/70 dark:border-emerald-400/50"
        }
      >
        <table className="w-full border-collapse text-sm">
          <caption className="sr-only">
            {recipe.title} as a table: ingredients in the first column, then what you do with them, left to right.
          </caption>
          <tbody>
            {card.before.map((b, i) => (
              <tr key={`before-${i}`}>
                <td colSpan={layout.columns} className={cn(border, "px-3 py-1.5 text-center font-medium", print ? "bg-zinc-100" : "bg-zinc-50 dark:bg-zinc-800/60")}>
                  {b}
                </td>
              </tr>
            ))}
            {layout.rows.map((row, r) => (
              <tr key={r}>
                {row.map((cell) => {
                  if (cell.kind === "ing") {
                    const ing = recipe.ingredients[cell.ing];
                    const state = ingredientState(ing, kitchen);
                    const toBuy = !print && (state.status === "need" || state.status === "used") && !ing.optional;
                    return (
                      <td
                        key={`i-${cell.ing}`}
                        colSpan={cell.colSpan}
                        title={toBuy ? "Not in your kitchen" : undefined}
                        className={cn(
                          border,
                          "px-3 py-1.5 align-middle leading-snug",
                          !print && "min-w-[9rem]",
                          toBuy && "bg-amber-50 dark:bg-amber-500/10",
                        )}
                      >
                        {toBuy && (
                          <>
                            <span className="mr-1.5 inline-block size-1.5 rounded-full bg-amber-500 align-middle" aria-hidden />
                            <span className="sr-only">To buy: </span>
                          </>
                        )}
                        {amountAndName(ing, print)}
                      </td>
                    );
                  }
                  return (
                    <td
                      key={`o-${cell.op}`}
                      colSpan={cell.colSpan}
                      rowSpan={cell.rowSpan}
                      className={cn(
                        border,
                        "px-2.5 py-1.5 text-center align-middle leading-snug",
                        !print && "min-w-[5.5rem]",
                        cell.last
                          ? print
                            ? "bg-zinc-100 font-bold"
                            : "bg-emerald-50 font-semibold text-emerald-900 dark:bg-emerald-500/10 dark:text-emerald-200"
                          : "font-medium",
                      )}
                    >
                      {cell.action}
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {layout.unused.length > 0 && (
        <p className={cn("mt-2 text-xs", print ? "text-zinc-700" : "text-zinc-500")}>
          Not on the card: {layout.unused.map((i) => titleCase(recipe.ingredients[i].name)).join(", ")}.{!print && " See the method below."}
        </p>
      )}
      {card.notes.length > 0 && (
        <ul className={cn("mt-2 space-y-1 text-sm", print ? "text-zinc-800" : "text-zinc-600 dark:text-zinc-400")}>
          {card.notes.map((n, i) => (
            <li key={i} className="flex gap-2">
              <span className={print ? "" : "text-emerald-600 dark:text-emerald-400"}>›</span>
              <span>{n}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/**
 * Prints just the card. It's drawn at the top level of the page (not inside the recipe sheet, which scrolls and
 * would cut it off), and globals.css hides everything else on paper while `html.printing-card` is set.
 */
function PrintCard({ card, recipe, kitchen, onDone }: { card: EngineerCard; recipe: Recipe; kitchen: KitchenIndex; onDone: () => void }) {
  useEffect(() => {
    const html = document.documentElement;
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      html.classList.remove("printing-card");
      window.removeEventListener("afterprint", finish);
      onDone();
    };
    html.classList.add("printing-card");
    window.addEventListener("afterprint", finish);
    // Wait a frame so the card is on the page before the print dialog takes its picture.
    const frame = requestAnimationFrame(() => {
      window.print();
      // Most browsers wait in print() until the dialog closes; Safari on iPhone doesn't, and sends afterprint.
      if (!("onafterprint" in window)) finish();
    });
    return () => {
      cancelAnimationFrame(frame);
      done = true;
      html.classList.remove("printing-card");
      window.removeEventListener("afterprint", finish);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  if (typeof document === "undefined") return null;
  const meta = [recipe.minutes ? `${recipe.minutes} min` : null, recipe.servings ? `Serves ${recipe.servings}` : null].filter(Boolean).join(" · ");
  return createPortal(
    <div data-print-card className="bg-white p-0 text-zinc-950">
      <h1 className="text-2xl font-bold">
        {recipe.emoji ? `${recipe.emoji} ` : ""}
        {recipe.title}
      </h1>
      {meta && <p className="mt-0.5 text-sm text-zinc-700">{meta}</p>}
      <div className="mt-4">
        <CardTable card={card} recipe={recipe} kitchen={kitchen} print />
      </div>
      <p className="mt-6 text-[10px] text-zinc-500">Engineer&apos;s card from Pantrio. Read it left to right: each box is what you do with the rows beside it.</p>
    </div>,
    document.body,
  );
}
