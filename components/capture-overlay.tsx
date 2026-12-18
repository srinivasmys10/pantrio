"use client";

import { useEffect, useMemo, useRef, useState} from "react";
import { usePathname, useRouter } from "next/navigation";
import { m as motion } from "framer-motion";
import { Barcode, Camera, ImageUp, Keyboard, LoaderCircle, Mic, PencilLine, Receipt, RotateCcw, ShoppingBasket, X } from "lucide-react";
import { lookupBarcode, type Product } from "@/lib/barcode";
import { setPendingReceipt } from "@/lib/capture-handoff";
import { planCommand, type Plan } from "@/lib/commands";
import { buzz } from "@/lib/haptics";
import { useItems } from "@/lib/inventory";
import { useOnline } from "@/lib/offline";
import { useQuickActions } from "@/lib/quick-actions";
import { speechCtor, speechError, type SpeechRec } from "@/lib/speech";
import type { Item } from "@/lib/types";
import { cn } from "@/lib/utils";
import { amountText } from "@/lib/answer";
import { useItemDialog } from "./item-dialog";
import { FoodDisc, ItemPhoto } from "./item-photo";
import { requestDictation } from "./dictate-recipe";
import { requestPhotoRecipe } from "./photo-recipe";
import { PlanPreview } from "./plan-preview";
import { FADE, SHEET_IN, SHEET_OUT, useFocusTrap, useSheetBehaviour } from "./sheet";
import { Button } from "./ui";

import type { CaptureMode } from "./capture";

const MODES: { id: CaptureMode; label: string; icon: typeof Receipt }[] = [
  { id: "receipt", label: "Receipt", icon: Receipt },
  { id: "barcode", label: "Barcode", icon: Barcode },
  { id: "voice", label: "Voice", icon: Mic },
  { id: "type", label: "Type", icon: Keyboard },
];

export function CaptureOverlay({ mode, onMode, onClose }: { mode: CaptureMode; onMode: (m: CaptureMode) => void; onClose: () => void }) {
  const { openItem } = useItemDialog();

  const present = useSheetBehaviour(onClose); // page behind doesn't scroll; Escape closes
  const trap = useFocusTrap<HTMLDivElement>(present);

  return (
    <>
      <motion.div
        className={cn("fixed inset-0 z-[59] hidden bg-zinc-950/55 md:block", !present && "pointer-events-none")}
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        exit={{ opacity: 0 }}
        transition={FADE}
        onClick={onClose}
        aria-hidden
      />
      <motion.div
        ref={trap}
        role="dialog"
        aria-modal="true"
        aria-label="Add to Pantrio"
        tabIndex={-1}
        initial={{ opacity: 0, y: 20 }}
        animate={{ opacity: 1, y: 0, transition: SHEET_IN }}
        exit={{ opacity: 0, y: 20, transition: SHEET_OUT }}
        className={cn(
          "fixed inset-0 z-[60] flex flex-col bg-emerald-950 text-emerald-50 outline-none md:inset-y-8 md:left-1/2 md:w-[600px] md:-translate-x-1/2 md:overflow-hidden md:rounded-2xl md:border-2 md:border-emerald-100/15 md:shadow-2xl",
          !present && "pointer-events-none",
        )}
      >
        <div className="flex items-center justify-between gap-2 px-4 pb-2 pt-[max(1rem,env(safe-area-inset-top))]">
          <button type="button" onClick={onClose} aria-label="Close" className="grid size-10 place-items-center rounded-full bg-white/10 transition hover:bg-white/20">
            <X className="size-5" />
          </button>
          <span className="font-bold">{MODES.find((m) => m.id === mode)?.label}</span>
          <button
            type="button"
            onClick={() => {
              onClose();
              openItem();
            }}
            className="inline-flex h-10 items-center gap-1.5 rounded-full bg-white/10 px-3 text-sm font-bold transition hover:bg-white/20"
          >
            <PencilLine className="size-4" /> Form
          </button>
        </div>

        <div
          id="capture-panel"
          role="tabpanel"
          aria-labelledby={`capture-tab-${mode}`}
          className="relative flex min-h-0 flex-1 flex-col items-center justify-center overflow-y-auto overscroll-contain px-5 py-3"
        >
          {mode === "receipt" && <ReceiptMode onClose={onClose} />}
          {mode === "barcode" && <BarcodeMode onClose={onClose} />}
          {mode === "voice" && <VoiceMode onClose={onClose} onType={() => onMode("type")} />}
          {mode === "type" && <TypeMode onClose={onClose} />}
        </div>

        <div className="flex justify-center px-4 pb-[max(1.25rem,env(safe-area-inset-bottom))] pt-3">
          <div role="tablist" aria-label="How to add" className="flex gap-1 rounded-full bg-white/10 p-1">
            {MODES.map(({ id, label, icon: Icon }, i) => (
              <button
                key={id}
                id={`capture-tab-${id}`}
                type="button"
                role="tab"
                aria-selected={mode === id}
                aria-controls="capture-panel"
                tabIndex={mode === id ? 0 : -1}
                onClick={() => onMode(id)}
                onKeyDown={(e) => {
                  const last = MODES.length - 1;
                  let next = -1;
                  if (e.key === "ArrowRight") next = i === last ? 0 : i + 1;
                  else if (e.key === "ArrowLeft") next = i === 0 ? last : i - 1;
                  else if (e.key === "Home") next = 0;
                  else if (e.key === "End") next = last;
                  if (next < 0) return;
                  e.preventDefault();
                  onMode(MODES[next].id);
                  e.currentTarget.parentElement?.querySelectorAll<HTMLElement>('[role="tab"]')[next]?.focus();
                }}
                className={cn(
                  "inline-flex items-center gap-1.5 rounded-full px-3 py-2 text-sm font-bold transition",
                  mode === id ? "bg-white text-zinc-900" : "text-white/70 hover:text-white",
                )}
              >
                <Icon className="size-4" /> {label}
              </button>
            ))}
          </div>
        </div>
      </motion.div>
    </>
  );
}

