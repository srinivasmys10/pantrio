import { IDBFactory, IDBIndex, IDBObjectStore } from "fake-indexeddb";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setOnline } from "../setup";

// (fake-indexeddb/auto would attach itself to the stand-in `window` from tests/setup.ts, so install it by hand)
globalThis.indexedDB = new IDBFactory();

vi.mock("@/lib/image", () => ({ makeThumbnail: async () => "data:image/jpeg;base64,THUMB" }));
vi.mock("@/lib/scan", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/scan")>()),
  scanReceipt: vi.fn(),
  toReviewRows: vi.fn(async () => [{ name: "Milk", quantity: 1 }]),
  splitResult: vi.fn((r: { store?: string }) => ({ store: r.store ?? null })),
}));

import { ScanError, scanReceipt } from "@/lib/scan";
import {
  MAX_QUEUE, clearReceiptQueue, enqueueReceipt, getQueue, kickReceiptQueue, loadQueuedReceipt, removeQueuedReceipt, retryQueuedReceipt,
  startReceiptQueue, type QueuedReceipt,
} from "@/lib/receipt-queue";
import { idb, IMAGES_STORE, SCANS_STORE } from "@/lib/idb";

const scan = vi.mocked(scanReceipt);
let n = 0;
const newUid = () => `rq-user-${++n}`;
const photo = (size = 2048, fill = 7, type = "image/jpeg") => new Blob([new Uint8Array(size).fill(fill)], { type });
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function until(cond: () => boolean, ms = 4000) {
  const t0 = Date.now();
  while (!cond()) {
    if (Date.now() - t0 > ms) throw new Error("timed out waiting");
    await sleep(5);
  }
}
const settled = async () => { await sleep(15); await until(() => getQueue().every((r) => r.status !== "scanning")); await sleep(15); };
const ok = (store = "Coles") => ({ store }) as never;

let uid: string;
let stop: () => void;
/** Nothing is scanned while offline, so a test can look at what was stored without a scan running. */
const offline = () => void (setOnline(false));
/** A scan that stays "in progress" until the test is over (then it is released so the queue is free for the next test). */
const gates: (() => void)[] = [];
const hang = () => scan.mockImplementation(() => new Promise((res) => gates.push(() => res(ok()))));
const ready: QueuedReceipt[] = [];
const failed: QueuedReceipt[] = [];
const start = () => (stop = startReceiptQueue(uid, { onReady: (r) => ready.push(r), onFailed: (r) => failed.push(r) }));

/** Records every IndexedDB read/write by object store, so tests can say exactly what was touched. */
const log: { store: string; op: string }[] = [];
const restore: (() => void)[] = [];
function spyOnIndexedDb() {
  for (const op of ["get", "getAll", "put", "add", "delete", "openCursor", "count"] as const) {
    const orig = IDBObjectStore.prototype[op] as (...a: unknown[]) => unknown;
    IDBObjectStore.prototype[op] = function (this: IDBObjectStore, ...a: unknown[]) { log.push({ store: this.name, op }); return orig.apply(this, a); } as never;
    restore.push(() => void (IDBObjectStore.prototype[op] = orig as never));
  }
  const origIdx = IDBIndex.prototype.getAll;
  IDBIndex.prototype.getAll = function (this: IDBIndex, ...a: Parameters<IDBIndex["getAll"]>) { log.push({ store: this.objectStore.name, op: "index.getAll" }); return origIdx.apply(this, a); };
  restore.push(() => void (IDBIndex.prototype.getAll = origIdx));
}
const touched = (store: string) => log.filter((l) => l.store === store).map((l) => l.op);

beforeEach(() => {
  uid = newUid();
  ready.length = 0;
  failed.length = 0;
  log.length = 0;
  scan.mockReset();
  scan.mockResolvedValue(ok());
});
afterEach(async () => {
  stop?.();
  restore.splice(0).forEach((r) => r());
  gates.splice(0).forEach((release) => release());
  await sleep(40); // let a released scan finish so the queue isn't left "running"
  await retryQueuedReceipt("no-such-receipt"); // also lifts a "daily limit" pause left by the test (it's module state)
});

