"use client";

import { useEffect, useRef, useState } from "react";
import { Keyboard, LoaderCircle, Mic, Sparkles, Square } from "lucide-react";
import { toast } from "sonner";
import { useAuth } from "@/lib/auth";
import { buzz } from "@/lib/haptics";
import { useOnline } from "@/lib/offline";
import { useRecipeActions } from "@/lib/recipes";
import { useDictation } from "@/lib/speech";
import type { DictatedDraft, Recipe } from "@/lib/types";
import { cn } from "@/lib/utils";
import { RecipeForm } from "./recipe-form";
import { Sheet, SheetHeader } from "./sheet";
import { Button, Label, fieldClass } from "./ui";

/* ---------------------------------------------------------------- opening it from anywhere */

export const DICTATE_EVENT = "pantrio:dictate-recipe";

/** Opens recipe dictation: on the Recipes page straight away, from anywhere else via /recipes?dictate=1. */
export function requestDictation(push: (href: string) => void) {
  if (typeof window !== "undefined" && window.location.pathname === "/recipes") window.dispatchEvent(new Event(DICTATE_EVENT));
  else push("/recipes?dictate=1");
}

/* ---------------------------------------------------------------- the sheet */

const MIN_CHARS = 15;
const draftKey = (uid: string) => `pantrio:recipe-dictation:${uid}`;

/** Adds a finished phrase to what's been said so far, with a space and a capital letter where it's needed. */
function joinPhrase(text: string, phrase: string) {
  const p = phrase.trim();
  if (!p) return text;
  const t = text.replace(/\s+$/, "");
  const fresh = !t || /[.!?]$/.test(t);
  const piece = fresh ? p.charAt(0).toUpperCase() + p.slice(1) : p;
  return t ? `${t} ${piece}` : piece;
}

const formatTime = (s: number) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;

/**
 * Say (or type) a recipe in your own words. The AI writes it up as a recipe (ingredients with
 * amounts, steps, time, servings); you check and fix it, then it's saved to your recipes.
 * What you said is kept on this device until you save, so closing by accident loses nothing.
 */
