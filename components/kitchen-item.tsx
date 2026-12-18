"use client";

import { memo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from "react";
import { AnimatePresence, m as motion, useMotionValue, useTransform } from "framer-motion";
import { Check, CircleMinus, CircleX, Info, ShoppingBasket, X } from "lucide-react";
import { amountText } from "@/lib/answer";
import { buzz } from "@/lib/haptics";
import { useQuickActions } from "@/lib/quick-actions";
import { isOnList, useShoppingList } from "@/lib/shopping";
import { levelLabel, stockOf, type Stock } from "@/lib/stock";
import { LOCATION_LABEL, type Item } from "@/lib/types";
import { cn, expiryLabel } from "@/lib/utils";
import { useItemDialog } from "./item-dialog";
import { ItemPhoto } from "./item-photo";
import { LevelButtons } from "./level-control";
import { FADE, SHEET_IN, SHEET_OUT, useFocusTrap, useSheetBehaviour } from "./sheet";
import { Badge, Button } from "./ui";

const SWIPE = 84;
const HOLD_MS = 520;

/** "2 × 500 g", "~Half", "Probably finished" */
export function itemSub(item: Item, s: Stock = stockOf(item)) {
  if (s.status === "out") return "Finished";
  if (s.status === "probably") return "Probably finished";
  if (s.tracking === "staple") return `${s.estimated ? "~" : ""}${levelLabel(s.level ?? 0)}`;
  return amountText(item, s);
}

const subTone = (s: Stock) => (s.status === "ok" ? "text-zinc-500" : s.status === "low" ? "text-amber-700 dark:text-amber-400" : "text-rose-700 dark:text-rose-400");

/** Long-press (or right-click) opens quick actions; a normal tap opens the details. */
function usePress(onTap: () => void, onHold: () => void) {
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const held = useRef(false);
  const clear = () => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
  };
  return {
    start() {
      held.current = false;
      clear();
      timer.current = setTimeout(() => {
        held.current = true;
        buzz(15);
        onHold();
      }, HOLD_MS);
    },
    cancel: clear,
    end() {
      clear();
      if (!held.current) onTap();
      held.current = false;
    },
    context(e: { preventDefault: () => void }) {
      e.preventDefault();
      clear();
      if (!held.current) onHold();
      held.current = true;
    },
  };
}

/* ---------------------------------------------------------------- tile */

/**
 * Memoised, like ItemRow: a tap on one item gives a new object for that item only (unchanged items
 * keep theirs, also across refetches thanks to React Query's structural sharing), so only its tile
 * re-renders instead of the whole kitchen. Pass a stable `onQuick` (e.g. a state setter).
 */
export const ItemTile = memo(function ItemTile({ item, onQuick }: { item: Item; onQuick: (item: Item) => void }) {
  const { openItem } = useItemDialog();
  const s = stockOf(item);
  const press = usePress(() => openItem(item), () => onQuick(item));
  return (
    <button
      type="button"
      onPointerDown={press.start}
      onPointerUp={press.end}
      onPointerLeave={press.cancel}
      onPointerCancel={press.cancel}
      onContextMenu={press.context}
      onKeyDown={(e) => {
        // Native buttons only fire click for Enter/Space; this tile has no click handler.
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          openItem(item);
        }
      }}
      title={item.name}
      aria-label={`${item.name}, ${itemSub(item, s)}. Open details; press and hold for quick actions.`}
      className="group flex select-none flex-col items-center gap-1.5 rounded-xl border border-transparent p-2 text-center outline-none transition [-webkit-touch-callout:none] hover:border-zinc-200 hover:bg-white hover:shadow-[2px_2px_0_0_rgba(6,37,36,0.06)] focus-visible:ring-2 focus-visible:ring-emerald-500/60 dark:hover:border-zinc-800 dark:hover:bg-zinc-900"
    >
      <ItemPhoto item={item} size={76} stock={s} className="transition group-hover:scale-[1.03] group-active:scale-95" />
      <span className="line-clamp-2 min-h-[2.5em] text-[13px] font-bold leading-tight">{item.name}</span>{" "}
      <span className={cn("-mt-1 text-xs font-semibold", subTone(s))}>{itemSub(item, s)}</span>
    </button>
  );
});

