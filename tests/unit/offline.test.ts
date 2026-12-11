import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  applyOps, clearLocal, discardFailed, enqueue, enqueueMany, forgetCachedItems, readBase, readFailed, readOps, readPendingPurchases, retryFailed, round2,
  startSync, syncNow, uuid, writeBase, type Op,
} from "@/lib/offline";
import { flushSaved } from "@/lib/saved";
import { emit, store, setOnline } from "../setup";
import { installFakeServer, pgError } from "../helpers/fake-server";
import { makeId, makeItem, makePurchase } from "../helpers/factories";
import type { ListEntry, PlanEntry } from "@/lib/types";

// Module state (the outbox's in-memory copy) outlives a test, so every test gets its own user.
let n = 0;
const newUid = () => `user-${++n}-${Math.random().toString(36).slice(2, 8)}`;
let uid = "";
beforeEach(() => void (uid = newUid()));

const del = (itemId: string): Op => ({ id: makeId(), kind: "delete", itemId });
const delta = (itemId: string, d: number): Op => ({ id: makeId(), kind: "delta", itemId, delta: d });
const insert = (row = makeItem()): Op => ({ id: makeId(), kind: "insert", row });
const listRow = (o: Partial<ListEntry> = {}): ListEntry => ({ id: makeId(), added_by: null, item_id: null, name: "Eggs", quantity: 1, note: null, checked: false, auto_key: null, created_at: "2026-12-01T00:00:00Z", ...o });
const planRow = (o: Partial<PlanEntry> = {}): PlanEntry => ({ id: makeId(), day: "2026-12-08", meals: ["dinner"], kind: "custom", recipe_id: null, title: "Pasta", emoji: null, note: null, position: 0, cook_id: null, cooked_at: null, added_by: null, created_at: "2026-12-01T00:00:00Z", ...o });

