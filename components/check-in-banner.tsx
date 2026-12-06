"use client";

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { ChevronRight, ListChecks, X } from "lucide-react";
import { useAuth } from "@/lib/auth";
import { stockOf } from "@/lib/stock";
import type { Item } from "@/lib/types";
import { cn } from "@/lib/utils";

const SNOOZE_HOURS = 20;
const snoozeKey = (uid: string) => `pantrio:checkin-snooze:${uid}`;

export const checkInItems = (items: Item[]) => items.filter((i) => stockOf(i).check !== null);

/** Hide the banner for a while (after "Later", or after finishing a check). */
export function snoozeCheckIn(uid: string) {
  try {
    localStorage.setItem(snoozeKey(uid), String(Date.now() + SNOOZE_HOURS * 3_600_000));
  } catch {}
}

/** "Quick check: 4 items might be finished". Shown on the Inventory screen when there's something to ask. */
export function CheckInBanner({ items, className }: { items: Item[]; className?: string }) {
  const uid = useAuth().user?.id;
  const count = useMemo(() => checkInItems(items).length, [items]);
  const [snoozed, setSnoozed] = useState(true);

  useEffect(() => {
    if (!uid) return;
    const until = Number(localStorage.getItem(snoozeKey(uid)) ?? 0);
    setSnoozed(Date.now() < until);
  }, [uid]);

  if (!count || snoozed) return null;

  function later() {
    if (uid) snoozeCheckIn(uid);
    setSnoozed(true);
  }

  return (
    <div className={cn("flex items-center gap-2 rounded-2xl border border-sky-200 bg-sky-50 p-1.5 pl-3.5 dark:border-sky-500/20 dark:bg-sky-500/10", className)}>
      <Link href="/check-in" className="flex min-w-0 flex-1 items-center gap-3 py-1.5">
        <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-sky-600 text-white">
          <ListChecks className="size-5" />
        </span>
        <span className="min-w-0 flex-1">
          <span className="block font-medium text-sky-950 dark:text-sky-100">
            Quick check: {count} item{count === 1 ? "" : "s"} might be finished
          </span>
          <span className="block text-sm text-sky-900/70 dark:text-sky-200/70">About 10 seconds. Swipe to keep your kitchen accurate.</span>
        </span>
        <ChevronRight className="size-5 shrink-0 text-sky-700 dark:text-sky-300" />
      </Link>
      <button
        type="button"
        onClick={later}
        aria-label="Remind me later"
        title="Remind me later"
        className="grid size-9 shrink-0 place-items-center rounded-full text-sky-800/60 transition hover:bg-sky-100 hover:text-sky-900 dark:text-sky-200/60 dark:hover:bg-sky-500/10"
      >
        <X className="size-4" />
      </button>
    </div>
  );
}
