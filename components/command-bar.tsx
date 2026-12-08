"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { AnimatePresence } from "framer-motion";
import dynamic from "next/dynamic";
import { preloadWhenIdle } from "@/lib/idle";

const Ctx = createContext<{ openCommand: (text?: string) => void }>({ openCommand: () => {} });
export const useCommandBar = () => useContext(Ctx);

// The bar itself (search, answers, command parsing) is its own chunk, fetched when the browser is idle.
const loadBar = () => import("./command-bar-overlay");
const CommandBar = dynamic(() => loadBar().then((mod) => mod.CommandBar), { ssr: false });

/** ⌘K / Ctrl+K anywhere: ask "do I have rice?", say what you did, or jump to any screen. */
export function CommandBarProvider({ children }: { children: ReactNode }) {
  const [open, setOpen] = useState<string | null>(null);
  useEffect(() => preloadWhenIdle(loadBar), []);
  const openCommand = useCallback((text = "") => setOpen(text), []);
  const value = useMemo(() => ({ openCommand }), [openCommand]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setOpen((o) => (o === null ? "" : null));
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  return (
    <Ctx.Provider value={value}>
      {children}
      <AnimatePresence>{open !== null && <CommandBar key="cmd" initial={open} onClose={() => setOpen(null)} />}</AnimatePresence>
    </Ctx.Provider>
  );
}
