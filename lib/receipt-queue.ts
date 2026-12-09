"use client";

/**
 * Offline receipt queue.
 *
 * Photos taken with no signal (or when the signal drops mid-scan) are saved on the device in
 * IndexedDB and scanned automatically as soon as there's a connection. Results wait for you
 * to review them; nothing is added to your inventory without your OK.
 *
 * Runs while the app is open: on start-up, when the connection comes back, and when you return
 * to the app. (iPhones don't let web apps run in the background, so a photo taken offline is
 * scanned the next time you open Pantrio with signal.)
 */

import { useSyncExternalStore } from "react";
import { idb, idbBatch, IMAGES_STORE, SCANS_STORE, type ImageRecord } from "./idb";
import { makeThumbnail } from "./image";
import { uuid } from "./offline";
import { ScanError, scanReceipt, splitResult, toReviewRows, type ReceiptMeta, type ReviewRow } from "./scan";
import { todayISO } from "./utils";

export type QueuedStatus = "waiting" | "scanning" | "ready" | "failed";

export type QueuedReceipt = {
  id: string;
  user_id: string;
  created_at: string;
  captured_on: string; // local date the photo was taken: used as the purchase date if the receipt has none
  thumb: string; // small data-URL preview
  status: QueuedStatus;
  attempts: number;
  error: string | null;
  meta: ReceiptMeta | null;
  rows: ReviewRow[] | null;
};

export const MAX_QUEUE = 20;

/* ---------------------------------------------------------------- storage */

// Receipts (small) and their photos (about 1 MB each) live in separate object stores, so listing the
// queue or changing a receipt's status never loads or rewrites a photo. Only the one being scanned,
// or shown for review, is read.
const getAll = (uid: string) => idb<QueuedReceipt[]>(SCANS_STORE, "readonly", (s) => s.index("user_id").getAll(uid));
const getOne = (id: string) => idb<QueuedReceipt | undefined>(SCANS_STORE, "readonly", (s) => s.get(id));
const putOne = (r: QueuedReceipt) => idb(SCANS_STORE, "readwrite", (s) => s.put(r));
const getImage = (id: string) => idb<ImageRecord | undefined>(IMAGES_STORE, "readonly", (s) => s.get(id));
/** Receipt and photo are written together or not at all. */
const putWithImage = (r: QueuedReceipt, img: ImageRecord) =>
  idbBatch([SCANS_STORE, IMAGES_STORE], (tx) => {
    tx.objectStore(SCANS_STORE).put(r);
    tx.objectStore(IMAGES_STORE).put(img);
  });
const deleteOne = (id: string) =>
  idbBatch([SCANS_STORE, IMAGES_STORE], (tx) => {
    tx.objectStore(SCANS_STORE).delete(id);
    tx.objectStore(IMAGES_STORE).delete(id);
  });

const oldestFirst = (a: QueuedReceipt, b: QueuedReceipt) => a.created_at.localeCompare(b.created_at);

async function patch(id: string, p: Partial<QueuedReceipt>) {
  const r = await getOne(id);
  if (!r) return null;
  const next = { ...r, ...p };
  await putOne(next);
  await changed();
  return next;
}

/* ---------------------------------------------------------------- reactive snapshot for the UI */

const EMPTY: QueuedReceipt[] = [];
let snapshot: QueuedReceipt[] = EMPTY;
let activeUid: string | null = null;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());

const channel =
  typeof window !== "undefined" && "BroadcastChannel" in window ? new BroadcastChannel("pantrio-scans") : null;
channel?.addEventListener("message", () => void refresh());

async function refresh() {
  const uid = activeUid;
  if (!uid) {
    snapshot = EMPTY;
    return emit();
  }
  try {
    const all = await getAll(uid);
    if (uid !== activeUid) return;
    snapshot = [...all].sort((a, b) => b.created_at.localeCompare(a.created_at)); // newest first
  } catch {
    snapshot = EMPTY;
  }
  emit();
}

async function changed() {
  channel?.postMessage("changed"); // keep other open tabs up to date
  await refresh();
}

function subscribe(cb: () => void) {
  listeners.add(cb);
  return () => void listeners.delete(cb);
}

export const useReceiptQueue = () => useSyncExternalStore(subscribe, () => snapshot, () => EMPTY);
export const getQueue = () => snapshot;

/* ---------------------------------------------------------------- public actions */

export async function enqueueReceipt(uid: string, image: Blob): Promise<QueuedReceipt> {
  const existing = await getAll(uid);
  if (existing.length >= MAX_QUEUE)
    throw new Error(`You already have ${MAX_QUEUE} receipts waiting. Review or delete some first.`);

  const record: QueuedReceipt = {
    id: uuid(),
    user_id: uid,
    created_at: new Date().toISOString(),
    captured_on: todayISO(),
    thumb: await makeThumbnail(image),
    status: "waiting",
    attempts: 0,
    error: null,
    meta: null,
    rows: null,
  };
  const photo: ImageRecord = {
    id: record.id,
    image: await image.arrayBuffer(), // ArrayBuffer instead of Blob: more reliable in Safari's IndexedDB
    image_type: image.type || "image/jpeg",
  };
  await putWithImage(record, photo);
  void navigator.storage?.persist?.(); // ask the browser not to clear saved photos when space is low
  await changed();
  kickReceiptQueue();
  return record;
}

/** Full record including the photo, for the review screen. */
export async function loadQueuedReceipt(id: string): Promise<(QueuedReceipt & { image: Blob }) | null> {
  const r = await getOne(id).catch(() => undefined);
  if (!r) return null;
  const photo = await getImage(id).catch(() => undefined);
  if (!photo) return null;
  return { ...r, image: new Blob([photo.image], { type: photo.image_type }) };
}

