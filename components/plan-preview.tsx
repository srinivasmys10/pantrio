"use client";

import { useCallback, useMemo } from "react";
import { ArrowLeft, CalendarPlus, Check, CircleHelp, CircleMinus, CircleX, Package, ShoppingBasket, ThumbsUp } from "lucide-react";
import { answerFor } from "@/lib/answer";
import { describe, type Action, type Plan } from "@/lib/commands";
import { guessPlacement } from "@/lib/food";
import { useItems } from "@/lib/inventory";
import { usePlanActions } from "@/lib/meal-plan";
import { useQuickActions } from "@/lib/quick-actions";
import { useShoppingList } from "@/lib/shopping";
import type { PlanEntry } from "@/lib/types";
import { cn } from "@/lib/utils";
import { AnswerCard } from "./answer-card";
import { Button } from "./ui";

const ICON = { finished: CircleX, used: CircleMinus, have: ThumbsUp, add_list: ShoppingBasket, add_kitchen: Package, ask: CircleHelp, plan: CalendarPlus } as const;

/** Carries out a plan as one change with one Undo. */
export function useRunPlan() {
  const qa = useQuickActions();
  const planActions = usePlanActions();
  const { data: items = [] } = useItems();
  return useCallback(
    (plan: Plan) => {
      const byId = new Map(items.map((i) => [i.id, i]));
      const doable = plan.actions.filter((a) => a.type !== "ask");
      if (!doable.length) return 0;
      let planned: PlanEntry[] = [];
      qa.batch(
        doable.length === 1 ? `${describe(doable[0], byId)} · done` : `Done: ${doable.length} changes`,
        () => {
          const menu = doable.filter((a): a is Extract<Action, { type: "plan" }> => a.type === "plan");
          if (menu.length)
            planned = planActions.addMany(
              menu.map((a) => ({ day: a.day, meals: a.meals, recipeId: a.recipeId, title: a.title, emoji: a.emoji, kind: a.kind })),
            );
          for (const a of doable) {
            const it = "itemId" in a && a.itemId ? byId.get(a.itemId) : undefined;
            if (a.type === "finished" && it) qa.raw.finished(it);
            else if (a.type === "used" && it) qa.raw.usedOne(it);
            else if (a.type === "have" && it) qa.raw.stillHave(it);
            else if (a.type === "add_list") qa.raw.addToList(it?.name ?? a.name, { item: it ?? null, quantity: a.quantity });
            else if (a.type === "add_kitchen") {
              const placed = guessPlacement(a.name);
              qa.raw.addToKitchen([
                {
                  name: it?.name ?? a.name,
                  category: it?.category ?? placed.category,
                  quantity: a.quantity,
                  unit: it?.unit ?? null,
                  location: it?.location ?? placed.location,
                  expiry_date: null,
                },
              ]);
            }
          }
        },
        { extraUndo: () => (planned.length ? () => planActions.removeMany(planned) : null) },
      );
      return doable.length;
    },
    [qa, planActions, items],
  );
}

export function PlanPreview({
  plan,
  onBack,
  onDone,
  dark = false,
}: {
  plan: Plan;
  onBack: () => void;
  onDone: () => void;
  dark?: boolean;
}) {
  const { data: items = [] } = useItems();
  const { data: list = [] } = useShoppingList();
  const run = useRunPlan();
  const byId = useMemo(() => new Map(items.map((i) => [i.id, i])), [items]);
  const doable = plan.actions.filter((a) => a.type !== "ask");
  const asks = plan.actions.filter((a): a is Extract<Action, { type: "ask" }> => a.type === "ask");

  return (
    <div className={cn("w-full", dark ? "text-white" : "")}>
      <p className={cn("text-sm", dark ? "text-white/70" : "text-zinc-500")}>“{plan.text}”</p>

      {asks.map((a, i) => {
        const ans = answerFor(items, a.query, list);
        return ans ? <AnswerCard key={i} answer={ans} dark={dark} className="mt-3" /> : null;
      })}

      {doable.length > 0 && (
        <div className={cn("mt-3 rounded-2xl p-3", dark ? "bg-white text-zinc-900" : "border border-zinc-200 bg-white dark:border-zinc-800 dark:bg-zinc-900")}>
          <p className="px-1 text-xs font-bold uppercase tracking-wide text-zinc-500">Pantrio will</p>
          <ul className="mt-1 divide-y divide-zinc-100 dark:divide-zinc-800">
            {doable.map((a, i) => {
              const Icon = ICON[a.type];
              return (
                <li key={i} className="flex items-center gap-2.5 px-1 py-2 text-sm font-semibold">
                  <Icon className="size-4 shrink-0 text-emerald-600" /> {describe(a, byId)}
                </li>
              );
            })}
          </ul>
        </div>
      )}

      {plan.notUnderstood.length > 0 && (
        <p className={cn("mt-3 text-sm", dark ? "text-white/70" : "text-zinc-500")}>
          Didn&apos;t catch: {plan.notUnderstood.map((s) => `“${s}”`).join(", ")}. Try “add eggs to the list” or “finished the milk”.
        </p>
      )}
      {plan.notice && plan.notUnderstood.length > 0 && (
        <p className={cn("mt-1 text-xs", dark ? "text-amber-200" : "text-amber-700")}>{plan.notice}</p>
      )}
      {!plan.actions.length && !plan.notUnderstood.length && <p className="mt-3 text-sm text-zinc-500">Nothing to do.</p>}

      <div className="mt-4 flex gap-2">
        <Button variant={dark ? "ghost" : "secondary"} className={dark ? "text-white hover:bg-white/10" : ""} onClick={onBack}>
          <ArrowLeft className="size-4" /> Change
        </Button>
        {doable.length > 0 && (
          <Button
            className="flex-1"
            onClick={() => {
              run(plan);
              onDone();
            }}
          >
            <Check className="size-4" /> Do it
          </Button>
        )}
      </div>
    </div>
  );
}