describe("adding a receipt to the queue", () => {
  it("saves the receipt's details and its photo separately, the photo byte for byte", async () => {
    offline();
    start();
    const original = photo(5000, 42, "image/webp");
    const r = await enqueueReceipt(uid, original);
    const stored = await idb<any>(SCANS_STORE, "readonly", (s) => s.get(r.id));
    const img = await idb<any>(IMAGES_STORE, "readonly", (s) => s.get(r.id));
    expect(stored).toMatchObject({ id: r.id, user_id: uid, thumb: "data:image/jpeg;base64,THUMB", attempts: 0, error: null, meta: null, rows: null });
    expect(stored).not.toHaveProperty("image");
    expect(stored).not.toHaveProperty("image_type");
    expect(img.id).toBe(r.id);
    expect(img.image_type).toBe("image/webp");
    expect(new Uint8Array(img.image)).toEqual(new Uint8Array(await original.arrayBuffer()));
  });
  it("records the day it was captured, for use as the purchase date", async () => {
    offline();
    start();
    const r = await enqueueReceipt(uid, photo());
    expect(r.captured_on).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(r.created_at).toMatch(/^\d{4}-\d{2}-\d{2}T/);
  });
  it("assumes JPEG when the file has no type", async () => {
    offline();
    start();
    const r = await enqueueReceipt(uid, new Blob([new Uint8Array(10)]));
    expect((await idb<any>(IMAGES_STORE, "readonly", (s) => s.get(r.id))).image_type).toBe("image/jpeg");
  });
  it(`holds at most ${MAX_QUEUE} waiting receipts, and refuses more without storing the photo`, async () => {
    offline();
    start();
    for (let i = 0; i < MAX_QUEUE; i++) await enqueueReceipt(uid, photo(64, i));
    await expect(enqueueReceipt(uid, photo())).rejects.toThrow(/20 receipts waiting/);
    expect(await idb(SCANS_STORE, "readonly", (s) => s.index("user_id").count(uid))).toBe(MAX_QUEUE);
    const photos = await idb<any[]>(IMAGES_STORE, "readonly", (s) => s.getAll());
    expect(photos.filter((p) => getQueue().some((q) => q.id === p.id))).toHaveLength(MAX_QUEUE);
  });
  it("each person's queue is separate", async () => {
    offline();
    start();
    await enqueueReceipt(uid, photo());
    const other = newUid();
    const stopOther = startReceiptQueue(other, { onReady() {}, onFailed() {} });
    await until(() => getQueue().length === 0);
    await enqueueReceipt(other, photo());
    expect(getQueue()).toHaveLength(1);
    expect(getQueue()[0].user_id).toBe(other);
    stopOther();
  });
});

