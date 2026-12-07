"use client";

import { useEffect, useRef, useState, type DragEvent } from "react";
import { Camera, ImageUp, LoaderCircle, Plus, ScanText, X } from "lucide-react";
import { toast } from "sonner";
import { buzz } from "@/lib/haptics";
import { compressImage } from "@/lib/image";
import { useOnline } from "@/lib/offline";
import { useRecipeActions } from "@/lib/recipes";
import type { DictatedDraft, Recipe } from "@/lib/types";
import { cn } from "@/lib/utils";
import { RecipeForm } from "./recipe-form";
import { Sheet, SheetHeader } from "./sheet";
import { Button, Input, Label } from "./ui";

/* ---------------------------------------------------------------- opening it from anywhere */

export const PHOTO_EVENT = "pantrio:photo-recipe";

/** Opens "recipe from a photo": on the Recipes page straight away, from anywhere else via /recipes?photo=1. */
export function requestPhotoRecipe(push: (href: string) => void) {
  if (typeof window !== "undefined" && window.location.pathname === "/recipes") window.dispatchEvent(new Event(PHOTO_EVENT));
  else push("/recipes?photo=1");
}

/* ---------------------------------------------------------------- the sheet */

const MAX_PAGES = 4;
const TOTAL_BUDGET = 3.6 * 1024 * 1024; // stays under the server's 4 MB limit with room to spare

type Page = { id: string; blob: Blob; url: string };
let pageId = 0;

/** Big enough for small print and handwriting, small enough to send four pages at once. */
async function shrink(file: Blob, tight = false) {
  return tight ? compressImage(file, 1_400_000, 1800, 0.78) : compressImage(file, 2_200_000, 2400, 0.8);
}

const isImage = (f: File) => f.type.startsWith("image/") || /\.(heic|heif)$/i.test(f.name);

/**
 * Photograph a recipe (a cookbook page, a handwritten card, a magazine cutting) or pick a
 * screenshot. The AI copies it into a recipe; you check and fix it, then it's saved to your
 * recipes. Up to four photos when a recipe runs over several pages. The photos aren't kept.
 */
