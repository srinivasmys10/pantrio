"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useState, type FormEvent, type ReactNode } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { Check, Minus, Plus, Repeat, ShoppingCart, Trash2, X } from "lucide-react";
import { toast } from "sonner";
import { useInventory, useItems } from "@/lib/inventory";
import { usePurchases } from "@/lib/purchases";
import { TRACKING_INFO, defaultTracking, purchasesSeen, spanText, stockOf } from "@/lib/stock";
import { isOnList, useShoppingActions, useShoppingList } from "@/lib/shopping";
import { CATEGORIES, LOCATIONS, LOCATION_LABEL, type Item, type NewItem, type StorageLocation, type Tracking } from "@/lib/types";
import { cn, emojiFor } from "@/lib/utils";
import { LOCATION_UI } from "./location-ui";
import { FoodDisc, ItemPhoto } from "./item-photo";
import { LevelButtons } from "./level-control";
import { PriceHistory } from "./price-history";
import { Button, Input, Label, MoneyInput, Select } from "./ui";

type Tab = "details" | "history";
/** Open the add/edit sheet. Pass `{ tab: "history" }` to jump straight to price history. */
type OpenItem = (item?: Item, preset?: Partial<NewItem>, opts?: { tab?: Tab }) => void;
const ItemDialogContext = createContext<{ openItem: OpenItem }>({ openItem: () => {} });
export const useItemDialog = () => useContext(ItemDialogContext);

export function ItemDialogProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<{ open: boolean; item?: Item; preset?: Partial<NewItem>; tab?: Tab }>({ open: false });
  const openItem = useCallback<OpenItem>((item, preset, opts) => setState({ open: true, item, preset, tab: opts?.tab }), []);
  const value = useMemo(() => ({ openItem }), [openItem]);

  return (
    <ItemDialogContext.Provider value={value}>
      {children}
      <AnimatePresence>
        {state.open && (
          <ItemDialog
            key={state.item?.id ?? "new"}
            item={state.item}
            preset={state.preset}
            initialTab={state.tab ?? "details"}
            onClose={() => setState({ open: false })}
          />
        )}
      </AnimatePresence>
    </ItemDialogContext.Provider>
  );
}

const Optional = () => <span className="font-normal normal-case tracking-normal text-zinc-400">(optional)</span>;

