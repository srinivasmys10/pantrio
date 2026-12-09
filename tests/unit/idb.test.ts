import "fake-indexeddb/auto";
import { IDBFactory } from "fake-indexeddb";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { store } from "../setup";

/** A fresh browser database and a fresh copy of lib/idb.ts (which remembers its open connection). */
async function fresh() {
  globalThis.indexedDB = new IDBFactory();
  vi.resetModules();
  return import("@/lib/idb");
}

const bytes = (n: number, fill: number) => new Uint8Array(n).fill(fill).buffer;
const meta = (id: string, over: Record<string, unknown> = {}) => ({
  id, user_id: "u1", created_at: `2026-12-0${id.slice(-1)}T10:00:00Z`, captured_on: "2026-12-08", thumb: "data:image/jpeg;base64,T",
  status: "ready", attempts: 1, error: null, meta: { store: "Coles" }, rows: [{ name: "Milk" }], ...over,
});

/** Builds a database the way the previous app version left it: version 1, photo inside each receipt record. */
async function writeOldVersion(name: string, version: number, records: Record<string, unknown>[]) {
  const db = await new Promise<IDBDatabase>((res, rej) => {
    const r = indexedDB.open(name, version);
    r.onupgradeneeded = () => r.result.createObjectStore("scans", { keyPath: "id" }).createIndex("user_id", "user_id");
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  });
  await new Promise<void>((res, rej) => {
    const tx = db.transaction("scans", "readwrite");
    records.forEach((r) => tx.objectStore("scans").put(r));
    tx.oncomplete = () => res();
    tx.onerror = () => rej(tx.error);
  });
  db.close();
}

const readAll = (db: IDBDatabase, storeName: string) =>
  new Promise<any[]>((res, rej) => {
    const r = db.transaction(storeName, "readonly").objectStore(storeName).getAll();
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  });
const openCurrent = () => new Promise<IDBDatabase>((res, rej) => { const r = indexedDB.open("pantrio"); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });

beforeEach(() => store.clear());

describe("splitStored", () => {
  it("separates the photo from the receipt's own details", async () => {
    const { splitStored } = await fresh();
    const buf = bytes(8, 7);
    const { meta: m, image } = splitStored({ id: "a", status: "ready", image: buf, image_type: "image/webp" });
    expect(m).toEqual({ id: "a", status: "ready" });
    expect(image).toEqual({ id: "a", image: buf, image_type: "image/webp" });
  });
  it("assumes JPEG if the type was never recorded", async () => {
    const { splitStored } = await fresh();
    expect(splitStored({ id: "a", image: bytes(2, 1) }).image?.image_type).toBe("image/jpeg");
  });
  it("leaves a record with no photo alone", async () => {
    const { splitStored } = await fresh();
    expect(splitStored({ id: "a", status: "failed" })).toEqual({ meta: { id: "a", status: "failed" } });
  });
});

describe("a new install", () => {
  it("gets version 2 with receipts (indexed by person) and photos kept separately", async () => {
    const { idb, SCANS_STORE, IMAGES_STORE } = await fresh();
    await idb(SCANS_STORE, "readonly", (s) => s.count()); // opens the database
    const db = await openCurrent();
    expect(db.version).toBe(2);
    expect([...db.objectStoreNames].sort()).toEqual([IMAGES_STORE, SCANS_STORE].sort());
    expect([...db.transaction(SCANS_STORE).objectStore(SCANS_STORE).indexNames]).toEqual(["user_id"]);
    expect(db.transaction(IMAGES_STORE).objectStore(IMAGES_STORE).keyPath).toBe("id");
    db.close();
  });
});

