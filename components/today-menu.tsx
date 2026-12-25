"use client";

/**
 * "On the menu today" card for the Today screen. Kept apart from ./meal-plan (the whole week planner,
 * ~68 KB with its sheets, cook panel and calendar), so the home page doesn't download all of that.
 */

import Link from "next/link";
import { useMemo } from "react";
import { Check, ChevronRight, Snowflake } from "lucide-react";
import { useAuth } from "@/lib/auth";
import { memberName, useHousehold } from "@/lib/household";
import { useItems } from "@/lib/inventory";
import { mealsLabel, useDefrostTomorrow, useWeekPlan, useWeekStart, weekStartOf } from "@/lib/meal-plan";
import { kitchenIndex } from "@/lib/recipes";
import { cn, todayISO } from "@/lib/utils";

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
        "ledger-sheet group flex w-full items-start gap-3 p-4 text-left transition hover:-translate-y-0.5 hover:border-zinc-300 dark:hover:border-zinc-700",
        className,
      )}
    >
      <span className="grid size-11 shrink-0 place-items-center rounded-lg bg-orange-50 text-2xl dark:bg-orange-500/10">{list[0]?.emoji ?? "🗓️"}</span>
      <span className="min-w-0 flex-1">
        <span className="folio block text-zinc-500">On the menu today</span>
        {list.length ? (
          <span className="mt-1 block">
            {list.slice(0, 3).map((e) => {
              const cook = cookName(e.cook_id);
              return (
                <span key={e.id} className={cn("block truncate text-sm font-bold", e.cooked_at && "text-zinc-500")}>
                  {e.cooked_at && <Check className="mr-1 inline size-4 text-emerald-600 dark:text-emerald-400" strokeWidth={3} />}
                  {e.title}{" "}
                  <span className="font-normal text-zinc-500">
                    · {mealsLabel(e.meals)}
                    {cook && ` · ${cook === "you" ? "you're" : `${cook}'s`} cooking`}
                  </span>
                </span>
              );
            })}
            {list.length > 3 && <span className="block text-sm text-zinc-500">+{list.length - 3} more</span>}
          </span>
        ) : (
          <span className="mt-1 block">
            <span className="block font-display text-lg font-semibold leading-tight">Nothing planned yet</span>
            <span className="block truncate text-sm text-zinc-500">Plan the week&apos;s meals with your household</span>
          </span>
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
      <ChevronRight className="mt-0.5 size-5 shrink-0 text-zinc-500 transition group-hover:translate-x-0.5" />
    </Link>
  );
}
