"use client";

/**
 * Offline-first sync engine.
 *
 * Every change (add, edit, +/-, delete) is:
 *   1. applied to the screen immediately,
 *   2. written to a durable "outbox" on this device (survives closing the app),
 *   3. sent to Supabase in order whenever there is a connection.
 *
 * Quantity changes are sent as deltas ("+1", "-2"), not absolute numbers, so if your phone
 * (offline in the store) and your laptop both change the same item, both changes count.
 * Every operation has its own id, so retrying after a dropped connection never applies it twice.
 */

import { useSyncExternalStore } from "react";
import { kvDeleteWhere } from "./kv";
import { dropSaved, forgetSaved, readSaved, saveLater } from "./saved";
import { supabase } from "./supabase";
import { byName } from "./utils";
import type { Item, ItemFields, ListEntry, PlanEntry, PlanPatch, Purchase } from "./types";

/* ---------------------------------------------------------------- online status */

function subscribeOnline(cb: () => void) {
  window.addEventListener("online", cb);
  window.addEventListener("offline", cb);
  return () => {
    window.removeEventListener("online", cb);
    window.removeEventListener("offline", cb);
  };
}

export const useOnline = () =>
  useSyncExternalStore(subscribeOnline, () => navigator.onLine, () => true);

/* ---------------------------------------------------------------- operations */

export type ItemPatch = Partial<ItemFields>;
export type ListPatch = Partial<Pick<ListEntry, "name" | "quantity" | "note" | "checked" | "item_id">>;

export type Op = { id: string; attempted?: boolean } & (
  | { kind: "insert"; row: Item }
  | { kind: "update"; itemId: string; patch: ItemPatch }
  | { kind: "delta"; itemId: string; delta: number }
  | { kind: "set_qty"; itemId: string; quantity: number } // "the old one's finished": replace the count
  | { kind: "delete"; itemId: string }
  | { kind: "purchase"; itemId: string; row: Purchase } // purchase history entry
  | { kind: "list_insert"; row: ListEntry } // shopping list
  | { kind: "list_update"; entryId: string; patch: ListPatch }
  | { kind: "list_delete"; entryId: string }
  | { kind: "recipe_cooked"; recipeId: string; delta: number; saved: boolean | null } // "I cooked this" (or its undo)
  | { kind: "plan_insert"; row: PlanEntry } // weekly menu
  | { kind: "plan_update"; entryId: string; patch: PlanPatch; row?: PlanEntry } // row: the dish after the change, so a move shows in its new week
  | { kind: "plan_delete"; entryId: string }
);

/** The item, shopping-list entry or menu dish an operation is about. */
function targetId(o: Op): string {
  switch (o.kind) {
    case "insert":
    case "list_insert":
    case "plan_insert":
      return o.row.id;
    case "list_update":
    case "list_delete":
    case "plan_update":
    case "plan_delete":
      return o.entryId;
    case "recipe_cooked":
      return o.recipeId;
    default:
      return o.itemId;
  }
}

export const round2 = (n: number) => Math.round(n * 100) / 100;