describe("scanning in the background", () => {
  it("scans waiting receipts oldest first, saves the result, and tells the app", async () => {
    offline();
    start();
    const ids: string[] = [];
    for (let i = 1; i <= 3; i++) { ids.push((await enqueueReceipt(uid, photo(100 + i, i))).id); await sleep(3); }
    stop();
    const order: number[] = [];
    scan.mockImplementation(async (blob) => { order.push(new Uint8Array(await (blob as Blob).arrayBuffer())[0]); return ok(); });
    setOnline(true);
    start();
    await until(() => ready.length === 3);
    expect(order).toEqual([1, 2, 3]);
    expect(ready.map((r) => r.id)).toEqual(ids);
    for (const r of getQueue()) expect(r).toMatchObject({ status: "ready", error: null, attempts: 1, rows: [{ name: "Milk", quantity: 1 }] });
    expect(failed).toEqual([]);
  });
  it("hands the scanner the original photo with its type and the capture date", async () => {
    let seen: { blob: Blob; today?: string } | undefined;
    scan.mockImplementation(async (blob, o) => { seen = { blob: blob as Blob, today: (o as { today?: string })?.today }; return ok(); });
    start();
    const r = await enqueueReceipt(uid, photo(777, 9, "image/png"));
    await until(() => ready.length === 1);
    expect(seen!.blob.type).toBe("image/png");
    expect(seen!.blob.size).toBe(777);
    expect(new Uint8Array(await seen!.blob.arrayBuffer()).every((b) => b === 9)).toBe(true);
    expect(seen!.today).toBe(r.captured_on);
  });
  it("picks up where it left off after the app was closed mid-scan", async () => {
    offline();
    start();
    const r = await enqueueReceipt(uid, photo());
    stop();
    // the previous session died while this one was being scanned
    const rec = await idb<any>(SCANS_STORE, "readonly", (st) => st.get(r.id));
    await idb(SCANS_STORE, "readwrite", (st) => st.put({ ...rec, status: "scanning" }));
    setOnline(true);
    start();
    await until(() => ready.length === 1);
    expect(ready[0]).toMatchObject({ id: r.id, status: "ready" });
  });
  it("does nothing while offline, and carries on when asked again online", async () => {
    setOnline(false);
    start();
    await enqueueReceipt(uid, photo());
    await sleep(40);
    expect(scan).not.toHaveBeenCalled();
    expect(getQueue()[0].status).toBe("waiting");
    setOnline(true);
    kickReceiptQueue();
    await until(() => ready.length === 1);
  });

  describe("memory: only one photo is loaded at a time (the F6 fix)", () => {
    it("scanning 5 receipts reads each photo once and never lists or rewrites photos", async () => {
      offline();
      start();
      for (let i = 0; i < 5; i++) await enqueueReceipt(uid, photo(4096, i));
      stop();
      setOnline(true);
      log.length = 0;
      spyOnIndexedDb();
      start();
      await until(() => ready.length === 5);
      await settled();
      expect(touched(IMAGES_STORE).filter((o) => o === "get")).toHaveLength(5); // one read per receipt
      expect(touched(IMAGES_STORE).filter((o) => o !== "get")).toEqual([]); // no getAll, no rewrites
      expect(log.filter((l) => l.store === SCANS_STORE && l.op === "put").length).toBeGreaterThan(5); // status changes only touch the small records
    });
    it("the list shown on screen never carries photo data", async () => {
      offline();
      start();
      await enqueueReceipt(uid, photo(8192));
      await until(() => getQueue().length === 1);
      for (const r of getQueue()) {
        expect(r).not.toHaveProperty("image");
        expect(JSON.stringify(r).length).toBeLessThan(2000);
      }
    });
    it("changing a receipt's status doesn't rewrite its photo", async () => {
      hang();
      start();
      await enqueueReceipt(uid, photo(4096));
      spyOnIndexedDb();
      log.length = 0;
      await until(() => getQueue()[0]?.status === "scanning");
      await sleep(20);
      expect(touched(IMAGES_STORE).filter((o) => o === "put" || o === "add")).toEqual([]);
      expect(touched(IMAGES_STORE).filter((o) => o === "getAll")).toEqual([]);
    });
    it("a photo the browser has lost fails that receipt with a clear message and carries on with the others", async () => {
      offline();
      start();
      const lost = await enqueueReceipt(uid, photo(100, 1));
      await sleep(3);
      const good = await enqueueReceipt(uid, photo(100, 2));
      stop();
      await idb(IMAGES_STORE, "readwrite", (st) => st.delete(lost.id));
      setOnline(true);
      start();
      await until(() => ready.length === 1 && failed.length === 1);
      expect(failed[0]).toMatchObject({ id: lost.id, status: "failed" });
      expect(failed[0].error).toMatch(/no longer on this device/);
      expect(ready[0].id).toBe(good.id);
      expect(scan).toHaveBeenCalledTimes(1);
    });
  });

  describe("when a scan goes wrong", () => {
    it("the photo being unreadable is retried straight away, then given up on after 2 tries", async () => {
      scan.mockRejectedValue(new ScanError("unreadable", "Couldn't read it"));
      start();
      const r = await enqueueReceipt(uid, photo());
      await until(() => failed.length === 1);
      expect(scan).toHaveBeenCalledTimes(2);
      expect(failed[0]).toMatchObject({ id: r.id, status: "failed", attempts: 2, error: "Couldn't read it" });
    });
    it("a rejected photo (not a receipt) fails at once", async () => {
      scan.mockRejectedValue(new ScanError("rejected", "That doesn't look like a receipt"));
      start();
      await enqueueReceipt(uid, photo());
      await until(() => failed.length === 1);
      expect(scan).toHaveBeenCalledTimes(1);
      expect(failed[0].attempts).toBe(1);
    });
    it("a server problem keeps the receipt waiting, counts the try, and gives up after 6", async () => {
      scan.mockRejectedValue(new ScanError("temporary", "Server busy"));
      start();
      const r = await enqueueReceipt(uid, photo());
      for (let i = 1; i <= 5; i++) {
        await until(() => scan.mock.calls.length === i);
        await settled();
        expect(getQueue().find((q) => q.id === r.id)).toMatchObject({ status: "waiting", attempts: i, error: "Server busy" });
        expect(failed).toEqual([]);
        kickReceiptQueue();
      }
      await until(() => failed.length === 1);
      expect(scan).toHaveBeenCalledTimes(6);
      expect(failed[0]).toMatchObject({ status: "failed", attempts: 6 });
    });
    it("an unexpected error is treated as a temporary one", async () => {
      scan.mockRejectedValue(new TypeError("boom"));
      start();
      await enqueueReceipt(uid, photo());
      await until(() => scan.mock.calls.length === 1);
      await settled();
      expect(getQueue()[0]).toMatchObject({ status: "waiting", attempts: 1 });
    });
    it("losing the connection mid-scan doesn't use up a try", async () => {
      scan.mockRejectedValue(new ScanError("offline", "No connection"));
      start();
      await enqueueReceipt(uid, photo());
      await until(() => scan.mock.calls.length === 1);
      await settled();
      expect(getQueue()[0]).toMatchObject({ status: "waiting", attempts: 0, error: null });
      expect(failed).toEqual([]);
    });
    it("hitting today's AI limit keeps everything waiting and stops asking until it resets", async () => {
      scan.mockRejectedValue(new ScanError("limited", "Daily limit reached", Date.now() + 3_600_000));
      start();
      const first = await enqueueReceipt(uid, photo(50, 1));
      await sleep(3);
      const second = await enqueueReceipt(uid, photo(50, 2));
      await until(() => scan.mock.calls.length >= 1);
      await settled();
      expect(scan).toHaveBeenCalledTimes(1); // the second wasn't even tried
      const byId = (id: string) => getQueue().find((q) => q.id === id)!;
      expect(byId(first.id)).toMatchObject({ status: "waiting", attempts: 0, error: "Daily limit reached" });
      expect(byId(second.id)).toMatchObject({ status: "waiting", attempts: 0, error: null });
      expect(failed).toEqual([]);
      kickReceiptQueue();
      await sleep(30);
      expect(scan).toHaveBeenCalledTimes(1); // still paused
    });
    it("trying by hand asks again straight away, even while paused", async () => {
      scan.mockRejectedValueOnce(new ScanError("limited", "Daily limit reached", Date.now() + 3_600_000));
      start();
      const r = await enqueueReceipt(uid, photo());
      await until(() => scan.mock.calls.length === 1);
      await settled();
      scan.mockResolvedValue(ok());
      await retryQueuedReceipt(r.id);
      await until(() => ready.length === 1);
    });
    it("retrying a failed receipt starts it again from scratch", async () => {
      scan.mockRejectedValueOnce(new ScanError("rejected", "Not a receipt"));
      start();
      const r = await enqueueReceipt(uid, photo());
      await until(() => failed.length === 1);
      scan.mockResolvedValue(ok());
      await retryQueuedReceipt(r.id);
      await until(() => ready.length === 1);
      expect(getQueue().find((q) => q.id === r.id)).toMatchObject({ status: "ready", error: null });
    });
  });
});

