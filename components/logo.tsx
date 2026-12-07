import { Archive } from "lucide-react";
import { cn } from "@/lib/utils";

export function Logo({ className, compact = false, textClassName }: { className?: string; compact?: boolean; textClassName?: string }) {
  return (
    <div className={cn("flex items-center gap-2.5", className)}>
      <span className="grid size-9 place-items-center rounded-xl bg-emerald-600 text-white shadow-lg shadow-emerald-600/25">
        <Archive className="size-5" strokeWidth={2.2} />
      </span>
      {!compact && <span className={cn("font-display text-xl font-bold", textClassName)}>Pantrio</span>}
    </div>
  );
}