export function PhotoRecipeSheet({
  onClose,
  onSaved,
  saveLabel = "Save recipe",
}: {
  onClose: () => void;
  /** After saving. Return a line to show in the confirmation, e.g. "Added to Thu". */
  onSaved?: (recipe: Recipe) => string | void;
  saveLabel?: string;
}) {
  const online = useOnline();
  const actions = useRecipeActions();
  const [phase, setPhase] = useState<"pick" | "reading" | "review">("pick");
  const [pages, setPages] = useState<Page[]>([]);
  const [note, setNote] = useState("");
  const [adding, setAdding] = useState(false);
  const [draft, setDraft] = useState<DictatedDraft | null>(null);
  const [unclear, setUnclear] = useState<string[]>([]);
  const [others, setOthers] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [dragging, setDragging] = useState(false);
  const camera = useRef<HTMLInputElement>(null);
  const upload = useRef<HTMLInputElement>(null);
  const pagesRef = useRef(pages);
  pagesRef.current = pages;

  // Free the previews when the sheet closes
  useEffect(() => () => pagesRef.current.forEach((p) => URL.revokeObjectURL(p.url)), []);

  async function addFiles(list: FileList | File[] | null | undefined) {
    const files = Array.from(list ?? []).filter(isImage);
    if (!files.length) return;
    setError(null);
    const room = MAX_PAGES - pagesRef.current.length;
    if (room <= 0) return setError(`Up to ${MAX_PAGES} photos per recipe.`);
    if (files.length > room) toast(`Only the first ${room} photo${room === 1 ? "" : "s"} added`, { description: `Up to ${MAX_PAGES} per recipe.` });
    setAdding(true);
    buzz(15);
    try {
      const blobs = await Promise.all(files.slice(0, room).map((f) => shrink(f)));
      setPages((ps) => [...ps, ...blobs.map((blob) => ({ id: `p${pageId++}`, blob, url: URL.createObjectURL(blob) }))]);
    } finally {
      setAdding(false);
    }
  }

  function removePage(id: string) {
    setPages((ps) => {
      const gone = ps.find((p) => p.id === id);
      if (gone) URL.revokeObjectURL(gone.url);
      return ps.filter((p) => p.id !== id);
    });
  }

  // Paste a screenshot (laptops)
  useEffect(() => {
    if (phase !== "pick") return;
    const onPaste = (e: ClipboardEvent) => {
      const files = Array.from(e.clipboardData?.files ?? []).filter(isImage);
      if (files.length) {
        e.preventDefault();
        void addFiles(files);
      }
    };
    window.addEventListener("paste", onPaste);
    return () => window.removeEventListener("paste", onPaste);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [phase]);

  function onDrop(e: DragEvent) {
    e.preventDefault();
    setDragging(false);
    void addFiles(e.dataTransfer.files);
  }

  async function read() {
    if (!pages.length) return;
    setError(null);
    setPhase("reading");
    try {
      let blobs = pages.map((p) => p.blob);
      if (blobs.reduce((n, b) => n + b.size, 0) > TOTAL_BUDGET) blobs = await Promise.all(blobs.map((b) => shrink(b, true)));
      const res = await actions.readPhotos(blobs, note);
      setDraft(res.recipe);
      setUnclear(res.unclear);
      setOthers(res.others);
      setPhase("review");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn't read that photo. Try again.");
      setPhase("pick");
    }
  }

  async function save(d: DictatedDraft) {
    setSaving(true);
    try {
      const recipe = await actions.saveOwn(d, "photo");
      const extra = onSaved?.(recipe);
      toast.success(`${recipe.title} saved to your recipes`, { description: extra || "Find it under Recipes → Saved." });
      onClose();
    } catch (err) {
      toast.error("Couldn't save the recipe", { description: err instanceof Error ? err.message : undefined });
      setSaving(false);
    }
  }

  function close() {
    if (saving) return;
    if ((phase === "review" || pages.length > 0) && !window.confirm("Close without saving this recipe?")) return;
    onClose();
  }

  if (phase === "review" && draft) {
    const also = others.length ? ` Also on the page: ${others.join(", ")}. Take a separate photo to save ${others.length === 1 ? "it" : "those"}.` : "";
    return (
      <Sheet label="Check your recipe" onClose={close} className="sm:max-w-2xl">
        <RecipeForm
          draft={draft}
          heading="Check your recipe"
          intro={`Here's what Pantrio read from your photo${pages.length === 1 ? "" : "s"}. Check the amounts, then save.${also}`}
          unclear={unclear}
          saving={saving}
          saveLabel={saveLabel}
          blockedLabel={online ? null : "Needs internet"}
          back={{ label: "Photos", onClick: () => setPhase("pick") }}
          onChange={setDraft}
          onClose={close}
          onSave={(dr) => void save(dr)}
        />
      </Sheet>
    );
  }

  const reading = phase === "reading";
  const full = pages.length >= MAX_PAGES;

  return (
    <Sheet label="Recipe from a photo" onClose={close}>
      <SheetHeader title="Recipe from a photo" onClose={close} />
      <input
        ref={camera}
        type="file"
        accept="image/*"
        capture="environment"
        hidden
        onChange={(e) => {
          void addFiles(e.target.files);
          e.target.value = "";
        }}
      />
      <input
        ref={upload}
        type="file"
        accept="image/*,.heic,.heif"
        multiple
        hidden
        onChange={(e) => {
          void addFiles(e.target.files);
          e.target.value = "";
        }}
      />

      <div className="min-h-0 flex-1 overflow-y-auto px-5 pb-4 sm:px-6">
        <p className="text-sm text-zinc-500">
          A cookbook page, a handwritten card, a magazine cutting or a screenshot. If the recipe runs over two pages, add both, in order.
        </p>

        {pages.length === 0 ? (
          <div
            onDragOver={(e) => {
              e.preventDefault();
              setDragging(true);
            }}
            onDragLeave={() => setDragging(false)}
            onDrop={onDrop}
            className={cn(
              "mt-4 rounded-3xl border-2 border-dashed p-6 text-center transition",
              dragging ? "border-emerald-500 bg-emerald-50/60 dark:bg-emerald-500/10" : "border-zinc-200 dark:border-zinc-700",
            )}
          >
            <span className="mx-auto grid size-14 place-items-center rounded-2xl bg-orange-50 text-orange-600 dark:bg-orange-500/10 dark:text-orange-300">
              <ScanText className="size-7" />
            </span>
            <p className="mt-3 font-semibold">Lay the page flat, in good light</p>
            <p className="mt-1 text-sm text-zinc-500">Fit the whole recipe in the photo: the ingredients and the method.</p>
            <div className="mt-5 flex flex-col gap-2 sm:flex-row sm:justify-center">
              <Button onClick={() => camera.current?.click()} disabled={adding}>
                {adding ? <LoaderCircle className="size-4 animate-spin" /> : <Camera className="size-4" />} Take a photo
              </Button>
              <Button variant="secondary" onClick={() => upload.current?.click()} disabled={adding}>
                <ImageUp className="size-4" /> Choose photos
              </Button>
            </div>
            <p className="mt-3 hidden text-xs text-zinc-500 sm:block">You can also drop photos here, or paste a screenshot.</p>
          </div>
        ) : (
          <div className="mt-4" onDragOver={(e) => e.preventDefault()} onDrop={onDrop}>
            <ul className="grid grid-cols-2 gap-2 sm:grid-cols-4">
              {pages.map((p, i) => (
                <li key={p.id} className="relative overflow-hidden rounded-2xl border border-zinc-200 bg-zinc-50 dark:border-zinc-800 dark:bg-zinc-800/50">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={p.url} alt={`Page ${i + 1}`} className={cn("aspect-[3/4] w-full object-cover", reading && "animate-pulse")} />
                  <span className="absolute left-1.5 top-1.5 rounded-full bg-zinc-950/70 px-2 py-0.5 text-[11px] font-bold text-white">
                    {pages.length > 1 ? `Page ${i + 1}` : "Photo"}
                  </span>
                  {!reading && (
                    <button
                      type="button"
                      onClick={() => removePage(p.id)}
                      aria-label={`Remove page ${i + 1}`}
                      className="absolute right-1.5 top-1.5 grid size-7 place-items-center rounded-full bg-zinc-950/70 text-white transition hover:bg-zinc-950"
                    >
                      <X className="size-4" />
                    </button>
                  )}
                </li>
              ))}
              {!full && !reading && (
                <li>
                  <button
                    type="button"
                    onClick={() => camera.current?.click()}
                    disabled={adding}
                    className="flex aspect-[3/4] w-full flex-col items-center justify-center gap-1.5 rounded-2xl border-2 border-dashed border-zinc-200 text-sm font-semibold text-zinc-500 transition hover:border-emerald-500 hover:text-emerald-700 dark:border-zinc-700 dark:hover:text-emerald-400"
                  >
                    {adding ? <LoaderCircle className="size-5 animate-spin" /> : <Plus className="size-5" />}
                    Next page
                  </button>
                </li>
              )}
            </ul>
            {!full && !reading && (
              <button type="button" onClick={() => upload.current?.click()} className="mt-2 inline-flex items-center gap-1.5 text-xs font-semibold text-zinc-500 hover:text-zinc-800 dark:hover:text-zinc-200">
                <ImageUp className="size-3.5" /> Choose from photos instead
              </button>
            )}

            <div className="mt-4">
              <Label htmlFor="photo-note">More than one recipe on the page? (optional)</Label>
              <Input id="photo-note" maxLength={200} placeholder="e.g. the lemon cake, not the scones" value={note} disabled={reading} onChange={(e) => setNote(e.target.value)} />
            </div>
          </div>
        )}

        {error && (
          <p className="mt-3 rounded-2xl bg-rose-50 p-3 text-sm text-rose-800 dark:bg-rose-500/10 dark:text-rose-200" role="alert">
            {error}
          </p>
        )}
      </div>

      <div className="border-t border-zinc-100 px-5 py-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] sm:px-6 dark:border-zinc-800">
        <Button size="lg" className="w-full" onClick={() => void read()} disabled={!pages.length || reading || adding || !online}>
          {reading ? <LoaderCircle className="size-4 animate-spin" /> : <ScanText className="size-4" />}
          {reading ? "Reading your recipe…" : !online ? "Needs internet" : pages.length ? "Read recipe" : "Add a photo first"}
        </Button>
        <p className="mt-2 text-center text-xs text-zinc-500">You&apos;ll check it before it&apos;s saved. The photos aren&apos;t kept.</p>
      </div>
    </Sheet>
  );
}