/* ---------------------------------------------------------------- receipt */

function ReceiptMode({ onClose }: { onClose: () => void }) {
  const router = useRouter();
  const pathname = usePathname();
  const online = useOnline();
  const camera = useRef<HTMLInputElement>(null);
  const upload = useRef<HTMLInputElement>(null);

  function pick(file?: File | null) {
    if (!file) return;
    buzz(20);
    setPendingReceipt(file);
    onClose();
    if (pathname !== "/scan") router.push("/scan");
  }

  return (
    <div className="flex w-full max-w-sm flex-col items-center text-center">
      <input ref={camera} type="file" accept="image/*" capture="environment" hidden onChange={(e) => pick(e.target.files?.[0])} />
      <input ref={upload} type="file" accept="image/*,.heic,.heif" hidden onChange={(e) => pick(e.target.files?.[0])} />
      <div className="relative grid aspect-[3/4] w-full max-w-[260px] place-items-center rounded-2xl border border-emerald-100/10 bg-gradient-to-b from-white/10 to-white/0">
        <div className="relative h-[78%] w-[62%] rounded-lg border-2 border-dashed border-white/50">
          <div className="absolute inset-x-4 inset-y-5 bg-[repeating-linear-gradient(to_bottom,rgba(255,255,255,.2)_0_3px,transparent_3px_14px)]" />
        </div>
      </div>
      <p className="mt-4 text-sm text-white/70">
        {online ? "Lay the receipt flat and fit the whole width in the frame." : "You're offline: the photo is saved and read when you're back online."}
      </p>
      <button type="button" onClick={() => camera.current?.click()} aria-label="Take photo" className="mt-5 grid size-[74px] place-items-center rounded-full border-4 border-white transition active:scale-95">
        <span className="grid size-14 place-items-center rounded-full bg-white text-zinc-900">
          <Camera className="size-6" />
        </span>
      </button>
      <button type="button" onClick={() => upload.current?.click()} className="mt-4 inline-flex items-center gap-2 text-sm font-bold text-white/80 hover:text-white">
        <ImageUp className="size-4" /> Upload a photo instead
      </button>
      <button
        type="button"
        onClick={() => {
          onClose();
          requestPhotoRecipe(router.push);
        }}
        className="mt-3 text-sm font-semibold text-white underline decoration-white/40 underline-offset-4 hover:decoration-white"
      >
        Photographing a recipe? Save it as a recipe
      </button>
    </div>
  );
}

/* ---------------------------------------------------------------- barcode */

type ScanState = "starting" | "scanning" | "denied" | "unsupported";

