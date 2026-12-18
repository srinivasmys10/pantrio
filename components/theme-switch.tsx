"use client";

import { Monitor, Moon, Sun, type LucideIcon } from "lucide-react";
import { setThemePref, useTheme, type ThemePref } from "@/lib/theme";
import { cn } from "@/lib/utils";

const OPTIONS: { value: ThemePref; label: string; icon: LucideIcon }[] = [
  { value: "light", label: "Light", icon: Sun },
  { value: "dark", label: "Dark", icon: Moon },
  { value: "system", label: "Auto", icon: Monitor },
];

/** Light · Dark · Auto (follows the device). `compact` shows icons only. */
export function ThemeSwitch({ compact = false, className }: { compact?: boolean; className?: string }) {
  const { pref } = useTheme();
  return (
    <div role="group" aria-label="Appearance" className={cn("inline-flex rounded-xl border border-zinc-200 bg-zinc-100/80 p-1 dark:border-zinc-800 dark:bg-zinc-950", className)}>
      {OPTIONS.map(({ value, label, icon: Icon }) => {
        const active = pref === value;
        return (
          <button
            key={value}
            type="button"
            aria-pressed={active}
            aria-label={compact ? `${label} mode` : undefined}
            title={compact ? (value === "system" ? "Auto: match this device" : `${label} mode`) : undefined}
            onClick={() => setThemePref(value)}
            className={cn(
              "flex min-h-10 flex-1 items-center justify-center gap-1.5 rounded-lg px-3 py-1.5 text-sm font-bold transition",
              active
                ? "bg-emerald-950 text-white shadow-[0_1px_0_0_rgba(6,37,36,0.3)] dark:bg-emerald-300 dark:text-emerald-950"
                : "text-zinc-600 hover:bg-white hover:text-zinc-900 dark:text-zinc-400 dark:hover:bg-zinc-800 dark:hover:text-zinc-100",
            )}
          >
            <Icon className="size-4" aria-hidden />
            {!compact && label}
          </button>
        );
      })}
    </div>
  );
}

/** One tap between light and dark, for tight spaces. */
export function ThemeToggle({ className }: { className?: string }) {
  const { resolved } = useTheme();
  const next = resolved === "dark" ? "light" : "dark";
  return (
    <button
      type="button"
      onClick={() => setThemePref(next)}
      aria-label={`Switch to ${next} mode`}
      title={`Switch to ${next} mode`}
      className={cn(
        "grid size-11 place-items-center rounded-xl border border-zinc-200 bg-white text-zinc-600 transition hover:border-zinc-300 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-300",
        className,
      )}
    >
      {resolved === "dark" ? <Sun className="size-5" aria-hidden /> : <Moon className="size-5" aria-hidden />}
    </button>
  );
}
