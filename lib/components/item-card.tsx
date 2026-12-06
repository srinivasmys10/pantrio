"use client";

import type { ReactNode } from "react";
import { motion } from "framer-motion";
import { Minus, Plus } from "lucide-react";
import { useInventory } from "@/lib/inventory";
import { stockOf } from "@/lib/stock";
import { LOCATION_LABEL, type Item } from "@/lib/types";
import { cn, emojiFor, expiryLabel, formatMoney, formatQty } from "@/lib/utils";
import { useItemDialog } from "./item-dialog";
import { LevelControl } from "./level-control";
import { Badge } from "./ui";

export function ItemCard({ item, showLocation = false }: { item: Item; showLocation?: boolean }) {
  const inv = useInventory();
  const { openItem } = useItemDialog();
  const qty = Number(item.quantity);
  const stock = stockOf(item);
  const { status } = stock;
  const expiry = expiryLabel(item.expiry_date);
  const isStaple = stock.tracking === "staple";
  const meta =
    [isStaple ? null : item.unit, showLocation ? LOCATION_LABEL[item.location] : null, item.last_price != null ? formatMoney(item.last_price) : null]
      .filter(Boolean)
      .join(" · ") || item.category;

  const step = (delta: number) => inv.adjust(item.id, Math.max(-qty, delta));

  return (
    <motion.div
      layout="position"
      initial={{ opacity: 0, y: 6 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.18 }}
      className={cn(
        "flex items-center gap-3 rounded-2xl border border-zinc-200/80 bg-white p-2.5 pr-3 shadow-[0_1px_2px_rgba(0,0,0,0.04)] transition",
        "hover:border-zinc-300 hover:shadow-md dark:border-zinc-800 dark:bg-zinc-900 dark:hover:border-zinc-700",
        status === "out" && "opacity-60",
        status === "probably" && "opacity-75",
      )}
    >
      <button
        type="button"
        onClick={() => openItem(item)}
        className="flex min-w-0 flex-1 items-center gap-3 rounded-xl text-left outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/60"
      >
        <span className="grid size-12 shrink-0 place-items-center rounded-xl bg-zinc-100 text-2xl dark:bg-zinc-800">
          {emojiFor(item.name, item.category)}
        </span>
        <span className="min-w-0">
          <span className="line-clamp-2 font-medium leading-tight" title={item.name}>
            {item.name}
          </span>
          <span className="mt-1 flex flex-wrap items-center gap-1.5 text-xs text-zinc-500">
            <span className="truncate">{meta}</span>
            {status === "out" && <Badge tone="red">Out</Badge>}
            {status === "probably" && (
              <Badge tone="amber" title={stock.reason ?? undefined}>
                Probably finished
              </Badge>
            )}
            {status === "low" && !isStaple && <Badge tone="amber">Low</Badge>}
            {expiry && status !== "out" && <Badge tone={expiry.tone}>{expiry.text}</Badge>}
          </span>
        </span>
      </button>

      {isStaple ? (
        <LevelControl level={stock.level ?? 0} estimated={stock.estimated} name={item.name} onChange={(v) => inv.setLevel(item, v)} />
      ) : (
        <div className="flex shrink-0 items-center rounded-full bg-zinc-100 p-1 dark:bg-zinc-800">
          <StepButton label={`Use one ${item.name}`} disabled={qty <= 0} onClick={() => step(-1)}>
            <Minus className="size-4" />
          </StepButton>
          <span className="w-8 text-center text-sm font-semibold tabular-nums">{formatQty(qty)}</span>
          <StepButton label={`Add one ${item.name}`} onClick={() => step(1)}>
            <Plus className="size-4" />
          </StepButton>
        </div>
      )}
    </motion.div>
  );
}

function StepButton({ label, disabled, onClick, children }: { label: string; disabled?: boolean; onClick: () => void; children: ReactNode }) {
  return (
    <button
      type="button"
      aria-label={label}
      disabled={disabled}
      onClick={onClick}
      className="grid size-8 place-items-center rounded-full text-zinc-600 transition hover:bg-white hover:text-zinc-900 active:scale-90 disabled:opacity-30 dark:text-zinc-300 dark:hover:bg-zinc-700 dark:hover:text-white"
    >
      {children}
    </button>
  );
}
