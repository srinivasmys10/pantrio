import { beforeEach, describe, expect, it, vi } from "vitest";
import { fakeQueryClient, type FakeQueryClient } from "../helpers/hook-mocks";
import { makeId, makeItem } from "../helpers/factories";

// The actions are written as React hooks; run them as plain functions against a fake cache.
let qc: FakeQueryClient;
let userId: string | undefined;
vi.mock("react", async (orig) => ({ ...(await orig<typeof import("react")>()), useMemo: (fn: () => unknown) => fn() }));
vi.mock("@tanstack/react-query", () => ({ useQuery: vi.fn(), useQueryClient: () => qc }));
vi.mock("@/lib/auth", () => ({ useAuth: () => ({ user: userId ? { id: userId } : null }) }));

import { SHOPPING_KEY, applyListOps, isOnList, listSuggestions, useShoppingActions } from "@/lib/shopping";
import { readOps } from "@/lib/offline";
import type { ListEntry } from "@/lib/types";

const entry = (o: Partial<ListEntry> = {}): ListEntry => ({ id: makeId(), added_by: null, item_id: null, name: "Eggs", quantity: 1, note: null, checked: false, auto_key: null, created_at: "2026-12-01T00:00:00Z", ...o });
let n = 0;
let list: ReturnType<typeof useShoppingActions>;
const setup = (entries: ListEntry[] = []) => {
  userId = `shop-user-${++n}`;
  qc = fakeQueryClient();
  qc.seed(SHOPPING_KEY, entries);
  list = useShoppingActions();
};
const names = () => list.entries().map((e) => e.name);
const outbox = () => readOps(userId!);

beforeEach(() => setup());

describe("applyListOps", () => {
  const a = entry({ name: "A" }), b = entry({ name: "B" });
  it("adds, edits and removes entries, in order", () => {
    const row = entry({ name: "C" });
    expect(applyListOps([a], [{ id: "1", kind: "list_insert", row }]).map((e) => e.name)).toEqual(["A", "C"]);
    expect(applyListOps([a, b], [{ id: "1", kind: "list_update", entryId: b.id, patch: { checked: true } }])[1].checked).toBe(true);
    expect(applyListOps([a, b], [{ id: "1", kind: "list_delete", entryId: a.id }]).map((e) => e.name)).toEqual(["B"]);
  });
  it("never adds the same entry twice", () => expect(applyListOps([a], [{ id: "1", kind: "list_insert", row: a }])).toHaveLength(1));
  it("ignores other kinds of change and entries that aren't there", () => {
    const out = applyListOps([a], [{ id: "1", kind: "delete", itemId: "x" }, { id: "2", kind: "list_update", entryId: "ghost", patch: { checked: true } }, { id: "3", kind: "list_delete", entryId: "ghost" }]);
    expect(out).toEqual([a]);
  });
  it("leaves the original list untouched", () => {
    const input = [a, b];
    applyListOps(input, [{ id: "1", kind: "list_delete", entryId: a.id }, { id: "2", kind: "list_update", entryId: b.id, patch: { name: "Z" } }]);
    expect(input.map((e) => e.name)).toEqual(["A", "B"]);
  });
  it("returns the same list when there's nothing to apply", () => {
    const input = [a];
    expect(applyListOps(input, [])).toBe(input);
  });
});

describe("isOnList", () => {
  it("matches the same thing however it's written, and ignores ticked-off entries", () => {
    const l = [entry({ name: "Tomatoes" }), entry({ name: "Milk", checked: true })];
    expect(isOnList(l, "tomato")).toBe(true);
    expect(isOnList(l, " TOMATOES ")).toBe(true);
    expect(isOnList(l, "Milk")).toBe(false);
    expect(isOnList(l, "Eggs")).toBe(false);
    expect(isOnList([], "Eggs")).toBe(false);
  });
  it("doesn't treat a different product as the same", () => {
    expect(isOnList([entry({ name: "Peas" })], "Peanut Butter")).toBe(false);
    expect(isOnList([entry({ name: "Eggplant" })], "Eggs")).toBe(false);
  });
});

