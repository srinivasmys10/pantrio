/** Tiny promise wrapper around IndexedDB (no dependency). Used for photos, which are too big for localStorage. */

const DB_NAME = "pantrio";
const DB_VERSION = 2;
/** Small records about each queued receipt (status, rows, thumbnail). Cheap to list. */
export const SCANS_STORE = "scans";
/** The photo itself, by receipt id. Kept apart so listing or updating a receipt never loads photos. */
export const IMAGES_STORE = "scan_images";

export type ImageRecord = { id: string; image: ArrayBuffer; image_type: string };

/**
 * Version 1 kept the photo inside the receipt's own record. Splits such a record into the receipt
 * (without the photo) and, if it had one, the photo.
 */
export function splitStored(row: Record<string, unknown>): { meta: Record<string, unknown>; image?: ImageRecord } {
  const { image, image_type, ...meta } = row;
  if (!(image instanceof ArrayBuffer)) return { meta };
  return { meta, image: { id: String(meta.id), image, image_type: typeof image_type === "string" ? image_type : "image/jpeg" } };
}

const OLD_DB_NAME = "pantry" + "pal"; // name used before the app was renamed
const MIGRATED_KEY = "pantrio:idb-migrated-v1";

let dbPromise: Promise<IDBDatabase> | null = null;

/** Copies receipt photos saved offline under the old app name into this database, once. */
async function migrateOldDb(db: IDBDatabase) {
  try {
    if (localStorage.getItem(MIGRATED_KEY)) return;
  } catch {
    return;
  }
  const done = () => {
    try {
      localStorage.setItem(MIGRATED_KEY, "1");
    } catch {}
  };
  try {
    if (typeof indexedDB.databases === "function") {
      const list = await indexedDB.databases();
      if (!list.some((d) => d.name === OLD_DB_NAME)) return done();
    }
    const old = await new Promise<IDBDatabase | null>((resolve) => {
      const req = indexedDB.open(OLD_DB_NAME);
      req.onupgradeneeded = () => req.transaction?.abort(); // didn't exist: don't create it
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    });
    if (old) {
      if (old.objectStoreNames.contains(SCANS_STORE)) {
        const rows = await new Promise<unknown[]>((resolve) => {
          const r = old.transaction(SCANS_STORE, "readonly").objectStore(SCANS_STORE).getAll();
          r.onsuccess = () => resolve(r.result);
          r.onerror = () => resolve([]);
        });
        if (rows.length) {
          await new Promise<void>((resolve) => {
            const tx = db.transaction([SCANS_STORE, IMAGES_STORE], "readwrite");
            rows.forEach((row) => {
              const { meta, image } = splitStored(row as Record<string, unknown>);
              tx.objectStore(SCANS_STORE).put(meta);
              if (image) tx.objectStore(IMAGES_STORE).put(image);
            });
            tx.oncomplete = () => resolve();
            tx.onerror = () => resolve();
          });
        }
      }
      old.close();
      indexedDB.deleteDatabase(OLD_DB_NAME);
    }
    done();
  } catch {
    /* try again next time */
  }
}

/** Upgrade from version 1: moves each photo out of its receipt record, one record at a time (never all in memory). */
function moveInlinePhotos(tx: IDBTransaction) {
  const scans = tx.objectStore(SCANS_STORE);
  const images = tx.objectStore(IMAGES_STORE);
  const cursorReq = scans.openCursor();
  cursorReq.onsuccess = () => {
    const cursor = cursorReq.result;
    if (!cursor) return;
    const { meta, image } = splitStored(cursor.value as Record<string, unknown>);
    if (image) {
      images.put(image);
      cursor.update(meta);
    }
    cursor.continue();
  };
}

function openDb(): Promise<IDBDatabase> {
  if (!dbPromise) {
    dbPromise = new Promise<IDBDatabase>((resolve, reject) => {
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = (e) => {
        const db = req.result;
        if (!db.objectStoreNames.contains(SCANS_STORE)) {
          const store = db.createObjectStore(SCANS_STORE, { keyPath: "id" });
          store.createIndex("user_id", "user_id");
        }
        if (!db.objectStoreNames.contains(IMAGES_STORE)) db.createObjectStore(IMAGES_STORE, { keyPath: "id" });
        if (e.oldVersion === 1 && req.transaction) moveInlinePhotos(req.transaction);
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
        reject(req.error);
      };
    }).then(async (db) => {
      await migrateOldDb(db);
      return db;
    });
  }
  return dbPromise;
}

/** Runs one request in its own transaction and resolves once the transaction has committed. */
export async function idb<T>(
  store: string,
  mode: IDBTransactionMode,
  fn: (s: IDBObjectStore) => IDBRequest<T>,
): Promise<T> {
  const db = await openDb();
  return new Promise<T>((resolve, reject) => {
    const tx = db.transaction(store, mode);
    const req = fn(tx.objectStore(store));
    let result: T;
    req.onsuccess = () => {
      result = req.result;
    };
    tx.oncomplete = () => resolve(result);
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error);
  });
}

/** Runs several writes as ONE transaction over several stores: all of them happen or none do. */
export async function idbBatch(stores: string[], fn: (tx: IDBTransaction) => void): Promise<void> {
  const db = await openDb();
  return new Promise<void>((resolve, reject) => {
    const tx = db.transaction(stores, "readwrite");
    try {
      fn(tx);
    } catch (err) {
      tx.abort();
      reject(err);
      return;
    }
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error);
  });
}