/* ---------------------------------------------------------------- swipe row */

export const ItemRow = memo(function ItemRow({ item, onQuick, showLocation }: { item: Item; onQuick: (item: Item) => void; showLocation?: boolean }) {
  const qa = useQuickActions();
  const { openItem } = useItemDialog();
  const s = stockOf(item);
  const x = useMotionValue(0);
  const usedOpacity = useTransform(x, [0, 24, SWIPE], [0, 0.7, 1]);
  const listOpacity = useTransform(x, [-SWIPE, -24, 0], [1, 0.7, 0]);
  const dragged = useRef(false);
  const press = usePress(
    () => !dragged.current && openItem(item),
    () => !dragged.current && onQuick(item),
  );
  const expiry = expiryLabel(item.expiry_date);
  const note = [showLocation ? LOCATION_LABEL[item.location] : null, s.reason ?? item.category].filter(Boolean).join(" · ");

  function key(e: ReactKeyboardEvent) {
    if (e.key === "Enter" || e.key === " ") openItem(item);
    else if (e.key === "ArrowRight") qa.usedOne(item);
    else if (e.key === "ArrowLeft") qa.addItemToList(item);
    else return;
    e.preventDefault();
  }

  return (
    <li className="relative overflow-hidden rounded-xl bg-zinc-200 dark:bg-zinc-800">
      <motion.div style={{ opacity: usedOpacity }} aria-hidden className="absolute inset-0 flex items-center gap-2 bg-emerald-600 pl-5 text-sm font-bold text-white">
        <CircleMinus className="size-5" /> {s.tracking === "staple" ? "Used some" : "Used one"}
      </motion.div>
      <motion.div style={{ opacity: listOpacity }} aria-hidden className="absolute inset-0 flex items-center justify-end gap-2 bg-amber-500 pr-5 text-sm font-bold text-white">
        Add to list <ShoppingBasket className="size-5" />
      </motion.div>
      <motion.div
        style={{ x }}
        drag="x"
        dragDirectionLock
        dragConstraints={{ left: 0, right: 0 }}
        dragElastic={0.7}
        onDragStart={() => {
          dragged.current = true;
          press.cancel();
        }}
        onDragEnd={(_, info) => {
          if (info.offset.x > SWIPE || info.velocity.x > 700) qa.usedOne(item);
          else if (info.offset.x < -SWIPE || info.velocity.x < -700) qa.addItemToList(item);
          setTimeout(() => (dragged.current = false), 0);
        }}
        onPointerDown={press.start}
        onPointerUp={press.end}
        onPointerCancel={press.cancel}
        onContextMenu={press.context}
        onKeyDown={key}
        tabIndex={0}
        role="button"
        className="relative flex cursor-grab touch-pan-y select-none items-center gap-3 bg-white px-3 py-2.5 outline-none [-webkit-touch-callout:none] focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-emerald-500/60 active:cursor-grabbing dark:bg-zinc-900"
      >
        <ItemPhoto item={item} size={50} stock={s} />
        <div className="min-w-0 flex-1">
          <p className="truncate font-bold leading-snug">{item.name}</p>
          <p className="truncate text-xs text-zinc-500">{note}</p>
        </div>
        <div className="flex shrink-0 flex-col items-end gap-1">
          <span className={cn("text-sm font-bold", subTone(s))}>{itemSub(item, s)}</span>
          {expiry && s.status !== "out" && <Badge tone={expiry.tone}>{expiry.text}</Badge>}
        </div>
        <span className="sr-only">Swipe right to use one; swipe left to add to the shopping list.</span>
      </motion.div>
    </li>
  );
});

/* ---------------------------------------------------------------- quick-actions sheet (long-press) */

export function QuickSheet({ item, onClose }: { item: Item | null; onClose: () => void }) {
  return <AnimatePresence>{item && <QuickSheetInner key={item.id} item={item} onClose={onClose} />}</AnimatePresence>;
}

