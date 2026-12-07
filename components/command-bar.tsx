"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { AnimatePresence, motion } from "framer-motion";
import {
  Barcode, CalendarDays, Camera, ChefHat, CornerDownLeft, House, ListChecks, LoaderCircle, Mic, PencilLine, Receipt, Refrigerator, Search, ShoppingBasket,
  ShoppingCart, Snowflake, Package, Users, Wallet, type LucideIcon,
} from "lucide-react";
import { answerFor } from "@/lib/answer";
import { looksLikeCommand, planCommand, type Plan } from "@/lib/commands";
import { useItems } from "@/lib/inventory";
import { useRecipes } from "@/lib/recipes";
import { useShoppingList } from "@/lib/shopping";
import type { Item } from "@/lib/types";
import { cn, matchesQuery, todayISO } from "@/lib/utils";
import { AnswerCard } from "./answer-card";
import { useCapture } from "./capture";
import { useItemDialog } from "./item-dialog";
import { ItemPhoto } from "./item-photo";
import { requestDictation } from "./dictate-recipe";
import { requestPhotoRecipe } from "./photo-recipe";
import { PlanPreview } from "./plan-preview";
import { FADE, useSheetBehaviour } from "./sheet";

const Ctx = createContext<{ openCommand: (text?: string) => void }>({ openCommand: () => {} });
export const useCommandBar = () => useContext(Ctx);

