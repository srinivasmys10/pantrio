/**
 * A small key-value store in IndexedDB, for big caches that aren't needed the instant the app opens
 * (the Spending page's 24 months of purchases, each item's price history). They used to live in
 * localStorage, which is synchronous (every save blocked the screen while thousands of rows were
 * turned into text) and small (about 5 MB, shared with the outbox of unsynced changes: one price
 * history per item could fill it, and then unsynced changes couldn't be saved on the device).
 * Its own database, so it never touches the receipt photo queue's (lib/idb.ts).
 */

const DB_NAME = "pantrio-cache";
const STORE = "kv";

let dbPromise: Promise<IDBDatabase | null> | null = null;

/** The database, or null where IndexedDB isn't available (then nothing is cached). */
function open(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === "undefined") return Promise.resolve(null);
  dbPromise ??= new Promise<IDBDatabase | null>((resolve) => {
    let req: IDBOpenDBRequest;
    try {
      req = indexedDB.open(DB_NAME, 1);
    } catch {
      return resolve(null);
    }
    req.onupgradeneeded = () => {
      if (!req.result.objectStoreNames.contains(STORE)) req.result.createObjectStore(STORE);
    };
    req.onsuccess = () => {
      const db = req.result;
      db.onversionchange = () => {
        db.close();
        dbPromise = null;
      };
      resolve(db);
    };
    req.onerror = () => {
      dbPromise = null;
      resolve(null);
    };
  });
  return dbPromise;
}

/** Runs one request in its own transaction. Never throws: a cache that fails is just a miss. */
async function run<T>(mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T> | void): Promise<T | undefined> {
  const db = await open();
  if (!db) return undefined;
  return new Promise<T | undefined>((resolve) => {
    try {
      const tx = db.transaction(STORE, mode);
      const req = fn(tx.objectStore(STORE));
      let out: T | undefined;
      if (req) req.onsuccess = () => void (out = req.result);
      tx.oncomplete = () => resolve(out);
      tx.onerror = () => resolve(undefined);
      tx.onabort = () => resolve(undefined);
    } catch {
      resolve(undefined);
    }
  });
}

export const kvGet = <T>(key: string) => run<T>("readonly", (s) => s.get(key) as IDBRequest<T>);

export const kvSet = (key: string, value: unknown) => run("readwrite", (s) => void s.put(value, key)).then(() => undefined);

export const kvDelete = (key: string) => run("readwrite", (s) => void s.delete(key)).then(() => undefined);

/** Deletes every key that matches (e.g. everything saved for a user, on sign-out). */
export const kvDeleteWhere = (match: (key: string) => boolean) =>
  run("readwrite", (s) => {
    const cursor = s.openKeyCursor();
    cursor.onsuccess = () => {
      const c = cursor.result;
      if (!c) return;
      if (match(String(c.key))) s.delete(c.key);
      c.continue();
    };
  }).then(() => undefined);

/**
 * A cached value, or null. Something an earlier version saved in localStorage under the same key is
 * moved over the first time it's read (left where it is if IndexedDB isn't available).
 */
export async function readDeviceCache<T>(key: string): Promise<T | null> {
  const db = await open();
  if (db) {
    const hit = await kvGet<T>(key);
    if (hit !== undefined) return hit;
  }
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return null;
    const value = JSON.parse(raw) as T;
    if (db) {
      await kvSet(key, value);
      localStorage.removeItem(key);
    }
    return value;
  } catch {
    return null;
  }
}

/** Moves the old big caches out of localStorage in one go, freeing room for the outbox. Run when idle. */
export async function moveOldCaches() {
  if (!(await open())) return;
  let keys: string[];
  try {
    keys = Object.keys(localStorage).filter((k) => /^pantrio:(spending|purchases):/.test(k));
  } catch {
    return;
  }
  for (const key of keys) {
    try {
      const raw = localStorage.getItem(key);
      if (raw) await kvSet(key, JSON.parse(raw));
    } catch {
      /* unreadable: it's only a cache */
    }
    try {
      localStorage.removeItem(key);
    } catch {}
  }
}
