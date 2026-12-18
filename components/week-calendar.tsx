"use client";

import { useEffect, useMemo, useState } from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { dayParts, usePlannedDays, weekDays, weekLabel, weekStartOf, type WeekStart } from "@/lib/meal-plan";
import type { PlanEntry } from "@/lib/types";
import { addDays, cn } from "@/lib/utils";
import { Button, Card } from "./ui";

/* Months as "YYYY-MM". */
const monthKey = (iso: string) => iso.slice(0, 7);
const firstOf = (ym: string) => `${ym}-01`;

function addMonths(ym: string, n: number) {
  const [y, m] = ym.split("-").map(Number);
  const d = new Date(y, m - 1 + n, 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
}

function monthTitle(ym: string) {
  const [y, m] = ym.split("-").map(Number);
  return new Date(y, m - 1, 1).toLocaleDateString(undefined, { month: "long", year: "numeric" });
}

/** The month a week belongs to: the month of its middle day (a week mostly in January shows January). */
const monthOfWeek = (start: string) => monthKey(addDays(start, 3));

/** The rows shown for a month: every week from the one with the 1st to the one with the last day. */
function monthWeeks(ym: string, pref: WeekStart) {
  const last = addDays(firstOf(addMonths(ym, 1)), -1);
  const out: string[] = [];
  for (let s = weekStartOf(firstOf(ym), pref); s <= last; s = addDays(s, 7)) out.push(s);
  return out;
}

/**
 * Month calendar for picking a week on This week's menu. Each row is a week: tap anywhere on it.
 * The chosen week is highlighted, today is ringed, and a dot marks days with something planned.
 * Columns follow Settings → Meal plan → Week starts on.
 */
export function WeekCalendar({
  start,
  today,
  pref,
  entries,
  onPick,
  className,
  id,
}: {
  start: string; // first day of the chosen week
  today: string;
  pref: WeekStart;
  /** The chosen week's dishes as shown on screen (includes changes not synced yet). */
  entries: PlanEntry[];
  onPick: (weekStart: string) => void;
  className?: string;
  id?: string;
}) {
  const [month, setMonth] = useState(() => monthOfWeek(start));
  const weeks = useMemo(() => monthWeeks(month, pref), [month, pref]);
  const gridStart = weeks[0];
  const lastWeek = weeks[weeks.length - 1];
  const gridEnd = addDays(lastWeek, 6);

  // The chosen week changed somewhere else (e.g. "This week") and isn't in view: show its month.
  useEffect(() => {
    if (start < gridStart || start > lastWeek) setMonth(monthOfWeek(start));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [start]);

  const { data: planned } = usePlannedDays(gridStart, gridEnd);
  const marked = useMemo(() => {
    const end = addDays(start, 6);
    const set = new Set((planned ?? []).filter((d) => d < start || d > end));
    for (const e of entries) set.add(e.day);
    return set;
  }, [planned, entries, start]);

  return (
    <Card id={id} className={cn("p-3", className)}>
      <div className="flex items-center justify-between gap-2">
        <Button variant="ghost" size="icon" aria-label="Previous month" onClick={() => setMonth(addMonths(month, -1))}>
          <ChevronLeft className="size-5" />
        </Button>
        <p className="font-display font-bold" aria-live="polite">
          {monthTitle(month)}
        </p>
        <Button variant="ghost" size="icon" aria-label="Next month" onClick={() => setMonth(addMonths(month, 1))}>
          <ChevronRight className="size-5" />
        </Button>
      </div>

      <div className="mt-1 grid grid-cols-7 text-center text-[11px] font-bold text-zinc-500" aria-hidden>
        {weekDays(gridStart).map((d) => (
          <span key={d}>{dayParts(d).weekday}</span>
        ))}
      </div>

      <div role="radiogroup" aria-label="Pick a week" className="mt-1 space-y-0.5">
        {weeks.map((ws) => {
          const on = ws === start;
          return (
            <button
              key={ws}
              type="button"
              role="radio"
              aria-checked={on}
              aria-label={`Week of ${weekLabel(ws)}`}
              onClick={() => onPick(ws)}
              className={cn(
                "grid w-full grid-cols-7 rounded-lg py-0.5 outline-none transition focus-visible:ring-2 focus-visible:ring-emerald-500/60",
                on ? "bg-emerald-950 text-white dark:bg-emerald-300 dark:text-emerald-950" : "hover:bg-zinc-100 dark:hover:bg-zinc-800",
              )}
            >
              {weekDays(ws).map((d) => {
                const inMonth = monthKey(d) === month;
                const isToday = d === today;
                return (
                  <span key={d} className="flex flex-col items-center py-0.5">
                    <span
                      className={cn(
                        "grid size-7 place-items-center rounded-full text-sm tabular-nums",
                        !inMonth && (on ? "text-white/60" : "text-zinc-300 dark:text-zinc-600"),
                        isToday && (on ? "bg-white font-bold text-emerald-700" : "font-bold text-emerald-700 ring-2 ring-emerald-500/60 dark:text-emerald-400"),
                      )}
                    >
                      {Number(d.slice(8))}
                    </span>
                    <span className={cn("mt-0.5 size-1 rounded-full", marked.has(d) ? (on ? "bg-white" : "bg-orange-500") : "bg-transparent")} />
                  </span>
                );
              })}
            </button>
          );
        })}
      </div>

      <p className="mt-2 flex items-center justify-center gap-1.5 text-[11px] text-zinc-500">
        <span className="size-1.5 rounded-full bg-orange-500" aria-hidden /> Something planned · tap a week to open it
      </p>
    </Card>
  );
}
