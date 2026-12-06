/** Tiny promise wrapper around IndexedDB (no dependency). Used for photos, which are too big for localStorage. */

const DB_NAME = "pantrio";
const DB_VERSION = 1;
export const SCANS_STORE = "scans";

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
            const tx = db.transaction(SCANS_STORE, "readwrite");
            rows.forEach((row) => tx.objectStore(SCANS_STORE).put(row));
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

function openDb(): Promise<IDBDatabase> {
  if (!dbPromise) {
    dbPromise = new Promise<IDBDatabase>((resolve, reject) => {
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(SCANS_STORE)) {
          const store = db.createObjectStore(SCANS_STORE, { keyPath: "id" });
          store.createIndex("user_id", "user_id");
        }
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
