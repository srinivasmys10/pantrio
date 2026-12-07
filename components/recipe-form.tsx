"use client";

import { useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { ArrowLeft, LoaderCircle, Plus, Trash2, X } from "lucide-react";
import { toast } from "sonner";
import { PLAN_KEY, syncRecipeDishes } from "@/lib/meal-plan";
import { useOnline } from "@/lib/offline";
import { RECIPE_TAGS, TAG_LABEL } from "@/lib/recipes-core";
import { isOwn, useRecipeActions } from "@/lib/recipes";
import type { DictatedDraft, Recipe, RecipeIngredient } from "@/lib/types";
import { cn } from "@/lib/utils";
import { Sheet, SheetHeader } from "./sheet";
import { Input, Label, Button, fieldClass } from "./ui";

/** The editable parts of a saved recipe. */
export const toDraft = (r: Recipe): DictatedDraft => ({
  title: r.title,
  emoji: r.emoji,
  summary: r.summary,
  minutes: r.minutes,
  servings: r.servings,
  tags: r.tags ?? [],
  ingredients: r.ingredients ?? [],
  steps: r.steps ?? [],
});

/** Edit a recipe: suggested ideas, saved ones and your own. Changes are shared with the household. */
export function EditRecipeSheet({ recipe, onClose }: { recipe: Recipe; onClose: () => void }) {
  const actions = useRecipeActions();
  const qc = useQueryClient();
  const online = useOnline();
  const [draft, setDraft] = useState<DictatedDraft>(() => toDraft(recipe));
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const dirtyRef = useRef(false);
  const markDirty = () => {
    if (dirtyRef.current) return;
    dirtyRef.current = true;
    setDirty(true);
  };
  const keptAlready = recipe.saved || isOwn(recipe);

  function close() {
    if (saving) return;
    if (dirtyRef.current && !window.confirm("Discard your changes?")) return;
    onClose();
  }

  async function save(d: DictatedDraft) {
    setSaving(true);
    try {
      const updated = await actions.update(recipe, d);
      // Dishes on the weekly menu show the new name too (every week, for everyone).
      if (updated.title !== recipe.title || updated.emoji !== recipe.emoji) {
        await syncRecipeDishes(updated.id, updated.title, updated.emoji);
        void qc.invalidateQueries({ queryKey: PLAN_KEY });
      }
      void qc.invalidateQueries({ queryKey: ["plan-recipes"] });
      toast.success("Recipe updated", {
        description: keptAlready ? "Everyone in your household sees the changes." : "It's saved now, so your changes are kept.",
      });
      onClose();
    } catch (err) {
      toast.error("Couldn't save the changes", { description: err instanceof Error ? err.message : undefined });
      setSaving(false);
    }
  }

  return (
    <Sheet label={`Edit ${recipe.title}`} onClose={close} className="sm:max-w-2xl">
      <RecipeForm
        draft={draft}
        heading="Edit recipe"
        intro={
          keptAlready
            ? "Changes are saved for everyone in your household."
            : "Editing an idea saves it, so it isn't deleted after 8 weeks. Changes are shared with your household."
        }
        saving={saving}
        saveLabel="Save changes"
        blockedLabel={!online ? "Needs internet" : !dirty ? "No changes yet" : null}
        onChange={setDraft}
        onDirty={markDirty}
        onClose={close}
        onSave={(d) => void save(d)}
      />
    </Sheet>
  );
}

type Row = RecipeIngredient & { key: string };
let rowId = 0;
const withKeys = (list: RecipeIngredient[]): Row[] => list.map((i) => ({ ...i, key: `i${rowId++}` }));
const blankRow = (): Row => ({ key: `i${rowId++}`, name: "", amount: null, item_id: null, item_name: null, basic: false, optional: false });

/**
 * Every part of a recipe, editable: name, icon, description, time, servings, tags, ingredients, steps.
 * Used to check a dictated recipe before saving, and to edit a saved one.
 */
export function RecipeForm({
  draft,
  heading,
  intro,
  unclear = [],
  saving,
  saveLabel,
  blockedLabel,
  back,
  onChange,
  onDirty,
  onClose,
  onSave,
}: {
  draft: DictatedDraft;
  heading: string;
  intro: string;
  unclear?: string[];
  saving: boolean;
  saveLabel: string;
  /** When set, saving isn't possible right now and the button says why ("Needs internet"). */
  blockedLabel?: string | null;
  /** The button on the left; Cancel (closes) if not given. */
  back?: { label: string; onClick: () => void };
  onChange: (d: DictatedDraft) => void;
  /** Called on every change, e.g. to ask before closing with unsaved changes. */
  onDirty?: () => void;
  onClose: () => void;
  onSave: (d: DictatedDraft) => void;
}) {
  const [rows, setRowsState] = useState<Row[]>(() => withKeys(draft.ingredients));
  const [steps, setStepsState] = useState<string[]>(() => (draft.steps.length ? draft.steps : [""]));
  const setRows: typeof setRowsState = (v) => {
    onDirty?.();
    setRowsState(v);
  };
  const setSteps: typeof setStepsState = (v) => {
    onDirty?.();
    setStepsState(v);
  };
  const set = (patch: Partial<DictatedDraft>) => {
    onDirty?.();
    onChange({ ...draft, ...patch });
  };

  const setRow = (key: string, patch: Partial<RecipeIngredient>) =>
    setRows((rs) =>
      rs.map((r) =>
        r.key !== key
          ? r
          : {
              ...r,
              ...patch,
              // A renamed ingredient may no longer be the kitchen item it was linked to
              ...(patch.name !== undefined && patch.name.trim().toLowerCase() !== r.name.trim().toLowerCase() ? { item_id: null, item_name: null } : {}),
            },
      ),
    );

  const ingredients = rows.filter((r) => r.name.trim());
  const cleanSteps = steps.map((s) => s.trim()).filter(Boolean);
  const minutesOk = draft.minutes == null || (draft.minutes >= 1 && draft.minutes <= 600);
  const servingsOk = draft.servings == null || (draft.servings >= 1 && draft.servings <= 20);
  const valid = !!draft.title.trim() && ingredients.length > 0 && minutesOk && servingsOk;

  function submit() {
    if (!valid || saving || blockedLabel) return;
    onSave({
      ...draft,
      title: draft.title.trim().replace(/\s+/g, " "),
      summary: draft.summary?.trim() || null,
      ingredients: ingredients.map(({ key: _key, ...i }) => ({ ...i, name: i.name.trim(), amount: i.amount?.trim() || null })),
      steps: cleanSteps,
    });
  }

  const num = (v: string) => (v.trim() === "" ? null : Math.round(Number(v)));

  return (
    <>
      <SheetHeader title={heading} onClose={onClose} />
      <div className="min-h-0 flex-1 overflow-y-auto px-5 pb-4 sm:px-6">
        <p className="text-sm text-zinc-500">{intro}</p>

        {unclear.length > 0 && (
          <div className="mt-3 rounded-2xl bg-amber-50 p-3 text-sm text-amber-900 dark:bg-amber-500/10 dark:text-amber-200">
            <p className="font-semibold">Couldn&apos;t make out</p>
            <p className="mt-0.5">{unclear.map((u) => `“${u}”`).join(", ")}. Add anything that&apos;s missing below.</p>
          </div>
        )}

        {/* Name */}
        <div className="mt-4 flex items-end gap-2">
          <div className="w-16 shrink-0">
            <Label htmlFor="r-emoji">Icon</Label>
            <Input id="r-emoji" value={draft.emoji ?? ""} maxLength={8} onChange={(e) => set({ emoji: e.target.value || null })} className="text-center text-2xl" />
          </div>
          <div className="min-w-0 flex-1">
            <Label htmlFor="r-title">Name</Label>
            <Input id="r-title" value={draft.title} maxLength={120} onChange={(e) => set({ title: e.target.value })} className="font-semibold" />
          </div>
        </div>

        <div className="mt-3">
          <Label htmlFor="r-summary">Description (optional)</Label>
          <textarea
            id="r-summary"
            rows={2}
            maxLength={300}
            value={draft.summary ?? ""}
            onChange={(e) => set({ summary: e.target.value })}
            className={cn(fieldClass, "h-auto resize-y py-2")}
          />
        </div>

        <div className="mt-3 grid grid-cols-2 gap-3">
          <div>
            <Label htmlFor="r-minutes">Minutes</Label>
            <Input
              id="r-minutes"
              type="number"
              inputMode="numeric"
              min={1}
              max={600}
              value={draft.minutes ?? ""}
              onChange={(e) => set({ minutes: num(e.target.value) })}
              aria-invalid={!minutesOk}
              className={cn(!minutesOk && "border-rose-400")}
            />
          </div>
          <div>
            <Label htmlFor="r-servings">Serves</Label>
            <Input
              id="r-servings"
              type="number"
              inputMode="numeric"
              min={1}
              max={20}
              value={draft.servings ?? ""}
              onChange={(e) => set({ servings: num(e.target.value) })}
              aria-invalid={!servingsOk}
              className={cn(!servingsOk && "border-rose-400")}
            />
          </div>
        </div>

        <div className="mt-3">
          <p className="mb-1.5 text-xs font-medium uppercase tracking-wide text-zinc-500">Tags</p>
          <div className="flex flex-wrap gap-1.5">
            {RECIPE_TAGS.map((t) => {
              const on = draft.tags.includes(t);
              return (
                <button
                  key={t}
                  type="button"
                  aria-pressed={on}
                  onClick={() => set({ tags: on ? draft.tags.filter((x) => x !== t) : [...draft.tags, t] })}
                  className={cn(
                    "rounded-full border px-2.5 py-1 text-xs font-semibold transition",
                    on
                      ? "border-emerald-500 bg-emerald-50 text-emerald-800 dark:bg-emerald-500/10 dark:text-emerald-200"
                      : "border-zinc-200 text-zinc-600 hover:border-zinc-300 dark:border-zinc-700 dark:text-zinc-300",
                  )}
                >
                  {TAG_LABEL[t] ?? t}
                </button>
              );
            })}
          </div>
        </div>

        {/* Ingredients */}
        <section className="mt-6">
          <h3 className="font-semibold">Ingredients</h3>
          <ul className="mt-2 space-y-2">
            {rows.map((r) => (
              <li key={r.key} className="flex items-center gap-2">
                <Input
                  aria-label="Amount"
                  placeholder="Amount"
                  value={r.amount ?? ""}
                  maxLength={40}
                  onChange={(e) => setRow(r.key, { amount: e.target.value })}
                  className="w-24 shrink-0 sm:w-28"
                />
                <Input aria-label="Ingredient" placeholder="Ingredient" value={r.name} maxLength={80} onChange={(e) => setRow(r.key, { name: e.target.value })} className="min-w-0 flex-1" />
                <button
                  type="button"
                  aria-pressed={r.optional}
                  title="Optional: nice to have, not needed"
                  onClick={() => setRow(r.key, { optional: !r.optional })}
                  className={cn(
                    "h-11 shrink-0 rounded-xl border px-2 text-xs font-semibold transition",
                    r.optional ? "border-amber-400 bg-amber-50 text-amber-800 dark:bg-amber-500/10 dark:text-amber-200" : "border-zinc-200 text-zinc-500 dark:border-zinc-700",
                  )}
                >
                  Optional
                </button>
                <Button variant="ghost" size="icon" aria-label={`Remove ${r.name || "ingredient"}`} onClick={() => setRows((rs) => rs.filter((x) => x.key !== r.key))}>
                  <X className="size-4" />
                </Button>
              </li>
            ))}
          </ul>
          <Button variant="ghost" size="sm" className="mt-2" onClick={() => setRows((rs) => [...rs, blankRow()])}>
            <Plus className="size-4" /> Add ingredient
          </Button>
        </section>

        {/* Method */}
        <section className="mt-5">
          <h3 className="font-semibold">Method</h3>
          {draft.steps.length === 0 && steps.length === 1 && !steps[0] && (
            <p className="mt-1 text-sm text-zinc-500">No steps were mentioned. Add them here, or save it with just the ingredients.</p>
          )}
          <ol className="mt-2 space-y-2">
            {steps.map((s, i) => (
              <li key={i} className="flex items-start gap-2">
                <span className="mt-2.5 grid size-6 shrink-0 place-items-center rounded-full bg-zinc-100 text-xs font-semibold tabular-nums dark:bg-zinc-800">{i + 1}</span>
                <textarea
                  aria-label={`Step ${i + 1}`}
                  rows={2}
                  maxLength={600}
                  value={s}
                  onChange={(e) => setSteps((ss) => ss.map((x, j) => (j === i ? e.target.value : x)))}
                  className={cn(fieldClass, "h-auto min-w-0 flex-1 resize-y py-2 leading-relaxed")}
                />
                <Button variant="ghost" size="icon" aria-label={`Remove step ${i + 1}`} onClick={() => setSteps((ss) => (ss.length > 1 ? ss.filter((_, j) => j !== i) : [""]))}>
                  <Trash2 className="size-4" />
                </Button>
              </li>
            ))}
          </ol>
          <Button variant="ghost" size="sm" className="mt-2" onClick={() => setSteps((ss) => [...ss, ""])}>
            <Plus className="size-4" /> Add step
          </Button>
        </section>
      </div>

      <div className="flex gap-2 border-t border-zinc-100 px-5 py-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] sm:px-6 dark:border-zinc-800">
        <Button variant="secondary" onClick={back?.onClick ?? onClose} disabled={saving}>
          {back && <ArrowLeft className="size-4" />} {back?.label ?? "Cancel"}
        </Button>
        <Button className="flex-1" onClick={submit} disabled={!valid || saving || !!blockedLabel}>
          {saving && <LoaderCircle className="size-4 animate-spin" />}
          {!draft.title.trim() ? "Add a name" : !ingredients.length ? "Add an ingredient" : (blockedLabel ?? saveLabel)}
        </Button>
      </div>
    </>
  );
}
