/**
 * One-time move of data this device saved under the app's old name (PantryPal → Pantrio):
 * unsynced changes, cached lists, household and settings. Runs before anything reads them.
 * (Receipt photos saved offline are moved in lib/idb.ts.) Safe to delete in a later version.
 */
const OLD_PREFIX = "pantry" + "pal:";
const NEW_PREFIX = "pantrio:";
const DONE = "pantrio:migrated-v1";

if (typeof window !== "undefined") {
  try {
    if (!localStorage.getItem(DONE)) {
      for (const key of Object.keys(localStorage)) {
        if (!key.startsWith(OLD_PREFIX)) continue;
        const next = NEW_PREFIX + key.slice(OLD_PREFIX.length);
        const value = localStorage.getItem(key);
        if (value !== null && localStorage.getItem(next) === null) localStorage.setItem(next, value);
        localStorage.removeItem(key);
      }
      localStorage.setItem(DONE, "1");
    }
  } catch {
    /* storage blocked: nothing to move */
  }
}

export {};