export function uuid(): string {
  if (typeof crypto.randomUUID === "function") return crypto.randomUUID();
  // Fallback for non-HTTPS origins (e.g. testing on a phone over plain http)
  const b = crypto.getRandomValues(new Uint8Array(16));
  b[6] = (b[6] & 0x0f) | 0x40;
  b[8] = (b[8] & 0x3f) | 0x80;
  const h = Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

/** Replays pending operations on top of a list of items (used for the screen and after every refetch). */
// Lists applyOps has already sorted. A +/- tap changes no name, so the list it gets back is still in order
// and sorting it again (the slowest part of a tap on a big kitchen) can be skipped.
const sortedLists = new WeakSet<Item[]>();

export function applyOps(items: Item[], ops: Op[]): Item[] {
  if (!ops.length) return items;
  let resort = !sortedLists.has(items); // a list from the server (or anywhere else) still has to be put in order
  // One pass over a Map keyed by id: each change is a lookup, not a scan (and a copy) of the whole list.
  // Same results as replaying the ops one by one on an array. Items an op doesn't touch keep their
  // object, so memoised tiles don't re-render. Map order = list order (new items go last).
  const byId = new Map<string, Item>();
  for (const i of items) byId.set(i.id, i);
  for (const op of ops) {
    switch (op.kind) {
      case "insert":
        if (!byId.has(op.row.id)) {
          byId.set(op.row.id, op.row);
          resort = true;
        }
        break;
      case "update": {
        const i = byId.get(op.itemId);
        if (i) {
          byId.set(i.id, { ...i, ...op.patch });
          if ("name" in op.patch) resort = true;
        }
        break;
      }
      case "delta": {
        const i = byId.get(op.itemId);
        if (i) byId.set(i.id, { ...i, quantity: Math.max(0, round2(Number(i.quantity) + op.delta)) });
        break;
      }
      case "set_qty": {
        const i = byId.get(op.itemId);
        if (i) byId.set(i.id, { ...i, quantity: Math.max(0, round2(op.quantity)) });
        break;
      }
      case "delete":
        byId.delete(op.itemId);
        break;
      case "purchase":
      case "recipe_cooked":
      case "plan_insert":
      case "plan_update":
      case "plan_delete":
        break; // doesn't change the item list
    }
  }
  const out = [...byId.values()];
  if (resort) out.sort((a, b) => byName(a.name, b.name));
  sortedLists.add(out);
  return out;
}

/* ---------------------------------------------------------------- durable storage */

const outboxKey = (uid: string) => `pantrio:outbox:${uid}`;
const baseKey = (uid: string) => `pantrio:items:${uid}`; // last list confirmed by the server

const memory = new Map<string, Op[]>();
const outboxListeners = new Set<() => void>();
const emitOutbox = () => outboxListeners.forEach((l) => l());

export function readOps(uid: string): Op[] {
  let ops = memory.get(uid);
  if (!ops) {
    try {
      ops = JSON.parse(localStorage.getItem(outboxKey(uid)) ?? "[]") as Op[];
    } catch {
      ops = [];
    }
    memory.set(uid, ops);
  }
  return ops;
}

function writeOps(uid: string, ops: Op[]) {
  memory.set(uid, ops);
  try {
    localStorage.setItem(outboxKey(uid), JSON.stringify(ops));
  } catch {
    /* storage full or blocked: changes still live in memory until synced */
  }
  emitOutbox();
}

/**
 * Adds one op to an outbox (in memory), applying the clean-up rules below. May change `ops` in place;
 * returns the outbox to use from then on.
 */
function addOp(ops: Op[], op: Op): Op[] {
  const last = ops[ops.length - 1];

  // Rapid +/- taps on the same item collapse into one request.
  if (op.kind === "delta" && last?.kind === "delta" && last.itemId === op.itemId && !last.attempted) {
    ops[ops.length - 1] = { ...last, delta: round2(last.delta + op.delta) };
    return ops;
  }

  // "I cooked this" then Undo before it was sent: nothing to send.
  if (
    op.kind === "recipe_cooked" &&
    last?.kind === "recipe_cooked" &&
    last.recipeId === op.recipeId &&
    !last.attempted &&
    last.delta + op.delta === 0
  ) {
    ops.pop();
    return ops;
  }

  // A newer "set quantity" for the same item replaces an unsent one.
  if (op.kind === "set_qty" && last?.kind === "set_qty" && last.itemId === op.itemId && !last.attempted) {
    ops[ops.length - 1] = op;
    return ops;
  }

  // Deleting something that never reached the server: just forget it.
  if (op.kind === "delete" || op.kind === "list_delete" || op.kind === "plan_delete") {
    const target = targetId(op);
    const unsent = ops.some(
      (o) => (o.kind === "insert" || o.kind === "list_insert" || o.kind === "plan_insert") && o.row.id === target && !o.attempted,
    );
    if (unsent) return ops.filter((o) => targetId(o) !== target);
  }

  ops.push(op);
  return ops;
}

/**
 * Adds several changes to the outbox with ONE write to the device's storage. (A 40-line receipt used
 * to rewrite and re-serialise the whole outbox 80 times on the main thread.)
 */
export function enqueueMany(uid: string, list: Op[]) {
  if (!list.length) return;
  let ops = [...readOps(uid)]; // a copy: the current array is the snapshot the screen holds
  for (const op of list) ops = addOp(ops, op);
  writeOps(uid, ops);
}

export const enqueue = (uid: string, op: Op) => enqueueMany(uid, [op]);

function removeOps(uid: string, ids: ReadonlySet<string>) {
  writeOps(uid, readOps(uid).filter((o) => !ids.has(o.id)));
}

function markAttempted(uid: string, ids: ReadonlySet<string>) {
  writeOps(uid, readOps(uid).map((o) => (ids.has(o.id) ? { ...o, attempted: true } : o)));
}

/* ---------------------------------------------------------------- changes that couldn't be saved */

/** A change the server refused for good (not a network problem). Kept so nothing is lost silently. */
export type FailedOp = { op: Op; message?: string; at: string };

const failedKey = (uid: string) => `pantrio:failed:${uid}`;
const MAX_FAILED = 100;
const NO_FAILED: FailedOp[] = [];
const failedMemory = new Map<string, FailedOp[]>();
const failedListeners = new Set<() => void>();
const emitFailed = () => failedListeners.forEach((l) => l());

export function readFailed(uid: string): FailedOp[] {
  let list = failedMemory.get(uid);
  if (!list) {
    try {
      list = JSON.parse(localStorage.getItem(failedKey(uid)) ?? "[]") as FailedOp[];
    } catch {
      list = [];
    }
    failedMemory.set(uid, list);
  }
  return list;
}

function writeFailed(uid: string, list: FailedOp[]) {
  const kept = list.slice(-MAX_FAILED);
  failedMemory.set(uid, kept);
  try {
    if (kept.length) localStorage.setItem(failedKey(uid), JSON.stringify(kept));
    else localStorage.removeItem(failedKey(uid));
  } catch {}
  emitFailed();
}

/** Things that can only exist once the thing they belong to was created. */
const CREATES = new Set<Op["kind"]>(["insert", "list_insert", "plan_insert"]);

/**
 * Takes a refused change out of the outbox and parks it. If it was a create, everything queued after it
 * for the same item/entry (edits, purchases, deletes) would be refused too, so those move with it and
 * the person hears about it once. Returns how many changes were parked.
 */
function quarantine(uid: string, op: Op, message?: string): number {
  const outbox = readOps(uid);
  const parked: Op[] = [op];
  if (CREATES.has(op.kind)) {
    const target = targetId(op);
    for (const o of outbox) if (o.id !== op.id && targetId(o) === target) parked.push(o);
  }
  const ids = new Set(parked.map((o) => o.id));
  writeOps(uid, outbox.filter((o) => !ids.has(o.id)));
  const at = new Date().toISOString();
  writeFailed(uid, [...readFailed(uid), ...parked.map((o) => ({ op: { ...o, attempted: undefined }, message, at }))]);
  return parked.length;
}

/** Puts every parked change back in the outbox (same ids, so retrying can never double-apply) and syncs. */
export function retryFailed(uid: string) {
  const failed = readFailed(uid);
  if (!failed.length) return;
  writeFailed(uid, []);
  writeOps(uid, [...readOps(uid), ...failed.map((f) => f.op)]);
  requestSync();
}

/** Gives up on the parked changes for good. */
export const discardFailed = (uid: string) => writeFailed(uid, []);

function subscribeFailed(cb: () => void) {
  failedListeners.add(cb);
  return () => void failedListeners.delete(cb);
}

/** Changes the server refused, waiting for the person to retry or discard (stable reference until something changes). */
export const useFailedOps = (uid?: string) =>
  useSyncExternalStore(subscribeFailed, () => (uid ? readFailed(uid) : NO_FAILED), () => NO_FAILED);

export const readBase = (uid: string) => readSaved<Item[]>(baseKey(uid));

/** Saved when the browser is idle (see lib/saved.ts): this runs after every refetch of the item list. */
export const writeBase = (uid: string, items: Item[]) => saveLater(baseKey(uid), items);

/** Forgets everything this device stored for a user: pending changes, cached items, history, household. */
export function clearLocal(uid: string) {
  dropSaved((k) => k.includes(uid)); // so a pending save isn't written back after sign-out
  void kvDeleteWhere((k) => k.includes(uid)); // spending and price history caches
  try {
    Object.keys(localStorage)
      .filter((k) => k.startsWith("pantrio:") && k.includes(uid))
      .forEach((k) => localStorage.removeItem(k));
  } catch {}
  memory.delete(uid);
  failedMemory.delete(uid);
  pendingPurchases.delete(uid);
  emitOutbox();
  emitFailed();
}

/** Drops the cached item list only (after switching households). */
export function forgetCachedItems(uid: string) {
  forgetSaved(baseKey(uid));
}

// Keep several open tabs in step.
if (typeof window !== "undefined") {
  window.addEventListener("storage", (e) => {
    if (e.key?.startsWith("pantrio:outbox:")) {
      memory.delete(e.key.slice("pantrio:outbox:".length));
      emitOutbox();
    }
    if (e.key?.startsWith("pantrio:failed:")) {
      failedMemory.delete(e.key.slice("pantrio:failed:".length));
      emitFailed();
    }
  });
}

function subscribeOutbox(cb: () => void) {
  outboxListeners.add(cb);
  return () => void outboxListeners.delete(cb);
}

const NO_OPS: Op[] = [];

/** All changes still waiting to sync (stable reference until something changes). */
export const useOutbox = (uid?: string) =>
  useSyncExternalStore(subscribeOutbox, () => (uid ? readOps(uid) : NO_OPS), () => NO_OPS);

const NO_PURCHASES: Purchase[] = [];
const pendingPurchases = new Map<string, { ops: Op[]; rows: Purchase[] }>();

/**
 * Purchase-history rows still waiting to sync. The SAME array comes back until a purchase is added
 * or sent: the outbox itself changes on every +/- tap and twice per change while syncing, and the
 * Spending page used to redo its totals over all your history every time.
 */
export function readPendingPurchases(uid: string): Purchase[] {
  const ops = readOps(uid);
  const memo = pendingPurchases.get(uid);
  if (memo?.ops === ops) return memo.rows;
  const rows = ops.flatMap((o) => (o.kind === "purchase" ? [o.row] : []));
  // A purchase row never changes once queued, so the same ids in the same order means the same rows.
  const same = !!memo && memo.rows.length === rows.length && memo.rows.every((r, i) => r.id === rows[i].id);
  const result = same ? memo.rows : rows.length ? rows : NO_PURCHASES;
  pendingPurchases.set(uid, { ops, rows: result });
  return result;
}

/** Purchase rows not synced yet (stable reference until one is added or sent). */
export const usePendingPurchases = (uid?: string) =>
  useSyncExternalStore(subscribeOutbox, () => (uid ? readPendingPurchases(uid) : NO_PURCHASES), () => NO_PURCHASES);

export const usePendingCount = (uid?: string) =>
  useSyncExternalStore(subscribeOutbox, () => (uid ? readOps(uid).length : 0), () => 0);

/* ---------------------------------------------------------------- sync state */

type SyncState = { syncing: boolean };
let state: SyncState = { syncing: false };
const stateListeners = new Set<() => void>();

function setState(next: SyncState) {
  state = next;
  stateListeners.forEach((l) => l());
}

function subscribeState(cb: () => void) {
  stateListeners.add(cb);
  return () => void stateListeners.delete(cb);
}

export const useSyncState = () => useSyncExternalStore(subscribeState, () => state, () => state);

/* ---------------------------------------------------------------- sending */

type SendResult = { status: "ok" | "retry" | "failed"; message?: string };
type Res = { error: { message: string; code?: string } | null; status: number };

/** Creates that can be sent together: one request (one INSERT) for a run of them in a row. */
type CreateOp = Extract<Op, { kind: "insert" | "purchase" | "list_insert" | "plan_insert" }>;
const CREATE_TABLE: Record<CreateOp["kind"], string> = {
  insert: "items",
  purchase: "purchases",
  list_insert: "shopping_list",
  plan_insert: "meal_plan",
};
const isCreate = (op: Op): op is CreateOp => op.kind in CREATE_TABLE;
/** Most rows sent in one request. */
const MAX_BATCH = 100;

/** The row as the database wants it: it sets created_at / updated_at itself. */
function createRow(op: CreateOp): Record<string, unknown> {
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  const { created_at, updated_at, ...row } = op.row as typeof op.row & { updated_at?: string };
  return row;
}

function request(op: Op): PromiseLike<Res> {
  switch (op.kind) {
    case "insert":
      return supabase.from("items").insert(createRow(op));
    case "update":
      return supabase.from("items").update(op.patch).eq("id", op.itemId);
    case "delta":
      return supabase.rpc("apply_quantity_delta", { p_op_id: op.id, p_item_id: op.itemId, p_delta: op.delta });
    case "set_qty":
      return supabase.from("items").update({ quantity: Math.max(0, round2(op.quantity)) }).eq("id", op.itemId);
    case "delete":
      return supabase.from("items").delete().eq("id", op.itemId);
    case "purchase":
      return supabase.from("purchases").insert(createRow(op));
    case "list_insert":
      return supabase.from("shopping_list").insert(createRow(op));
    case "list_update":
      return supabase.from("shopping_list").update(op.patch).eq("id", op.entryId);
    case "list_delete":
      return supabase.from("shopping_list").delete().eq("id", op.entryId);
    case "plan_insert":
      return supabase.from("meal_plan").insert(createRow(op));
    case "plan_update":
      return supabase.from("meal_plan").update(op.patch).eq("id", op.entryId);
    case "plan_delete":
      return supabase.from("meal_plan").delete().eq("id", op.entryId);
    case "recipe_cooked":
      return supabase.rpc("mark_recipe_cooked", {
        p_op_id: op.id,
        p_recipe: op.recipeId,
        p_delta: op.delta,
        p_saved: op.saved,
      });
    default:
      throw new Error("Unknown operation");
  }
}

/**
 * Sends a request and works out what the answer means. `duplicateIsOk`: for a single change, a
 * duplicate key means it already landed on an earlier attempt. For a batch it only means SOME row
 * did (or clashed with something else), so the batch is then sent again one change at a time.
 */
async function interpret(run: () => PromiseLike<Res>, duplicateIsOk: boolean): Promise<SendResult> {
  let res: Res;
  try {
    res = await run();
  } catch {
    return { status: "retry" };
  }
  if (!res.error) return { status: "ok" };
  if (res.error.code === "23505") return duplicateIsOk ? { status: "ok" } : { status: "failed", message: res.error.message };
  if (res.error.code === "23502") {
    // No household yet (e.g. just removed from one): create one, then try again.
    try {
      await supabase.rpc("ensure_household");
    } catch {}
    return { status: "retry" };
  }
  const s = res.status;
  if (!navigator.onLine || s === 0 || s === 401 || s === 408 || s === 429 || s >= 500) return { status: "retry" };
  return { status: "failed", message: res.error.message };
}

const send = (op: Op) => interpret(() => request(op), true);

/** Several creates for the same table in one INSERT: all of them land, or none do. */
const sendMany = (batch: CreateOp[]) =>
  interpret(() => supabase.from(CREATE_TABLE[batch[0].kind]).insert(batch.map(createRow)), false);

/** What to send next: the first change, plus the creates of the same kind straight after it. */
function nextBatch(ops: Op[]): Op[] {
  const first = ops[0];
  if (!first) return [];
  if (!isCreate(first)) return [first];
  let n = 1;
  while (n < ops.length && n < MAX_BATCH && ops[n].kind === first.kind) n++;
  return ops.slice(0, n);
}

/* ---------------------------------------------------------------- engine */

export type SyncHandlers = {
  /** Called once per sync run with the kinds of change that reached the server, so only what they affect is reloaded. */
  onSynced: (kinds: ReadonlySet<Op["kind"]>) => void;
  /** Called once per sync run with how many changes were refused and the first reason. */
  onFailed: (message: string | undefined, count: number) => void;
};

const BASE_DELAY = 2_000;
let current: { uid: string; handlers: SyncHandlers } | null = null;
let retryTimer: ReturnType<typeof setTimeout> | undefined;
let retryDelay = BASE_DELAY;

async function flush() {
  const ctx = current;
  if (!ctx || state.syncing || !navigator.onLine || !readOps(ctx.uid).length) return;

  clearTimeout(retryTimer);
  setState({ syncing: true });
  let needsRetry = false;
  const touched = new Set<Op["kind"]>();
  let refused = 0;
  let reason: string | undefined;

  /** Records the answer for one change. Returns false when the run should stop and retry later. */
  const settle = (op: Op, result: SendResult) => {
    if (result.status === "retry") return false;
    if (result.status === "failed") {
      refused += quarantine(ctx.uid, op, result.message);
      reason ??= result.message;
    } else {
      removeOps(ctx.uid, new Set([op.id]));
    }
    touched.add(op.kind);
    return true;
  };

  try {
    for (let batch = nextBatch(readOps(ctx.uid)); batch.length && current === ctx; batch = nextBatch(readOps(ctx.uid))) {
      markAttempted(ctx.uid, new Set(batch.map((o) => o.id)));

      if (batch.length === 1) {
        if (!settle(batch[0], await send(batch[0]))) {
          needsRetry = true;
          break;
        }
        continue;
      }

      const result = await sendMany(batch as CreateOp[]);
      if (result.status === "retry") {
        needsRetry = true;
        break;
      }
      if (result.status === "ok") {
        removeOps(ctx.uid, new Set(batch.map((o) => o.id)));
        touched.add(batch[0].kind);
        continue;
      }
      // One refused row refuses the whole INSERT (or some rows had already landed): send them one by
      // one, so only the change that's really wrong gets parked.
      for (const op of batch) {
        if (current !== ctx) break;
        if (!readOps(ctx.uid).some((o) => o.id === op.id)) continue; // parked along with a refused create
        if (!settle(op, await send(op))) {
          needsRetry = true;
          break;
        }
      }
      if (needsRetry) break;
    }
  } finally {
    setState({ syncing: false });
  }

  if (refused) ctx.handlers.onFailed(reason, refused);
  if (touched.size) ctx.handlers.onSynced(touched); // refetch server truth for what changed
  if (needsRetry) {
    retryTimer = setTimeout(requestSync, retryDelay);
    retryDelay = Math.min(retryDelay * 2, 60_000);
  } else {
    retryDelay = BASE_DELAY;
    if (current === ctx && readOps(ctx.uid).length) void flush(); // changes made while we were sending
  }
}

export function requestSync() {
  void flush();
}

/** Sends pending changes now and waits until done. */
export const syncNow = () => flush();

/** Starts background syncing for a signed-in user. Returns a cleanup function. */
export function startSync(uid: string, handlers: SyncHandlers) {
  current = { uid, handlers };

  const onOnline = () => {
    retryDelay = BASE_DELAY;
    // Refresh the login token first if it expired while offline, then send.
    void supabase.auth.getSession().finally(requestSync);
  };
  const onVisible = () => {
    if (document.visibilityState === "visible") requestSync();
  };

  window.addEventListener("online", onOnline);
  document.addEventListener("visibilitychange", onVisible);
  requestSync();

  return () => {
    window.removeEventListener("online", onOnline);
    document.removeEventListener("visibilitychange", onVisible);
    clearTimeout(retryTimer);
    if (current?.uid === uid) current = null;
  };
}