/** ⌘K / Ctrl+K anywhere: ask "do I have rice?", say what you did, or jump to any screen. */
export function CommandBarProvider({ children }: { children: ReactNode }) {
  const [open, setOpen] = useState<string | null>(null);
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

type Option = { id: string; label: string; hint?: string; icon?: LucideIcon; item?: Item; run: () => void };

function CommandBar({ initial, onClose }: { initial: string; onClose: () => void }) {
  const present = useSheetBehaviour(onClose); // page behind doesn't scroll; Escape closes
  const router = useRouter();
  const { openItem } = useItemDialog();
  const { openCapture } = useCapture();
  const { data: items = [] } = useItems();
  const { data: list = [] } = useShoppingList();
  const { recipes } = useRecipes(); // so "plan butter chicken friday" links to your saved recipe
  const [q, setQ] = useState(initial);
  const [sel, setSel] = useState(0);
  const [plan, setPlan] = useState<Plan | null>(null);
  const [busy, setBusy] = useState(false);
  const input = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!plan) input.current?.focus();
  }, [plan]);

  const go = useCallback(
    (fn: () => void) => {
      onClose();
      fn();
    },
    [onClose],
  );

  const nav = useMemo<Option[]>(
    () => [
      { id: "n-today", label: "Today", icon: House, run: () => go(() => router.push("/")) },
      { id: "n-kitchen", label: "Kitchen", icon: Refrigerator, run: () => go(() => router.push("/kitchen")) },
      { id: "n-fridge", label: "Fridge", icon: Refrigerator, run: () => go(() => router.push("/kitchen?shelf=fridge")) },
      { id: "n-freezer", label: "Freezer", icon: Snowflake, run: () => go(() => router.push("/kitchen?shelf=freezer")) },
      { id: "n-pantry", label: "Pantry", icon: Package, run: () => go(() => router.push("/kitchen?shelf=pantry")) },
      { id: "n-list", label: "Shopping list", icon: ShoppingBasket, run: () => go(() => router.push("/shopping")) },
      { id: "n-store", label: "I'm at the shop (store mode)", icon: ShoppingCart, run: () => go(() => router.push("/store")) },
      { id: "n-check", label: "Quick check", icon: ListChecks, run: () => go(() => router.push("/check-in")) },
      { id: "n-week", label: "This week's menu", icon: CalendarDays, run: () => go(() => router.push("/recipes?tab=week")) },
      { id: "n-recipes", label: "Recipe ideas", icon: ChefHat, run: () => go(() => router.push("/recipes?tab=ideas")) },
      { id: "n-dictate", label: "Dictate a recipe", icon: Mic, run: () => go(() => requestDictation(router.push)) },
      { id: "n-photo", label: "Add a recipe from a photo", icon: Camera, run: () => go(() => requestPhotoRecipe(router.push)) },
      { id: "n-spending", label: "Spending & prices", icon: Wallet, run: () => go(() => router.push("/spending")) },
      { id: "n-household", label: "Household · members and invites", icon: Users, run: () => go(() => router.push("/settings#household")) },
      { id: "n-receipt", label: "Scan a receipt", icon: Receipt, run: () => go(() => openCapture("receipt")) },
      { id: "n-barcode", label: "Scan a barcode", icon: Barcode, run: () => go(() => openCapture("barcode")) },
      { id: "n-add", label: "Add an item by hand", icon: PencilLine, run: () => go(() => openItem()) },
    ],
    [go, router, openCapture, openItem],
  );

  const text = q.trim();
  const command = text.length > 1 && looksLikeCommand(text);
  const answer = text.length > 1 ? answerFor(items, text, list) : null;
  const showAnswer = !!answer && (answer.tone !== "no" || !!answer.item || /^(do|have|is|are|any|got)\b|\?$/i.test(text));

  const options = useMemo<Option[]>(() => {
    if (!text) return nav.slice(0, 8);
    const out: Option[] = [];
    if (command) {
      out.push({
        id: "run",
        label: `Do: “${text}”`,
        hint: "Enter",
        icon: CornerDownLeft,
        run: async () => {
          setBusy(true);
          setPlan(await planCommand(text, items, { recipes, today: todayISO() }));
          setBusy(false);
        },
      });
    }
    for (const it of items.filter((i) => matchesQuery(`${i.name} ${i.category}`, text)).slice(0, 5)) {
      out.push({ id: `i-${it.id}`, label: it.name, item: it, run: () => go(() => openItem(it)) });
    }
    out.push(...nav.filter((n) => matchesQuery(n.label, text)));
    if (!command && !out.length) {
      out.push({
        id: "run",
        label: `Do: “${text}”`,
        icon: CornerDownLeft,
        run: async () => {
          setBusy(true);
          setPlan(await planCommand(text, items, { recipes, today: todayISO() }));
          setBusy(false);
        },
      });
    }
    return out;
  }, [text, command, items, recipes, nav, go, openItem]);

  useEffect(() => setSel(0), [text]);

  function onKey(e: ReactKeyboardEvent<HTMLInputElement>) {
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setSel((s) => Math.min(options.length - 1, s + 1));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setSel((s) => Math.max(0, s - 1));
    } else if (e.key === "Enter") {
      e.preventDefault();
      options[sel]?.run();
    } else if (e.key === "Escape") {
      e.preventDefault();
      onClose();
    }
  }

  return (
    <>
      <motion.div
        className={cn("fixed inset-0 z-[70] bg-zinc-950/45", !present && "pointer-events-none")}
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        exit={{ opacity: 0 }}
        transition={FADE}
        onClick={onClose}
      />
      <motion.div
        role="dialog"
        aria-label="Ask or do anything"
        initial={{ opacity: 0, y: -8 }}
        animate={{ opacity: 1, y: 0 }}
        exit={{ opacity: 0, y: -8 }}
        transition={{ duration: 0.12 }}
        className={cn(
          "fixed inset-x-3 top-[max(0.75rem,env(safe-area-inset-top))] z-[71] mx-auto max-w-xl overflow-hidden rounded-3xl bg-white shadow-2xl dark:bg-zinc-900 md:top-20",
          !present && "pointer-events-none",
        )}
      >
        {plan ? (
          <div className="p-4">
            <PlanPreview plan={plan} onBack={() => setPlan(null)} onDone={onClose} />
          </div>
        ) : (
          <>
            <label className="flex items-center gap-3 border-b border-zinc-100 px-4 dark:border-zinc-800">
              {busy ? <LoaderCircle className="size-5 animate-spin text-zinc-400" /> : <Search className="size-5 text-zinc-400" />}
              <input
                ref={input}
                value={q}
                onChange={(e) => setQ(e.target.value)}
                onKeyDown={onKey}
                placeholder="Do I have rice? · add 2 avocados · freezer"
                autoComplete="off"
                enterKeyHint="go"
                className="h-14 min-w-0 flex-1 bg-transparent text-base font-semibold outline-none placeholder:font-normal placeholder:text-zinc-400"
              />
              <kbd className="hidden rounded-md border border-zinc-200 px-1.5 text-xs text-zinc-400 sm:block dark:border-zinc-700">Esc</kbd>
            </label>

            <div className="max-h-[min(60vh,460px)] overflow-y-auto p-2">
              {showAnswer && answer && <AnswerCard answer={answer} className="m-1 mb-2" />}
              <ul role="listbox">
                {options.map((o, i) => {
                  const Icon = o.icon;
                  return (
                    <li key={o.id} role="option" aria-selected={i === sel}>
                      <button
                        type="button"
                        onMouseEnter={() => setSel(i)}
                        onClick={() => o.run()}
                        className={cn(
                          "flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-left text-sm font-semibold transition",
                          i === sel ? "bg-zinc-100 dark:bg-zinc-800" : "",
                        )}
                      >
                        {o.item ? <ItemPhoto item={o.item} size={30} /> : Icon ? <Icon className="size-[18px] shrink-0 text-emerald-600" /> : null}
                        <span className="min-w-0 flex-1 truncate">{o.label}</span>
                        {o.hint && <span className="text-xs font-normal text-zinc-400">{o.hint}</span>}
                      </button>
                    </li>
                  );
                })}
              </ul>
              {!text && <p className="px-3 pb-2 pt-1 text-xs text-zinc-500">Try “do I have rice?”, “used the last of the milk” or “add eggs and bread to the list”.</p>}
            </div>
          </>
        )}
      </motion.div>
    </>
  );
}
