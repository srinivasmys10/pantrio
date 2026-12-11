import { describe, expect, it } from "vitest";
import { applyOps, type Op } from "@/lib/offline";
import { byName, matchesQuery, queryMatcher } from "@/lib/utils";
import type { Item } from "@/lib/types";
import { makeItem } from "../helpers/factories";
import { round2 } from "@/lib/offline";

/** The straightforward version applyOps used to be (array copy per op). The fast one must match it exactly. */
function applyOpsReference(items: Item[], ops: Op[]): Item[] {
  if (!ops.length) return items;
  let out = items;
  for (const op of ops) {
    switch (op.kind) {
      case "insert":
        if (!out.some((i) => i.id === op.row.id)) out = [...out, op.row];
        break;
      case "update":
        out = out.map((i) => (i.id === op.itemId ? { ...i, ...op.patch } : i));
        break;
      case "delta":
        out = out.map((i) => (i.id === op.itemId ? { ...i, quantity: Math.max(0, round2(Number(i.quantity) + op.delta)) } : i));
        break;
      case "set_qty":
        out = out.map((i) => (i.id === op.itemId ? { ...i, quantity: Math.max(0, round2(op.quantity)) } : i));
        break;
      case "delete":
        out = out.filter((i) => i.id !== op.itemId);
        break;
    }
  }
  return [...out].sort((a, b) => a.name.localeCompare(b.name));
}

let seed = 1;
const rnd = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32);
const NAMES = ["Milk", "milk", "Éclair", "eclair", "Zucchini", "apple", "Apple", "Banana", "10 Eggs", "Ñandú", "Tea", "tea"];

describe("applyOps: fast version matches the plain one", () => {
  it("gives the same list for thousands of random change sequences", () => {
    for (let round = 0; round < 300; round++) {
      const items = Array.from({ length: 1 + Math.floor(rnd() * 30) }, () => makeItem({ name: NAMES[Math.floor(rnd() * NAMES.length)], quantity: Math.floor(rnd() * 5) }));
      const ops: Op[] = [];
      for (let k = 0; k < Math.floor(rnd() * 40); k++) {
        const pickId = () => (rnd() < 0.1 ? "missing-id" : items[Math.floor(rnd() * items.length)].id);
        const r = rnd();
        if (r < 0.2) ops.push({ id: `o${k}`, kind: "insert", row: rnd() < 0.3 ? items[0] : makeItem({ name: NAMES[Math.floor(rnd() * NAMES.length)] }) });
        else if (r < 0.4) ops.push({ id: `o${k}`, kind: "update", itemId: pickId(), patch: { name: NAMES[Math.floor(rnd() * NAMES.length)], location: "pantry" } });
        else if (r < 0.65) ops.push({ id: `o${k}`, kind: "delta", itemId: pickId(), delta: Math.round((rnd() * 6 - 3) * 100) / 100 });
        else if (r < 0.8) ops.push({ id: `o${k}`, kind: "set_qty", itemId: pickId(), quantity: rnd() * 5 });
        else if (r < 0.92) ops.push({ id: `o${k}`, kind: "delete", itemId: pickId() });
        else ops.push({ id: `o${k}`, kind: "purchase", itemId: pickId(), row: {} as never });
      }
      expect(applyOps(items, ops)).toEqual(applyOpsReference(items, ops));
    }
  });

  it("stays correct when each result is fed back in (the skip-the-sort shortcut for taps)", () => {
    for (let round = 0; round < 100; round++) {
      let fast = Array.from({ length: 20 }, () => makeItem({ name: NAMES[Math.floor(rnd() * NAMES.length)] }));
      let slow = fast;
      for (let k = 0; k < 25; k++) {
        const it = slow[Math.floor(rnd() * slow.length)];
        const r = rnd();
        const op: Op =
          r < 0.5 ? { id: `a${k}`, kind: "delta", itemId: it.id, delta: 1 }
          : r < 0.7 ? { id: `a${k}`, kind: "update", itemId: it.id, patch: { name: NAMES[Math.floor(rnd() * NAMES.length)] } }
          : r < 0.85 ? { id: `a${k}`, kind: "insert", row: makeItem({ name: NAMES[Math.floor(rnd() * NAMES.length)] }) }
          : { id: `a${k}`, kind: "delete", itemId: it.id };
        fast = applyOps(fast, [op]);
        slow = applyOpsReference(slow, [op]);
        expect(fast).toEqual(slow);
      }
    }
  });

  it("keeps the same object for items no change touched (so memoised tiles don't redraw)", () => {
    const a = makeItem({ name: "Apple" });
    const b = makeItem({ name: "Bread" });
    const out = applyOps([a, b], [{ id: "1", kind: "delta", itemId: b.id, delta: 1 }]);
    expect(out[0]).toBe(a);
    expect(out[1]).not.toBe(b);
  });

  it("insert then delete then insert of the same id ends up last, like before", () => {
    const x = makeItem({ name: "Zed" });
    const a = makeItem({ name: "Apple" });
    const ops: Op[] = [{ id: "1", kind: "insert", row: x }, { id: "2", kind: "delete", itemId: x.id }, { id: "3", kind: "insert", row: x }];
    expect(applyOps([a], ops)).toEqual(applyOpsReference([a], ops));
  });
});

describe("search: queryMatcher matches matchesQuery", () => {
  const texts = ["Free Range Eggs Produce Coles", "Tomatoes", "Steak Meat & Seafood", "Toilet Paper Household", "Olive Oil Pantry Staples", "Éclair Bakery", "Peas"];
  const queries = ["", "  ", "egg", "tom", "tea", "oil", "toilet pap", "eclair", "chick", "free eggs", "ES", "o"];
  it("agrees for every text and query", () => {
    for (const q of queries) {
      const match = queryMatcher(q);
      for (const t of texts) expect(match(t)).toBe(matchesQuery(t, q));
    }
  });
  it("still keeps 'oil' out of 'Toilet Paper' and 'tea' out of 'Steak'", () => {
    expect(queryMatcher("oil")("Toilet Paper")).toBe(false);
    expect(queryMatcher("tea")("Steak")).toBe(false);
    expect(queryMatcher("tom")("Tomatoes")).toBe(true);
  });
});

describe("byName", () => {
  it("orders exactly like localeCompare", () => {
    for (const a of NAMES) for (const b of NAMES) expect(Math.sign(byName(a, b))).toBe(Math.sign(a.localeCompare(b)));
  });
});
