// Real-browser profile of the Kitchen page against a mocked Supabase.
//   npm run build && npm start   (in another terminal; needs NEXT_PUBLIC_SUPABASE_URL=http://localhost:54321)
//   BASE_URL=http://localhost:3000 node bench/browser-profile.mjs
// CPU is throttled (default 4x) to stand in for a mid-range phone. Set CPU=1 for your laptop's real speed.
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const { chromium } = require("playwright");
import { makeItems, household, session, UID, TILE, seed, mockSupabase } from "./mock.mjs";

const BASE = process.env.BASE_URL ?? "http://localhost:3000";
const CPU = Number(process.env.CPU ?? 4);
const LATENCY = Number(process.env.LATENCY ?? 80); // ms per Supabase request
const SIZES = (process.env.SIZES ?? "300,1000,3000").split(",").map(Number);
async function run(n, { warm }) {
  const items = makeItems(n);
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, serviceWorkers: "block" });
  await seed(ctx, { items, warm });
  await ctx.addInitScript(() => {
    window.__t = { long: 0, longest: 0 };
    new PerformanceObserver((l) => l.getEntries().forEach((e) => { window.__t.long += Math.max(0, e.duration - 50); window.__t.longest = Math.max(window.__t.longest, e.duration); })).observe({ type: "longtask", buffered: true });
  });
  let itemRequests = 0;
  await mockSupabase(ctx, { items, latency: LATENCY });
  const page = await ctx.newPage();
  const cdp = await ctx.newCDPSession(page);
  await cdp.send("Performance.enable");
  if (CPU > 1) await cdp.send("Emulation.setCPUThrottlingRate", { rate: CPU });

  const tiles = TILE;
  const t0 = Date.now();
  await page.goto(`${BASE}/kitchen`, { waitUntil: "commit" });
  await page.waitForSelector(tiles, { timeout: 60000 });
  const firstTile = Date.now() - t0;
  await page.waitForFunction(([sel, n]) => document.querySelectorAll(sel).length >= n, [tiles, n], { timeout: 120000 });
  const allTiles = Date.now() - t0;
  const settled = await page.evaluate(() => window.__t.long);
  const m1 = Object.fromEntries((await cdp.send("Performance.getMetrics")).metrics.map((x) => [x.name, x.value]));

  // Typing "chick" into the search box: time until the list has stopped changing, and the longest single freeze.
  await page.evaluate(() => { window.__t.longest = 0; window.__t.long = 0; });
  const input = page.locator('input[placeholder^="Do I have"]');
  await input.click();
  const ts = Date.now();
  await page.keyboard.type("chick", { delay: 0 });
  let last = -1, same = 0;
  while (same < 3) {
    const c = await page.evaluate((sel) => document.querySelectorAll(sel).length, tiles);
    same = c === last ? same + 1 : 0;
    last = c;
    await page.waitForTimeout(40);
  }
  const typeSettle = Date.now() - ts - 3 * 40;
  const typing = await page.evaluate(() => ({ ...window.__t }));

  const m2 = Object.fromEntries((await cdp.send("Performance.getMetrics")).metrics.map((x) => [x.name, x.value]));
  const dom = await page.evaluate(() => document.getElementsByTagName("*").length);
  await browser.close();
  return {
    firstTile, allTiles, blocking: Math.round(settled), typeSettle, typeLongest: Math.round(typing.longest),
    script: Math.round((m1.ScriptDuration) * 1000), layout: Math.round((m1.LayoutDuration + m1.RecalcStyleDuration) * 1000), domNodes: dom, itemRequests,
  };
}

const rows = [];
for (const n of SIZES) for (const warm of [false, true]) rows.push({ n, visit: warm ? "returning" : "first", ...(await run(n, { warm })) });
console.log(`\nCPU throttle ${CPU}x · Supabase latency ${LATENCY}ms · phone viewport`);
console.log("items visit      1st tile  all tiles  blocked(ms) script  layout  search-settle  worst-freeze  DOM nodes");
for (const r of rows)
  console.log(`${String(r.n).padEnd(6)}${r.visit.padEnd(10)}${String(r.firstTile).padStart(8)}${String(r.allTiles).padStart(11)}${String(r.blocking).padStart(12)}${String(r.script).padStart(8)}${String(r.layout).padStart(8)}${String(r.typeSettle).padStart(15)}${String(r.typeLongest).padStart(14)}${String(r.domNodes).padStart(11)}`);