describe("listSuggestions", () => {
  const listed = (name: string) => entry({ name });
  it("suggests low and finished items alphabetically, skipping what's already listed", () => {
    const ok = makeItem({ name: "Apples", category: "Produce", quantity: 5, low_threshold: 1 });
    const low = makeItem({ name: "Zucchini", category: "Produce", quantity: 1, low_threshold: 1 });
    const out = makeItem({ name: "Eggs", category: "Dairy & Eggs", quantity: 0 });
    const onList = makeItem({ name: "Milk", category: "Dairy & Eggs", quantity: 0 });
    const got = listSuggestions([ok, low, out, onList], [listed(" milk ")]);
    expect(got.map((s) => s.item.name)).toEqual(["Eggs", "Zucchini"]);
    expect(got.map((s) => s.stock.status)).toEqual(["out", "low"]);
  });
  it("hides a dismissed suggestion until the item is next bought or confirmed", () => {
    const dismissed = makeItem({
      name: "Zucchini", category: "Produce", quantity: 1, low_threshold: 1,
      purchase_date: "2026-12-01", list_dismissed_at: "2026-12-05T10:00:00.000Z",
    });
    expect(listSuggestions([dismissed], [])).toEqual([]);
    expect(listSuggestions([{ ...dismissed, purchase_date: "2026-12-06" }], [])).toHaveLength(1);
    expect(listSuggestions([{ ...dismissed, confirmed_at: "2026-12-06T10:00:00.000Z" }], [])).toHaveLength(1);
  });
});

describe("adding", () => {
  it("adds a new entry, shows it straight away and queues it to sync", () => {
    expect(list.add("Eggs")).toBe("added");
    expect(names()).toEqual(["Eggs"]);
    expect(outbox().map((o) => o.kind)).toEqual(["list_insert"]);
  });
  it("tidies the name and clamps quantity and note", () => {
    list.add("  Free   range\n eggs ", { quantity: 0, note: "  big ones  " });
    const [e] = list.entries();
    expect(e).toMatchObject({ name: "Free range eggs", quantity: 1, note: "big ones", checked: false, auto_key: null });
    list.add("x".repeat(300), { quantity: 2.456, note: "n".repeat(300) });
    const long = list.entries()[1];
    expect(long.name).toHaveLength(120);
    expect(long.note).toHaveLength(120);
    expect(long.quantity).toBe(2.46);
  });
  it("a blank note becomes none", () => {
    list.add("Eggs", { note: "   " });
    expect(list.entries()[0].note).toBeNull();
  });
  it("links to the inventory item and records who added it", () => {
    const item = makeItem({ name: "Eggs" });
    list.add("Eggs", { item });
    expect(list.entries()[0]).toMatchObject({ item_id: item.id, added_by: userId });
  });
  it("won't add something already on the list (in any spelling), but will if it's ticked off", () => {
    expect(list.add("Eggs")).toBe("added");
    expect(list.add("eggs")).toBe("exists");
    expect(list.add("Egg")).toBe("exists");
    list.toggle(list.entries()[0]);
    expect(list.add("Eggs")).toBe("added");
    expect(list.entries()).toHaveLength(2);
  });
  it("rejects empty names", () => {
    expect(list.add("")).toBe("invalid");
    expect(list.add("   ")).toBe("invalid");
    expect(outbox()).toEqual([]);
  });
  it("does nothing when signed out", () => {
    userId = undefined;
    list = useShoppingActions();
    expect(list.add("Eggs")).toBe("invalid");
  });
  it("two different things with similar names can both be on the list", () => {
    list.add("Peas");
    expect(list.add("Peanut Butter")).toBe("added");
  });
});

describe("addItems / addAuto", () => {
  it("adds several at once, skipping duplicates and what's already there; returns how many were new", () => {
    list.add("Milk");
    const added = list.addItems([makeItem({ name: "Milk" }), makeItem({ name: "Eggs" }), makeItem({ name: "eggs" }), makeItem({ name: "Rice" })]);
    expect(added).toBe(2);
    expect(names()).toEqual(["Milk", "Eggs", "Rice"]);
  });
  it("addAuto records the reason key so the same 'finished' isn't added twice", () => {
    const item = makeItem({ name: "Rice" });
    expect(list.addAuto([{ item, key: "rice|2026-12-01" }])).toBe(1);
    expect(list.entries()[0]).toMatchObject({ auto_key: "rice|2026-12-01", item_id: item.id, quantity: 1 });
    expect(list.addAuto([{ item, key: "rice|2026-12-01" }])).toBe(0);
  });
  it("addAuto skips anything whose name is already on the list, even ticked off", () => {
    list.add("Rice");
    list.toggle(list.entries()[0]);
    expect(list.addAuto([{ item: makeItem({ name: "rice" }), key: "k" }])).toBe(0);
  });
  it("adds nothing and queues nothing for an empty batch", () => {
    expect(list.addItems([])).toBe(0);
    expect(outbox()).toEqual([]);
  });
});

