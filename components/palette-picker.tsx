"use client";

import { Check } from "lucide-react";
import { PALETTES, type Palette } from "@/lib/palettes";
import { setPalette, useTheme } from "@/lib/theme";
import { cn } from "@/lib/utils";

/** Colour theme cards. Each shows the theme in light (left) and dark (right), whatever mode is on now. */
export function PalettePicker({ className }: { className?: string }) {
  const { palette } = useTheme();
  return (
    <div role="radiogroup" aria-label="Colour theme" className={cn("grid grid-cols-2 gap-3 sm:grid-cols-3", className)}>
      {PALETTES.map((p, i) => {
        const active = p.id === palette;
        return (
          <button
            key={p.id}
            type="button"
            role="radio"
            aria-checked={active}
            tabIndex={active ? 0 : -1}
            onClick={() => setPalette(p.id)}
            onKeyDown={(e) => {
              const last = PALETTES.length - 1;
              let next = -1;
              if (e.key === "ArrowRight" || e.key === "ArrowDown") next = i === last ? 0 : i + 1;
              else if (e.key === "ArrowLeft" || e.key === "ArrowUp") next = i === 0 ? last : i - 1;
              else if (e.key === "Home") next = 0;
              else if (e.key === "End") next = last;
              if (next < 0) return;
              e.preventDefault();
              setPalette(PALETTES[next].id);
              e.currentTarget.parentElement?.querySelectorAll<HTMLElement>('[role="radio"]')[next]?.focus();
            }}
            className={cn(
              "overflow-hidden rounded-xl border-2 text-left transition outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/60",
              active
                ? "border-emerald-800 shadow-[2px_2px_0_0_rgba(6,37,36,0.25)] dark:border-emerald-400"
                : "border-zinc-200 hover:border-zinc-400 dark:border-zinc-800 dark:hover:border-zinc-600",
            )}
          >
            <div className="flex h-20" aria-hidden>
              <Preview swatch={p.preview.light} />
              <Preview swatch={p.preview.dark} />
            </div>
            <div className="flex items-start justify-between gap-2 p-3">
              <div className="min-w-0">
                <p className="text-sm font-bold">{p.name}</p>
                <p className="text-xs text-zinc-500">{p.description}</p>
              </div>
              <span
                className={cn(
                  "grid size-5 shrink-0 place-items-center rounded-md transition",
                  active ? "bg-emerald-800 text-white dark:bg-emerald-400 dark:text-emerald-950" : "border border-zinc-300 dark:border-zinc-700",
                )}
              >
                {active && <Check className="size-3.5" strokeWidth={3} />}
              </span>
            </div>
          </button>
        );
      })}
    </div>
  );
}

/** A tiny screen: page, card, a button, a highlighted chip and a badge. */
function Preview({ swatch: s }: { swatch: Palette["preview"]["light"] }) {
  return (
    <div className="flex flex-1 flex-col justify-center gap-1.5 p-2.5" style={{ background: s.bg }}>
      <div className="flex items-center gap-1.5 rounded-lg p-1.5" style={{ background: s.card, boxShadow: `inset 0 0 0 1px ${s.line}` }}>
        <span className="h-2 flex-1 rounded-full" style={{ background: s.soft, boxShadow: `inset 0 0 0 1px ${s.softText}33` }} />
        <span className="size-2 rounded-full" style={{ background: s.accent }} />
      </div>
      <div className="flex items-center gap-1.5">
        <span className="h-3.5 w-9 rounded-md" style={{ background: s.brand }} />
        <span className="h-1.5 flex-1 rounded-full opacity-60" style={{ background: s.text }} />
      </div>
    </div>
  );
}
