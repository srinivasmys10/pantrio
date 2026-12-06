import { cn } from "@/lib/utils";

export function Logo({ className, compact = false }: { className?: string; compact?: boolean }) {
  return (
    <div className={cn("flex items-center gap-2.5", className)}>
      <span className="grid size-9 place-items-center rounded-xl bg-linear-to-br from-emerald-400 to-emerald-600 text-lg shadow-lg shadow-emerald-500/30">
        🧺
      </span>
      {!compact && <span className="text-lg font-semibold tracking-tight">PantryPal</span>}
    </div>
  );
}
