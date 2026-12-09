"use client";

import { useEffect, useRef, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { m as motion, useIsPresent, type Transition } from "framer-motion";
import { X } from "lucide-react";
import { lockScroll } from "@/lib/scroll-lock";
import { cn } from "@/lib/utils";
import { Button } from "./ui";

/* Quick, so the app feels snappy: in with a short spring, out in about a tenth of a second. */
export const SHEET_IN: Transition = { type: "spring", damping: 34, stiffness: 520, mass: 0.7 };
export const SHEET_OUT: Transition = { duration: 0.13, ease: "easeIn" };
export const FADE: Transition = { duration: 0.15 };

/* Open sheets, newest last. Escape closes only the top one (e.g. Edit on top of a recipe). */
const open: symbol[] = [];

/**
 * For anything that covers the page (sheets, dialogs, the + screen, the command bar):
 * the page behind doesn't scroll while it's open, and Escape closes it if it's on top.
 *
 * Returns false once it's closing. Both are let go the moment it starts closing, not when its
 * animation ends, and the caller should add `pointer-events-none` so its fading backdrop
 * doesn't swallow taps and scrolls in the meantime.
 */
export function useSheetBehaviour(onClose: () => void) {
  const present = useIsPresent(); // false while animating out (inside <AnimatePresence>)
  const close = useRef(onClose);
  close.current = onClose;

  useEffect(() => {
    if (!present) return;
    const id = Symbol("sheet");
    open.push(id);
    const unlock = lockScroll();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && open[open.length - 1] === id) close.current();
    };
    window.addEventListener("keydown", onKey);
    return () => {
      const i = open.indexOf(id);
      if (i >= 0) open.splice(i, 1);
      unlock();
      window.removeEventListener("keydown", onKey);
    };
  }, [present]);

  return present;
}

/**
 * Bottom sheet on phones, centred dialog on laptops. Put it inside <AnimatePresence>.
 * Drawn at the top of the page, so it can open on top of another sheet.
 */
export function Sheet({
  label,
  onClose,
  children,
  className,
}: {
  label: string;
  onClose: () => void;
  children: ReactNode;
  className?: string;
}) {
  const present = useSheetBehaviour(onClose);
  if (typeof document === "undefined") return null;

  return createPortal(
    <motion.div
      className={cn("fixed inset-0 z-50 flex items-end justify-center sm:items-center sm:p-4", !present && "pointer-events-none")}
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      transition={FADE}
    >
      <div className="absolute inset-0 bg-zinc-950/45" onClick={onClose} />
      <motion.div
        role="dialog"
        aria-modal="true"
        aria-label={label}
        initial={{ y: 32, opacity: 0 }}
        animate={{ y: 0, opacity: 1, transition: SHEET_IN }}
        exit={{ y: 32, opacity: 0, transition: SHEET_OUT }}
        className={cn("relative flex max-h-[92dvh] w-full flex-col overflow-hidden rounded-t-3xl bg-white shadow-2xl sm:max-w-lg sm:rounded-3xl dark:bg-zinc-900", className)}
      >
        {children}
      </motion.div>
    </motion.div>,
    document.body,
  );
}

export function SheetHeader({ title, onClose, children }: { title: ReactNode; onClose: () => void; children?: ReactNode }) {
  return (
    <div className="flex items-center justify-between gap-3 px-5 pb-2 pt-4 sm:px-6 sm:pt-5">
      <h2 className="min-w-0 truncate text-lg font-semibold">{title}</h2>
      <div className="flex shrink-0 items-center gap-1">
        {children}
        <Button variant="ghost" size="icon" aria-label="Close" onClick={onClose}>
          <X className="size-5" />
        </Button>
      </div>
    </div>
  );
}
