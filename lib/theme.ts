"use client";

/**
 * Light / dark mode and the colour theme (palette).
 * Mode: "system" (shown as Auto) follows the device and is the default.
 * Both are saved on this device only, and other open tabs follow along.
 * The first paint is handled by themeScript in the root layout; this keeps it in step afterwards.
 */

import { useSyncExternalStore } from "react";
import { DEFAULT_PALETTE, PAGE_BACKGROUNDS, isPaletteId, type PaletteId } from "./palettes";
import { PALETTE_KEY, THEME_KEY } from "./theme-script";

export type ThemePref = "system" | "light" | "dark";
export type Theme = "light" | "dark";
type Snapshot = { pref: ThemePref; resolved: Theme; palette: PaletteId };

const DARK_QUERY = "(prefers-color-scheme: dark)";
const SERVER: Snapshot = { pref: "system", resolved: "light", palette: DEFAULT_PALETTE };
const listeners = new Set<() => void>();
let snapshot: Snapshot = SERVER;
let unsaved: ThemePref = "system"; // used when the browser blocks storage (some private modes)
let unsavedPalette: PaletteId = DEFAULT_PALETTE;

function readPalette(): PaletteId {
  try {
    const v = localStorage.getItem(PALETTE_KEY);
    return isPaletteId(v) ? v : DEFAULT_PALETTE;
  } catch {
    return unsavedPalette;
  }
}

function readPref(): ThemePref {
  try {
    const v = localStorage.getItem(THEME_KEY);
    return v === "light" || v === "dark" ? v : "system";
  } catch {
    return unsaved;
  }
}

function compute() {
  const pref = readPref();
  const resolved: Theme = pref === "system" ? (window.matchMedia(DARK_QUERY).matches ? "dark" : "light") : pref;
  const palette = readPalette();
  if (pref !== snapshot.pref || resolved !== snapshot.resolved || palette !== snapshot.palette) snapshot = { pref, resolved, palette };
}

/** Puts the current mode and colour theme on the page: `dark` class, `data-palette`, native controls, status bar colour. */
export function applyTheme() {
  if (typeof window === "undefined") return;
  compute();
  const root = document.documentElement;
  const dark = snapshot.resolved === "dark";

  // Switch in one go. Otherwise every element with a `transition` class fades at its own speed.
  const pause = document.createElement("style");
  pause.textContent = "*,*::before,*::after{transition:none!important}";
  document.head.appendChild(pause);

  root.classList.toggle("dark", dark);
  root.style.colorScheme = snapshot.resolved;
  if (snapshot.palette === DEFAULT_PALETTE) root.removeAttribute("data-palette");
  else root.setAttribute("data-palette", snapshot.palette);
  const bar = PAGE_BACKGROUNDS[snapshot.palette][snapshot.resolved];
  document.querySelectorAll('meta[name="theme-color"]').forEach((m) => m.setAttribute("content", bar));

  void getComputedStyle(root).color; // apply the new colours before transitions come back
  requestAnimationFrame(() => pause.remove());
  listeners.forEach((l) => l());
}

export function setThemePref(pref: ThemePref) {
  unsaved = pref;
  try {
    if (pref === "system") localStorage.removeItem(THEME_KEY);
    else localStorage.setItem(THEME_KEY, pref);
  } catch {
    /* storage blocked: still switches for this visit */
  }
  applyTheme();
}

/** Colour theme (see app/palettes.css). */
export function setPalette(palette: PaletteId) {
  unsavedPalette = palette;
  try {
    if (palette === DEFAULT_PALETTE) localStorage.removeItem(PALETTE_KEY);
    else localStorage.setItem(PALETTE_KEY, palette);
  } catch {
    /* storage blocked: still switches for this visit */
  }
  applyTheme();
}

if (typeof window !== "undefined") {
  compute();
  // Auto: follow the device when it switches (e.g. at sunset)
  window.matchMedia(DARK_QUERY).addEventListener("change", () => {
    if (readPref() === "system") applyTheme();
  });
  // Changed in another tab
  window.addEventListener("storage", (e) => {
    if (e.key === THEME_KEY || e.key === PALETTE_KEY || e.key === null) applyTheme();
  });
}

function subscribe(cb: () => void) {
  listeners.add(cb);
  return () => void listeners.delete(cb);
}

/** The saved mode (pref), the mode showing now (resolved) and the colour theme (palette). */
export const useTheme = () => useSyncExternalStore(subscribe, () => snapshot, () => SERVER);