describe("opening a queued receipt for review", () => {
  it("gives back its details and the original photo", async () => {
    offline();
    start();
    const r = await enqueueReceipt(uid, photo(1234, 3, "image/png"));
    const loaded = await loadQueuedReceipt(r.id);
    expect(loaded).toMatchObject({ id: r.id, user_id: uid });
    expect(loaded!.image).toBeInstanceOf(Blob);
    expect(loaded!.image.type).toBe("image/png");
    expect(loaded!.image.size).toBe(1234);
    expect(new Uint8Array(await loaded!.image.arrayBuffer()).every((b) => b === 3)).toBe(true);
  });
  it("is null for a receipt that doesn't exist", async () => expect(await loadQueuedReceipt("nope")).toBeNull());
  it("is null if only the photo is missing", async () => {
    offline();
    start();
    const r = await enqueueReceipt(uid, photo());
    await idb(IMAGES_STORE, "readwrite", (s) => s.delete(r.id));
    expect(await loadQueuedReceipt(r.id)).toBeNull();
  });
});

describe("removing receipts", () => {
  it("removing one deletes its details and its photo", async () => {
    offline();
    start();
    const keep = await enqueueReceipt(uid, photo(10, 1));
    const drop = await enqueueReceipt(uid, photo(10, 2));
    await removeQueuedReceipt(drop.id);
    expect(await idb(SCANS_STORE, "readonly", (s) => s.get(drop.id))).toBeUndefined();
    expect(await idb(IMAGES_STORE, "readonly", (s) => s.get(drop.id))).toBeUndefined();
    expect(await idb(SCANS_STORE, "readonly", (s) => s.get(keep.id))).toBeDefined();
    expect(await idb(IMAGES_STORE, "readonly", (s) => s.get(keep.id))).toBeDefined();
    expect(getQueue().map((q) => q.id)).toEqual([keep.id]);
  });
  it("clearing the queue (signing out) removes only that person's receipts and photos", async () => {
    offline();
    start();
    const mine = [await enqueueReceipt(uid, photo(10, 1)), await enqueueReceipt(uid, photo(10, 2))];
    const other = newUid();
    stop();
    const stopOther = startReceiptQueue(other, { onReady() {}, onFailed() {} });
    const theirs = await enqueueReceipt(other, photo(10, 3));
    stopOther();
    await clearReceiptQueue(uid);
    for (const r of mine) {
      expect(await idb(SCANS_STORE, "readonly", (s) => s.get(r.id))).toBeUndefined();
      expect(await idb(IMAGES_STORE, "readonly", (s) => s.get(r.id))).toBeUndefined();
    }
    expect(await idb(SCANS_STORE, "readonly", (s) => s.get(theirs.id))).toBeDefined();
    expect(await idb(IMAGES_STORE, "readonly", (s) => s.get(theirs.id))).toBeDefined();
  });
});
