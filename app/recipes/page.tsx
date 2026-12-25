"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { AnimatePresence } from "framer-motion";
import { Bookmark, Camera, ChefHat, CloudOff, LoaderCircle, Mic, RefreshCw, ScanLine, Sparkles } from "lucide-react";
import { toast } from "sonner";
import { DICTATE_EVENT, DictateRecipeSheet } from "@/components/dictate-recipe";
import { LevelMeter } from "@/components/level-control";
import { PHOTO_EVENT, PhotoRecipeSheet } from "@/components/photo-recipe";
import { WeekPlan } from "@/components/meal-plan";
import { RecipeCard, RecipeSheet } from "@/components/recipes";
import { Button, Card, buttonClass } from "@/components/ui";
import { useAuth } from "@/lib/auth";
import { useItems } from "@/lib/inventory";
import { useOnline } from "@/lib/offline";
import { RECIPE_TTL_DAYS, freshSignal, pickIngredients } from "@/lib/recipes-core";
import { kitchenIndex, useRecipeActions, useRecipes } from "@/lib/recipes";
import { levelLabel } from "@/lib/stock";
import type { RecipePrefs } from "@/lib/types";
import { cn, emojiFor, todayISO } from "@/lib/utils";

const AUTO_EVERY_MS = 12 * 3_600_000; // automatic ideas at most twice a day per device (saves AI quota)
const DEFAULT_PREFS: RecipePrefs = { quick: false, vegetarian: false, noExtras: false };
type Tab = "week" | "ideas" | "saved";
const TAB_KEY = "pantrio:recipes-tab"; // last tab used on this device
const isTab = (v: unknown): v is Tab => v === "week" || v === "ideas" || v === "saved";
const PREF_CHIPS: { key: keyof RecipePrefs; label: string }[] = [
  { key: "quick", label: "⚡ 30 min or less" },
  { key: "vegetarian", label: "🥦 Vegetarian" },
  { key: "noExtras", label: "🛒 Nothing to buy" },
];

