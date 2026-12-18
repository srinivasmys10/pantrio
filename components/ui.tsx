"use client";

import { useState, type ComponentProps } from "react";
import { cn, currencySymbol } from "@/lib/utils";

const base =
  "inline-flex items-center justify-center gap-2 rounded-xl font-bold transition active:translate-y-px " +
  "disabled:pointer-events-none disabled:opacity-50 outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/60";

const variants = {
  primary:
    "border border-emerald-950/20 bg-emerald-700 text-white shadow-[0_2px_0_0_rgba(6,37,36,0.35)] hover:bg-emerald-600 dark:border-emerald-400/20 dark:bg-emerald-600 dark:hover:bg-emerald-500",
  accent:
    "border border-amber-600/30 bg-amber-400 text-emerald-950 shadow-[0_2px_0_0_rgba(6,37,36,0.35)] hover:bg-amber-300",
  secondary:
    "border-[1.5px] border-zinc-300 bg-white text-zinc-900 shadow-[0_1px_0_0_rgba(28,34,34,0.06)] hover:border-zinc-400 hover:bg-zinc-50 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100 dark:hover:border-zinc-600 dark:hover:bg-zinc-800",
  ghost: "text-zinc-600 hover:bg-zinc-100 dark:text-zinc-400 dark:hover:bg-zinc-800",
  danger: "text-rose-700 hover:bg-rose-50 dark:text-rose-400 dark:hover:bg-rose-500/10",
};

const sizes = { sm: "h-9 px-3 text-sm", md: "h-11 px-4 text-sm", lg: "h-12 px-5 text-base", icon: "size-10" };

export function Button({
  className,
  variant = "primary",
  size = "md",
  type = "button",
  ...props
}: ComponentProps<"button"> & { variant?: keyof typeof variants; size?: keyof typeof sizes }) {
  return <button type={type} className={cn(base, variants[variant], sizes[size], className)} {...props} />;
}

export const fieldClass =
  "h-11 w-full rounded-xl border-[1.5px] border-zinc-300 bg-white px-3 text-base outline-none transition " +
  "placeholder:text-zinc-500 focus:border-emerald-700 focus:ring-2 focus:ring-emerald-700/15 sm:text-sm " +
  "dark:border-zinc-700 dark:bg-zinc-900";

export function Input({ className, ...props }: ComponentProps<"input">) {
  return <input className={cn(fieldClass, className)} {...props} />;
}

export function Select({ className, ...props }: ComponentProps<"select">) {
  return <select className={cn(fieldClass, "pr-8", className)} {...props} />;
}

export function Label({ className, ...props }: ComponentProps<"label">) {
  return (
    <label
      className={cn("mb-1.5 block text-xs font-bold text-zinc-600 dark:text-zinc-300", className)}
      {...props}
    />
  );
}

const tones = {
  zinc: "bg-zinc-100 text-zinc-600 dark:bg-zinc-800 dark:text-zinc-300",
  emerald: "bg-emerald-100 text-emerald-800 dark:bg-emerald-500/15 dark:text-emerald-300",
  amber: "bg-amber-100 text-amber-800 dark:bg-amber-500/15 dark:text-amber-300",
  red: "bg-rose-100 text-rose-700 dark:bg-rose-500/15 dark:text-rose-300",
};

export function Badge({ tone = "zinc", className, ...props }: ComponentProps<"span"> & { tone?: keyof typeof tones }) {
  return (
    <span
      className={cn("inline-flex items-center rounded-md px-2 py-0.5 text-[11px] font-bold", tones[tone], className)}
      {...props}
    />
  );
}

/** Currency field that lets you type freely ("3.") and reports a number (or null when empty). */
export function MoneyInput({
  value,
  onChange,
  id,
  label,
  size = "md",
  className,
}: {
  value: number | null;
  onChange: (v: number | null) => void;
  id?: string;
  label?: string;
  size?: "md" | "sm";
  className?: string;
}) {
  const [text, setText] = useState(value == null ? "" : value.toFixed(2));
  const sm = size === "sm";
  return (
    <div className={cn("relative", sm && "w-24", className)}>
      <span className={cn("pointer-events-none absolute top-1/2 -translate-y-1/2 text-zinc-500", sm ? "left-2 text-xs" : "left-3 text-sm")}>
        {currencySymbol()}
      </span>
      <input
        id={id}
        aria-label={label}
        inputMode="decimal"
        placeholder="0.00"
        value={text}
        onChange={(e) => {
          const t = e.target.value.replace(/[^0-9.]/g, "");
          setText(t);
          const n = parseFloat(t);
          onChange(t === "" || !Number.isFinite(n) ? null : Math.round(n * 100) / 100);
        }}
        onBlur={() => setText(value == null ? "" : value.toFixed(2))}
        className={cn(
          fieldClass,
          "tabular-nums",
          sm ? "h-8 rounded-lg pl-6 pr-2 text-right text-sm sm:text-sm" : "pl-8",
        )}
      />
    </div>
  );
}

export function Card({ className, ...props }: ComponentProps<"div">) {
  return (
    <div
      className={cn("rounded-2xl border border-zinc-200/90 bg-white p-5 dark:border-zinc-800 dark:bg-zinc-900", className)}
      {...props}
    />
  );
}

/** Button styles for links (e.g. <Link className={buttonClass("primary", "sm")}>). */
export const buttonClass = (variant: keyof typeof variants = "primary", size: keyof typeof sizes = "md") =>
  cn(base, variants[variant], sizes[size]);
