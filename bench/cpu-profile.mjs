// Where does the main thread spend its time while the Kitchen page opens? (returning visit, cached items)
//   BASE_URL=http://localhost:3000 N=300 node bench/cpu-profile.mjs
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const { chromium } = require("playwright");
import { makeItems, seed, mockSupabase, TILE } from "./mock.mjs";
const BASE = process.env.BASE_URL ?? "http://localhost:3000";
const N = Number(process.env.N ?? 300);
const CPU = Number(process.env.CPU ?? 4);
const items = makeItems(N);

const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, serviceWorkers: "block" });
await seed(ctx, { items, warm: true });
await mockSupabase(ctx, { items });
const page = await ctx.newPage(); const cdp = await ctx.newCDPSession(page);
await cdp.send("Profiler.enable"); await cdp.send("Profiler.setSamplingInterval", { interval: 200 });
await cdp.send("Emulation.setCPUThrottlingRate", { rate: CPU });
const marks = [];
page.on("requestfinished", (r) => { if (r.url().includes("/_next/static/chunks/")) marks.push([Date.now(), r.url().split("/").pop()]); });
await cdp.send("Profiler.start");
const t0 = Date.now();
await page.goto(`${BASE}/kitchen`, { waitUntil: "commit" });
const tile = TILE;
await page.waitForSelector(tile, { timeout: 60000 }); const tTile = Date.now() - t0;
await page.waitForTimeout(300);
const { profile } = await cdp.send("Profiler.stop");
const nav = await page.evaluate(() => { const n = performance.getEntriesByType("navigation")[0]; const p = performance.getEntriesByType("paint"); return { dcl: Math.round(n.domContentLoadedEventEnd), fcp: Math.round(p.find((x) => x.name === "first-contentful-paint")?.startTime ?? 0), resp: Math.round(n.responseEnd) }; });
await browser.close();

// self time per script file and per function
const byId = new Map(profile.nodes.map((n) => [n.id, n])); const self = new Map();
const dts = profile.timeDeltas; profile.samples.forEach((id, i) => self.set(id, (self.get(id) ?? 0) + (dts[i] ?? 0)));
const byFile = new Map(), byFn = new Map(); let total = 0;
for (const [id, us] of self) { const n = byId.get(id); const f = n.callFrame; const file = (f.url.split("/").pop() || "(native)").split("?")[0] || "(native)";
  const key = f.functionName === "(idle)" ? "(idle)" : file; total += f.functionName === "(idle)" ? 0 : us;
  if (f.functionName === "(idle)") continue; byFile.set(key, (byFile.get(key) ?? 0) + us); const fk = `${f.functionName || "(anon)"} · ${file}:${f.lineNumber}`; byFn.set(fk, (byFn.get(fk) ?? 0) + us); }
const top = (m, k) => [...m].sort((a, b) => b[1] - a[1]).slice(0, k).map(([n, us]) => `${(us / 1000 / CPU).toFixed(0).padStart(6)} ms  ${n}`);
console.log(`\n${N} items · returning visit · ${CPU}x CPU → first tile at ${tTile} ms (FCP ${nav.fcp} ms, HTML done ${nav.resp} ms)`);
console.log(`main-thread JS busy (de-throttled): ${(total / 1000 / CPU).toFixed(0)} ms`);
console.log("\nBy file (de-throttled self time):\n" + top(byFile, 10).join("\n"));
console.log("\nTop functions:\n" + top(byFn, 14).join("\n"));