export default function RecipesPage() {
  const uid = useAuth().user?.id;
  const online = useOnline();
  const { data: itemsData } = useItems();
  const items = useMemo(() => itemsData ?? [], [itemsData]);
  const { recipes, isPending, isError, isFetched, data } = useRecipes();
  const actions = useRecipeActions();

  const [tab, setTabState] = useState<Tab>("week");
  const setTab = useCallback((t: Tab) => {
    setTabState(t);
    try {
      localStorage.setItem(TAB_KEY, t);
    } catch {}
  }, []);
  const [prefs, setPrefs] = useState<RecipePrefs>(DEFAULT_PREFS);
  const [generating, setGenerating] = useState(false);
  const [openId, setOpenId] = useState<string | null>(null);
  const [showEarlier, setShowEarlier] = useState(false);
  const [dictating, setDictating] = useState(false);
  const [photoing, setPhotoing] = useState(false);
  const busy = useRef(false);

  // /recipes?open=<id> or ?tab=week (from the Today screen); otherwise the last tab used here.
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const id = params.get("open");
    let wanted: string | null = params.get("tab");
    try {
      wanted ??= localStorage.getItem(TAB_KEY);
    } catch {}
    if (id) {
      setOpenId(id);
      setTabState("ideas");
    } else if (isTab(wanted)) setTabState(wanted);
    if (params.get("dictate") || params.get("photo")) {
      if (params.get("photo")) setPhotoing(true);
      else setDictating(true);
      window.history.replaceState(null, "", "/recipes"); // don't open it again on reload
    }
    // From the command bar while already here
    const openDictate = () => setDictating(true);
    const openPhoto = () => setPhotoing(true);
    window.addEventListener(DICTATE_EVENT, openDictate);
    window.addEventListener(PHOTO_EVENT, openPhoto);
    return () => {
      window.removeEventListener(DICTATE_EVENT, openDictate);
      window.removeEventListener(PHOTO_EVENT, openPhoto);
    };
  }, []);

  const pantry = useMemo(() => pickIngredients(items, todayISO()), [items]);
  const kitchen = useMemo(() => kitchenIndex(items), [items]);
  const hasFood = pantry.fresh.length > 0 || pantry.staples.length > 0 || pantry.other.length >= 3;

  const ideas = recipes.filter((r) => !r.saved);
  const saved = recipes
    .filter((r) => r.saved)
    .sort((a, b) => (b.last_cooked_at ?? b.saved_at ?? b.created_at).localeCompare(a.last_cooked_at ?? a.saved_at ?? a.created_at));
  const latestBatch = ideas[0]?.batch_id;
  const latest = ideas.filter((r) => r.batch_id === latestBatch);
  const earlier = ideas.filter((r) => r.batch_id !== latestBatch);
  const cookedCount = useMemo(() => recipes.reduce((n, r) => n + (r.cooked_count ?? 0), 0), [recipes]);
  const newestAt = recipes.reduce((m, r) => Math.max(m, Date.parse(r.created_at) || 0), 0);
  const outOfDate = pantry.freshIsRecent && pantry.fresh.length > 0 && freshSignal(pantry) > newestAt;
  const open = recipes.find((r) => r.id === openId) ?? null;

  // Remember preferences per user.
  useEffect(() => {
    if (!uid) return;
    try {
      const raw = localStorage.getItem(`pantrio:recipe-prefs:${uid}`);
      if (raw) setPrefs({ ...DEFAULT_PREFS, ...(JSON.parse(raw) as Partial<RecipePrefs>) });
    } catch {}
  }, [uid]);

  function togglePref(key: keyof RecipePrefs) {
    setPrefs((p) => {
      const next = { ...p, [key]: !p[key] };
      if (uid) localStorage.setItem(`pantrio:recipe-prefs:${uid}`, JSON.stringify(next));
      return next;
    });
  }

  const generate = useCallback(
    async (auto = false) => {
      if (busy.current) return;
      if (!navigator.onLine) {
        if (!auto) toast.error("You're offline", { description: "Recipe ideas need internet. Saved recipes still work." });
        return;
      }
      busy.current = true;
      setGenerating(true);
      if (!auto) setTab("ideas"); // automatic ideas don't pull you away from the menu
      try {
        const list = await actions.generate(prefs);
        if (!auto) toast.success(`${list.length} new idea${list.length === 1 ? "" : "s"}`);
      } catch (err) {
        toast.error("Couldn't get recipe ideas", { description: err instanceof Error ? err.message : undefined });
      } finally {
        busy.current = false;
        setGenerating(false);
      }
    },
    [actions, prefs, setTab],
  );

  // Dynamic: new fresh food since the last ideas → fresh ideas, automatically (at most twice a day).
  const autoTried = useRef(false);
  useEffect(() => {
    if (autoTried.current || !uid || !online || !isFetched || isError || !outOfDate) return;
    const key = `pantrio:recipes-auto:${uid}`;
    if (Date.now() - Number(localStorage.getItem(key) ?? 0) < AUTO_EVERY_MS) return;
    autoTried.current = true;
    localStorage.setItem(key, String(Date.now()));
    void generate(true);
  }, [uid, online, isFetched, isError, outOfDate, generate]);

  if (isError && !data) {
    return (
      <Card className="mx-auto mt-8 max-w-md border-2 border-dashed text-center">
        <div className="mx-auto grid size-14 place-items-center rounded-xl bg-amber-100 text-3xl dark:bg-amber-400/15">🍳</div>
        <h1 className="mt-3 font-display text-xl font-extrabold tracking-tight">Recipe ideas need a database update</h1>
        <p className="mt-2 text-sm text-zinc-500">
          Run the latest <code className="rounded bg-zinc-100 px-1 dark:bg-zinc-800">supabase/schema.sql</code> in Supabase&apos;s SQL Editor (safe to re-run), then reload.
        </p>
      </Card>
    );
  }

  return (
    <div className="space-y-5">
      <header className="flex flex-wrap items-end justify-between gap-3 border-b-2 border-emerald-950 pb-4 pt-2 dark:border-emerald-300 md:pt-0">
        <div className="min-w-0">
          <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
            <p className="folio text-orange-700 dark:text-orange-300">The kitchen notebook</p>
            <p className="font-display text-sm italic text-zinc-500">
              {saved.length} kept · {cookedCount} cooked
            </p>
          </div>
          <h1 className="mt-2 font-display text-[2.6rem] font-semibold leading-[0.98] tracking-[-0.025em] md:text-[3.35rem]">
            {tab === "week" ? "This week's menu" : tab === "ideas" ? "Recipe ideas" : "What worked"}
          </h1>
          <p className="mt-2 text-sm text-zinc-500">
            {tab === "week"
              ? "What you're cooking each day. Everyone in your household sees the same plan."
              : tab === "ideas"
                ? "Fresh ideas built from what's in your kitchen. Try one and see how it goes."
                : "The recipes you kept, most recently cooked first. Cook again, or change one and make it yours."}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button variant="secondary" onClick={() => setDictating(true)} title="Say your own recipe out loud and save it">
            <Mic className="size-4" /> Dictate
          </Button>
          <Button variant="secondary" onClick={() => setPhotoing(true)} title="Save a recipe from a cookbook page, card or screenshot">
            <Camera className="size-4" /> From a photo
          </Button>
          {tab !== "week" && (
            <Button onClick={() => void generate()} disabled={generating || !online || !hasFood}>
              {generating ? <LoaderCircle className="size-4 animate-spin" /> : <Sparkles className="size-4" />}
              {generating ? "Thinking…" : "New ideas"}
            </Button>
          )}
        </div>
      </header>

      <TabBar tab={tab} onChange={setTab} ideas={ideas.length} saved={saved.length} />

      <div id="recipes-panel" role="tabpanel" aria-labelledby={`recipes-tab-${tab}`}>
      {tab === "week" ? (
        <WeekPlan />
      ) : (
        <div className="lab-sheet space-y-5 p-4 sm:p-5">

      {/* What the ideas are based on */}
      <Card className="p-4">
        {!hasFood ? (
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="text-sm text-zinc-500">Your kitchen is empty. Add some food and ideas will appear here.</p>
            <Link href="/scan" className={buttonClass("secondary", "sm")}>
              <ScanLine className="size-4" /> Scan a receipt
            </Link>
          </div>
        ) : (
          <div className="space-y-3">
            <IngredientGroup
              title={pantry.freshIsRecent ? "Fresh, bought recently" : "Fresh food at home"}
              empty="No fresh food at the moment. Ideas will use your staples."
              chips={pantry.fresh.map(({ item, daysAgo }) => ({
                key: item.id,
                label: item.name,
                lead: emojiFor(item.name, item.category),
                hint: daysAgo === 0 ? "today" : `${daysAgo}d`,
              }))}
              tone="emerald"
            />
            {pantry.staples.length > 0 && (
              <IngredientGroup
                title="Staples with some left"
                chips={pantry.staples.map(({ item, level, estimated }) => ({
                  key: item.id,
                  label: item.name,
                  lead: <LevelMeter level={level} />,
                  hint: `${estimated ? "~" : ""}${levelLabel(level)}`,
                }))}
                tone="zinc"
              />
            )}
            {pantry.other.length > 0 && <p className="text-xs text-zinc-500">…plus {pantry.other.length} other things in your kitchen.</p>}

            <div className="flex flex-wrap gap-2 border-t border-zinc-100 pt-3 dark:border-zinc-800">
              {PREF_CHIPS.map((c) => (
                <button
                  key={c.key}
                  type="button"
                  aria-pressed={prefs[c.key]}
                  onClick={() => togglePref(c.key)}
                  className={cn(
                    "rounded-full border px-3 py-1.5 text-sm font-medium transition",
                    prefs[c.key]
                      ? "border-orange-500 bg-orange-50 text-orange-800 dark:bg-orange-500/10 dark:text-orange-200"
                      : "border-zinc-200 text-zinc-600 hover:border-zinc-300 dark:border-zinc-800 dark:text-zinc-300",
                  )}
                >
                  {c.label}
                </button>
              ))}
            </div>
          </div>
        )}
      </Card>

      {!online && (
        <p className="flex items-center gap-2 rounded-2xl bg-amber-50 p-3 text-sm text-amber-900 dark:bg-amber-500/10 dark:text-amber-200">
          <CloudOff className="size-4 shrink-0" /> You&apos;re offline. Your ideas and saved recipes still work; new ideas need internet.
        </p>
      )}

      {outOfDate && !generating && online && ideas.length > 0 && (
        <button
          type="button"
          onClick={() => void generate()}
          className="flex w-full items-center gap-3 rounded-2xl border border-orange-200 bg-orange-50 p-3 text-left text-sm transition hover:shadow-md dark:border-orange-500/20 dark:bg-orange-500/10"
        >
          <RefreshCw className="size-4 shrink-0 text-orange-600" />
          <span className="flex-1 text-orange-950 dark:text-orange-100">You&apos;ve bought fresh food since these ideas. Get new ones?</span>
          <span className="font-medium text-orange-700 dark:text-orange-300">Refresh</span>
        </button>
      )}

      {tab === "ideas" ? (
        <>
          {generating && <SkeletonGrid />}
          {!generating && isPending && !data ? (
            <SkeletonGrid />
          ) : !generating && ideas.length === 0 ? (
            <Card className="py-10 text-center">
              <div className="text-5xl">🍳</div>
              <p className="mt-3 font-medium">No ideas yet</p>
              <p className="mx-auto mt-1 max-w-sm text-sm text-zinc-500">
                {hasFood ? "Tap New ideas for recipes that use what's in your kitchen." : "Add some food first, then come back for ideas."}
              </p>
              {hasFood && (
                <Button className="mt-5" onClick={() => void generate()} disabled={!online}>
                  <Sparkles className="size-4" /> Suggest recipes
                </Button>
              )}
            </Card>
          ) : (
            <>
              <Grid>
                {latest.map((r) => (
                  <RecipeCard key={r.id} recipe={r} kitchen={kitchen} onOpen={() => setOpenId(r.id)} />
                ))}
              </Grid>
              {earlier.length > 0 && (
                <section>
                  <button type="button" onClick={() => setShowEarlier((v) => !v)} className="text-sm font-medium text-emerald-600 dark:text-emerald-400">
                    {showEarlier ? "Hide earlier ideas" : `Show ${earlier.length} earlier idea${earlier.length === 1 ? "" : "s"}`}
                  </button>
                  {showEarlier && (
                    <Grid className="mt-3">
                      {earlier.map((r) => (
                        <RecipeCard key={r.id} recipe={r} kitchen={kitchen} onOpen={() => setOpenId(r.id)} />
                      ))}
                    </Grid>
                  )}
                </section>
              )}
            </>
          )}
          <p className="flex items-center gap-1.5 px-1 text-xs text-zinc-500">
            <Bookmark className="size-3.5" /> Ideas are deleted after {RECIPE_TTL_DAYS / 7} weeks unless they&apos;re on your menu. Save the ones you like to keep them.
          </p>
        </>
      ) : saved.length === 0 ? (
        <Card className="py-10 text-center">
          <Bookmark className="mx-auto size-8 text-zinc-300 dark:text-zinc-600" />
          <p className="mt-3 font-medium">No saved recipes yet</p>
          <p className="mt-1 text-sm text-zinc-500">Tap the bookmark on any idea to keep it here for good, or add your own.</p>
          <div className="mt-5 flex flex-wrap justify-center gap-2">
            <Button variant="secondary" onClick={() => setDictating(true)}>
              <Mic className="size-4" /> Dictate a recipe
            </Button>
            <Button variant="secondary" onClick={() => setPhotoing(true)}>
              <Camera className="size-4" /> From a photo
            </Button>
          </div>
        </Card>
      ) : (
        <Grid>
          {saved.map((r) => (
            <RecipeCard key={r.id} recipe={r} kitchen={kitchen} onOpen={() => setOpenId(r.id)} />
          ))}
        </Grid>
      )}

        </div>
      )}
      </div>

      <AnimatePresence>
        {dictating && (
          <DictateRecipeSheet
            key="dictate"
            onClose={() => setDictating(false)}
            onSaved={() => {
              if (tab !== "week") setTab("saved");
            }}
          />
        )}
        {photoing && (
          <PhotoRecipeSheet
            key="photo"
            onClose={() => setPhotoing(false)}
            onSaved={() => {
              if (tab !== "week") setTab("saved");
            }}
          />
        )}
      </AnimatePresence>
      <AnimatePresence>{open && <RecipeSheet key={open.id} recipe={open} kitchen={kitchen} onClose={() => setOpenId(null)} />}</AnimatePresence>
    </div>
  );
}