function BarcodeMode({ onClose }: { onClose: () => void }) {
  const video = useRef<HTMLVideoElement>(null);
  const [state, setState] = useState<ScanState>("starting");
  const [code, setCode] = useState<string | null>(null);
  const [manual, setManual] = useState("");

  useEffect(() => {
    if (code) return;
    let cancelled = false;
    let controls: { stop: () => void } | null = null;
    (async () => {
      if (!navigator.mediaDevices?.getUserMedia || !video.current) {
        setState("unsupported");
        return;
      }
      try {
        const { BrowserMultiFormatReader } = await import("@zxing/browser");
        const reader = new BrowserMultiFormatReader();
        const c = await reader.decodeFromConstraints(
          { video: { facingMode: { ideal: "environment" } }, audio: false },
          video.current,
          (result, _err, ctl) => {
            if (result && !cancelled) {
              ctl.stop();
              buzz(30);
              setCode(result.getText());
            }
          },
        );
        if (cancelled) c.stop();
        else {
          controls = c;
          setState("scanning");
        }
      } catch {
        if (!cancelled) setState("denied");
      }
    })();
    return () => {
      cancelled = true;
      controls?.stop();
    };
  }, [code]);

  if (code) return <BarcodeResult code={code} onRescan={() => setCode(null)} onClose={onClose} />;

  return (
    <div className="flex w-full max-w-sm flex-col items-center text-center">
      <div className="relative aspect-[3/4] w-full max-w-[300px] overflow-hidden rounded-2xl border border-emerald-100/15 bg-black">
        <video ref={video} playsInline muted className={cn("absolute inset-0 size-full object-cover", state !== "scanning" && "opacity-0")} />
        <div className="absolute inset-x-[12%] top-1/2 h-[30%] -translate-y-1/2 rounded-2xl border-2 border-white/70 shadow-[0_0_0_999px_rgba(0,0,0,.35)]">
          <div className="absolute inset-x-0 top-1/2 h-0.5 bg-amber-400 shadow-[0_0_12px_2px] shadow-amber-400 motion-safe:animate-pulse" />
        </div>
        {state !== "scanning" && (
          <div className="absolute inset-0 grid place-items-center p-6 text-sm text-white/80">
            {state === "starting" ? (
              <LoaderCircle className="size-6 animate-spin" />
            ) : state === "denied" ? (
              "Allow camera access to scan barcodes, or type the number below."
            ) : (
              "This browser can't use the camera here. Type the barcode number below."
            )}
          </div>
        )}
      </div>
      <p className="mt-4 text-sm text-white/70">Point at a barcode. Pantrio fills in the name, size and photo.</p>
      <form
        className="mt-4 flex w-full gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          const c = manual.replace(/\D/g, "");
          if (c.length >= 6) setCode(c);
        }}
      >
        <input
          inputMode="numeric"
          value={manual}
          onChange={(e) => setManual(e.target.value)}
          placeholder="Or type the barcode number"
          aria-label="Barcode number"
          className="h-11 min-w-0 flex-1 rounded-xl bg-white/10 px-3 text-base text-white outline-none placeholder:text-white/50 focus:bg-white/15 focus-visible:outline focus-visible:outline-2 focus-visible:outline-emerald-300"
        />
        <Button type="submit" disabled={manual.replace(/\D/g, "").length < 6}>
          Look up
        </Button>
      </form>
    </div>
  );
}

function BarcodeResult({ code, onRescan, onClose }: { code: string; onRescan: () => void; onClose: () => void }) {
  const { data: items = [] } = useItems();
  const { openItem } = useItemDialog();
  const qa = useQuickActions();
  const known = items.find((i) => i.barcode === code);
  const [product, setProduct] = useState<Product | null | undefined>(undefined);

  useEffect(() => {
    if (known) return;
    const ctrl = new AbortController();
    lookupBarcode(code, ctrl.signal)
      .then((p) => setProduct(p))
      .catch(() => !ctrl.signal.aborted && setProduct(null));
    return () => ctrl.abort();
  }, [code, known]);

  const card = "w-full max-w-sm rounded-2xl border border-emerald-100/15 bg-white p-5 text-emerald-950 dark:bg-zinc-900 dark:text-zinc-100";
  const done = (fn: () => void) => {
    fn();
    onClose();
  };

  if (known) return <KnownItem item={known} onRescan={onRescan} onClose={onClose} />;
  if (product === undefined)
    return (
      <div className="flex items-center gap-2 text-white/80">
        <LoaderCircle className="size-5 animate-spin" /> Looking up {code}…
      </div>
    );

  if (!product)
    return (
      <div className={card}>
        <p className="text-lg font-bold">We don&apos;t know this barcode yet</p>
        <p className="mt-1 text-sm text-zinc-500">{code} isn&apos;t in the product database. Add it once and Pantrio remembers it next time.</p>
        <div className="mt-5 flex gap-2">
          <Button variant="secondary" onClick={onRescan}>
            <RotateCcw className="size-4" /> Rescan
          </Button>
          <Button className="flex-1" onClick={() => done(() => openItem(undefined, { barcode: code }))}>
            <PencilLine className="size-4" /> Add it by hand
          </Button>
        </div>
      </div>
    );

  return (
    <div className={card}>
      <div className="flex items-center gap-4">
        <FoodDisc name={product.name} category={product.category} image={product.image} size={72} />
        <div className="min-w-0">
          <p className="text-lg font-bold leading-snug">{product.name}</p>
          <p className="text-sm text-zinc-500">{[product.brand, product.unit, product.category].filter(Boolean).join(" · ")}</p>
        </div>
      </div>
      <div className="mt-5 grid grid-cols-2 gap-2">
        <Button variant="secondary" onClick={() => done(() => qa.addToList(product.name))}>
          <ShoppingBasket className="size-4" /> Add to list
        </Button>
        <Button
          onClick={() =>
            done(() =>
              openItem(undefined, {
                name: product.name,
                unit: product.unit,
                category: product.category,
                location: product.location,
                barcode: product.code,
                image_url: product.image,
              }),
            )
          }
        >
          Add to kitchen
        </Button>
        <button type="button" onClick={onRescan} className="col-span-2 mt-1 text-sm font-bold text-zinc-500">
          Scan another
        </button>
      </div>
    </div>
  );
}