describe("upgrading from version 1 (photos stored inside each receipt)", () => {
  it("moves every photo into its own store, byte for byte, and keeps the receipt details", async () => {
    await (async () => {
      globalThis.indexedDB = new IDBFactory();
    })();
    await writeOldVersion("pantrio", 1, [
      { ...meta("r1"), image: bytes(1000, 1), image_type: "image/jpeg" },
      { ...meta("r2", { status: "waiting", rows: null, meta: null }), image: bytes(2000, 2), image_type: "image/png" },
      { ...meta("r3", { status: "failed", error: "Unreadable" }), image: bytes(500, 3), image_type: "image/webp" },
    ]);
    vi.resetModules();
    const { idb, SCANS_STORE } = await import("@/lib/idb");
    await idb(SCANS_STORE, "readonly", (s) => s.count()); // opening triggers the upgrade

    const db = await openCurrent();
    expect(db.version).toBe(2);
    const scans = (await readAll(db, "scans")).sort((a, b) => a.id.localeCompare(b.id));
    const images = (await readAll(db, "scan_images")).sort((a, b) => a.id.localeCompare(b.id));

    expect(scans.map((s) => s.id)).toEqual(["r1", "r2", "r3"]);
    for (const s of scans) {
      expect(s).not.toHaveProperty("image");
      expect(s).not.toHaveProperty("image_type");
    }
    expect(scans[0]).toMatchObject({ status: "ready", attempts: 1, meta: { store: "Coles" }, rows: [{ name: "Milk" }], thumb: "data:image/jpeg;base64,T", user_id: "u1" });
    expect(scans[1]).toMatchObject({ status: "waiting", rows: null });
    expect(scans[2]).toMatchObject({ status: "failed", error: "Unreadable" });

    expect(images.map((i) => i.id)).toEqual(["r1", "r2", "r3"]);
    expect(images.map((i) => i.image_type)).toEqual(["image/jpeg", "image/png", "image/webp"]);
    expect(new Uint8Array(images[0].image)).toEqual(new Uint8Array(bytes(1000, 1)));
    expect(new Uint8Array(images[1].image)).toEqual(new Uint8Array(bytes(2000, 2)));
    expect(new Uint8Array(images[2].image).every((b) => b === 3)).toBe(true);
    expect(images[2].image.byteLength).toBe(500);
    db.close();
  });
  it("the person index still finds each person's receipts afterwards", async () => {
    globalThis.indexedDB = new IDBFactory();
    await writeOldVersion("pantrio", 1, [{ ...meta("r1"), image: bytes(10, 1) }, { ...meta("r2", { user_id: "u2" }), image: bytes(10, 2) }]);
    vi.resetModules();
    const { idb, SCANS_STORE } = await import("@/lib/idb");
    const mine = await idb<any[]>(SCANS_STORE, "readonly", (s) => s.index("user_id").getAll("u1"));
    expect(mine.map((r) => r.id)).toEqual(["r1"]);
  });
  it("a record that somehow has no photo is kept as it is", async () => {
    globalThis.indexedDB = new IDBFactory();
    await writeOldVersion("pantrio", 1, [meta("r1"), { ...meta("r2"), image: bytes(4, 9), image_type: "image/jpeg" }]);
    vi.resetModules();
    const { idb, SCANS_STORE } = await import("@/lib/idb");
    await idb(SCANS_STORE, "readonly", (s) => s.count());
    const db = await openCurrent();
    expect((await readAll(db, "scans")).map((s) => s.id).sort()).toEqual(["r1", "r2"]);
    expect((await readAll(db, "scan_images")).map((s) => s.id)).toEqual(["r2"]);
    db.close();
  });
  it("an empty version-1 database upgrades cleanly", async () => {
    globalThis.indexedDB = new IDBFactory();
    await writeOldVersion("pantrio", 1, []);
    vi.resetModules();
    const { idb, SCANS_STORE, IMAGES_STORE } = await import("@/lib/idb");
    expect(await idb(SCANS_STORE, "readonly", (s) => s.count())).toBe(0);
    expect(await idb(IMAGES_STORE, "readonly", (s) => s.count())).toBe(0);
  });
  it("opening it again later changes nothing", async () => {
    globalThis.indexedDB = new IDBFactory();
    await writeOldVersion("pantrio", 1, [{ ...meta("r1"), image: bytes(64, 5), image_type: "image/jpeg" }]);
    for (let i = 0; i < 2; i++) {
      vi.resetModules();
      const { idb, IMAGES_STORE } = await import("@/lib/idb");
      expect(await idb(IMAGES_STORE, "readonly", (s) => s.count())).toBe(1);
    }
  });
});

