"use client";

import { Check, CircleAlert, CircleCheck, CircleHelp, Plus, ShoppingBasket } from "lucide-react";
import type { Answer } from "@/lib/answer";
import { useQuickActions } from "@/lib/quick-actions";
import { cn, titleCase } from "@/lib/utils";
import { useItemDialog } from "./item-dialog";

const TONES = {
  light: {
    yes: "border-emerald-200 bg-emerald-50 text-emerald-900 dark:border-emerald-500/20 dark:bg-emerald-500/10 dark:text-emerald-100",
    maybe: "border-amber-200 bg-amber-50 text-amber-900 dark:border-amber-500/20 dark:bg-amber-500/10 dark:text-amber-100",
    no: "border-rose-200 bg-rose-50 text-rose-900 dark:border-rose-500/20 dark:bg-rose-500/10 dark:text-rose-100",
  },
  dark: {
    yes: "border-transparent bg-emerald-100 text-emerald-900",
    maybe: "border-transparent bg-amber-100 text-amber-900",
    no: "border-transparent bg-white/10 text-white",
  },
};

/** The in-store question, answered in one glance, with the obvious next step one tap away. */
export function AnswerCard({ answer, dark = false, className }: { answer: Answer; dark?: boolean; className?: string }) {
  const qa = useQuickActions();
  const { openItem } = useItemDialog();
  const Icon = answer.tone === "yes" ? CircleCheck : answer.tone === "maybe" ? CircleHelp : CircleAlert;
  const btn = cn(
    "inline-flex h-9 shrink-0 items-center gap-1.5 rounded-lg border px-3 text-sm font-bold transition active:translate-y-px",
    dark
      ? answer.tone === "no"
        ? "border-white/20 bg-white/15 text-white"
        : "border-emerald-950/20 bg-white text-emerald-950"
      : "border-zinc-300 bg-white text-zinc-900 shadow-[0_1px_0_0_rgba(6,37,36,0.12)] dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100",
  );

  return (
    <div className={cn("flex flex-wrap items-center gap-3 rounded-xl border-[1.5px] p-4", TONES[dark ? "dark" : "light"][answer.tone], className)} role="status">
      <Icon className="size-6 shrink-0 self-start" />
      <div className="min-w-0 flex-1">
        <p className="font-display font-extrabold tracking-tight">{answer.title}</p>
        <p className="mt-0.5 text-sm opacity-80">{answer.text}</p>
      </div>
      <div className="flex flex-wrap gap-2">
        {answer.tone === "maybe" && answer.item && (
          <button type="button" className={btn} onClick={() => qa.stillHave(answer.item!)}>
            <Check className="size-4" /> Still have it
          </button>
        )}
        {answer.addName &&
          (answer.onList ? (
            <span className="inline-flex h-9 items-center gap-1.5 px-1 text-sm font-bold opacity-80">
              <Check className="size-4" /> On your list
            </span>
          ) : (
            <button type="button" className={btn} onClick={() => qa.addToList(answer.addName!, { item: answer.item ?? null })}>
              <ShoppingBasket className="size-4" /> Add to list
            </button>
          ))}
        {answer.tone === "no" && !answer.item && !dark && (
          <button type="button" className={btn} onClick={() => openItem(undefined, { name: titleCase(answer.query) })}>
            <Plus className="size-4" /> I have it
          </button>
        )}
      </div>
    </div>
  );
}