function TabBar({ tab, onChange, ideas, saved }: { tab: Tab; onChange: (t: Tab) => void; ideas: number; saved: number }) {
  const tabs: [Tab, string][] = [
    ["week", "This week"],
    ["ideas", `Ideas${ideas ? ` (${ideas})` : ""}`],
    ["saved", `Saved${saved ? ` (${saved})` : ""}`],
  ];
  return (
    <div role="tablist" aria-label="Recipes" className="no-scrollbar flex w-full gap-5 overflow-x-auto border-b border-zinc-300 text-sm font-bold dark:border-zinc-700">
      {tabs.map(([id, label], i) => (
        <button
          key={id}
          id={`recipes-tab-${id}`}
          type="button"
          role="tab"
          aria-selected={tab === id}
          aria-controls="recipes-panel"
          tabIndex={tab === id ? 0 : -1}
          onClick={() => onChange(id)}
          onKeyDown={(e) => {
            const last = tabs.length - 1;
            let next = -1;
            if (e.key === "ArrowRight") next = i === last ? 0 : i + 1;
            else if (e.key === "ArrowLeft") next = i === 0 ? last : i - 1;
            else if (e.key === "Home") next = 0;
            else if (e.key === "End") next = last;
            if (next < 0) return;
            e.preventDefault();
            onChange(tabs[next][0]);
            e.currentTarget.parentElement?.querySelectorAll<HTMLElement>('[role="tab"]')[next]?.focus();
          }}
          className={cn(
            "-mb-px min-h-10 shrink-0 whitespace-nowrap border-b-2 px-0.5 pb-2 pt-1.5 transition",
            tab === id
              ? "border-emerald-950 text-zinc-950 dark:border-emerald-300 dark:text-white"
              : "border-transparent text-zinc-500 hover:border-zinc-300 hover:text-zinc-900 dark:hover:border-zinc-600 dark:hover:text-zinc-100",
          )}
        >
          {label}
        </button>
      ))}
    </div>
  );
}

