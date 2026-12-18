"use client";

import { Suspense, useEffect, useMemo, useRef, useState, type ChangeEvent, type DragEvent } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { AnimatePresence, m as motion } from "framer-motion";
import {
  Camera,
  CloudOff,
  ImageUp,
  Lightbulb,
  LoaderCircle,
  Minus,
  Pencil,
  PencilLine,
  Plus,
  Receipt,
  RotateCcw,
  Store,
  Trash2,
} from "lucide-react";
import { toast } from "sonner";
import { useItemDialog } from "@/components/item-dialog";
import { ReceiptQueueList } from "@/components/receipt-queue-list";
import { Badge, Button, MoneyInput } from "@/components/ui";
import { useAuth } from "@/lib/auth";
import { compressImage } from "@/lib/image";
import { aliasKey, saveAliases, useInventory, useItems } from "@/lib/inventory";
import { useOnline } from "@/lib/offline";
import { RECEIPT_EVENT, takePendingReceipt } from "@/lib/capture-handoff";
import { useShoppingActions } from "@/lib/shopping";
import { trackingOf } from "@/lib/stock";
import { enqueueReceipt, loadQueuedReceipt, removeQueuedReceipt } from "@/lib/receipt-queue";
import { ScanError, aliasesToSave, isGeneric, isRenamed, matchKitchen, scanReceipt, splitResult, toReviewRows, type ReceiptMeta, type ReviewRow } from "@/lib/scan";
import { supabase } from "@/lib/supabase";
import { CATEGORIES, LOCATIONS, LOCATION_LABEL, type Item, type StorageLocation } from "@/lib/types";
import { cn, emojiFor, formatMoney, formatQty, mergeKey, todayISO } from "@/lib/utils";

type Stage = "pick" | "reading" | "review";

const EMPTY_META: ReceiptMeta = { store: null, date: null, total: null };
const READING_STEPS = ["Reading your receipt…", "Decoding abbreviations…", "Sorting into fridge, freezer & pantry…", "Almost there…"];

export default function ScanPage() {
  // useSearchParams needs a Suspense boundary in the Next.js app router.
  return (
    <Suspense fallback={null}>
      <ScanScreen />
    </Suspense>
  );
}

