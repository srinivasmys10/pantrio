import { Boxes, Package, Refrigerator, Snowflake, type LucideIcon } from "lucide-react";
import type { StorageLocation } from "@/lib/types";

export const LOCATION_UI: Record<StorageLocation, { icon: LucideIcon; tint: string }> = {
  fridge: { icon: Refrigerator, tint: "bg-sky-50 text-sky-600 dark:bg-sky-500/10 dark:text-sky-400" },
  freezer: { icon: Snowflake, tint: "bg-indigo-50 text-indigo-600 dark:bg-indigo-500/10 dark:text-indigo-400" },
  pantry: { icon: Package, tint: "bg-amber-50 text-amber-700 dark:bg-amber-500/10 dark:text-amber-400" },
  other: { icon: Boxes, tint: "bg-zinc-100 text-zinc-600 dark:bg-zinc-800 dark:text-zinc-300" },
};
