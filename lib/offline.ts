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
import { supabase } from "./supabase";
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
export function applyOps(items: Item[], ops: Op[]): Item[] {
  if (!ops.length) return items;
  let out = items;
  for (const op of ops) {
    switch (op.kind) {
      case "insert":
        if (!out.some((i) => i.id === op.row.id)) out = [...out, op.row];
        break;
      case "update":
        out = out.map((i) => (i.id === op.itemId ? { ...i, ...op.patch } : i));
        break;
      case "delta":
        out = out.map((i) =>
          i.id === op.itemId ? { ...i, quantity: Math.max(0, round2(Number(i.quantity) + op.delta)) } : i,
        );
        break;
      case "set_qty":
        out = out.map((i) => (i.id === op.itemId ? { ...i, quantity: Math.max(0, round2(op.quantity)) } : i));
        break;
      case "delete":
        out = out.filter((i) => i.id !== op.itemId);
        break;
      case "purchase":
      case "recipe_cooked":
      case "plan_insert":
      case "plan_update":
      case "plan_delete":
        break; // doesn't change the item list
    }
  }
  return [...out].sort((a, b) => a.name.localeCompare(b.name));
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

export function enqueue(uid: string, op: Op) {
  const ops = readOps(uid);
  const last = ops[ops.length - 1];

  // Rapid +/- taps on the same item collapse into one request.
  if (op.kind === "delta" && last?.kind === "delta" && last.itemId === op.itemId && !last.attempted) {
    writeOps(uid, [...ops.slice(0, -1), { ...last, delta: round2(last.delta + op.delta) }]);
    return;
  }

  // "I cooked this" then Undo before it was sent: nothing to send.
  if (
    op.kind === "recipe_cooked" &&
    last?.kind === "recipe_cooked" &&
    last.recipeId === op.recipeId &&
    !last.attempted &&
    last.delta + op.delta === 0
  ) {
    writeOps(uid, ops.slice(0, -1));
    return;
  }

  // A newer "set quantity" for the same item replaces an unsent one.
  if (op.kind === "set_qty" && last?.kind === "set_qty" && last.itemId === op.itemId && !last.attempted) {
    writeOps(uid, [...ops.slice(0, -1), op]);
    return;
  }

  // Deleting something that never reached the server: just forget it.
  if (op.kind === "delete" || op.kind === "list_delete" || op.kind === "plan_delete") {
    const target = targetId(op);
    const unsent = ops.some(
      (o) => (o.kind === "insert" || o.kind === "list_insert" || o.kind === "plan_insert") && o.row.id === target && !o.attempted,
    );
    if (unsent) {
      writeOps(uid, ops.filter((o) => targetId(o) !== target));
      return;
    }
  }

  writeOps(uid, [...ops, op]);
}

function removeOp(uid: string, id: string) {
  writeOps(uid, readOps(uid).filter((o) => o.id !== id));
}

function markAttempted(uid: string, id: string) {
  writeOps(uid, readOps(uid).map((o) => (o.id === id ? { ...o, attempted: true } : o)));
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

export function readBase(uid: string): Item[] | undefined {
  try {
    const raw = localStorage.getItem(baseKey(uid));
    return raw ? (JSON.parse(raw) as Item[]) : undefined;
  } catch {
    return undefined;
  }
}

export function writeBase(uid: string, items: Item[]) {
  try {
    localStorage.setItem(baseKey(uid), JSON.stringify(items));
  } catch {}
}

/** Forgets everything this device stored for a user: pending changes, cached items, history, household. */
export function clearLocal(uid: string) {
  try {
    Object.keys(localStorage)
      .filter((k) => k.startsWith("pantrio:") && k.includes(uid))
      .forEach((k) => localStorage.removeItem(k));
  } catch {}
  memory.delete(uid);
  failedMemory.delete(uid);
  emitOutbox();
  emitFailed();
}

/** Drops the cached item list only (after switching households). */
export function forgetCachedItems(uid: string) {
  try {
    localStorage.removeItem(baseKey(uid));
  } catch {}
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

function request(op: Op): PromiseLike<Res> {
  switch (op.kind) {
    case "insert": {
      // eslint-disable-next-line @typescript-eslint/no-unused-vars
      const { created_at, updated_at, ...row } = op.row;
      return supabase.from("items").insert(row);
    }
    case "update":
      return supabase.from("items").update(op.patch).eq("id", op.itemId);
    case "delta":
      return supabase.rpc("apply_quantity_delta", { p_op_id: op.id, p_item_id: op.itemId, p_delta: op.delta });
    case "set_qty":
      return supabase.from("items").update({ quantity: Math.max(0, round2(op.quantity)) }).eq("id", op.itemId);
    case "delete":
      return supabase.from("items").delete().eq("id", op.itemId);
    case "purchase": {
      // eslint-disable-next-line @typescript-eslint/no-unused-vars
      const { created_at, ...row } = op.row;
      return supabase.from("purchases").insert(row);
    }
    case "list_insert": {
      // eslint-disable-next-line @typescript-eslint/no-unused-vars
      const { created_at, ...row } = op.row;
      return supabase.from("shopping_list").insert(row);
    }
    case "list_update":
      return supabase.from("shopping_list").update(op.patch).eq("id", op.entryId);
    case "list_delete":
      return supabase.from("shopping_list").delete().eq("id", op.entryId);
    case "plan_insert": {
      // eslint-disable-next-line @typescript-eslint/no-unused-vars
      const { created_at, updated_at, ...row } = op.row;
      return supabase.from("meal_plan").insert(row);
    }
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

async function send(op: Op): Promise<SendResult> {
  let res: Res;
  try {
    res = await request(op);
  } catch {
    return { status: "retry" };
  }
  if (!res.error) return { status: "ok" };
  if (res.error.code === "23505") return { status: "ok" }; // insert already landed on an earlier attempt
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

/* ---------------------------------------------------------------- engine */

export type SyncHandlers = {
  onSynced: () => void;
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
  let changed = false;
  let refused = 0;
  let reason: string | undefined;

  try {
    for (let op = readOps(ctx.uid)[0]; op && current === ctx; op = readOps(ctx.uid)[0]) {
      markAttempted(ctx.uid, op.id);
      const result = await send(op);
      if (result.status === "retry") {
        needsRetry = true;
        break;
      }
      if (result.status === "failed") {
        refused += quarantine(ctx.uid, op, result.message);
        reason ??= result.message;
      } else {
        removeOp(ctx.uid, op.id);
      }
      changed = true;
    }
  } finally {
    setState({ syncing: false });
  }

  if (refused) ctx.handlers.onFailed(reason, refused);
  if (changed) ctx.handlers.onSynced(); // refetch server truth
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