function ScanScreen() {
  const router = useRouter();
  const reviewId = useSearchParams().get("review");
  const { user } = useAuth();
  const { data: items = [] } = useItems();
  const inv = useInventory();
  const shopping = useShoppingActions();
  const online = useOnline();
  const { openItem } = useItemDialog();

  const [stage, setStage] = useState<Stage>("pick");
  const [preview, setPreview] = useState<string | null>(null);
  const [meta, setMeta] = useState<ReceiptMeta>(EMPTY_META);
  const [rows, setRows] = useState<ReviewRow[]>([]);
  const [queuedId, setQueuedId] = useState<string | null>(null); // set when reviewing a saved receipt
  const [capturedOn, setCapturedOn] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [dragging, setDragging] = useState(false);
  const blobRef = useRef<Blob | null>(null);
  const cameraRef = useRef<HTMLInputElement>(null);
  const uploadRef = useRef<HTMLInputElement>(null);

  const existing = useMemo(() => new Map(items.map((i) => [mergeKey(i.name, i.location), i])), [items]);
  const selected = rows.filter((r) => r.include);
  const selectedTotal = selected.reduce((s, r) => s + (r.price ?? 0), 0);
  const stores = useMemo(
    () => [...new Set(items.map((i) => i.last_store).filter((s): s is string => !!s))].sort(),
    [items],
  );
  // Suggestions while renaming a line: what's already in your kitchen, so it tops up the same item
  const kitchenNames = useMemo(() => [...new Set(items.map((i) => i.name))].sort((a, b) => a.localeCompare(b)), [items]);

  useEffect(() => () => void (preview && URL.revokeObjectURL(preview)), [preview]);

  // A photo taken with the + camera: read it straight away.
  useEffect(() => {
    const pickUp = () => {
      const file = takePendingReceipt();
      if (file) void handleFile({ target: { files: [file] as unknown as FileList } });
    };
    pickUp();
    window.addEventListener(RECEIPT_EVENT, pickUp);
    return () => window.removeEventListener(RECEIPT_EVENT, pickUp);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Open a saved receipt for review: /scan?review=<id>
  useEffect(() => {
    if (!reviewId) return;
    let cancelled = false;
    void loadQueuedReceipt(reviewId).then((rec) => {
      if (cancelled) return;
      if (!rec || rec.status !== "ready" || !rec.rows) {
        router.replace("/scan");
        return;
      }
      blobRef.current = rec.image;
      setPreview(URL.createObjectURL(rec.image));
      setMeta(rec.meta ?? EMPTY_META);
      setRows(rec.rows);
      setQueuedId(rec.id);
      setCapturedOn(rec.captured_on);
      setStage("review");
    });
    return () => {
      cancelled = true;
    };
  }, [reviewId, router]);

  function reset() {
    setStage("pick");
    setPreview(null);
    setMeta(EMPTY_META);
    setRows([]);
    setQueuedId(null);
    setCapturedOn(null);
    blobRef.current = null;
    if (reviewId) router.replace("/scan");
  }

  async function saveForLater(image: Blob, reason: string, when = "when you're back online") {
    if (!user) return;
    try {
      await enqueueReceipt(user.id, image);
      toast.success("Receipt saved", { description: `${reason}. It'll be scanned automatically ${when}.` });
    } catch (err) {
      toast.error("Couldn't save the photo", { description: err instanceof Error ? err.message : undefined });
    }
  }

  async function handleFile(e: ChangeEvent<HTMLInputElement> | { target: { files: FileList | null; value?: string } }) {
    const file = e.target.files?.[0];
    if ("value" in e.target) e.target.value = ""; // allow picking the same photo again
    if (!file) return;
    if (!file.type.startsWith("image/") && !/\.(heic|heif)$/i.test(file.name)) {
      toast.error("Please choose a photo of your receipt");
      return;
    }

    // No signal: save the photo now, scan it later.
    if (!navigator.onLine) {
      await saveForLater(await compressImage(file), "You're offline");
      return;
    }

    setPreview(URL.createObjectURL(file));
    setStage("reading");
    const image = await compressImage(file);
    blobRef.current = image;
    try {
      const result = await scanReceipt(image);
      setMeta(splitResult(result));
      setRows(await toReviewRows(result));
      setStage("review");
    } catch (err) {
      reset();
      if (err instanceof ScanError && err.kind === "limited") {
        // Daily allowance used up: keep the photo and scan it once the limit resets.
        await saveForLater(image, "You've reached today's scan limit", "tomorrow");
        return;
      }
      if (err instanceof ScanError && (err.kind === "offline" || err.kind === "temporary")) {
        // Weak signal in the store or AI busy: don't make them retake the photo.
        await saveForLater(image, err.kind === "offline" ? "The connection dropped" : "The scanner is busy");
        return;
      }
      toast.error(err instanceof Error ? err.message : "Scan failed");
    }
  }

  const patch = (key: string, p: Partial<ReviewRow>) => setRows((rs) => rs.map((r) => (r.key === key ? { ...r, ...p } : r)));

  async function save() {
    const unnamed = rows.filter((r) => r.include && !r.name.trim());
    if (unnamed.length) {
      toast.error(unnamed.length === 1 ? "One ticked item has no name" : `${unnamed.length} ticked items have no name`, {
        description: "Type a name, or untick it to leave it out.",
      });
      document.getElementById(`name-${unnamed[0].key}`)?.focus();
      return;
    }
    const chosen = rows.filter((r) => r.include);
    if (!chosen.length || !user) return void toast.error("Select at least one item");
    setSaving(true);
    try {
      // The receipt's own date if it has one, else the day the photo was taken.
      const purchased = meta.date ?? capturedOn ?? todayISO();

      // Receipt record is best effort and never blocks adding items.
      let receiptId: string | null = null;
      if (navigator.onLine) {
        const { data } = await supabase
          .from("receipts")
          .insert({ store: meta.store?.trim() || null, purchased_at: meta.date ?? capturedOn, total: meta.total, raw: { items: rows } })
          .select("id")
          .single();
        receiptId = (data as { id: string } | null)?.id ?? null;
      }

      // Saved on this device instantly, synced in the background (also if the signal drops right now).
      const result = inv.add(
        chosen.map((r) => ({
          name: r.name.trim(),
          quantity: r.quantity,
          unit: r.unit,
          category: r.category,
          location: r.location,
          purchase_date: purchased,
          expiry_date: null, // use-by dates aren't printed on receipts, so we don't guess them
          receipt_id: receiptId,
          // Purchase history: store for every line, price per pack (or per kg) and the line total
          store: meta.store,
          total_price: r.price,
          price: r.price != null && r.quantity > 0 ? r.price / r.quantity : null,
        })),
      );
      if (receiptId && blobRef.current) uploadReceiptPhoto(receiptId, blobRef.current);
      if (queuedId) void removeQueuedReceipt(queuedId);
      // Remembered for next time, except lines you said not to (e.g. a generic name the store uses for several things)
      void saveAliases(aliasesToSave(chosen)).catch(() => {});
      const ticked = shopping.removeBought(chosen.map((r) => r.name.trim()));
      toast.success(`Added ${result.inserted} new item${result.inserted === 1 ? "" : "s"}${result.merged ? `, topped up ${result.merged}` : ""}`, {
        description: ticked ? `Ticked ${ticked} off your shopping list` : undefined,
      });
      router.push("/");
    } catch (err) {
      toast.error("Couldn't add items", { description: err instanceof Error ? err.message : undefined });
    } finally {
      setSaving(false);
    }
  }

  function discardQueued() {
    if (!queuedId) return;
    void removeQueuedReceipt(queuedId);
    toast("Saved receipt deleted");
    reset();
  }

  return (
    <div>
      <input ref={cameraRef} type="file" accept="image/*" capture="environment" hidden onChange={handleFile} />
      <input ref={uploadRef} type="file" accept="image/*,.heic,.heif" hidden onChange={handleFile} />

      <AnimatePresence mode="wait">
        {stage === "pick" && (
          <motion.div key="pick" initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }}>
            <h1 className="pt-2 font-display text-4xl font-extrabold leading-[0.98] tracking-[-0.045em] md:pt-0 md:text-5xl">Scan a receipt</h1>
            <p className="mt-1.5 text-sm text-zinc-500">Snap or upload a receipt. We&apos;ll pull out every item so you can check it before adding.</p>

            {!online && (
              <div className="mt-6 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-amber-200 bg-amber-50 p-4 dark:border-amber-500/20 dark:bg-amber-500/10">
                <div className="min-w-0 flex-1">
                  <p className="flex items-center gap-2 font-medium text-amber-900 dark:text-amber-200">
                    <CloudOff className="size-4" /> You&apos;re offline. Snap it anyway.
                  </p>
                  <p className="mt-1 text-sm text-amber-900/80 dark:text-amber-200/80">
                    Photos are saved on this device and scanned automatically when you&apos;re back online. You can also add items by hand.
                  </p>
                </div>
                <Button size="sm" variant="secondary" onClick={() => openItem()}>
                  <PencilLine className="size-4" /> Add by hand
                </Button>
              </div>
            )}

            <div
              onDragOver={(e) => {
                e.preventDefault();
                setDragging(true);
              }}
              onDragLeave={() => setDragging(false)}
              onDrop={(e: DragEvent) => {
                e.preventDefault();
                setDragging(false);
                void handleFile({ target: { files: e.dataTransfer.files } });
              }}
              className={cn(
                "mt-6 flex flex-col items-center rounded-2xl border-2 border-dashed bg-white px-6 py-12 text-center shadow-[4px_4px_0_0_rgba(6,37,36,0.06)] transition dark:bg-zinc-900 dark:shadow-[4px_4px_0_0_rgba(0,0,0,0.3)]",
                dragging ? "border-emerald-600 bg-emerald-50/50 dark:border-emerald-400 dark:bg-emerald-500/5" : "border-zinc-300 dark:border-zinc-700",
              )}
            >
              <span className="grid size-16 place-items-center rounded-xl bg-amber-100 text-amber-800 dark:bg-amber-400/15 dark:text-amber-300">
                <Receipt className="size-8" aria-hidden />
              </span>
              <p className="mt-4 font-display text-lg font-extrabold tracking-tight">{online ? "Take a photo of your receipt" : "Take a photo now, scan it later"}</p>
              <p className="mt-1 hidden text-sm text-zinc-500 md:block">…or drag an image here</p>
              <div className="mt-6 flex w-full max-w-xs flex-col gap-2 sm:max-w-none sm:flex-row sm:justify-center">
                <Button size="lg" onClick={() => cameraRef.current?.click()}>
                  <Camera className="size-5" /> Take photo
                </Button>
                <Button size="lg" variant="secondary" onClick={() => uploadRef.current?.click()}>
                  <ImageUp className="size-5" /> Upload image
                </Button>
              </div>
            </div>

            <ReceiptQueueList onReview={(id) => router.push(`/scan?review=${id}`)} />

            <div className="mt-6 rounded-2xl bg-amber-50 p-4 text-sm text-amber-900 dark:bg-amber-500/10 dark:text-amber-200">
              <p className="flex items-center gap-2 font-medium">
                <Lightbulb className="size-4" /> For best results
              </p>
              <ul className="mt-2 list-disc space-y-1 pl-5 text-amber-900/80 dark:text-amber-200/80">
                <li>Lay the receipt flat in good light</li>
                <li>Fit the whole width in the frame</li>
                <li>Very long receipt? Scan it in two parts</li>
              </ul>
            </div>
          </motion.div>
        )}

        {stage === "reading" && preview && (
          <motion.div key="reading" initial={{ opacity: 0, scale: 0.98 }} animate={{ opacity: 1, scale: 1 }} exit={{ opacity: 0 }} className="mx-auto max-w-sm pt-6">
            <div className="relative overflow-hidden rounded-2xl border-2 border-emerald-950/80 bg-white shadow-[5px_5px_0_0_rgba(6,37,36,0.15)] dark:border-zinc-700 dark:bg-zinc-900">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={preview} alt="Your receipt" className="max-h-[60dvh] w-full object-contain" />
              <motion.div
                className="absolute inset-x-0 h-24 bg-linear-to-b from-transparent via-emerald-400/30 to-emerald-400/60"
                initial={{ top: "-25%" }}
                animate={{ top: "100%" }}
                transition={{ duration: 1.6, repeat: Infinity, ease: "easeInOut" }}
              >
                <div className="absolute inset-x-0 bottom-0 h-0.5 bg-emerald-400 shadow-[0_0_16px_4px_color-mix(in_oklab,var(--color-emerald-400)_60%,transparent)]" />
              </motion.div>
            </div>
            <ReadingText />
          </motion.div>
        )}

        {stage === "review" && (
          <motion.div key="review" initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }}>
            <div className="flex items-start gap-4 pt-2 md:pt-0">
              {preview && (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={preview} alt="" className="h-20 w-16 shrink-0 rounded-xl border border-zinc-200 object-cover dark:border-zinc-800" />
              )}
              <div className="min-w-0 flex-1">
                <h1 className="font-display text-3xl font-extrabold leading-none tracking-[-0.04em]">Check your items</h1>
                <div className="mt-2 flex flex-wrap items-center gap-x-2 gap-y-1 text-sm text-zinc-500">
                  <label className="flex items-center gap-1.5 rounded-full border border-zinc-200 bg-white py-1 pl-2.5 pr-3 focus-within:border-emerald-500 dark:border-zinc-700 dark:bg-zinc-900">
                    <Store className="size-3.5 shrink-0 text-zinc-500" />
                    <input
                      aria-label="Store"
                      list="pp-review-stores"
                      value={meta.store ?? ""}
                      placeholder="Add store"
                      onChange={(e) => setMeta((m) => ({ ...m, store: e.target.value || null }))}
                      className="w-32 bg-transparent text-sm font-medium text-zinc-800 outline-none placeholder:font-normal placeholder:text-zinc-500 dark:text-zinc-100"
                    />
                  </label>
                  <datalist id="pp-review-stores">
                    {stores.map((s) => (
                      <option key={s} value={s} />
                    ))}
                  </datalist>
                  <span>{meta.date ?? (capturedOn ? `photo taken ${capturedOn}` : "today")}</span>
                  {meta.total != null && <span>· {formatMoney(meta.total)} total</span>}
                </div>
                <div className="mt-1 flex flex-wrap gap-x-4">
                  <button
                    type="button"
                    className="text-sm font-medium text-emerald-600 dark:text-emerald-400"
                    onClick={() => setRows((rs) => rs.map((r) => ({ ...r, include: selected.length !== rs.length })))}
                  >
                    {selected.length === rows.length ? "Deselect all" : "Select all"}
                  </button>
                  {queuedId && (
                    <button type="button" className="inline-flex items-center gap-1 text-sm font-medium text-rose-700 dark:text-rose-400" onClick={discardQueued}>
                      <Trash2 className="size-3.5" /> Discard receipt
                    </button>
                  )}
                </div>
              </div>
            </div>

            <datalist id="pp-kitchen-names">
              {kitchenNames.map((n) => (
                <option key={n} value={n} />
              ))}
            </datalist>
            <ul className="mt-5 space-y-2">
              {rows.map((r) => {
                const have = existing.get(mergeKey(r.name, r.location));
                const renamed = isRenamed(r);
                const generic = isGeneric(r, rows);
                const sameLines = generic ? rows.filter((x) => aliasKey(x.raw_text) === aliasKey(r.raw_text)).length : 0;
                return (
                  <li
                    key={r.key}
                    className={cn(
                      "rounded-2xl border border-zinc-200/80 bg-white p-3 transition dark:border-zinc-800 dark:bg-zinc-900",
                      !r.include && "opacity-50",
                    )}
                  >
                    <div className="flex items-center gap-3">
                      <input
                        type="checkbox"
                        aria-label={`Include ${r.name}`}
                        checked={r.include}
                        onChange={(e) => patch(r.key, { include: e.target.checked })}
                        className="size-5 shrink-0 accent-emerald-600"
                      />
                      <span className="text-2xl">{emojiFor(r.name, r.category)}</span>
                      <label
                        className={cn(
                          "group flex min-w-0 flex-1 cursor-text items-center gap-1.5 rounded-lg border px-2 transition",
                          "border-transparent hover:border-zinc-200 focus-within:border-emerald-500 focus-within:bg-white",
                          "dark:hover:border-zinc-700 dark:focus-within:bg-zinc-950",
                          !r.name.trim() && r.include && "border-rose-300 dark:border-rose-500/40",
                        )}
                      >
                        <input
                          id={`name-${r.key}`}
                          aria-label={r.raw_text ? `Name for “${r.raw_text}”` : "Item name"}
                          list="pp-kitchen-names"
                          autoComplete="off"
                          enterKeyHint="done"
                          placeholder="Name this item"
                          value={r.name}
                          onChange={(e) => patch(r.key, { name: e.target.value })}
                          onBlur={() => {
                            // Renamed to something already in your kitchen: use its spelling, category and place, so it tops it up
                            const m = isRenamed(r) ? matchKitchen(r, items) : null;
                            if (m) patch(r.key, m);
                          }}
                          onKeyDown={(e) => {
                            if (e.key === "Enter") e.currentTarget.blur();
                            if (e.key === "Escape" && r.suggested !== undefined) {
                              e.stopPropagation();
                              patch(r.key, { name: r.suggested });
                            }
                          }}
                          className="min-w-0 flex-1 bg-transparent py-1 text-base font-medium outline-none placeholder:font-normal placeholder:text-zinc-500"
                        />
                        <Pencil className="size-3.5 shrink-0 text-zinc-500 transition group-focus-within:opacity-0" aria-hidden />
                      </label>
                      <div className="flex shrink-0 items-center rounded-full bg-zinc-100 p-0.5 dark:bg-zinc-800">
                        <button type="button" aria-label="Decrease" className="grid size-7 place-items-center rounded-full" onClick={() => patch(r.key, { quantity: Math.max(0.01, r.quantity - 1) })}>
                          <Minus className="size-3.5" />
                        </button>
                        <span className="w-7 text-center text-sm font-semibold tabular-nums">{formatQty(r.quantity)}</span>
                        <button type="button" aria-label="Increase" className="grid size-7 place-items-center rounded-full" onClick={() => patch(r.key, { quantity: r.quantity + 1 })}>
                          <Plus className="size-3.5" />
                        </button>
                      </div>
                    </div>
                    <div className="mt-2 flex flex-wrap items-center gap-2 pl-8 text-xs">
                      <span className="max-w-full truncate font-mono text-zinc-500">{r.raw_text}</span>
                      <MiniSelect value={r.location} onChange={(v) => patch(r.key, { location: v as StorageLocation })} options={LOCATIONS.map((l) => [l, LOCATION_LABEL[l]])} />
                      <MiniSelect value={r.category} onChange={(v) => patch(r.key, { category: v })} options={CATEGORIES.map((c) => [c, c])} />
                      {have && <Badge tone="emerald">{restockText(have)}</Badge>}
                      <MoneyInput size="sm" className="ml-auto" label={`Price paid for ${r.name}`} value={r.price} onChange={(v) => patch(r.key, { price: v })} />
                    </div>
                    {(renamed || generic) && r.raw_text.trim() && (
                      <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1.5 pl-8 text-xs text-zinc-600 dark:text-zinc-400">
                        {renamed && r.suggested && (
                          <button
                            type="button"
                            onPointerDown={(e) => e.preventDefault() /* keep the name field from blurring and matching first */}
                            onClick={() => patch(r.key, { name: r.suggested })}
                            className="inline-flex items-center gap-1 font-medium hover:text-zinc-900 dark:hover:text-zinc-100"
                          >
                            <RotateCcw className="size-3" /> Back to “{r.suggested}”
                          </button>
                        )}
                        <label className="inline-flex items-center gap-1.5">
                          <input
                            type="checkbox"
                            checked={r.remember !== false}
                            onChange={(e) => patch(r.key, { remember: e.target.checked })}
                            className="size-3.5 accent-emerald-600"
                          />
                          Next time, read “{r.raw_text}” as {r.name.trim() ? `“${r.name.trim()}”` : "this"}
                        </label>
                        {generic && (
                          <span className="text-amber-800 dark:text-amber-300">
                            On {sameLines} lines of this receipt, so it&apos;s probably a generic name
                          </span>
                        )}
                      </div>
                    )}
                  </li>
                );
              })}
            </ul>

            <div className="sticky bottom-[calc(5rem_+_env(safe-area-inset-bottom))] mt-4 flex items-center gap-2 rounded-2xl border border-zinc-200 bg-white/[0.97] p-2 shadow-xl md:bottom-4 dark:border-zinc-800 dark:bg-zinc-900/[0.97]">
              <Button variant="ghost" onClick={reset}>
                <RotateCcw className="size-4" /> {queuedId ? "Later" : "Rescan"}
              </Button>
              <Button size="lg" className="flex-1" disabled={saving || !selected.length} onClick={save}>
                {saving && <LoaderCircle className="size-4 animate-spin" />}
                Add {selected.length} item{selected.length === 1 ? "" : "s"}
                {selectedTotal > 0 && <span className="font-normal opacity-80">· {formatMoney(selectedTotal)}</span>}
              </Button>
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

function ReadingText() {
  const [step, setStep] = useState(0);
  useEffect(() => {
    const t = setInterval(() => setStep((s) => Math.min(s + 1, READING_STEPS.length - 1)), 1600);
    return () => clearInterval(t);
  }, []);
  return (
    <div className="mt-6 text-center">
      <p className="flex items-center justify-center gap-2 font-medium">
        <LoaderCircle className="size-4 animate-spin text-emerald-600" /> {READING_STEPS[step]}
      </p>
      <p className="mt-1 text-sm text-zinc-500">Usually takes a few seconds</p>
    </div>
  );
}

function MiniSelect({ value, onChange, options }: { value: string; onChange: (v: string) => void; options: [string, string][] }) {
  return (
    <select
      value={value}
      onChange={(e) => onChange(e.target.value)}
      className="rounded-full border border-zinc-200 bg-zinc-50 px-2 py-0.5 text-xs text-zinc-700 outline-none focus:border-emerald-500 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-200"
    >
      {options.map(([v, label]) => (
        <option key={v} value={v}>
          {label}
        </option>
      ))}
    </select>
  );
}

/** Uploads the receipt photo in the background so you don't wait for it. */
function uploadReceiptPhoto(receiptId: string, blob: Blob) {
  // Named after the receipt: everyone who can see the receipt can see its photo (storage policies in schema.sql).
  const path = `${receiptId}.jpg`;
  void supabase.storage
    .from("receipts")
    .upload(path, blob, { contentType: "image/jpeg" })
    .then(({ error }) => (error ? undefined : supabase.from("receipts").update({ image_path: path }).eq("id", receiptId)));
}

/** What adding this line will do to the item you already have. */
function restockText(have: Item) {
  const qty = Number(have.quantity) || 0;
  switch (trackingOf(have)) {
    case "perishable":
      return qty > 0 ? "Replaces the one at home" : "Back in stock";
    case "staple":
      return "Refills to Full";
    default:
      return qty > 0 ? `Have ${formatQty(qty)}, will top up` : "Back in stock";
  }
}
