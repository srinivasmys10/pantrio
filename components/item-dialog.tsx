"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { AnimatePresence } from "framer-motion";
import dynamic from "next/dynamic";
import { preloadWhenIdle } from "@/lib/idle";
import type { Item, NewItem } from "@/lib/types";

export type Tab = "details" | "history";
/** Open the add/edit sheet. Pass `{ tab: "history" }` to jump straight to price history. */
type OpenItem = (item?: Item, preset?: Partial<NewItem>, opts?: { tab?: Tab }) => void;
const ItemDialogContext = createContext<{ openItem: OpenItem }>({ openItem: () => {} });
export const useItemDialog = () => useContext(ItemDialogContext);

// The form itself is its own chunk, fetched when the browser is idle.
const loadDialog = () => import("./item-dialog-overlay");
const ItemDialog = dynamic(() => loadDialog().then((mod) => mod.ItemDialog), { ssr: false });

export function ItemDialogProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<{ open: boolean; item?: Item; preset?: Partial<NewItem>; tab?: Tab }>({ open: false });
  useEffect(() => preloadWhenIdle(loadDialog), []);
  const openItem = useCallback<OpenItem>((item, preset, opts) => setState({ open: true, item, preset, tab: opts?.tab }), []);
  const value = useMemo(() => ({ openItem }), [openItem]);

  return (
    <ItemDialogContext.Provider value={value}>
      {children}
      <AnimatePresence>
        {state.open && (
          <ItemDialog
            key={state.item?.id ?? "new"}
            item={state.item}
            preset={state.preset}
            initialTab={state.tab ?? "details"}
            onClose={() => setState({ open: false })}
          />
        )}
      </AnimatePresence>
    </ItemDialogContext.Provider>
  );
}
