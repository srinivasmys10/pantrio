"use client";

import Link from "next/link";
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { AnimatePresence, m as motion, useMotionValue, useTransform } from "framer-motion";
import { Check, ListChecks, RotateCcw, ShoppingCart, SkipForward, X } from "lucide-react";
import { snoozeCheckIn } from "@/components/check-in-banner";
import { LevelButtons } from "@/components/level-control";
import { Badge, Button, buttonClass } from "@/components/ui";
import { useAuth } from "@/lib/auth";
import { useInventory, useItems } from "@/lib/inventory";
import { useShoppingActions } from "@/lib/shopping";
import { levelLabel, stockOf, type CheckReason, type Stock } from "@/lib/stock";
import { LOCATION_LABEL, type Item } from "@/lib/types";
import { cn, emojiFor, todayISO } from "@/lib/utils";

type Kind = "finished" | "have" | "skip";
type Answer = { id: string; kind: Kind; before: Item };

const MAX_CARDS = 12;
const ORDER: Record<CheckReason, number> = { probably: 0, soon: 1, level: 2, stale: 3 };

const QUESTION: Record<CheckReason, string> = {
  probably: "Is it finished?",
  soon: "Still have it?",
  level: "How much is left?",
  stale: "Still in your kitchen?",
};

export default function CheckInPage() {
  const uid = useAuth().user?.id;
  const { data: items } = useItems();
  const inv = useInventory();
  const shopping = useShoppingActions();
  const [deck, setDeck] = useState<string[] | null>(null);
  const [index, setIndex] = useState(0);
  const [answers, setAnswers] = useState<Answer[]>([]);
  const [dir, setDir] = useState(0);

  // Pick the questions once, so cards don't change while you answer.
  useEffect(() => {
    if (deck || !items) return;
    const today = todayISO();
    setDeck(
      items
        .map((item) => ({ item, stock: stockOf(item, today) }))
        .filter((x) => x.stock.check)
        .sort((a, b) => ORDER[a.stock.check!] - ORDER[b.stock.check!] || a.item.name.localeCompare(b.item.name))
        .slice(0, MAX_CARDS)
        .map((x) => x.item.id),
    );
  }, [items, deck]);

  const byId = useMemo(() => new Map((items ?? []).map((i) => [i.id, i])), [items]);
  const cards = useMemo(() => (deck ?? []).filter((id) => byId.has(id)), [deck, byId]);
  const current = cards[index] ? byId.get(cards[index]) : undefined;
  const next = cards[index + 1] ? byId.get(cards[index + 1]) : undefined;
  const done = deck !== null && index >= cards.length;

  useEffect(() => {
    if (done && uid && answers.length) snoozeCheckIn(uid);
  }, [done, uid, answers.length]);

  function answer(kind: Kind, level?: number) {
    if (!current) return;
    const stock = stockOf(current);
    if (kind === "finished" || (level !== undefined && level <= 0)) {
      inv.markFinished(current);
      kind = "finished";
    } else if (kind === "have") {
      const lvl = stock.tracking === "staple" ? (level ?? Math.max(0.25, stock.level ?? 0.25)) : undefined;
      inv.confirmHave(current, lvl);
      shopping.removeAutoFor(current.id);
    }
    setAnswers((a) => [...a, { id: current.id, kind, before: current }]);
    setDir(kind === "finished" ? -1 : kind === "have" ? 1 : 0);
    setIndex((i) => i + 1);
  }

  function undo() {
    const last = answers[answers.length - 1];
    if (!last) return;
    if (last.kind !== "skip") inv.restore(last.before);
    setAnswers((a) => a.slice(0, -1));
    setDir(0);
    setIndex((i) => Math.max(0, i - 1));
  }

  // Keyboard: ← finished · → still have · ↓ skip · Backspace undo
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLSelectElement) return;
      if (e.key === "ArrowLeft") answer("finished");
      else if (e.key === "ArrowRight") answer("have");
      else if (e.key === "ArrowDown") answer("skip");
      else if (e.key === "Backspace") undo();
      else return;
      e.preventDefault();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  const finishedCount = answers.filter((a) => a.kind === "finished").length;
  const haveCount = answers.filter((a) => a.kind === "have").length;

  return (
    <div className="mx-auto max-w-md">
      <div className="flex items-center justify-between gap-3 pt-2 md:pt-0">
        <div>
          <h1 className="font-display text-3xl font-extrabold leading-none tracking-[-0.045em]">
            Quick check
          </h1>
          {!done && cards.length > 0 && (
            <p className="mt-0.5 text-sm text-zinc-500">
              {index + 1} of {cards.length} · swipe or tap
            </p>
          )}
        </div>
        <div className="flex items-center gap-1">
          {answers.length > 0 && !done && (
            <Button variant="ghost" size="sm" onClick={undo}>
              <RotateCcw className="size-4" /> Undo
            </Button>
          )}
          <Link href="/kitchen" aria-label="Close" className={buttonClass("ghost", "icon")}>
            <X className="size-5" />
          </Link>
        </div>
      </div>

      {!done && cards.length > 0 && (
        <div
          className="mt-3 h-1.5 overflow-hidden rounded-md bg-zinc-200 dark:bg-zinc-800"
          role="progressbar"
          aria-label="Quick check progress"
          aria-valuemin={0}
          aria-valuemax={cards.length}
          aria-valuenow={index}
        >
          <div className="h-full rounded-sm bg-emerald-700 transition-all dark:bg-emerald-400" style={{ width: `${(index / cards.length) * 100}%` }} />
        </div>
      )}

      <p className="sr-only" role="status">
        {current
          ? `${current.name}: ${QUESTION[
              stockOf(current).tracking === "staple" && stockOf(current).check !== "stale"
                ? "level"
                : (stockOf(current).check ?? "probably")
            ]}`
          : ""}
      </p>

      {deck === null ? (
        <div className="mt-6 h-[25rem] animate-pulse rounded-2xl bg-zinc-200/60 dark:bg-zinc-800/60" />
      ) : cards.length === 0 && !answers.length ? (
        <div className="mt-10 rounded-2xl border-2 border-dashed border-zinc-300 bg-white p-8 text-center dark:border-zinc-700 dark:bg-zinc-900">
          <div className="mx-auto grid size-16 place-items-center rounded-xl bg-amber-100 text-4xl dark:bg-amber-400/15">🎉</div>
          <h2 className="mt-3 font-display text-xl font-extrabold tracking-tight">Nothing to check right now</h2>
          <p className="mt-1 text-sm text-zinc-500">Pantrio asks here when something might be finished, based on how fast you usually use it.</p>
          <Link href="/kitchen" className={cn(buttonClass("primary"), "mt-6")}>
            Back to kitchen
          </Link>
        </div>
      ) : done ? (
        <div className="mt-10 rounded-2xl border-2 border-emerald-950 bg-white p-8 text-center shadow-[4px_4px_0_0_rgba(6,37,36,0.85)] dark:border-emerald-300/25 dark:bg-zinc-900 dark:shadow-[4px_4px_0_0_rgba(0,0,0,0.5)]">
          <span className="mx-auto grid size-16 place-items-center rounded-xl bg-emerald-700 text-white dark:bg-emerald-500">
            <Check className="size-8" strokeWidth={2.5} />
          </span>
          <h2 className="mt-4 font-display text-2xl font-extrabold tracking-tight">All done, thanks!</h2>
          <p className="mt-1 text-sm text-zinc-500">
            {[haveCount && `${haveCount} still at home`, finishedCount && `${finishedCount} finished`].filter(Boolean).join(" · ") || "Nothing changed"}
          </p>
          {finishedCount > 0 && <p className="mt-1 text-sm text-zinc-500">Finished items have been added to your shopping list.</p>}
          <div className="mt-6 flex flex-col gap-2 sm:flex-row sm:justify-center">
            {finishedCount > 0 && (
              <Link href="/shopping" className={buttonClass("secondary")}>
                <ShoppingCart className="size-4" /> Shopping list
              </Link>
            )}
            <Link href="/kitchen" className={buttonClass("primary")}>
              Back to kitchen
            </Link>
          </div>
          <button type="button" onClick={undo} className="mt-4 text-sm text-zinc-500 hover:text-zinc-800 dark:hover:text-zinc-200">
            Undo last answer
          </button>
        </div>
      ) : (
        <>
          <div className="relative mt-6 h-[25rem]">
            {next && (
              <div className="absolute inset-0 translate-y-3 scale-[0.95] rounded-2xl border border-zinc-200/80 bg-white opacity-70 shadow-md dark:border-zinc-800 dark:bg-zinc-900" />
            )}
            <AnimatePresence initial={false} custom={dir}>
              {current && <SwipeCard key={current.id} item={current} dir={dir} onAnswer={answer} />}
            </AnimatePresence>
          </div>

          <div className="mt-6 flex items-center justify-center gap-4">
            <RoundButton label="Finished" tone="rose" onClick={() => answer("finished")}>
              <X className="size-7" strokeWidth={2.5} />
            </RoundButton>
            <RoundButton label="Skip" tone="zinc" small onClick={() => answer("skip")}>
              <SkipForward className="size-5" />
            </RoundButton>
            <RoundButton label="Still have" tone="emerald" onClick={() => answer("have")}>
              <Check className="size-7" strokeWidth={2.5} />
            </RoundButton>
          </div>
          <p className="mt-4 hidden text-center text-xs text-zinc-500 md:block">Keyboard: ← finished · → still have · ↓ skip · Backspace undo</p>
        </>
      )}
    </div>
  );
}