function Grid({ children, className }: { children: ReactNode; className?: string }) {
  return <div className={cn("grid gap-3 sm:grid-cols-2 xl:grid-cols-3", className)}>{children}</div>;
}

function SkeletonGrid() {
  return (
    <Grid>
      {Array.from({ length: 4 }, (_, i) => (
        <div key={i} className="h-56 animate-pulse rounded-2xl bg-zinc-200/60 dark:bg-zinc-800/60" />
      ))}
    </Grid>
  );
}

function IngredientGroup({
  title,
  chips,
  empty,
  tone,
}: {
  title: string;
  chips: { key: string; label: string; lead: ReactNode; hint: string }[];
  empty?: string;
  tone: "emerald" | "zinc";
}) {
  return (
    <div>
      <p className="folio text-orange-700 dark:text-orange-300">{title}</p>
      {chips.length === 0 ? (
        <p className="mt-1.5 text-sm text-zinc-500">{empty}</p>
      ) : (
        <div className="mt-2 flex flex-wrap gap-1.5">
          {chips.map((c) => (
            <span
              key={c.key}
              className={cn(
                "inline-flex items-center gap-1.5 rounded-lg border py-1 pl-2 pr-2.5 text-sm",
                tone === "emerald"
                  ? "border-emerald-200 bg-emerald-50 text-emerald-900 dark:border-emerald-500/20 dark:bg-emerald-500/10 dark:text-emerald-100"
                  : "border-zinc-200 bg-zinc-50 dark:border-zinc-800 dark:bg-zinc-800/60",
              )}
            >
              <span className="leading-none">{c.lead}</span>
              {c.label}
              <span className="text-xs text-zinc-500">{c.hint}</span>
            </span>
          ))}
        </div>
      )}
    </div>
  );
}
