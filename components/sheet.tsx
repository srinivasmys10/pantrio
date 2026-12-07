"use client";

import { useEffect, useRef, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { motion } from "framer-motion";
import { X } from "lucide-react";
import { cn } from "@/lib/utils";
import { Button } from "./ui";

/* Open sheets, newest last. Escape closes only the top one (e.g. Edit on top of a recipe). */
const open: symbol[] = [];

/** Escape closes this sheet if it's on top, and the page behind doesn't scroll while it's open. */
export function useSheetBehaviour(onClose: () => void) {
  const close = useRef(onClose);
  close.current = onClose;

  useEffect(() => {
    const id = Symbol("sheet");
    open.push(id);
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && open[open.length - 1] === id) close.current();
    };
    const overflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    window.addEventListener("keydown", onKey);
    return () => {
      const i = open.indexOf(id);
      if (i >= 0) open.splice(i, 1);
      document.body.style.overflow = overflow;
      window.removeEventListener("keydown", onKey);
    };
  }, []);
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
  useSheetBehaviour(onClose);
  if (typeof document === "undefined") return null;

  return createPortal(
    <motion.div className="fixed inset-0 z-50 flex items-end justify-center sm:items-center sm:p-4" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>
      <div className="absolute inset-0 bg-zinc-950/40 backdrop-blur-sm" onClick={onClose} />
      <motion.div
        role="dialog"
        aria-modal="true"
        aria-label={label}
        initial={{ y: 48, opacity: 0 }}
        animate={{ y: 0, opacity: 1 }}
        exit={{ y: 48, opacity: 0 }}
        transition={{ type: "spring", damping: 30, stiffness: 340 }}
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