function ItemDialog({
  item,
  preset,
  initialTab,
  onClose,
}: {
  item?: Item;
  preset?: Partial<NewItem>;
  initialTab: Tab;
  onClose: () => void;
}) {
  const inv = useInventory();
  const [tab, setTab] = useState<Tab>(item ? initialTab : "details");
  const { purchases } = usePurchases(item?.id ?? null);
  const { data: list = [] } = useShoppingList();
  const shopping = useShoppingActions();
  const onList = !!item && isOnList(list, item.name);
  const { data: items = [] } = useItems();
  const stores = useMemo(
    () => [...new Set(items.map((i) => i.last_store).filter((s): s is string => !!s))].sort(),
    [items],
  );

  const [form, setForm] = useState({
    name: item?.name ?? preset?.name ?? "",
    quantity: String(item?.quantity ?? preset?.quantity ?? 1),
    unit: item?.unit ?? preset?.unit ?? "",
    category: item?.category ?? preset?.category ?? "Other",
    location: (item?.location ?? preset?.location ?? "pantry") as StorageLocation,
    expiry_date: item?.expiry_date ?? preset?.expiry_date ?? "",
    low_threshold: String(item?.low_threshold ?? 0),
    store: item?.last_store ?? preset?.store ?? "",
    price: (item?.last_price ?? preset?.price ?? null) as number | null,
    tracking: (item?.tracking ?? preset?.tracking ?? null) as Tracking | null, // null = automatic
    level: (item ? (stockOf(item).level ?? 1) : (preset?.level ?? 1)) as number,
  });
  const set = <K extends keyof typeof form>(key: K, value: (typeof form)[K]) => setForm((f) => ({ ...f, [key]: value }));
  const qty = Number(form.quantity) || 0;
  const autoTracking = defaultTracking(form.category, form.unit.trim() || null);
  const tracking = form.tracking ?? autoTracking;
  const isStaple = tracking === "staple";
  const initialLevel = item ? stockOf(item).level : null;

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    const overflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    window.addEventListener("keydown", onKey);
    return () => {
      document.body.style.overflow = overflow;
      window.removeEventListener("keydown", onKey);
    };
  }, [onClose]);

  function save(e: FormEvent) {
    e.preventDefault();
    const base = {
      name: form.name.trim(),
      quantity: Math.max(0, qty),
      unit: form.unit.trim() || null,
      category: form.category,
      location: form.location,
      expiry_date: form.expiry_date || null,
      low_threshold: Math.max(0, Number(form.low_threshold) || 0),
    };
    if (!base.name) return void toast.error("Give the item a name");

    // Saved instantly on this device; synced in the background (works offline too).
    if (item) {
      inv.update(item, { ...base, tracking: form.tracking, last_store: form.store.trim() || null, last_price: form.price });
      if (isStaple && (form.level !== initialLevel || item.level == null)) inv.setLevel({ ...item, ...base }, form.level);
    } else {
      const r = inv.add([
        {
          ...base,
          quantity: isStaple && form.level <= 0 ? 0 : base.quantity,
          store: form.store,
          price: form.price,
          tracking: form.tracking,
          level: isStaple ? form.level : null,
          barcode: preset?.barcode ?? null,
          image_url: preset?.image_url ?? null,
        },
      ]);
      toast.success(r.merged ? `Topped up your ${base.name}` : `${base.name} added`);
    }
    onClose();
  }

  function addToList() {
    if (!item) return;
    shopping.add(item.name, { item });
    toast.success(`${item.name} added to your shopping list`);
  }

  function remove() {
    if (!item) return;
    inv.remove(item.id);
    toast(`${item.name} removed`);
    onClose();
  }

  return (
    <motion.div
      className="fixed inset-0 z-50 flex items-end justify-center sm:items-center sm:p-4"
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
    >
      <div className="absolute inset-0 bg-zinc-950/40 backdrop-blur-sm" onClick={onClose} />
      <motion.form
        onSubmit={save}
        initial={{ y: 48, opacity: 0 }}
        animate={{ y: 0, opacity: 1 }}
        exit={{ y: 48, opacity: 0 }}
        transition={{ type: "spring", damping: 30, stiffness: 340 }}
        className="relative max-h-[92dvh] w-full overflow-y-auto rounded-t-3xl bg-white p-5 pb-[max(1.25rem,env(safe-area-inset-bottom))] shadow-2xl sm:max-w-lg sm:rounded-3xl sm:p-6 dark:bg-zinc-900"
      >
        <div className="mx-auto mb-4 h-1.5 w-10 rounded-full bg-zinc-200 sm:hidden dark:bg-zinc-700" />

        <div className="flex items-center gap-3">
          {item ? (
            <ItemPhoto item={item} size={54} />
          ) : (
            <FoodDisc name={form.name || "item"} category={form.category} image={preset?.image_url ?? null} size={50} />
          )}
          <h2 className="flex-1 truncate text-lg font-semibold">{item ? item.name || "Edit item" : "Add item"}</h2>
          {item && (
            <Button variant="secondary" size="sm" onClick={addToList} disabled={onList} aria-label={onList ? "On your shopping list" : "Add to shopping list"}>
              {onList ? <Check className="size-4 text-emerald-600" /> : <ShoppingCart className="size-4" />}
              <span className="hidden sm:inline">{onList ? "On your list" : "Add to list"}</span>
            </Button>
          )}
          <Button variant="ghost" size="icon" aria-label="Close" onClick={onClose}>
            <X className="size-5" />
          </Button>
        </div>

        {item && (
          <div role="tablist" className="mt-4 grid grid-cols-2 rounded-xl bg-zinc-100 p-1 text-sm font-medium dark:bg-zinc-800">
            {(["details", "history"] as const).map((t) => (
              <button
                key={t}
                type="button"
                role="tab"
                aria-selected={tab === t}
                onClick={() => setTab(t)}
                className={cn(
                  "rounded-lg py-2 transition",
                  tab === t ? "bg-white text-zinc-900 shadow-sm dark:bg-zinc-900 dark:text-zinc-100" : "text-zinc-500 hover:text-zinc-700 dark:hover:text-zinc-300",
                )}
              >
                {t === "details" ? "Details" : `Price history${purchases.length ? ` (${purchases.length})` : ""}`}
              </button>
            ))}
          </div>
        )}

        {tab === "history" && item ? (
          <>
            <PriceHistory item={item} bare />
            <div className="mt-6 flex justify-end">
              <Button variant="secondary" onClick={onClose}>
                Close
              </Button>
            </div>
          </>
        ) : (
          <>
        <div className="mt-5 space-y-4">
          <div>
            <Label htmlFor="name">Name</Label>
            <Input
              id="name"
              autoFocus={!item}
              placeholder="e.g. Greek Yoghurt"
              value={form.name}
              onChange={(e) => set("name", e.target.value)}
            />
          </div>

          {isStaple ? (
            <>
              <div>
                <Label htmlFor="unit">Size / unit</Label>
                <Input id="unit" placeholder="5 kg, 2 L" value={form.unit} onChange={(e) => set("unit", e.target.value)} />
              </div>
              <div>
                <Label>How much is left?</Label>
                <LevelButtons value={form.level} onChange={(v) => set("level", v)} />
              </div>
            </>
          ) : (
            <div className="grid grid-cols-2 gap-3">
              <div>
                <Label htmlFor="qty">Quantity</Label>
                <div className="flex h-11 items-center rounded-xl border border-zinc-200 dark:border-zinc-800">
                  <button type="button" aria-label="Decrease" className="grid h-full w-11 place-items-center text-zinc-500" onClick={() => set("quantity", String(Math.max(0, qty - 1)))}>
                    <Minus className="size-4" />
                  </button>
                  <input
                    id="qty"
                    inputMode="decimal"
                    value={form.quantity}
                    onChange={(e) => set("quantity", e.target.value.replace(/[^0-9.]/g, ""))}
                    className="w-full min-w-0 bg-transparent text-center text-base font-semibold tabular-nums outline-none"
                  />
                  <button type="button" aria-label="Increase" className="grid h-full w-11 place-items-center text-zinc-500" onClick={() => set("quantity", String(qty + 1))}>
                    <Plus className="size-4" />
                  </button>
                </div>
              </div>
              <div>
                <Label htmlFor="unit">Size / unit</Label>
                <Input id="unit" placeholder="2 L, 500 g, kg" value={form.unit} onChange={(e) => set("unit", e.target.value)} />
              </div>
            </div>
          )}

          <div className="grid grid-cols-2 gap-3">
            <div>
              <Label htmlFor="store">
                {item ? "Last bought at" : "Bought at"} <Optional />
              </Label>
              <Input id="store" list="pp-stores" placeholder="e.g. Woolworths" value={form.store} onChange={(e) => set("store", e.target.value)} />
              <datalist id="pp-stores">
                {stores.map((s) => (
                  <option key={s} value={s} />
                ))}
              </datalist>
            </div>
            <div>
              <Label htmlFor="price">
                {item ? "Last price" : "Price"} each <Optional />
              </Label>
              <MoneyInput id="price" value={form.price} onChange={(v) => set("price", v)} />
            </div>
          </div>

          <div>
            <Label>Stored in</Label>
            <div className="grid grid-cols-4 gap-2">
              {LOCATIONS.map((loc) => {
                const { icon: Icon } = LOCATION_UI[loc];
                const active = form.location === loc;
                return (
                  <button
                    key={loc}
                    type="button"
                    onClick={() => set("location", loc)}
                    className={cn(
                      "flex flex-col items-center gap-1 rounded-xl border py-2.5 text-xs font-medium transition",
                      active
                        ? "border-emerald-500 bg-emerald-50 text-emerald-700 dark:bg-emerald-500/10 dark:text-emerald-300"
                        : "border-zinc-200 text-zinc-600 hover:border-zinc-300 dark:border-zinc-800 dark:text-zinc-400",
                    )}
                  >
                    <Icon className="size-5" />
                    {LOCATION_LABEL[loc]}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <Label htmlFor="category">Category</Label>
              <Select id="category" value={form.category} onChange={(e) => set("category", e.target.value)}>
                {CATEGORIES.map((c) => (
                  <option key={c}>{c}</option>
                ))}
              </Select>
            </div>
            <div>
              <Label htmlFor="expiry">Use by</Label>
              <Input id="expiry" type="date" value={form.expiry_date} onChange={(e) => set("expiry_date", e.target.value)} />
            </div>
          </div>

          <div>
            <Label>When you buy it again</Label>
            <div className="grid grid-cols-3 gap-2">
              {(Object.keys(TRACKING_INFO) as Tracking[]).map((t) => {
                const info = TRACKING_INFO[t];
                const active = tracking === t;
                return (
                  <button
                    key={t}
                    type="button"
                    onClick={() => set("tracking", t === autoTracking ? null : t)}
                    className={cn(
                      "rounded-xl border px-2 py-2.5 text-left transition",
                      active
                        ? "border-emerald-500 bg-emerald-50 dark:bg-emerald-500/10"
                        : "border-zinc-200 hover:border-zinc-300 dark:border-zinc-800",
                    )}
                  >
                    <span className="block text-sm font-medium">
                      {info.emoji} {info.label}
                    </span>
                    <span className="mt-0.5 block text-[11px] leading-tight text-zinc-500">{info.hint}</span>
                  </button>
                );
              })}
            </div>
            {item && <UsageNote item={item} />}
          </div>

          {!isStaple && (
            <div>
              <Label htmlFor="low">Remind me when I have this many or fewer</Label>
              <Input id="low" inputMode="decimal" value={form.low_threshold} onChange={(e) => set("low_threshold", e.target.value.replace(/[^0-9.]/g, ""))} />
            </div>
          )}
        </div>

        <div className="mt-6 flex items-center gap-2">
          {item && (
            <Button variant="danger" onClick={remove}>
              <Trash2 className="size-4" /> Delete
            </Button>
          )}
          <div className="flex-1" />
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit">{item ? "Save" : "Add item"}</Button>
        </div>
          </>
        )}
      </motion.form>
    </motion.div>
  );
}

/** What Pantrio has learned about how fast this item gets used. */
function UsageNote({ item }: { item: Item }) {
  const usage = item.usage_days != null ? Number(item.usage_days) : null;
  const seen = purchasesSeen(item);
  return (
    <p className="mt-2 flex items-start gap-1.5 text-xs text-zinc-500">
      <Repeat className="mt-0.5 size-3.5 shrink-0" />
      {usage
        ? `You usually buy this every ~${spanText(usage)}, so Pantrio will mark it "probably finished" around then.`
        : `Pantrio learns how fast you use this after 3 purchases on different days (${Math.min(seen, 2)} so far). Until then nothing is predicted.`}
    </p>
  );
}
