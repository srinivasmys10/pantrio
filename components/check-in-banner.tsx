"use client";

import { stockOf } from "@/lib/stock";
import type { Item } from "@/lib/types";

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