export async function removeQueuedReceipt(id: string) {
  await deleteOne(id);
  await changed();
}

export async function retryQueuedReceipt(id: string) {
  await patch(id, { status: "waiting", attempts: 0, error: null });
  retryDelay = BASE_DELAY;
  pausedUntil = 0; // trying by hand: ask the server again (it answers straight away if still limited)
  kickReceiptQueue();
}

export async function clearReceiptQueue(uid: string) {
  try {
    const all = await getAll(uid);
    await Promise.all(all.map((r) => deleteOne(r.id)));
  } catch {}
  await changed();
}

/* ---------------------------------------------------------------- background processor */

type Handlers = {
  onReady: (r: QueuedReceipt) => void;
  onFailed: (r: QueuedReceipt) => void;
};

const BASE_DELAY = 5_000;
const LIMITS: Record<string, number> = { rejected: 1, unreadable: 2, temporary: 6 };

let handlers: Handlers | null = null;
let running = false;
let retryTimer: ReturnType<typeof setTimeout> | undefined;
let retryDelay = BASE_DELAY;
let pausedUntil = 0; // today's scan allowance is used up: nothing is sent before this time

async function processQueue() {
  if (running || !activeUid || !navigator.onLine) return;
  if (Date.now() < pausedUntil) return; // a timer is already set for when the allowance resets
  running = true;
  clearTimeout(retryTimer);
  let retryLater = false;

  const run = async () => {
    const uid = activeUid;
    if (!uid) return;

    // We hold the lock, so anything marked "scanning" was interrupted (app closed mid-scan).
    for (const r of await getAll(uid)) if (r.status === "scanning") await patch(r.id, { status: "waiting" });

    while (activeUid === uid && navigator.onLine) {
      const next = (await getAll(uid)).filter((r) => r.status === "waiting").sort(oldestFirst)[0];
      if (!next) break;
      await patch(next.id, { status: "scanning" });

      try {
        const photo = await getImage(next.id); // only this one photo is in memory
        if (!photo) {
          // Can't happen normally (they're saved together); if the browser lost it there's nothing to scan.
          const lost = await patch(next.id, { status: "failed", attempts: next.attempts, error: "The photo is no longer on this device. Delete this one and take it again." });
          if (lost) handlers?.onFailed(lost);
          continue;
        }
        const result = await scanReceipt(new Blob([photo.image], { type: photo.image_type }), { today: next.captured_on });
        const rows = await toReviewRows(result);
        const done = await patch(next.id, {
          status: "ready",
          meta: splitResult(result),
          rows,
          error: null,
          attempts: next.attempts + 1,
        });
        if (done) handlers?.onReady(done);
      } catch (err) {
        const e = err instanceof ScanError ? err : new ScanError("temporary", "Something went wrong");

        if (e.kind === "limited") {
          // Keep every photo waiting and try again once the allowance resets. Not a failed attempt.
          await patch(next.id, { status: "waiting", error: e.message });
          pausedUntil = e.retryAt ?? Date.now() + 3_600_000;
          break;
        }

        const attempts = next.attempts + (e.kind === "offline" ? 0 : 1);

        if (e.kind !== "offline" && attempts >= LIMITS[e.kind]) {
          const failed = await patch(next.id, { status: "failed", attempts, error: e.message });
          if (failed) handlers?.onFailed(failed);
          continue; // move on to the next receipt
        }

        await patch(next.id, { status: "waiting", attempts, error: e.kind === "offline" ? null : e.message });
        if (e.kind === "unreadable") continue; // a second read often works; try straight away
        retryLater = true; // connection or server problem: back off, then try again
        break;
      }
    }
  };

  try {
    // Only one open tab processes the queue at a time.
    if (navigator.locks) {
      await navigator.locks.request("pantrio-receipt-queue", { ifAvailable: true }, async (lock) => {
        if (lock) await run();
      });
    } else {
      await run();
    }
  } catch (err) {
    console.warn("Receipt queue error", err);
    retryLater = true;
  } finally {
    running = false;
  }

  if (pausedUntil > Date.now()) {
    clearTimeout(retryTimer);
    // A little after the reset, so this device's clock being slightly ahead doesn't matter
    const wait = Math.min(pausedUntil - Date.now() + 60_000 + Math.random() * 300_000, 2_147_000_000);
    retryTimer = setTimeout(kickReceiptQueue, wait);
  } else if (retryLater) {
    retryTimer = setTimeout(kickReceiptQueue, retryDelay);
    retryDelay = Math.min(retryDelay * 2, 120_000);
  } else {
    retryDelay = BASE_DELAY;
  }
}

export function kickReceiptQueue() {
  void processQueue();
}

/** Starts the queue for a signed-in user. Returns a cleanup function. */
export function startReceiptQueue(uid: string, h: Handlers) {
  activeUid = uid;
  handlers = h;
  void refresh();

  const onOnline = () => {
    retryDelay = BASE_DELAY;
    kickReceiptQueue();
  };
  const onVisible = () => {
    if (document.visibilityState === "visible") kickReceiptQueue();
  };
  window.addEventListener("online", onOnline);
  document.addEventListener("visibilitychange", onVisible);
  kickReceiptQueue();

  return () => {
    window.removeEventListener("online", onOnline);
    document.removeEventListener("visibilitychange", onVisible);
    clearTimeout(retryTimer);
    if (activeUid === uid) {
      activeUid = null;
      handlers = null;
      snapshot = EMPTY;
      emit();
    }
  };
}