function SwipeCard({ item, dir, onAnswer }: { item: Item; dir: number; onAnswer: (k: Kind, level?: number) => void }) {
  const stock: Stock = stockOf(item);
  const x = useMotionValue(0);
  const rotate = useTransform(x, [-220, 220], [-12, 12]);
  const finishedOpacity = useTransform(x, [-130, -25], [1, 0]);
  const haveOpacity = useTransform(x, [25, 130], [0, 1]);
  const isStaple = stock.tracking === "staple";
  const reason = stock.check ?? "probably";
  const suggested = isStaple ? Math.max(0.25, stock.level ?? 0.25) : null;

  return (
    <motion.div
      style={{ x, rotate }}
      drag="x"
      dragConstraints={{ left: 0, right: 0 }}
      dragElastic={0.85}
      onDragEnd={(_, info) => {
        if (info.offset.x > 110 || info.velocity.x > 650) onAnswer("have");
        else if (info.offset.x < -110 || info.velocity.x < -650) onAnswer("finished");
      }}
      custom={dir}
      variants={{
        enter: { opacity: 0, scale: 0.96, y: 12 },
        center: { opacity: 1, scale: 1, y: 0 },
        exit: (d: number) =>
          d === 0 ? { opacity: 0, y: -24, transition: { duration: 0.2 } } : { x: d * 460, opacity: 0, rotate: d * 16, transition: { duration: 0.25 } },
      }}
      initial="enter"
      animate="center"
      exit="exit"
      className="absolute inset-0 flex cursor-grab touch-pan-y select-none flex-col rounded-2xl border-2 border-emerald-950/80 bg-white p-6 shadow-[5px_5px_0_0_rgba(6,37,36,0.12)] active:cursor-grabbing dark:border-zinc-700 dark:bg-zinc-900 dark:shadow-[5px_5px_0_0_rgba(0,0,0,0.4)]"
    >
      <motion.span
        style={{ opacity: finishedOpacity }}
        className="pointer-events-none absolute left-5 top-5 -rotate-12 rounded-lg border-2 border-rose-700 px-2 py-0.5 text-sm font-bold text-rose-700 dark:border-rose-400 dark:text-rose-400"
      >
        Finished
      </motion.span>
      <motion.span
        style={{ opacity: haveOpacity }}
        className="pointer-events-none absolute right-5 top-5 rotate-12 rounded-lg border-2 border-emerald-700 px-2 py-0.5 text-sm font-bold text-emerald-700 dark:border-emerald-400 dark:text-emerald-400"
      >
        Still have
      </motion.span>

      <div className="flex flex-1 flex-col items-center justify-center text-center">
        <span className="grid size-24 place-items-center rounded-2xl border border-zinc-200 bg-zinc-50 text-6xl dark:border-zinc-700 dark:bg-zinc-800">{emojiFor(item.name, item.category)}</span>
        <h2 className="mt-5 font-display text-3xl font-extrabold leading-none tracking-[-0.04em]">{item.name}</h2>
        <div className="mt-2 flex flex-wrap justify-center gap-1.5">
          <Badge>{LOCATION_LABEL[item.location]}</Badge>
          {item.unit && !isStaple && <Badge>{item.unit}</Badge>}
          {isStaple && stock.level !== null && <Badge tone="amber">{stock.estimated ? "About " : ""}{levelLabel(stock.level).toLowerCase()}</Badge>}
        </div>
        <p className="mt-5 text-lg font-bold">{QUESTION[isStaple && reason !== "stale" ? "level" : reason]}</p>
        {stock.reason && <p className="mt-1 text-sm text-zinc-500">{stock.reason}</p>}
      </div>

      {isStaple && (
        <div onPointerDownCapture={(e) => e.stopPropagation()}>
          <LevelButtons value={null} suggested={suggested} onChange={(v) => onAnswer(v <= 0 ? "finished" : "have", v)} />
          <p className="mt-2 text-center text-xs text-zinc-500">Swipe right to keep “{levelLabel(suggested ?? 0.25)}”</p>
        </div>
      )}
    </motion.div>
  );
}