describe("idbBatch (writes to both stores succeed or fail together)", () => {
  it("writes to several stores in one go", async () => {
    const { idb, idbBatch, SCANS_STORE, IMAGES_STORE } = await fresh();
    await idbBatch([SCANS_STORE, IMAGES_STORE], (tx) => {
      tx.objectStore(SCANS_STORE).put(meta("r1"));
      tx.objectStore(IMAGES_STORE).put({ id: "r1", image: bytes(4, 1), image_type: "image/jpeg" });
    });
    expect(await idb(SCANS_STORE, "readonly", (s) => s.count())).toBe(1);
    expect(await idb(IMAGES_STORE, "readonly", (s) => s.count())).toBe(1);
  });
  it("if one write is refused, neither is kept", async () => {
    const { idb, idbBatch, SCANS_STORE, IMAGES_STORE } = await fresh();
    await idb(SCANS_STORE, "readwrite", (s) => s.put(meta("r1")));
    await expect(
      idbBatch([SCANS_STORE, IMAGES_STORE], (tx) => {
        tx.objectStore(IMAGES_STORE).put({ id: "r1", image: bytes(4, 1), image_type: "image/jpeg" });
        tx.objectStore(SCANS_STORE).add(meta("r1")); // already exists: refused
      }),
    ).rejects.toBeDefined();
    expect(await idb(IMAGES_STORE, "readonly", (s) => s.count())).toBe(0); // the photo wasn't kept either
  });
  it("if the callback throws, nothing is written", async () => {
    const { idb, idbBatch, SCANS_STORE, IMAGES_STORE } = await fresh();
    await expect(
      idbBatch([SCANS_STORE, IMAGES_STORE], (tx) => {
        tx.objectStore(SCANS_STORE).put(meta("r1"));
        throw new Error("boom");
      }),
    ).rejects.toThrow("boom");
    expect(await idb(SCANS_STORE, "readonly", (s) => s.count())).toBe(0);
  });
  it("deletes from both stores together", async () => {
    const { idb, idbBatch, SCANS_STORE, IMAGES_STORE } = await fresh();
    await idbBatch([SCANS_STORE, IMAGES_STORE], (tx) => {
      tx.objectStore(SCANS_STORE).put(meta("r1"));
      tx.objectStore(IMAGES_STORE).put({ id: "r1", image: bytes(4, 1), image_type: "image/jpeg" });
    });
    await idbBatch([SCANS_STORE, IMAGES_STORE], (tx) => {
      tx.objectStore(SCANS_STORE).delete("r1");
      tx.objectStore(IMAGES_STORE).delete("r1");
    });
    expect(await idb(SCANS_STORE, "readonly", (s) => s.count())).toBe(0);
    expect(await idb(IMAGES_STORE, "readonly", (s) => s.count())).toBe(0);
  });
});

describe("receipts saved under the app's old name", () => {
  const OLD = "pantry" + "pal";
  it("are copied across once (photo and details separated), then the old database is removed", async () => {
    globalThis.indexedDB = new IDBFactory();
    await writeOldVersion(OLD, 1, [{ ...meta("o1"), image: bytes(300, 4), image_type: "image/jpeg" }]);
    vi.resetModules();
    const { idb, SCANS_STORE, IMAGES_STORE } = await import("@/lib/idb");
    const scans = await idb<any[]>(SCANS_STORE, "readonly", (s) => s.getAll());
    const images = await idb<any[]>(IMAGES_STORE, "readonly", (s) => s.getAll());
    expect(scans.map((s) => s.id)).toEqual(["o1"]);
    expect(scans[0]).not.toHaveProperty("image");
    expect(images).toHaveLength(1);
    expect(images[0].image.byteLength).toBe(300);
    expect(store.get("pantrio:idb-migrated-v1")).toBe("1");
    expect((await indexedDB.databases()).some((d) => d.name === OLD)).toBe(false);
  });
  it("is skipped when it has already been done", async () => {
    globalThis.indexedDB = new IDBFactory();
    store.set("pantrio:idb-migrated-v1", "1");
    await writeOldVersion(OLD, 1, [{ ...meta("o1"), image: bytes(30, 4) }]);
    vi.resetModules();
    const { idb, SCANS_STORE } = await import("@/lib/idb");
    expect(await idb(SCANS_STORE, "readonly", (s) => s.count())).toBe(0);
  });
  it("does nothing when there is no old database", async () => {
    globalThis.indexedDB = new IDBFactory();
    vi.resetModules();
    const { idb, SCANS_STORE } = await import("@/lib/idb");
    expect(await idb(SCANS_STORE, "readonly", (s) => s.count())).toBe(0);
    expect(store.get("pantrio:idb-migrated-v1")).toBe("1");
  });
});