export function DictateRecipeSheet({
  onClose,
  onSaved,
  saveLabel = "Save recipe",
}: {
  onClose: () => void;
  /** After saving. Return a line to show in the confirmation, e.g. "Added to Thu". */
  onSaved?: (recipe: Recipe) => string | void;
  saveLabel?: string;
}) {
  const uid = useAuth().user?.id;
  const online = useOnline();
  const actions = useRecipeActions();
  const [phase, setPhase] = useState<"talk" | "reading" | "review">("talk");
  const [text, setText] = useState("");
  const [draft, setDraft] = useState<DictatedDraft | null>(null);
  const [unclear, setUnclear] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const textRef = useRef(text);
  textRef.current = text;

  const dictation = useDictation((phrase) => setText((t) => joinPhrase(t, phrase)));
  const { listening } = dictation;

  // How long you've been talking
  const [seconds, setSeconds] = useState(0);
  useEffect(() => {
    if (!listening) return;
    setSeconds(0);
    const id = setInterval(() => setSeconds((s) => s + 1), 1000);
    return () => clearInterval(id);
  }, [listening]);

  // Keep what you said on this device until it's saved
  useEffect(() => {
    if (!uid) return;
    try {
      const saved = localStorage.getItem(draftKey(uid));
      if (saved) setText(saved);
    } catch {}
  }, [uid]);
  useEffect(() => {
    if (!uid) return;
    try {
      if (text.trim()) localStorage.setItem(draftKey(uid), text);
      else localStorage.removeItem(draftKey(uid));
    } catch {}
  }, [uid, text]);

  function toggleMic() {
    buzz(15);
    if (listening) dictation.stop();
    else dictation.start();
  }

  async function writeUp() {
    setError(null);
    if (listening) {
      dictation.stop();
      await new Promise((r) => setTimeout(r, 700)); // the last phrase arrives just after stopping
    }
    const said = textRef.current.trim();
    if (said.length < MIN_CHARS) return setError("Say a bit more: the dish, what goes in it and how you make it.");
    setPhase("reading");
    try {
      const res = await actions.readDictated(said);
      setDraft(res.recipe);
      setUnclear(res.unclear);
      setPhase("review");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn't read that recipe. Try again.");
      setPhase("talk");
    }
  }

  async function save(d: DictatedDraft) {
    setSaving(true);
    try {
      const recipe = await actions.saveOwn(d);
      try {
        if (uid) localStorage.removeItem(draftKey(uid));
      } catch {}
      const extra = onSaved?.(recipe);
      toast.success(`${recipe.title} saved to your recipes`, { description: extra || "Find it under Recipes → Saved." });
      onClose();
    } catch (err) {
      toast.error("Couldn't save the recipe", { description: err instanceof Error ? err.message : undefined });
      setSaving(false);
    }
  }

  function close() {
    if (phase === "review" && !window.confirm("Close without saving? What you said is kept, so you can write it up again.")) return;
    dictation.stop();
    onClose();
  }

  if (phase === "review" && draft) {
    return (
      <Sheet label="Check your recipe" onClose={close} className="sm:max-w-2xl">
        <RecipeForm
          draft={draft}
          heading="Check your recipe"
          intro="Here's what Pantrio wrote down. Fix anything that's off, then save."
          unclear={unclear}
          saving={saving}
          saveLabel={saveLabel}
          blockedLabel={online ? null : "Needs internet"}
          back={{ label: "What I said", onClick: () => setPhase("talk") }}
          onChange={setDraft}
          onClose={close}
          onSave={(dr) => void save(dr)}
        />
      </Sheet>
    );
  }

  const reading = phase === "reading";

  return (
    <Sheet label="Dictate a recipe" onClose={close}>
      <SheetHeader title="Dictate a recipe" onClose={close} />
      <div className="min-h-0 flex-1 overflow-y-auto px-5 pb-4 sm:px-6">
        <p className="text-sm text-zinc-500">
          Tell it like you&apos;d tell a friend: the dish, how many it serves, what goes in it and how much, then how you make it. Pause whenever you
          like.
        </p>

        {dictation.supported && (
          <div className="mt-5 flex flex-col items-center">
            <button
              type="button"
              onClick={toggleMic}
              disabled={reading}
              aria-label={listening ? "Stop listening" : "Start talking"}
              aria-pressed={listening}
              className={cn(
                "grid size-20 place-items-center rounded-full text-white transition active:scale-95 disabled:opacity-50",
                listening ? "bg-amber-500 shadow-[0_0_0_14px] shadow-amber-500/20" : "bg-emerald-600 shadow-[0_0_0_10px] shadow-emerald-600/15",
              )}
            >
              {listening ? <Square className="size-7 fill-current" /> : <Mic className="size-8" />}
            </button>
            <p className="mt-4 text-sm font-semibold" aria-live="polite">
              {listening ? (
                <>
                  <span className="mr-1.5 inline-block size-2 animate-pulse rounded-full bg-rose-500 align-middle" />
                  Listening · {formatTime(seconds)} · tap to stop
                </>
              ) : text.trim() ? (
                "Tap the mic to add more"
              ) : (
                "Tap the mic and start talking"
              )}
            </p>
          </div>
        )}

        <div className="mt-5">
          <Label htmlFor="dictated-text">{dictation.supported ? "What you said (fix anything here)" : "Your recipe in your own words"}</Label>
          <textarea
            id="dictated-text"
            rows={dictation.supported ? 7 : 10}
            value={text}
            disabled={reading}
            onChange={(e) => setText(e.target.value)}
            placeholder="e.g. My mum's dal. Serves four. You need a cup of red lentils, an onion, two cloves of garlic, a teaspoon each of cumin and turmeric… Fry the onion in a bit of oil until soft, then…"
            className={cn(fieldClass, "h-auto resize-y py-2.5 leading-relaxed")}
          />
          {dictation.interim && <p className="mt-1.5 text-sm italic text-zinc-400">{dictation.interim}…</p>}
          {!dictation.supported && (
            <p className="mt-1.5 flex items-start gap-1.5 text-xs text-zinc-500">
              <Keyboard className="mt-0.5 size-3.5 shrink-0" />
              This browser can&apos;t listen here. Tap the microphone on your keyboard to dictate into the box, or type it.
            </p>
          )}
          {text.trim() && !listening && !reading && (
            <button type="button" onClick={() => setText("")} className="mt-1.5 text-xs font-semibold text-zinc-500 hover:text-zinc-800 dark:hover:text-zinc-200">
              Clear and start again
            </button>
          )}
        </div>

        {(error || dictation.error) && (
          <p className="mt-3 rounded-2xl bg-rose-50 p-3 text-sm text-rose-800 dark:bg-rose-500/10 dark:text-rose-200" role="alert">
            {error ?? dictation.error}
          </p>
        )}
      </div>

      <div className="border-t border-zinc-100 px-5 py-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] sm:px-6 dark:border-zinc-800">
        <Button size="lg" className="w-full" onClick={() => void writeUp()} disabled={reading || !online || text.trim().length < MIN_CHARS}>
          {reading ? <LoaderCircle className="size-4 animate-spin" /> : <Sparkles className="size-4" />}
          {reading ? "Writing up your recipe…" : !online ? "Needs internet" : "Write it up"}
        </Button>
        <p className="mt-2 text-center text-xs text-zinc-500">You&apos;ll check it before it&apos;s saved.</p>
      </div>
    </Sheet>
  );
}
