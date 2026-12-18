import type { ReactNode } from "react";
import type { LucideIcon } from "lucide-react";
import { Card } from "./ui";
import { cn } from "@/lib/utils";

/**
 * Building blocks for the Settings page. To add a setting, put a <SettingRow> in the right
 * <SettingsSection> in app/settings/page.tsx (or add a new section).
 */
export function SettingsSection({
  title,
  description,
  icon: Icon,
  children,
  id,
  bare = false,
}: {
  title: string;
  description?: string;
  icon?: LucideIcon;
  children: ReactNode;
  /** For links like /settings#household */
  id?: string;
  /** Children bring their own cards (e.g. Household) instead of rows in one card. */
  bare?: boolean;
}) {
  return (
    <section id={id} aria-labelledby={`settings-${slug(title)}`} className="scroll-mt-20 md:scroll-mt-8">
      <div className="mb-2 flex items-center gap-3 px-1">
        <h2 id={`settings-${slug(title)}`} className="flex shrink-0 items-center gap-2 font-display text-lg font-extrabold tracking-tight">
          {Icon && <Icon className="size-4 text-emerald-700 dark:text-emerald-300" aria-hidden />} {title}
        </h2>
        <span className="h-px flex-1 bg-zinc-200 dark:bg-zinc-800" aria-hidden />
      </div>
      {description && <p className="mb-2 px-1 text-sm text-zinc-500">{description}</p>}
      {bare ? children : <Card className="divide-y divide-zinc-200/80 p-0 dark:divide-zinc-800">{children}</Card>}
    </section>
  );
}

/**
 * One setting: label and hint on the left, the control on the right (wraps on narrow phones).
 * `stacked` puts the control underneath at full width, for wide controls like a grid of choices.
 */
export function SettingRow({
  label,
  hint,
  children,
  className,
  stacked = false,
}: {
  label: string;
  hint?: ReactNode;
  children: ReactNode;
  className?: string;
  stacked?: boolean;
}) {
  if (stacked) {
    return (
      <div className={cn("p-4 sm:p-5", className)}>
        <p className="font-bold">{label}</p>
        {hint && <div className="mt-0.5 text-sm text-zinc-500">{hint}</div>}
        <div className="mt-4">{children}</div>
      </div>
    );
  }
  return (
    <div className={cn("flex flex-wrap items-center justify-between gap-3 p-4 sm:p-5", className)}>
      <div className="min-w-0 flex-1">
        <p className="font-bold">{label}</p>
        {hint && <div className="mt-0.5 text-sm text-zinc-500">{hint}</div>}
      </div>
      <div className="shrink-0">{children}</div>
    </div>
  );
}

const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, "-");

/** A small set of choices, one picked: Light · Dark · Auto, Monday · Sunday. Reuse it for new settings. */
export function Segmented<T extends string>({
  value,
  options,
  onChange,
  label,
  className,
}: {
  value: T;
  options: { value: T; label: string; icon?: LucideIcon }[];
  onChange: (v: T) => void;
  label: string;
  className?: string;
}) {
  return (
    <div role="radiogroup" aria-label={label} className={cn("inline-flex rounded-xl border border-zinc-200 bg-zinc-100/80 p-1 dark:border-zinc-800 dark:bg-zinc-950", className)}>
      {options.map(({ value: v, label: text, icon: Icon }, i) => {
        const active = v === value;
        return (
          <button
            key={v}
            type="button"
            role="radio"
            aria-checked={active}
            tabIndex={active ? 0 : -1}
            onClick={() => onChange(v)}
            onKeyDown={(e) => {
              const last = options.length - 1;
              let next = -1;
              if (e.key === "ArrowRight" || e.key === "ArrowDown") next = i === last ? 0 : i + 1;
              else if (e.key === "ArrowLeft" || e.key === "ArrowUp") next = i === 0 ? last : i - 1;
              if (next < 0) return;
              e.preventDefault();
              onChange(options[next].value);
              e.currentTarget.parentElement?.querySelectorAll<HTMLElement>('[role="radio"]')[next]?.focus();
            }}
            className={cn(
              "flex min-h-10 flex-1 items-center justify-center gap-1.5 rounded-lg px-3 py-1.5 text-sm font-bold transition",
              active
                ? "bg-emerald-950 text-white shadow-[0_1px_0_0_rgba(6,37,36,0.3)] dark:bg-emerald-300 dark:text-emerald-950"
                : "text-zinc-600 hover:bg-white hover:text-zinc-900 dark:text-zinc-400 dark:hover:bg-zinc-800 dark:hover:text-zinc-100",
            )}
          >
            {Icon && <Icon className="size-4" aria-hidden />}
            {text}
          </button>
        );
      })}
    </div>
  );
}