describe("round2 / uuid", () => {
  it("round2 fixes floating point noise", () => {
    expect(round2(0.1 + 0.2)).toBe(0.3);
    expect(round2(1.005 * 100)).toBe(100.5);
    expect(round2(2.499)).toBe(2.5);
    expect(round2(-0.004)).toBe(-0);
  });
  it("uuid makes valid, unique v4 ids", () => {
    const ids = new Set(Array.from({ length: 200 }, uuid));
    expect(ids.size).toBe(200);
    for (const id of ids) expect(id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  });
  it("still works where crypto.randomUUID is missing (plain http on a phone)", () => {
    const real = globalThis.crypto;
    vi.stubGlobal("crypto", { getRandomValues: (a: Uint8Array) => real.getRandomValues(a) });
    try {
      expect(uuid()).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    } finally {
      vi.stubGlobal("crypto", real);
    }
  });
});

describe("applyOps (what the screen shows before changes reach the server)", () => {
  const milk = makeItem({ id: "m", name: "Milk", quantity: 2 });
  const apple = makeItem({ id: "a", name: "Apple", quantity: 1 });

  it("returns the very same list when there is nothing pending", () => {
    const list = [milk];
    expect(applyOps(list, [])).toBe(list);
  });
  it("insert adds, and never twice", () => {
    const row = makeItem({ id: "new", name: "Zucchini" });
    const once = applyOps([milk], [{ id: "1", kind: "insert", row }]);
    expect(once.map((i) => i.id)).toEqual(["m", "new"]);
    expect(applyOps(once, [{ id: "2", kind: "insert", row }])).toHaveLength(2);
  });
  it("update merges only the given fields", () => {
    const [m] = applyOps([milk], [{ id: "1", kind: "update", itemId: "m", patch: { location: "pantry", expiry_date: "2026-12-30" } }]);
    expect(m).toMatchObject({ name: "Milk", quantity: 2, location: "pantry", expiry_date: "2026-12-30" });
  });
  it("delta adds or subtracts, rounds, and never goes below zero", () => {
    const q = (d: number, start = 2) => applyOps([{ ...milk, quantity: start }], [{ id: "1", kind: "delta", itemId: "m", delta: d }])[0].quantity;
    expect(q(1)).toBe(3);
    expect(q(-1)).toBe(1);
    expect(q(-5)).toBe(0);
    expect(q(0.2, 0.1)).toBe(0.3);
  });
  it("delta copes with a quantity that arrived as a string", () => {
    expect(applyOps([{ ...milk, quantity: "2" as unknown as number }], [{ id: "1", kind: "delta", itemId: "m", delta: 1 }])[0].quantity).toBe(3);
  });
  it("set_qty replaces the count (and clamps at zero)", () => {
    expect(applyOps([milk], [{ id: "1", kind: "set_qty", itemId: "m", quantity: 7 }])[0].quantity).toBe(7);
    expect(applyOps([milk], [{ id: "1", kind: "set_qty", itemId: "m", quantity: -3 }])[0].quantity).toBe(0);
  });
  it("delete removes the item", () => expect(applyOps([milk, apple], [{ id: "1", kind: "delete", itemId: "m" }]).map((i) => i.id)).toEqual(["a"]));
  it("ops for items that aren't there change nothing", () => {
    const out = applyOps([milk], [{ id: "1", kind: "delta", itemId: "ghost", delta: 5 }, { id: "2", kind: "update", itemId: "ghost", patch: { name: "x" } }, { id: "3", kind: "delete", itemId: "ghost" }]);
    expect(out).toEqual([milk]);
  });
  it("ops are applied in order", () => {
    const row = makeItem({ id: "n", name: "Nuts", quantity: 1 });
    const out = applyOps([], [
      { id: "1", kind: "insert", row }, { id: "2", kind: "delta", itemId: "n", delta: 2 }, { id: "3", kind: "update", itemId: "n", patch: { name: "Almonds" } },
    ]);
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({ name: "Almonds", quantity: 3 });
    expect(applyOps(out, [{ id: "4", kind: "delete", itemId: "n" }])).toEqual([]);
  });
  it("ignores operations that aren't about items", () => {
    const others: Op[] = [
      { id: "1", kind: "purchase", itemId: "m", row: makePurchase() }, { id: "2", kind: "list_insert", row: listRow() },
      { id: "3", kind: "recipe_cooked", recipeId: "r", delta: 1, saved: null }, { id: "4", kind: "plan_delete", entryId: "p" },
    ];
    expect(applyOps([milk], others)).toEqual([milk]);
  });
  it("sorts by name and doesn't modify the list it was given", () => {
    const input = [milk, apple];
    const out = applyOps(input, [{ id: "1", kind: "delta", itemId: "a", delta: 1 }]);
    expect(out.map((i) => i.name)).toEqual(["Apple", "Milk"]);
    expect(input.map((i) => i.name)).toEqual(["Milk", "Apple"]);
    expect(input[1].quantity).toBe(1);
  });
});

describe("enqueue (the outbox on this device)", () => {
  it("keeps ops in order and saves them for next time the app opens", () => {
    const a = insert(), b = delta("x", 1);
    enqueue(uid, a);
    enqueue(uid, b);
    expect(readOps(uid).map((o) => o.id)).toEqual([a.id, b.id]);
    expect(JSON.parse(store.get(`pantrio:outbox:${uid}`)!)).toHaveLength(2);
  });
  it("reads a saved outbox after a restart", () => {
    store.set(`pantrio:outbox:${uid}`, JSON.stringify([delta("x", 3)]));
    expect(readOps(uid)).toHaveLength(1);
  });
  it("copes with a corrupted saved outbox", () => {
    store.set(`pantrio:outbox:${uid}`, "{not json");
    expect(readOps(uid)).toEqual([]);
  });
  it("collapses rapid +/- taps on the same item into one request", () => {
    enqueue(uid, delta("x", 1));
    enqueue(uid, delta("x", 1));
    enqueue(uid, delta("x", -3));
    const ops = readOps(uid);
    expect(ops).toHaveLength(1);
    expect(ops[0]).toMatchObject({ kind: "delta", delta: -1 });
  });
  it("rounds collapsed deltas", () => {
    enqueue(uid, delta("x", 0.1));
    enqueue(uid, delta("x", 0.2));
    expect((readOps(uid)[0] as { delta: number }).delta).toBe(0.3);
  });
  it("doesn't collapse deltas for different items, or across another op", () => {
    enqueue(uid, delta("x", 1));
    enqueue(uid, delta("y", 1));
    expect(readOps(uid)).toHaveLength(2);
    enqueue(uid, { id: makeId(), kind: "update", itemId: "y", patch: { name: "q" } });
    enqueue(uid, delta("y", 1));
    expect(readOps(uid)).toHaveLength(4);
  });
  it("never collapses into an op that's already been sent (it might have landed)", () => {
    const first = { ...delta("x", 1), attempted: true };
    enqueue(uid, first);
    enqueue(uid, delta("x", 1));
    expect(readOps(uid)).toHaveLength(2);
  });
  it("'I cooked this' then Undo before sending cancels out", () => {
    const cook = (d: number): Op => ({ id: makeId(), kind: "recipe_cooked", recipeId: "r1", delta: d, saved: null });
    enqueue(uid, cook(1));
    enqueue(uid, cook(-1));
    expect(readOps(uid)).toEqual([]);
  });
  it("cooked twice is kept as two", () => {
    const cook = (): Op => ({ id: makeId(), kind: "recipe_cooked", recipeId: "r1", delta: 1, saved: null });
    enqueue(uid, cook());
    enqueue(uid, cook());
    expect(readOps(uid)).toHaveLength(2);
  });
  it("undo of an already-sent cook is kept, so the server undoes it too", () => {
    enqueue(uid, { id: makeId(), kind: "recipe_cooked", recipeId: "r1", delta: 1, saved: null, attempted: true });
    enqueue(uid, { id: makeId(), kind: "recipe_cooked", recipeId: "r1", delta: -1, saved: null });
    expect(readOps(uid)).toHaveLength(2);
  });
  it("a newer set-quantity replaces the unsent one", () => {
    enqueue(uid, { id: makeId(), kind: "set_qty", itemId: "x", quantity: 2 });
    enqueue(uid, { id: makeId(), kind: "set_qty", itemId: "x", quantity: 5 });
    const ops = readOps(uid);
    expect(ops).toHaveLength(1);
    expect(ops[0]).toMatchObject({ quantity: 5 });
  });
  it("deleting something that never reached the server forgets everything about it", () => {
    const row = makeItem();
    enqueue(uid, insert(row));
    enqueue(uid, { id: makeId(), kind: "update", itemId: row.id, patch: { name: "z" } });
    enqueue(uid, delta(row.id, 2));
    enqueue(uid, { id: makeId(), kind: "purchase", itemId: row.id, row: makePurchase({ item_id: row.id }) });
    enqueue(uid, delta("other", 1));
    enqueue(uid, del(row.id));
    expect(readOps(uid)).toHaveLength(1);
    expect(readOps(uid)[0]).toMatchObject({ kind: "delta", itemId: "other" });
  });
  it("deleting something that may already be on the server keeps both ops", () => {
    const row = makeItem();
    enqueue(uid, { ...insert(row), attempted: true });
    enqueue(uid, del(row.id));
    expect(readOps(uid).map((o) => o.kind)).toEqual(["insert", "delete"]);
  });
  it("shopping list and menu deletes work the same way", () => {
    const l = listRow(), p = planRow();
    enqueue(uid, { id: makeId(), kind: "list_insert", row: l });
    enqueue(uid, { id: makeId(), kind: "list_update", entryId: l.id, patch: { checked: true } });
    enqueue(uid, { id: makeId(), kind: "list_delete", entryId: l.id });
    enqueue(uid, { id: makeId(), kind: "plan_insert", row: p });
    enqueue(uid, { id: makeId(), kind: "plan_delete", entryId: p.id });
    expect(readOps(uid)).toEqual([]);
  });
  it("enqueueMany applies the same clean-up rules, with one write to the device", () => {
    const row = makeItem();
    const set = vi.spyOn(store, "set");
    enqueueMany(uid, [insert(row), delta(row.id, 1), delta(row.id, 2), { id: makeId(), kind: "purchase", itemId: row.id, row: makePurchase({ item_id: row.id }) }]);
    expect(set.mock.calls.filter(([k]) => k === `pantrio:outbox:${uid}`)).toHaveLength(1);
    expect(readOps(uid).map((o) => o.kind)).toEqual(["insert", "delta", "purchase"]);
    expect((readOps(uid)[1] as { delta: number }).delta).toBe(3);
    set.mockRestore();
  });
  it("enqueueMany with nothing does nothing", () => {
    enqueueMany(uid, []);
    expect(store.has(`pantrio:outbox:${uid}`)).toBe(false);
  });
  it("the outbox is private to each user", () => {
    const other = newUid();
    enqueue(uid, delta("x", 1));
    expect(readOps(other)).toEqual([]);
  });
});

describe("readPendingPurchases (what the Spending page shows before it syncs)", () => {
  const purchase = (itemId = "i1"): Op => ({ id: makeId(), kind: "purchase", itemId, row: makePurchase({ item_id: itemId }) });

  it("nothing queued: an empty list, the same one every time", () => {
    expect(readPendingPurchases(uid)).toEqual([]);
    expect(readPendingPurchases(uid)).toBe(readPendingPurchases(uid));
  });
  it("lists queued purchase rows, in order", () => {
    const a = purchase(), b = purchase();
    enqueueMany(uid, [a, delta("x", 1), b]);
    expect(readPendingPurchases(uid).map((p) => p.id)).toEqual([(a as { row: { id: string } }).row.id, (b as { row: { id: string } }).row.id]);
  });
  it("stays the same array when other changes come and go", () => {
    enqueue(uid, purchase());
    const before = readPendingPurchases(uid);
    enqueue(uid, delta("x", 1));
    enqueue(uid, delta("y", -1));
    expect(readPendingPurchases(uid)).toBe(before);
  });
  it("stays the same array when another tab rewrites the outbox with the same purchases", () => {
    enqueue(uid, purchase());
    const before = readPendingPurchases(uid);
    store.set(`pantrio:outbox:${uid}`, JSON.stringify([...readOps(uid), delta("z", 1)]));
    emit("storage", { key: `pantrio:outbox:${uid}` });
    expect(readPendingPurchases(uid)).toBe(before);
  });
  it("changes when a purchase is added", () => {
    enqueue(uid, purchase());
    const before = readPendingPurchases(uid);
    enqueue(uid, purchase());
    expect(readPendingPurchases(uid)).not.toBe(before);
    expect(readPendingPurchases(uid)).toHaveLength(2);
  });
});

describe("cached item list and signing out", () => {
  it("round-trips the last list the server confirmed", () => {
    const items = [makeItem({ name: "Milk" })];
    expect(readBase(uid)).toBeUndefined();
    writeBase(uid, items);
    expect(readBase(uid)).toEqual(items);
  });
  it("copes with a corrupted cache", () => {
    store.set(`pantrio:items:${uid}`, "nope");
    expect(readBase(uid)).toBeUndefined();
  });
  it("forgetCachedItems drops only the item list", () => {
    writeBase(uid, [makeItem()]);
    enqueue(uid, delta("x", 1));
    forgetCachedItems(uid);
    expect(readBase(uid)).toBeUndefined();
    expect(readOps(uid)).toHaveLength(1);
  });
  it("clearLocal wipes this user's data and nobody else's", () => {
    const other = newUid();
    writeBase(uid, [makeItem()]);
    enqueue(uid, delta("x", 1));
    store.set(`pantrio:household:${uid}`, "{}");
    store.set(`pantrio:spending:${uid}`, "[]");
    writeBase(other, [makeItem()]);
    store.set("pantrio:theme", "dark");
    store.set("unrelated", "1");
    clearLocal(uid);
    expect([...store.keys()].filter((k) => k.includes(uid))).toEqual([]);
    expect(readOps(uid)).toEqual([]);
    expect(readBase(other)).toBeDefined();
    expect(store.get("pantrio:theme")).toBe("dark");
    expect(store.get("unrelated")).toBe("1");
  });
  it("the item list is saved when the browser is idle, and a save still waiting is cancelled on sign-out", () => {
    writeBase(uid, [makeItem()]);
    expect(store.has(`pantrio:items:${uid}`)).toBe(false); // not yet
    expect(readBase(uid)).toHaveLength(1); // but already readable
    clearLocal(uid);
    flushSaved();
    expect(store.has(`pantrio:items:${uid}`)).toBe(false);
    writeBase(uid, [makeItem()]);
    flushSaved();
    expect(JSON.parse(store.get(`pantrio:items:${uid}`)!)).toHaveLength(1);
  });
  it("another tab changing the outbox is picked up", () => {
    enqueue(uid, delta("x", 1));
    expect(readOps(uid)).toHaveLength(1);
    store.set(`pantrio:outbox:${uid}`, JSON.stringify([delta("x", 1), delta("y", 1)]));
    emit("storage", { key: `pantrio:outbox:${uid}` });
    expect(readOps(uid)).toHaveLength(2);
  });
});

describe("sending changes to the server", () => {
  let server: ReturnType<typeof installFakeServer>;
  let stop: () => void;
  let synced = 0;
  const failures: { message?: string; count: number }[] = [];
  const settle = async () => { for (let i = 0; i < 200; i++) { await new Promise((r) => setTimeout(r, 5)); if (!readOps(uid).length) { await new Promise((r) => setTimeout(r, 15)); return; } } throw new Error("outbox never emptied"); };
  const begin = () => (stop = startSync(uid, { onSynced: () => synced++, onFailed: (message, count) => failures.push({ message, count }) }));
  /** Puts ops straight into the saved outbox, skipping enqueue()'s clean-up (which would forget a create followed by its delete). */
  const seed = (ops: Op[]) => { store.set(`pantrio:outbox:${uid}`, JSON.stringify(ops)); emit("storage", { key: `pantrio:outbox:${uid}` }); };
  /** The retry delay is shared state that earlier failures grow; one successful sync puts it back to 2 s. */
  async function resetBackoff() {
    const s = installFakeServer();
    enqueue(uid, delta("reset", 1));
    const st = startSync(uid, { onSynced() {}, onFailed() {} });
    await settle();
    st();
    s.restore();
  }

  beforeEach(async () => { synced = 0; failures.length = 0; await resetBackoff(); });
  afterEach(() => { stop?.(); server?.restore(); });

  it("sends each kind of change to the right place", async () => {
    server = installFakeServer();
    const row = makeItem({ id: "i1", name: "Milk" });
    const pur = makePurchase({ id: "p1", item_id: "i1" });
    const list = listRow({ id: "l1" }), plan = planRow({ id: "d1" });
    seed([
      { id: "o1", kind: "insert", row }, { id: "o2", kind: "update", itemId: "i1", patch: { location: "pantry" } },
      { id: "o3", kind: "delta", itemId: "i1", delta: 2 }, { id: "o4", kind: "set_qty", itemId: "i1", quantity: 4 },
      { id: "o5", kind: "purchase", itemId: "i1", row: pur }, { id: "o6", kind: "list_insert", row: list },
      { id: "o7", kind: "list_update", entryId: "l1", patch: { checked: true } }, { id: "o8", kind: "list_delete", entryId: "l1" },
      { id: "o9", kind: "recipe_cooked", recipeId: "r1", delta: 1, saved: true }, { id: "o10", kind: "plan_insert", row: plan },
      { id: "o11", kind: "plan_update", entryId: "d1", patch: { title: "Soup" } }, { id: "o12", kind: "plan_delete", entryId: "d1" },
      { id: "o13", kind: "delete", itemId: "i1" },
    ] as Op[]);
    begin();
    await settle();

    expect(server.calls.map((c) => `${c.method} ${c.path.replace("/rest/v1/", "")}`)).toEqual([
      "POST items", "PATCH items", "POST rpc/apply_quantity_delta", "PATCH items", "POST purchases", "POST shopping_list", "PATCH shopping_list",
      "DELETE shopping_list", "POST rpc/mark_recipe_cooked", "POST meal_plan", "PATCH meal_plan", "DELETE meal_plan", "DELETE items",
    ]);
    const [ins] = server.to("items");
    expect(ins.body).toMatchObject({ id: "i1", name: "Milk" });
    expect(ins.body).not.toHaveProperty("created_at"); // the database sets these
    expect(ins.body).not.toHaveProperty("updated_at");
    expect(server.to("rpc/apply_quantity_delta")[0].body).toEqual({ p_op_id: "o3", p_item_id: "i1", p_delta: 2 });
    expect(server.to("rpc/mark_recipe_cooked")[0].body).toEqual({ p_op_id: "o9", p_recipe: "r1", p_delta: 1, p_saved: true });
    expect(server.calls[3].body).toEqual({ quantity: 4 });
    expect(server.calls[3].query).toContain("id=eq.i1");
    expect(readOps(uid)).toEqual([]);
    expect(synced).toBeGreaterThanOrEqual(1);
    expect(failures).toEqual([]);
  });

  it("sends a run of creates for the same table as one request, in order", async () => {
    server = installFakeServer();
    const rows = [makeItem({ id: "b1" }), makeItem({ id: "b2" }), makeItem({ id: "b3" })];
    enqueueMany(uid, [
      ...rows.map((row): Op => ({ id: makeId(), kind: "insert", row })),
      { id: makeId(), kind: "delta", itemId: "b1", delta: 1 },
      ...rows.map((r): Op => ({ id: makeId(), kind: "purchase", itemId: r.id, row: makePurchase({ item_id: r.id }) })),
    ]);
    begin();
    await settle();
    expect(server.calls.map((c) => `${c.method} ${c.path.replace("/rest/v1/", "")}`)).toEqual(["POST items", "POST rpc/apply_quantity_delta", "POST purchases"]);
    const [ins] = server.to("items");
    expect(ins.body.map((r: { id: string }) => r.id)).toEqual(["b1", "b2", "b3"]);
    expect(ins.body[0]).not.toHaveProperty("created_at");
    expect(ins.body[0]).not.toHaveProperty("updated_at");
    expect(server.to("purchases")[0].body).toHaveLength(3);
    expect(readOps(uid)).toEqual([]);
  });

  it("a batch where some rows already landed is sent again one by one, and nothing is lost or doubled", async () => {
    server = installFakeServer((c) => {
      if (!c.path.endsWith("/items")) return;
      if (Array.isArray(c.body) || c.body?.id === "landed") return pgError(409, "23505", "duplicate key");
    });
    enqueueMany(uid, [insert(makeItem({ id: "landed" })), insert(makeItem({ id: "fresh" }))]);
    begin();
    await settle();
    expect(server.to("items").map((c) => (Array.isArray(c.body) ? "batch" : c.body.id))).toEqual(["batch", "landed", "fresh"]);
    expect(readFailed(uid)).toEqual([]);
    expect(failures).toEqual([]);
  });

  it("a batch that hits a connection problem is kept whole and retried", async () => {
    vi.useFakeTimers();
    server = installFakeServer(() => pgError(503, "XX000", "try later"));
    enqueueMany(uid, [insert(), insert(), insert()]);
    begin();
    await vi.advanceTimersByTimeAsync(10);
    expect(server.calls).toHaveLength(1);
    expect(readOps(uid)).toHaveLength(3);
    expect(readOps(uid).every((o) => o.attempted)).toBe(true);
  });

  it("tells the app which kinds of change reached the server", async () => {
    server = installFakeServer();
    const kinds: string[] = [];
    enqueueMany(uid, [{ id: makeId(), kind: "list_insert", row: listRow() }, delta("x", 1)]);
    stop = startSync(uid, { onSynced: (k) => kinds.push(...k), onFailed() {} });
    await settle();
    expect(new Set(kinds)).toEqual(new Set(["list_insert", "delta"]));
  });

  it("clamps a set-quantity to zero before sending", async () => {
    server = installFakeServer();
    enqueue(uid, { id: "q", kind: "set_qty", itemId: "i1", quantity: -2 });
    begin();
    await settle();
    expect(server.calls[0].body).toEqual({ quantity: 0 });
  });

  it("sends changes in the order they were made", async () => {
    server = installFakeServer();
    for (let i = 0; i < 6; i++) enqueue(uid, { id: `o${i}`, kind: "update", itemId: `i${i}`, patch: { name: `n${i}` } });
    begin();
    await settle();
    expect(server.calls.map((c) => c.query)).toEqual([0, 1, 2, 3, 4, 5].map((i) => expect.stringContaining(`id=eq.i${i}`)));
  });

  it("does nothing while offline, and sends once the connection is back", async () => {
    server = installFakeServer();
    setOnline(false);
    enqueue(uid, delta("x", 1));
    begin();
    await syncNow();
    expect(server.calls).toHaveLength(0);
    expect(readOps(uid)).toHaveLength(1);
    setOnline(true);
    emit("online");
    await settle();
    expect(server.calls.length).toBeGreaterThanOrEqual(1);
  });

  it("two overlapping syncs don't send the same change twice", async () => {
    server = installFakeServer();
    enqueue(uid, delta("x", 1));
    begin();
    await Promise.all([syncNow(), syncNow(), syncNow()]);
    await settle();
    expect(server.to("rpc/apply_quantity_delta")).toHaveLength(1);
  });

  it("sends changes made while it was busy sending", async () => {
    server = installFakeServer((c) => (c.query.includes("id=eq.first") ? (enqueue(uid, delta("late", 1)), undefined) : undefined));
    enqueue(uid, { id: "a", kind: "update", itemId: "first", patch: { name: "x" } });
    begin();
    await settle();
    expect(server.to("rpc/apply_quantity_delta")).toHaveLength(1);
  });

  it("an insert that already landed (duplicate key) counts as sent", async () => {
    server = installFakeServer(() => pgError(409, "23505", "duplicate key"));
    enqueue(uid, insert());
    begin();
    await settle();
    expect(readOps(uid)).toEqual([]);
    expect(readFailed(uid)).toEqual([]);
    expect(failures).toEqual([]);
  });

  it.each([[401], [408], [429], [500], [502], [503]])("HTTP %i is a temporary problem: kept and retried, never dropped", async (status) => {
    vi.useFakeTimers();
    server = installFakeServer(() => pgError(status, "XX000", "try later"));
    enqueue(uid, delta("x", 1));
    begin();
    await vi.advanceTimersByTimeAsync(10);
    expect(readOps(uid)).toHaveLength(1);
    expect(readFailed(uid)).toEqual([]);
    expect(failures).toEqual([]);
    expect(server.calls).toHaveLength(1);
  });

  it("a network failure is retried with doubling delays: 2 s, 4 s, 8 s, 16 s", async () => {
    vi.useFakeTimers();
    const times: number[] = [];
    server = installFakeServer(() => (times.push(Date.now()), new TypeError("fetch failed")));
    enqueue(uid, delta("x", 1));
    begin();
    await vi.advanceTimersByTimeAsync(40_000);
    const gaps = times.slice(1, 5).map((t, i) => t - times[i]);
    expect(gaps).toEqual([2_000, 4_000, 8_000, 16_000]);
    expect(readOps(uid)).toHaveLength(1); // still there: nothing was lost
  });

  it("backs off no further than a minute", async () => {
    vi.useFakeTimers();
    server = installFakeServer(() => new TypeError("fetch failed"));
    enqueue(uid, delta("x", 1));
    begin();
    await vi.advanceTimersByTimeAsync(10 + 2_000 + 4_000 + 8_000 + 16_000 + 32_000); // reaches the 60 s cap
    const before = server.calls.length;
    await vi.advanceTimersByTimeAsync(60_100);
    expect(server.calls.length).toBe(before + 1);
    await vi.advanceTimersByTimeAsync(60_100);
    expect(server.calls.length).toBe(before + 2);
  });

  it("recovers by itself once the server is back, then delivers the change once", async () => {
    vi.useFakeTimers();
    let down = true;
    server = installFakeServer(() => (down ? pgError(503, "XX000") : undefined));
    enqueue(uid, delta("x", 1));
    begin();
    await vi.advanceTimersByTimeAsync(10);
    down = false;
    await vi.advanceTimersByTimeAsync(2_100);
    expect(readOps(uid)).toEqual([]);
    expect(synced).toBe(1);
  });

  it("no household yet: creates one and tries again", async () => {
    vi.useFakeTimers();
    let first = true;
    server = installFakeServer((c) => {
      if (c.path.endsWith("/items") && first) { first = false; return pgError(400, "23502", "null value in column household_id"); }
    });
    enqueue(uid, insert());
    begin();
    await vi.advanceTimersByTimeAsync(10);
    expect(server.to("rpc/ensure_household")).toHaveLength(1);
    expect(readOps(uid)).toHaveLength(1); // not dropped
    await vi.advanceTimersByTimeAsync(2_100);
    expect(readOps(uid)).toEqual([]);
    expect(server.to("items")).toHaveLength(2);
  });

  it("only talks to the server for the signed-in user's changes after sign-out", async () => {
    server = installFakeServer();
    enqueue(uid, delta("x", 1));
    begin();
    stop();
    server.reset();
    await syncNow();
    expect(server.calls).toHaveLength(0);
  });
});

describe("changes the server refuses are parked, not lost", () => {
  let server: ReturnType<typeof installFakeServer>;
  let stop: () => void;
  const reported: { message?: string; count: number }[] = [];
  const settle = async () => { for (let i = 0; i < 200; i++) { await new Promise((r) => setTimeout(r, 5)); if (!readOps(uid).length) { await new Promise((r) => setTimeout(r, 20)); return; } } throw new Error("never drained"); };
  const refuseBad = (c: { method: string; path: string; body: any }) => {
    const rows = Array.isArray(c.body) ? c.body : c.body ? [c.body] : [];
    if (c.path.endsWith("/items") && c.method === "POST" && rows.some((r: any) => r.name === "BAD")) return pgError(400, "23514", "new row violates check constraint");
    if (c.path.endsWith("/purchases") && rows.some((r: any) => String(r.item_id).startsWith("bad"))) return pgError(409, "23503", "foreign key violation");
  };
  beforeEach(() => {
    reported.length = 0;
    server = installFakeServer(refuseBad);
    stop = startSync(uid, { onSynced() {}, onFailed: (message, count) => reported.push({ message, count }) });
  });
  afterEach(() => { stop(); server.restore(); });

  it("a refused create parks itself and everything queued for it, and reports once", async () => {
    enqueue(uid, { id: "op1", kind: "insert", row: makeItem({ id: "bad-1", name: "BAD" }) });
    enqueue(uid, { id: "op2", kind: "update", itemId: "bad-1", patch: { notes: "x" } as never });
    enqueue(uid, { id: "op3", kind: "purchase", itemId: "bad-1", row: makePurchase({ item_id: "bad-1" }) });
    enqueue(uid, { id: "op4", kind: "insert", row: makeItem({ id: "ok-1", name: "Milk" }) });
    await syncNow();
    await settle();
    expect(readOps(uid)).toEqual([]);
    expect(readFailed(uid).map((f) => f.op.id)).toEqual(["op1", "op2", "op3"]);
    expect(reported).toEqual([{ message: "new row violates check constraint", count: 3 }]);
    expect(JSON.stringify(server.to("items").map((c) => c.body))).toContain("ok-1"); // unrelated change still went through
  });

  it("keeps the reason and time, and survives a reload", async () => {
    enqueue(uid, { id: "op1", kind: "insert", row: makeItem({ id: "bad-2", name: "BAD" }) });
    await syncNow();
    await settle();
    const saved = JSON.parse(store.get(`pantrio:failed:${uid}`)!);
    expect(saved).toHaveLength(1);
    expect(saved[0].message).toMatch(/check constraint/);
    expect(Date.parse(saved[0].at)).toBeGreaterThan(0);
    expect(saved[0].op.attempted).toBeUndefined();
  });

  it("a refused row in a batch parks only that change; the rest of the batch still goes through", async () => {
    enqueueMany(uid, [
      { id: "b1", kind: "insert", row: makeItem({ id: "ok-b1", name: "Milk" }) },
      { id: "b2", kind: "insert", row: makeItem({ id: "bad-b2", name: "BAD" }) },
      { id: "b3", kind: "insert", row: makeItem({ id: "ok-b3", name: "Rice" }) },
    ]);
    await syncNow();
    await settle();
    expect(readFailed(uid).map((f) => f.op.id)).toEqual(["b2"]);
    expect(reported).toEqual([{ message: "new row violates check constraint", count: 1 }]);
    expect(server.to("items").map((c) => (Array.isArray(c.body) ? "batch" : c.body.id))).toEqual(["batch", "ok-b1", "bad-b2", "ok-b3"]);
  });

  it("a refused edit parks only itself", async () => {
    enqueue(uid, { id: "d1", kind: "insert", row: makeItem({ id: "g1", name: "Eggs" }) });
    enqueue(uid, { id: "d2", kind: "purchase", itemId: "bad-x", row: makePurchase({ item_id: "bad-x" }) });
    enqueue(uid, { id: "d3", kind: "insert", row: makeItem({ id: "g2", name: "Rice" }) });
    await syncNow();
    await settle();
    expect(readFailed(uid).map((f) => f.op.id)).toEqual(["d2"]);
    expect(reported[0].count).toBe(1);
    expect(JSON.stringify(server.to("items").map((c) => c.body))).toContain("g2"); // the one after it was still sent
  });

  it("retry puts them back with the same ids, in order, and parks again if still refused", async () => {
    enqueue(uid, { id: "op1", kind: "insert", row: makeItem({ id: "bad-3", name: "BAD" }) });
    enqueue(uid, { id: "op2", kind: "update", itemId: "bad-3", patch: { name: "q" } });
    await syncNow();
    await settle();
    reported.length = 0;
    retryFailed(uid);
    expect(readFailed(uid)).toEqual([]);
    expect(readOps(uid).map((o) => o.id)).toEqual(["op1", "op2"]);
    await settle();
    expect(readFailed(uid).map((f) => f.op.id)).toEqual(["op1", "op2"]);
    expect(reported[0].count).toBe(2);
  });

  it("retry succeeds once the cause is fixed, and doesn't create duplicates", async () => {
    enqueue(uid, { id: "op1", kind: "insert", row: makeItem({ id: "bad-4", name: "BAD" }) });
    await syncNow();
    await settle();
    const [parked] = readFailed(uid);
    (parked.op as Extract<Op, { kind: "insert" }>).row.name = "Fixed";
    server.reset();
    retryFailed(uid);
    await settle();
    expect(readFailed(uid)).toEqual([]);
    expect(server.to("items")).toHaveLength(1);
  });

  it("discard throws them away for good", async () => {
    enqueue(uid, { id: "op1", kind: "insert", row: makeItem({ id: "bad-5", name: "BAD" }) });
    await syncNow();
    await settle();
    expect(readFailed(uid)).toHaveLength(1);
    discardFailed(uid);
    expect(readFailed(uid)).toEqual([]);
    expect(store.has(`pantrio:failed:${uid}`)).toBe(false);
  });

  it("retry with nothing parked does nothing", () => {
    server.reset();
    retryFailed(uid);
    expect(server.calls).toHaveLength(0);
  });

  it("keeps at most the 100 most recent parked changes", async () => {
    for (let i = 0; i < 105; i++) enqueue(uid, { id: `p${i}`, kind: "purchase", itemId: `bad-${i}`, row: makePurchase({ item_id: `bad-${i}` }) });
    await syncNow();
    await settle();
    const parked = readFailed(uid);
    expect(parked).toHaveLength(100);
    expect(parked[0].op.id).toBe("p5");
    expect(parked[99].op.id).toBe("p104");
  });

  it("another tab parking or discarding changes is picked up", () => {
    store.set(`pantrio:failed:${uid}`, JSON.stringify([{ op: delta("x", 1), at: "2026-12-08T00:00:00Z" }]));
    emit("storage", { key: `pantrio:failed:${uid}` });
    expect(readFailed(uid)).toHaveLength(1);
  });

  it("signing out clears parked changes too", async () => {
    enqueue(uid, { id: "op1", kind: "insert", row: makeItem({ id: "bad-6", name: "BAD" }) });
    await syncNow();
    await settle();
    clearLocal(uid);
    expect(readFailed(uid)).toEqual([]);
    expect(store.has(`pantrio:failed:${uid}`)).toBe(false);
  });
});
