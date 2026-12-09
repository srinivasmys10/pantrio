"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { AnimatePresence } from "framer-motion";
import dynamic from "next/dynamic";
import { preloadWhenIdle } from "@/lib/idle";

export type CaptureMode = "receipt" | "barcode" | "voice" | "type";

const MODE_IDS: CaptureMode[] = ["receipt", "barcode", "voice", "type"];

const CaptureContext = createContext<{ openCapture: (mode?: CaptureMode) => void }>({ openCapture: () => {} });
export const useCapture = () => useContext(CaptureContext);

const MODE_KEY = "pantrio:capture-mode";

// The sheet itself (camera, barcode, voice, typing) is its own chunk, fetched when the browser is idle.
const loadOverlay = () => import("./capture-overlay");
const CaptureOverlay = dynamic(() => loadOverlay().then((mod) => mod.CaptureOverlay), { ssr: false });

/** The + button: one place to add anything, camera first, like your phone's camera app. */
export function CaptureProvider({ children }: { children: ReactNode }) {
  const [mode, setMode] = useState<CaptureMode | null>(null);
  useEffect(() => preloadWhenIdle(loadOverlay), []);
  const openCapture = useCallback((m?: CaptureMode) => {
    let start: CaptureMode = "receipt";
    try {
      const saved = localStorage.getItem(MODE_KEY) as CaptureMode | null;
      if (saved && MODE_IDS.includes(saved)) start = saved;
    } catch {}
    setMode(m ?? start);
  }, []);
  const value = useMemo(() => ({ openCapture }), [openCapture]);

  const change = (m: CaptureMode) => {
    setMode(m);
    try {
      localStorage.setItem(MODE_KEY, m);
    } catch {}
  };

  return (
    <CaptureContext.Provider value={value}>
      {children}
      <AnimatePresence>{mode && <CaptureOverlay key="capture" mode={mode} onMode={change} onClose={() => setMode(null)} />}</AnimatePresence>
    </CaptureContext.Provider>
  );
}
