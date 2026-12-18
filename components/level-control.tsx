"use client";

import { LEVELS, levelLabel } from "@/lib/stock";
import { cn } from "@/lib/utils";

/** Three-bar meter for staples: Full ▮▮▮ · Half ▮▮▯ · Low ▮▯▯ · Out ▯▯▯ */
export function LevelMeter({ level, className }: { level: number; className?: string }) {
  const bars = level >= 1 ? 3 : level >= 0.5 ? 2 : level > 0 ? 1 : 0;
  const tone = bars >= 2 ? "bg-emerald-500" : bars === 1 ? "bg-amber-500" : "bg-zinc-300 dark:bg-zinc-600";
  return (
    <span aria-hidden className={cn("flex items-end gap-0.5", className)}>
      {[1, 2, 3].map((b) => (
        <span
          key={b}
          className={cn("w-1.5 rounded-sm", b <= bars ? tone : "bg-zinc-200 dark:bg-zinc-700")}
          style={{ height: `${6 + b * 3}px` }}
        />
      ))}
    </span>
  );
}

/**
 * Compact level picker for item cards: shows the meter and label, opens the device's own
 * picker on tap (a transparent <select> on top, so it's accessible and works everywhere).
 */
export function LevelControl({
  level,
  estimated,
  name,
  onChange,
}: {
  level: number;
  estimated?: boolean;
  name: string;
  onChange: (v: number) => void;
}) {
  return (
    <label className="relative flex h-10 shrink-0 cursor-pointer items-center gap-2 rounded-lg border border-zinc-200 bg-zinc-50 px-3 text-sm font-bold transition hover:border-zinc-300 hover:bg-zinc-100 dark:border-zinc-700 dark:bg-zinc-800 dark:hover:bg-zinc-700">
      <LevelMeter level={level} />
      <span className={cn("w-11 text-left", estimated && "text-zinc-500")}>
        {estimated && "~"}
        {levelLabel(level)}
      </span>
      <select
        aria-label={`How much ${name} is left`}
        value={String(level)}
        onChange={(e) => onChange(Number(e.target.value))}
        className="absolute inset-0 cursor-pointer opacity-0"
      >
        {LEVELS.map((l) => (
          <option key={l.value} value={String(l.value)}>
            {l.label}
          </option>
        ))}
      </select>
    </label>
  );
}

/** Four big buttons, for the item sheet and the quick check. */
export function LevelButtons({
  value,
  suggested,
  onChange,
  className,
}: {
  value: number | null;
  suggested?: number | null;
  onChange: (v: number) => void;
  className?: string;
}) {
  return (
    <div className={cn("grid grid-cols-4 gap-2", className)}>
      {[...LEVELS].reverse().map((l) => {
        const active = value === l.value;
        const hinted = !active && suggested === l.value;
        return (
          <button
            key={l.value}
            type="button"
            onClick={() => onChange(l.value)}
            className={cn(
              "flex flex-col items-center gap-1.5 rounded-xl border-2 py-2.5 text-xs font-bold transition active:translate-y-px",
              active
                ? l.value === 0
                  ? "border-rose-500 bg-rose-50 text-rose-700 dark:bg-rose-500/10 dark:text-rose-300"
                  : "border-emerald-700 bg-emerald-50 text-emerald-800 dark:border-emerald-400 dark:bg-emerald-500/10 dark:text-emerald-300"
                : hinted
                  ? "border-dashed border-emerald-400 text-zinc-700 dark:text-zinc-200"
                  : "border-zinc-200 text-zinc-600 hover:border-zinc-300 dark:border-zinc-800 dark:text-zinc-400",
            )}
          >
            <LevelMeter level={l.value} />
            {l.label}
          </button>
        );
      })}
    </div>
  );
}
