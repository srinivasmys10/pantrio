// What kind of work fills the main thread before the first tile? (returning visit)
//   BASE_URL=http://localhost:3000 N=300 CPU=4 node bench/trace.mjs
import { createRequire } from "node:module";
import { makeItems, seed, mockSupabase, TILE } from "./mock.mjs";
const require = createRequire(import.meta.url);
const { chromium } = require("playwright");
const BASE = process.env.BASE_URL ?? "http://localhost:3000";
const N = Number(process.env.N ?? 300), CPU = Number(process.env.CPU ?? 4);
const items = makeItems(N);
const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, serviceWorkers: "block" });
await seed(ctx, { items, warm: true });
await mockSupabase(ctx, { items });
const page = await ctx.newPage();
const cdp = await ctx.newCDPSession(page);
await cdp.send("Emulation.setCPUThrottlingRate", { rate: CPU });
const events = [];
cdp.on("Tracing.dataCollected", (d) => events.push(...d.value));
await cdp.send("Tracing.start", { traceConfig: { includedCategories: ["devtools.timeline", "v8", "disabled-by-default-v8.compile", "blink.user_timing", "loading"], recordMode: "recordAsMuchAsPossible" } });
const t0 = Date.now();
await page.goto(`${BASE}/kitchen`, { waitUntil: "commit" });
await page.waitForSelector(TILE, { timeout: 60000 });
const tTile = Date.now() - t0;
await page.waitForTimeout(100);
const done = new Promise((r) => cdp.once("Tracing.tracingComplete", r));
await cdp.send("Tracing.end"); await done;
await browser.close();

// main renderer thread = thread with the most CrRendererMain events
const byThread = new Map();
for (const e of events) if (e.ph === "X") { const k = `${e.pid}:${e.tid}`; byThread.set(k, (byThread.get(k) ?? 0) + 1); }
const main = [...byThread].sort((a, b) => b[1] - a[1])[0][0];
const ev = events.filter((e) => e.ph === "X" && `${e.pid}:${e.tid}` === main && e.dur);
const nav = events.find((e) => e.name === "navigationStart" || e.name === "ResourceSendRequest");
const start = Math.min(...ev.map((e) => e.ts));
const tileAt = start + tTile * 1000 * 0.98;
// Only count top-level tasks to avoid double counting nested events
const tasks = ev.filter((e) => e.name === "RunTask").sort((a, b) => a.ts - b.ts);
const sums = new Map();
const NAMES = new Set(["EvaluateScript", "v8.compile", "v8.run", "FunctionCall", "UpdateLayoutTree", "Layout", "Paint", "PrePaint", "Layerize", "Commit", "ParseHTML", "MinorGC", "MajorGC", "V8.GC_MC_BACKGROUND_MARKING", "CompileCode", "v8.parseOnBackground", "TimerFire", "EventDispatch", "HitTest", "ScheduleStyleRecalculation", "XHRReadyStateChange", "FireAnimationFrame", "v8.callFunction"]);
let busy = 0;
for (const t of tasks) if (t.ts < tileAt) busy += t.dur;
// self-time attribution per event type via nesting stack
const sorted = ev.filter((e) => e.ts < tileAt && NAMES.has(e.name)).sort((a, b) => a.ts - b.ts || b.dur - a.dur);
const stack = [];
for (const e of sorted) {
  while (stack.length && stack[stack.length - 1].end <= e.ts) stack.pop();
  const parent = stack[stack.length - 1];
  if (parent) parent.child += e.dur;
  const node = { name: e.name, end: e.ts + e.dur, dur: e.dur, child: 0 };
  stack.push(node);
  node.rec = node;
  e._node = node;
}
for (const e of sorted) { const n = e._node; sums.set(e.name, (sums.get(e.name) ?? 0) + (n.dur - n.child)); }
console.log(`\n${N} items, ${CPU}x CPU: first tile at ${tTile} ms; main thread busy ${(busy / 1000).toFixed(0)} ms of that (${((busy / 1000 / tTile) * 100).toFixed(0)}%)`);
console.log("Self time by activity (throttled ms):");
for (const [k, v] of [...sums].sort((a, b) => b[1] - a[1]).slice(0, 10)) console.log(`${(v / 1000).toFixed(0).padStart(7)} ms  ${k}`);