function KnownItem({ item, onRescan, onClose }: { item: Item; onRescan: () => void; onClose: () => void }) {
  const qa = useQuickActions();
  const { openItem } = useItemDialog();
  const done = (fn: () => void) => {
    fn();
    onClose();
  };
  return (
    <div className="w-full max-w-sm rounded-2xl border border-emerald-100/15 bg-white p-5 text-emerald-950 dark:bg-zinc-900 dark:text-zinc-100">
      <div className="flex items-center gap-4">
        <ItemPhoto item={item} size={76} />
        <div className="min-w-0">
          <p className="text-lg font-bold leading-snug">{item.name}</p>
          <p className="text-sm text-zinc-500">In your kitchen: {amountText(item)}</p>
        </div>
      </div>
      <p className="mt-4 text-sm font-semibold text-zinc-600 dark:text-zinc-300">Bought another, or is this one finished?</p>
      <div className="mt-3 grid grid-cols-2 gap-2">
        <Button variant="secondary" onClick={() => done(() => qa.finished(item))}>
          It&apos;s finished
        </Button>
        <Button
          onClick={() =>
            done(() =>
              qa.batch(`${item.name} restocked`, () =>
                qa.raw.addToKitchen([
                  {
                    name: item.name,
                    category: item.category,
                    quantity: 1,
                    unit: item.unit,
                    location: item.location,
                    expiry_date: null,
                    barcode: item.barcode,
                    image_url: item.image_url ?? null,
                  },
                ]),
              ),
            )
          }
        >
          Bought another
        </Button>
        <button type="button" onClick={() => done(() => openItem(item))} className="mt-1 text-sm font-bold text-zinc-500">
          Details
        </button>
        <button type="button" onClick={onRescan} className="mt-1 text-sm font-bold text-zinc-500">
          Scan another
        </button>
      </div>
    </div>
  );
}

/* ---------------------------------------------------------------- voice */

