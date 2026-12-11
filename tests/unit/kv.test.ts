import { IDBFactory } from "fake-indexeddb";
// Installed by hand (fake-indexeddb/auto would attach itself to the stand-in `window` from tests/setup.ts).
globalThis.indexedDB = new IDBFactory();

import { describe, expect, it } from "vitest";
import { kvDelete, kvDeleteWhere, kvGet, kvSet, moveOldCaches, readDeviceCache } from "@/lib/kv";
import { store } from "../setup";

describe("kv (big caches in IndexedDB)", () => {
  it("saves and reads values, and deletes them", async () => {
    await kvSet("pantrio:spending:u1", [{ id: "p1" }]);
    expect(await kvGet("pantrio:spending:u1")).toEqual([{ id: "p1" }]);
    await kvDelete("pantrio:spending:u1");
    expect(await kvGet("pantrio:spending:u1")).toBeUndefined();
  });
  it("deletes everything that matches, and nothing else", async () => {
    await kvSet("pantrio:spending:gone", 1);
    await kvSet("pantrio:purchases:gone:i1", 2);
    await kvSet("pantrio:spending:stays", 3);
    await kvDeleteWhere((k) => k.includes("gone"));
    expect(await kvGet("pantrio:spending:gone")).toBeUndefined();
    expect(await kvGet("pantrio:purchases:gone:i1")).toBeUndefined();
    expect(await kvGet("pantrio:spending:stays")).toBe(3);
  });
  it("readDeviceCache: null when there's nothing", async () => expect(await readDeviceCache("pantrio:spending:nobody")).toBeNull());
  it("readDeviceCache moves a copy an older version kept in localStorage", async () => {
    store.set("pantrio:purchases:u2:i9", JSON.stringify([{ id: "old" }]));
    expect(await readDeviceCache("pantrio:purchases:u2:i9")).toEqual([{ id: "old" }]);
    expect(store.has("pantrio:purchases:u2:i9")).toBe(false); // freed up
    expect(await kvGet("pantrio:purchases:u2:i9")).toEqual([{ id: "old" }]);
  });
  it("moveOldCaches empties localStorage of the big caches and leaves everything else", async () => {
    store.set("pantrio:spending:u3", JSON.stringify([{ id: "s" }]));
    store.set("pantrio:purchases:u3:i1", JSON.stringify([{ id: "h" }]));
    store.set("pantrio:outbox:u3", "[]");
    store.set("pantrio:items:u3", "[]");
    await moveOldCaches();
    expect([...store.keys()].sort()).toEqual(["pantrio:items:u3", "pantrio:outbox:u3"]);
    expect(await kvGet("pantrio:spending:u3")).toEqual([{ id: "s" }]);
    expect(await kvGet("pantrio:purchases:u3:i1")).toEqual([{ id: "h" }]);
  });
});
