import { test } from "vitest";
import { applyOps } from "../lib/offline";
import { answerFor } from "../lib/answer";
import { stockOf } from "../lib/stock";
import { isExpiringSoon, matchesQuery } from "../lib/utils";
import { makeKitchen, makeOutbox } from "./data";

const RANK = { ok: 0, low: 1, probably: 2, out: 3 } as const;

function time(fn: () => unknown, runs = 15) {
  for (let i = 0; i < 3; i++) fn(); // warm up the JIT
  const t: number[] = [];
  for (let i = 0; i < runs; i++) {
    const s = performance.now();
    fn();
    t.push(performance.now() - s);
  }
  t.sort((a, b) => a - b);
  return t[Math.floor(t.length / 2)];
}

// Exactly what app/kitchen/page.tsx does for `visible` on every keystroke (after the deferred value settles).
const kitchenFilter = (items: ReturnType<typeof makeKitchen>, q: string) =>
  items
    .filter((i) => !q.trim() || matchesQuery(`${i.name} ${i.category} ${i.last_store ?? ""}`, q))
    .sort((a, b) => RANK[stockOf(a).status] - RANK[stockOf(b).status] || a.name.localeCompare(b.name));

test("hot paths", () => {
  const rows: Record<string, Record<string, string>> = {};
  for (const n of [300, 1000, 3000]) {
    const items = makeKitchen(n);
    items.forEach((i) => stockOf(i)); // stockOf is cached per item: this is the steady state
    const ops200 = makeOutbox(items, 200);
    const one = [{ id: "x", kind: "delta" as const, itemId: items[5].id, delta: 1 }];
    const r: Record<string, string> = {};
    r["search keystroke (kitchen filter+sort)"] = time(() => kitchenFilter(items, "chick")).toFixed(2);
    const current = applyOps(items, one); // in the app a tap gets the list the last change returned
    r["+1 tap: applyOps(items, 1 op)"] = time(() => applyOps(current, one)).toFixed(2);
    r["open app: applyOps(items, 200 queued ops)"] = time(() => applyOps(items, ops200)).toFixed(2);
    r["stringify 200-op outbox (per tap)"] = time(() => JSON.stringify(ops200)).toFixed(2);
    r["'Do I have rice?' answerFor"] = time(() => answerFor(items, "do i have rice?")).toFixed(2);
    r["filter chips: low + expiring counts"] = time(() => [items.filter((i) => stockOf(i).status !== "ok").length, items.filter(isExpiringSoon).length]).toFixed(2);
    rows[`${n} items`] = r;
  }
  const metrics = Object.keys(rows["300 items"]);
  console.log("\nms (median of 15)        " + Object.keys(rows).map((k) => k.padStart(12)).join(""));
  for (const m of metrics) console.log(m.padEnd(46) + Object.keys(rows).map((k) => rows[k][m].padStart(12)).join(""));
});