function RoundButton({
  label,
  tone,
  small,
  onClick,
  children,
}: {
  label: string;
  tone: "rose" | "emerald" | "zinc";
  small?: boolean;
  onClick: () => void;
  children: ReactNode;
}) {
  const tones = {
    rose: "border-rose-300 text-rose-700 hover:bg-rose-50 dark:border-rose-500/40 dark:text-rose-300 dark:hover:bg-rose-500/10",
    emerald: "border-emerald-800 bg-emerald-700 text-white hover:bg-emerald-600 dark:border-emerald-400 dark:bg-emerald-500 dark:text-emerald-950",
    zinc: "text-zinc-500 hover:bg-zinc-100 dark:hover:bg-zinc-800",
  };
  return (
    <div className="flex flex-col items-center gap-1.5">
      <button
        type="button"
        aria-label={label}
        onClick={onClick}
        className={cn(
          "grid place-items-center rounded-full border-2 bg-white shadow-[0_2px_0_0_rgba(6,37,36,0.15)] transition active:translate-y-px dark:border-zinc-700 dark:bg-zinc-900",
          small ? "size-12" : "size-16",
          tones[tone],
        )}
      >
        {children}
      </button>
      <span className="text-xs font-bold text-zinc-500">{label}</span>
    </div>
  );
}