describe("changing entries", () => {
  it("toggle ticks and unticks", () => {
    list.add("Eggs");
    list.toggle(list.entries()[0]);
    expect(list.entries()[0].checked).toBe(true);
    list.toggle(list.entries()[0]);
    expect(list.entries()[0].checked).toBe(false);
  });
  it("setChecked ticks from the latest entry, so Undo after a sync still settles on the right state", () => {
    list.add("Eggs");
    const first = list.entries()[0];
    list.setChecked(first, true);
    expect(list.entries()[0].checked).toBe(true);
    list.setChecked(first, false);
    expect(list.entries()[0].checked).toBe(false);
  });
  it("setChecked is a no-op for an unchanged state, a parked entry, or an entry already gone", () => {
    list.add("Eggs");
    const entry = list.entries()[0];
    const queued = outbox().length;
    list.setChecked(entry, false);
    expect(outbox()).toHaveLength(queued);
    list.remove(entry);
    const afterRemove = outbox().length;
    list.setChecked(entry, true);
    expect(outbox()).toHaveLength(afterRemove);
    expect(list.entries()).toEqual([]);
  });
  it("setQuantity clamps to at least 1, rounds, and does nothing if unchanged", () => {
    list.add("Eggs", { quantity: 2 });
    const before = outbox().length;
    list.setQuantity(list.entries()[0], 2);
    expect(outbox()).toHaveLength(before);
    list.setQuantity(list.entries()[0], 0);
    expect(list.entries()[0].quantity).toBe(1);
    list.setQuantity(list.entries()[0], 3.333);
    expect(list.entries()[0].quantity).toBe(3.33);
  });
  it("remove and removeMany delete entries", () => {
    for (const x of ["A", "B", "C", "D"]) list.add(x);
    const [a, b, c] = list.entries();
    list.remove(a);
    expect(names()).toEqual(["B", "C", "D"]);
    list.removeMany([b, c]);
    expect(names()).toEqual(["D"]);
  });
  it("restore (undo) puts back only what's missing", () => {
    list.add("A");
    list.add("B");
    const removed = list.entries();
    list.removeMany(removed);
    expect(list.entries()).toEqual([]);
    list.restore(removed);
    expect(names()).toEqual(["A", "B"]);
    list.restore(removed); // already there: no duplicates
    expect(names()).toEqual(["A", "B"]);
  });
  it("removeAutoFor takes off only that item's automatic, unticked entries", () => {
    const rice = makeItem({ name: "Rice" }), tea = makeItem({ name: "Tea" });
    list.addAuto([{ item: rice, key: "k1" }, { item: tea, key: "k2" }]);
    list.add("Rice (manual)", { item: rice });
    list.removeAutoFor(rice.id);
    expect(names()).toEqual(["Tea", "Rice (manual)"]);
  });
  it("removeAutoFor leaves an automatic entry you've already ticked", () => {
    const rice = makeItem({ name: "Rice" });
    list.addAuto([{ item: rice, key: "k1" }]);
    list.toggle(list.entries()[0]);
    list.removeAutoFor(rice.id);
    expect(list.entries()).toHaveLength(1);
  });
});

describe("removeBought (after a receipt scan)", () => {
  it("takes off what you bought, matching 'Milk' to 'Full Cream Milk', and says how many", () => {
    for (const x of ["Milk", "Eggs", "Rice", "Bread"]) list.add(x);
    expect(list.removeBought(["Full Cream Milk 2L", "Free Range Eggs", "Basmati Rice"])).toBe(3);
    expect(names()).toEqual(["Bread"]);
  });
  it("does NOT remove a different product that merely contains the letters", () => {
    for (const x of ["Peas", "Oil", "Tea", "Eggs", "Corn", "Rice", "Ham"]) list.add(x);
    const removed = list.removeBought(["Peanut Butter", "Toilet Paper", "Steak", "Eggplant", "Popcorn", "Licorice", "Hamburger Buns"]);
    expect(removed).toBe(0);
    expect(names()).toEqual(["Peas", "Oil", "Tea", "Eggs", "Corn", "Rice", "Ham"]);
    expect(outbox().filter((o) => o.kind === "list_delete")).toEqual([]);
  });
  it("copes with blank names and an empty list", () => {
    expect(list.removeBought(["", ""])).toBe(0);
    list.add("Milk");
    expect(list.removeBought([])).toBe(0);
    expect(names()).toEqual(["Milk"]);
  });
  it("also removes ticked-off entries for what was bought", () => {
    list.add("Milk");
    list.toggle(list.entries()[0]);
    expect(list.removeBought(["Milk"])).toBe(1);
  });
});
