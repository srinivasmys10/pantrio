import { Archive } from "lucide-react";
import { cn } from "@/lib/utils";

export function Logo({ className, compact = false, textClassName }: { className?: string; compact?: boolean; textClassName?: string }) {
  return (
    <div className={cn("flex items-center gap-2.5", className)}>
      <span className="grid size-9 place-items-center rounded-[10px] border border-amber-600/30 bg-amber-400 text-emerald-950 shadow-[2px_2px_0_0_rgba(6,37,36,0.28)]">
        <Archive className="size-5" strokeWidth={2.2} />
      </span>
      {!compact && <span className={cn("font-display text-xl font-extrabold tracking-[-0.04em]", textClassName)}>Pantrio</span>}
    </div>
  );
}