function QuickSheetInner({ item, onClose }: { item: Item; onClose: () => void }) {
  const qa = useQuickActions();
  const { openItem } = useItemDialog();
  const { data: list = [] } = useShoppingList();
  const [live] = useState(item);
  const s = stockOf(live);
  const onList = isOnList(list, live.name);
  const doThen = (fn: () => void) => {
    fn();
    onClose();
  };

  const present = useSheetBehaviour(onClose); // page behind doesn't scroll; Escape closes
  const trap = useFocusTrap<HTMLDivElement>(present);

  return (
    <motion.div
      className={cn("fixed inset-0 z-50 flex items-end justify-center sm:items-center sm:p-4", !present && "pointer-events-none")}
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      transition={FADE}
    >
      <div className="absolute inset-0 bg-zinc-950/45" onClick={onClose} aria-hidden />
      <motion.div
        ref={trap}
        role="dialog"
        aria-modal="true"
        aria-label={`Quick actions for ${live.name}`}
        tabIndex={-1}
        initial={{ y: 32, opacity: 0 }}
        animate={{ y: 0, opacity: 1, transition: SHEET_IN }}
        exit={{ y: 32, opacity: 0, transition: SHEET_OUT }}
        className="relative w-full rounded-t-2xl border-t-2 border-amber-400 bg-white p-5 pb-[max(1.25rem,env(safe-area-inset-bottom))] shadow-2xl outline-none sm:max-w-sm sm:rounded-2xl dark:bg-zinc-900"
      >
        <div className="mx-auto mb-4 h-1.5 w-10 rounded-full bg-zinc-200 sm:hidden dark:bg-zinc-700" />
        <div className="flex items-center gap-3">
          <ItemPhoto item={live} size={60} stock={s} />
          <div className="min-w-0 flex-1">
            <p className="truncate text-lg font-bold">{live.name}</p>
            <p className={cn("text-sm font-semibold", subTone(s))}>{itemSub(live, s)}</p>
          </div>
          <Button variant="ghost" size="icon" aria-label="Close" onClick={onClose}>
            <X className="size-5" />
          </Button>
        </div>
        {s.reason && <p className="mt-3 rounded-2xl bg-zinc-100 px-3 py-2 text-sm text-zinc-600 dark:bg-zinc-800 dark:text-zinc-300">{s.reason}</p>}

        {s.tracking === "staple" ? (
          <>
            <p className="mb-2 mt-4 text-xs font-bold text-zinc-500">How much is left?</p>
            <LevelButtons value={s.status === "out" ? 0 : (s.level ?? null)} onChange={(v) => doThen(() => qa.setLevel(live, v))} />
          </>
        ) : (
          <div className="mt-4 grid grid-cols-2 gap-2">
            {s.status === "probably" || s.status === "out" ? (
              <Button variant="secondary" className="col-span-2" onClick={() => doThen(() => qa.stillHave(live))}>
                <Check className="size-4" /> I still have it
              </Button>
            ) : (
              <Button variant="secondary" onClick={() => doThen(() => qa.usedOne(live))}>
                <CircleMinus className="size-4" /> Used one
              </Button>
            )}
            {s.status !== "out" && (
              <Button variant="secondary" className={s.status === "probably" ? "col-span-2" : ""} onClick={() => doThen(() => qa.finished(live))}>
                <CircleX className="size-4" /> Finished
              </Button>
            )}
          </div>
        )}
        <div className="mt-2 grid grid-cols-2 gap-2">
          <Button variant="secondary" disabled={onList} onClick={() => doThen(() => qa.addItemToList(live))}>
            {onList ? <Check className="size-4" /> : <ShoppingBasket className="size-4" />} {onList ? "On your list" : "Add to list"}
          </Button>
          <Button variant="ghost" onClick={() => doThen(() => openItem(live))}>
            <Info className="size-4" /> Details
          </Button>
        </div>
      </motion.div>
    </motion.div>
  );
}