function VoiceMode({ onClose, onType }: { onClose: () => void; onType: () => void }) {
  const router = useRouter();
  const { data: items = [] } = useItems();
  const online = useOnline();
  const [phase, setPhase] = useState<"idle" | "listening" | "thinking" | "plan" | "error">("idle");
  const [said, setSaid] = useState("");
  const [plan, setPlan] = useState<Plan | null>(null);
  const [error, setError] = useState("");
  const rec = useRef<SpeechRec | null>(null);
  const Ctor = useMemo(speechCtor, []);

  useEffect(() => () => rec.current?.abort(), []);

  function listen() {
    if (!Ctor) return;
    buzz(15);
    const r = new Ctor();
    rec.current = r;
    r.lang = navigator.language || "en-AU";
    r.interimResults = true;
    r.continuous = false;
    let finalText = "";
    r.onresult = (e) => {
      let interim = "";
      for (let i = e.resultIndex; i < e.results.length; i++) {
        const res = e.results[i];
        if (res.isFinal) finalText += res[0].transcript;
        else interim += res[0].transcript;
      }
      setSaid((finalText + interim).trim());
    };
    r.onerror = (e) => {
      setError(speechError(e.error));
      setPhase("error");
    };
    r.onend = async () => {
      const text = finalText.trim();
      if (!text) {
        setPhase((p) => (p === "listening" ? "idle" : p));
        return;
      }
      setSaid(text);
      setPhase("thinking");
      setPlan(await planCommand(text, items));
      setPhase("plan");
    };
    setSaid("");
    setError("");
    setPhase("listening");
    r.start();
  }

  if (!Ctor)
    return (
      <div className="max-w-xs text-center">
        <p className="font-bold">Voice isn&apos;t available in this browser</p>
        <p className="mt-1 text-sm text-white/70">It works in Chrome, Edge and Safari. You can type it instead.</p>
        <Button className="mt-5" onClick={onType}>
          <Keyboard className="size-4" /> Type instead
        </Button>
      </div>
    );

  if (phase === "plan" && plan) return <PlanPreview plan={plan} dark onBack={() => setPhase("idle")} onDone={onClose} />;

  return (
    <div className="flex w-full max-w-sm flex-col items-center text-center">
      <p className="min-h-[4.5rem] font-display text-2xl leading-snug">{said ? `“${said}”` : phase === "idle" ? "" : "…"}</p>
      <button
        type="button"
        onClick={() => (phase === "listening" ? rec.current?.stop() : listen())}
        aria-label={phase === "listening" ? "Stop" : "Start speaking"}
        disabled={phase === "thinking" || !online}
        className={cn(
          "mt-4 grid size-28 place-items-center rounded-full text-white transition active:scale-95 disabled:opacity-50",
          phase === "listening" ? "bg-amber-500 shadow-[0_0_0_18px] shadow-amber-500/25" : "bg-emerald-600 shadow-[0_0_0_14px] shadow-emerald-600/25",
        )}
      >
        {phase === "thinking" ? <LoaderCircle className="size-10 animate-spin" /> : <Mic className="size-10" />}
      </button>
      <p className="mt-6 text-sm text-white/70">
        {!online
          ? "Voice needs internet."
          : phase === "listening"
            ? "Listening… tap to stop"
            : phase === "thinking"
              ? "Working out what to do…"
              : phase === "error"
                ? error
                : "Tap and say what you used or need, e.g. “used the last of the milk and add avocados to the list”."}
      </p>
      {phase === "idle" && (
        <button
          type="button"
          onClick={() => {
            onClose();
            requestDictation(router.push);
          }}
          className="mt-4 text-sm font-semibold text-white underline decoration-white/40 underline-offset-4 hover:decoration-white"
        >
          Saving a whole recipe? Dictate a recipe
        </button>
      )}
    </div>
  );
}

/* ---------------------------------------------------------------- type */

const EXAMPLES = ["add 2 avocados", "do I have rice?", "finished the milk", "bought bananas"];

function TypeMode({ onClose }: { onClose: () => void }) {
  const { data: items = [] } = useItems();
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [plan, setPlan] = useState<Plan | null>(null);
  const input = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!plan) input.current?.focus();
  }, [plan]);

  async function go(t: string) {
    const v = t.trim();
    if (!v) return;
    setBusy(true);
    setPlan(await planCommand(v, items));
    setBusy(false);
  }

  if (plan) return <PlanPreview plan={plan} dark onBack={() => setPlan(null)} onDone={onClose} />;

  return (
    <form
      className="flex w-full max-w-sm flex-col gap-3"
      onSubmit={(e) => {
        e.preventDefault();
        void go(text);
      }}
    >
      <p className="font-display text-2xl">Tell Pantrio what you did</p>
      <input
        ref={input}
        value={text}
        onChange={(e) => setText(e.target.value)}
        enterKeyHint="go"
        placeholder="add 2 avocados · finished the milk"
        aria-label="Tell Pantrio what you did"
        className="h-14 rounded-2xl bg-white px-4 text-lg font-bold text-zinc-900 outline-none placeholder:font-normal placeholder:text-zinc-500"
      />
      <div className="flex flex-wrap gap-2">
        {EXAMPLES.map((ex) => (
          <button key={ex} type="button" onClick={() => void go(ex)} className="rounded-full bg-white/10 px-3 py-1.5 text-sm font-bold text-white/80 transition hover:bg-white/20">
            {ex}
          </button>
        ))}
      </div>
      <Button type="submit" size="lg" disabled={!text.trim() || busy} className="mt-2">
        {busy && <LoaderCircle className="size-4 animate-spin" />} Continue
      </Button>
    </form>
  );
}
