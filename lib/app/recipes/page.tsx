"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { AnimatePresence } from "framer-motion";
import { Bookmark, ChefHat, CloudOff, LoaderCircle, RefreshCw, ScanLine, Sparkles } from "lucide-react";
import { toast } from "sonner";
import { LevelMeter } from "@/components/level-control";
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

  const [tab, setTab] = useState<"ideas" | "saved">("ideas");
  const [prefs, setPrefs] = useState<RecipePrefs>(DEFAULT_PREFS);
  const [generating, setGenerating] = useState(false);
  const [openId, setOpenId] = useState<string | null>(null);
  const [showEarlier, setShowEarlier] = useState(false);
  const busy = useRef(false);

  // /recipes?open=<id> (from the Today screen)
  useEffect(() => {
    const id = new URLSearchParams(window.location.search).get("open");
    if (id) setOpenId(id);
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
      setTab("ideas");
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
    [actions, prefs],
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
      <Card className="mx-auto mt-8 max-w-md text-center">
        <div className="text-4xl">🍳</div>
        <h1 className="mt-3 text-lg font-semibold">Recipe ideas need a database update</h1>
        <p className="mt-2 text-sm text-zinc-500">
          Run the latest <code className="rounded bg-zinc-100 px-1 dark:bg-zinc-800">supabase/schema.sql</code> in Supabase&apos;s SQL Editor (safe to re-run), then reload.
        </p>
      </Card>
    );
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-3 pt-2 md:pt-0">
        <div>
          <h1 className="flex items-center gap-2 text-2xl font-semibold tracking-tight md:text-3xl">
            <ChefHat className="size-7 text-orange-500" /> Recipe ideas
          </h1>
          <p className="mt-1 text-sm text-zinc-500">Made for the fresh food you bought recently and the staples you still have.</p>
        </div>
        <Button onClick={() => void generate()} disabled={generating || !online || !hasFood}>
          {generating ? <LoaderCircle className="size-4 animate-spin" /> : <Sparkles className="size-4" />}
          {generating ? "Thinking…" : "New ideas"}
        </Button>
      </div>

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

      {/* Tabs */}
      <div role="tablist" className="inline-flex rounded-xl bg-zinc-100 p-1 text-sm font-medium dark:bg-zinc-800">
        {(
          [
            ["ideas", `Ideas${ideas.length ? ` (${ideas.length})` : ""}`],
            ["saved", `Saved${saved.length ? ` (${saved.length})` : ""}`],
          ] as const
        ).map(([id, label]) => (
          <button
            key={id}
            type="button"
            role="tab"
            aria-selected={tab === id}
            onClick={() => setTab(id)}
            className={cn(
              "rounded-lg px-4 py-1.5 transition",
              tab === id ? "bg-white text-zinc-900 shadow-sm dark:bg-zinc-900 dark:text-zinc-100" : "text-zinc-500 hover:text-zinc-700 dark:hover:text-zinc-300",
            )}
          >
            {label}
          </button>
        ))}
      </div>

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
                  <button type="button" onClick={() => setShowEarlier((v) => !v)} className="text-sm font-medium text-emerald-600">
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
            <Bookmark className="size-3.5" /> Ideas are deleted after {RECIPE_TTL_DAYS / 7} weeks. Save the ones you like to keep them.
          </p>
        </>
      ) : saved.length === 0 ? (
        <Card className="py-10 text-center">
          <Bookmark className="mx-auto size-8 text-zinc-300 dark:text-zinc-600" />
          <p className="mt-3 font-medium">No saved recipes yet</p>
          <p className="mt-1 text-sm text-zinc-500">Tap the bookmark on any idea to keep it here for good.</p>
        </Card>
      ) : (
        <Grid>
          {saved.map((r) => (
            <RecipeCard key={r.id} recipe={r} kitchen={kitchen} onOpen={() => setOpenId(r.id)} />
          ))}
        </Grid>
      )}

      <AnimatePresence>{open && <RecipeSheet key={open.id} recipe={open} kitchen={kitchen} onClose={() => setOpenId(null)} />}</AnimatePresence>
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
        <div key={i} className="h-56 animate-pulse rounded-3xl bg-zinc-200/60 dark:bg-zinc-800/60" />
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
      <p className="text-xs font-medium uppercase tracking-wide text-zinc-500">{title}</p>
      {chips.length === 0 ? (
        <p className="mt-1.5 text-sm text-zinc-500">{empty}</p>
      ) : (
        <div className="mt-2 flex flex-wrap gap-1.5">
          {chips.map((c) => (
            <span
              key={c.key}
              className={cn(
                "inline-flex items-center gap-1.5 rounded-full border py-1 pl-2 pr-2.5 text-sm",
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
