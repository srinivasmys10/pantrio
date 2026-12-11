/* Pantrio service worker: lets the app open and work with no signal.
 *
 *  - Pages:        network first (3 s timeout), falls back to the cached copy (also on a 5xx server error)
 *  - JS/CSS/fonts: cache first (/_next/static files are content-hashed, so they never go stale)
 *  - Icons etc.:   stale-while-revalidate
 *  - Supabase, AI scan (/api) and other origins: never cached, always network
 *
 * On localhost pages are never served from the cache while online (dev builds compile slowly,
 * and an old cached copy used to show up instead of your latest code).
 * When a cached page is shown because the network was slow, the page is told if a newer
 * version arrived, so it can offer a reload.
 *
 * Saving pages for offline use is split in two, so a first visit isn't slowed down:
 *  - install:  only the home page, its files and the icons (enough to open offline)
 *  - later:    the other main pages, when the open app says the browser is idle (PRECACHE_PAGES
 *              message, see components/service-worker.tsx), two at a time, skipping saved ones
 *
 * Bump VERSION when you change this file's caching logic; old caches are deleted.
 */
const VERSION = "v19";
const LOCAL = ["localhost", "127.0.0.1", "[::1]"].includes(self.location.hostname);
const PAGES_CACHE = `pp-pages-${VERSION}`;
const ASSET_CACHE = `pp-assets-${VERSION}`;
const STATIC_CACHE = "pp-static";
const KEEP = [PAGES_CACHE, ASSET_CACHE, STATIC_CACHE];

const PAGES = ["/", "/kitchen", "/store", "/scan", "/shopping", "/recipes", "/spending", "/settings", "/check-in"];
const ASSETS = ["/manifest.webmanifest", "/icon-192.png", "/icon-512.png"];
const NETWORK_TIMEOUT_MS = 3000;
const MAX_STATIC_ENTRIES = 400;
const PAGE_DOWNLOADS = 2; // pages saved at the same time
const FILE_DOWNLOADS = 4; // app files saved at the same time

/** Runs `fn` over `list` with at most `limit` running at once; a failure doesn't stop the others. */
async function eachLimited(list, limit, fn) {
  let next = 0;
  const lane = async () => {
    while (next < list.length) {
      const item = list[next++];
      try {
        await fn(item);
      } catch {
        /* offline or a bad response: that one is saved on a later visit instead */
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, list.length) }, lane));
}

/** Saves a page and every script, stylesheet and font it needs (skipping files already saved). */
async function savePage(path, pages, statics) {
  const res = await fetch(path, { cache: "no-cache" });
  if (!res.ok || res.redirected) return; // e.g. sent to sign in: nothing useful to keep
  const html = await res.clone().text();
  await pages.put(path, res);
  const urls = [...new Set(html.match(/\/_next\/static\/[^"'\s)\\]+/g) || [])];
  await eachLimited(urls, FILE_DOWNLOADS, async (u) => (await statics.match(u)) || statics.add(u));
}

self.addEventListener("install", (event) => {
  event.waitUntil(
    (async () => {
      const [pages, statics, assets] = await Promise.all([
        caches.open(PAGES_CACHE),
        caches.open(STATIC_CACHE),
        caches.open(ASSET_CACHE),
      ]);
      await assets.addAll(ASSETS).catch(() => {});
      // Just the home page now; the rest waits until the app is idle (PRECACHE_PAGES below), instead
      // of 9 pages and all their files competing with the app's own first load.
      try {
        await savePage("/", pages, statics);
      } catch {
        /* offline during install: pages get cached on first visit instead */
      }
      await self.skipWaiting();
    })(),
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    (async () => {
      const names = await caches.keys();
      await Promise.all(names.filter((n) => n.startsWith("pp-") && !KEEP.includes(n)).map((n) => caches.delete(n)));
      await self.clients.claim();
    })(),
  );
});

self.addEventListener("message", (event) => {
  // The app is idle: save the other main pages (and their files) for offline use, a couple at a time.
  if (event.data?.type === "PRECACHE_PAGES") {
    event.waitUntil(
      (async () => {
        const [pages, statics] = await Promise.all([caches.open(PAGES_CACHE), caches.open(STATIC_CACHE)]);
        const missing = [];
        for (const path of PAGES) if (!(await pages.match(path))) missing.push(path);
        await eachLimited(missing, PAGE_DOWNLOADS, (path) => savePage(path, pages, statics));
        await trim(statics, MAX_STATIC_ENTRIES);
      })(),
    );
    return;
  }

  // The page sends the files it loaded before this worker took control, so they're available offline too.
  if (event.data?.type !== "CACHE_URLS" || !Array.isArray(event.data.urls)) return;
  event.waitUntil(
    caches.open(STATIC_CACHE).then((cache) =>
      Promise.all(
        event.data.urls
          .filter((u) => {
            const url = new URL(u, self.location.origin);
            return url.origin === self.location.origin && url.pathname.startsWith("/_next/static/"); // our own files only
          })
          .map((u) => cache.match(u).then((hit) => hit || cache.add(u)).catch(() => {})),
      ),
    ),
  );
});

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return; // Supabase etc. go straight to the network
  if (url.pathname.startsWith("/api/")) return;

  if (url.pathname.startsWith("/_next/static/")) {
    event.respondWith(cacheFirst(req));
  } else if (req.mode === "navigate") {
    event.respondWith(networkFirstPage(event, url));
  } else if (req.headers.get("RSC")) {
    // Next.js in-app navigation. If it fails, Next.js falls back to a normal page load,
    // which is then served from the page cache. The timeout keeps weak signal from hanging the app.
    event.respondWith((LOCAL ? fetch(req) : withTimeout(fetch(req), NETWORK_TIMEOUT_MS)).catch(() => Response.error()));
  } else if (!url.pathname.startsWith("/_next/")) {
    event.respondWith(staleWhileRevalidate(event, req));
  }
});

function withTimeout(promise, ms) {
  return new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error("timeout")), ms);
    promise.then(
      (v) => (clearTimeout(t), resolve(v)),
      (e) => (clearTimeout(t), reject(e)),
    );
  });
}

async function cacheFirst(req) {
  const cache = await caches.open(STATIC_CACHE);
  const hit = await cache.match(req);
  if (hit) return hit;
  const res = await fetch(req);
  if (res.ok) {
    await cache.put(req, res.clone());
    trim(cache, MAX_STATIC_ENTRIES);
  }
  return res;
}

async function networkFirstPage(event, url) {
  const cache = await caches.open(PAGES_CACHE);
  const key = url.pathname; // ignore query strings
  const cached = await cache.match(key);
  const network = fetch(event.request).then((res) => {
    // A server error (hosting outage, bad deploy) is no better than having no signal: show the saved
    // page instead of an error page. (Locally, real errors stay visible so you can debug them.)
    if (res.status >= 500 && !LOCAL) throw new Error(`server error ${res.status}`);
    if (res.ok && !res.redirected) cache.put(key, res.clone());
    return res;
  });
  event.waitUntil(network.catch(() => {}));

  const fallback = async () => (await cache.match(key)) || (await cache.match("/")) || offlinePage();

  // Nothing saved yet, or developing locally: wait for the network.
  if (!cached || LOCAL) return network.catch(fallback);

  try {
    return await withTimeout(network, NETWORK_TIMEOUT_MS);
  } catch {
    // Slow or no signal: show the saved copy now. If a different version arrives, tell the page.
    const shown = cached.clone();
    event.waitUntil(
      network
        .then(async (res) => {
          if (!res.ok) return;
          const [a, b] = await Promise.all([shown.text(), res.clone().text()]);
          if (a !== b) await notifyClients({ type: "NEW_VERSION" });
        })
        .catch(() => {}),
    );
    return cached;
  }
}

async function notifyClients(message) {
  const windows = await self.clients.matchAll({ type: "window" });
  windows.forEach((c) => c.postMessage(message));
}

async function staleWhileRevalidate(event, req) {
  const cache = await caches.open(ASSET_CACHE);
  const hit = await cache.match(req);
  const network = fetch(req).then((res) => {
    if (res.ok) cache.put(req, res.clone());
    return res;
  });
  event.waitUntil(network.catch(() => {}));
  return hit || network;
}

async function trim(cache, max) {
  const keys = await cache.keys();
  for (let i = 0; i < keys.length - max; i++) await cache.delete(keys[i]);
}

function offlinePage() {
  return new Response(
    `<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1">
     <title>Pantrio: offline</title>
     <body style="font-family:system-ui;display:grid;place-items:center;min-height:100vh;margin:0;text-align:center;color:#3f3f46">
       <div><div style="font-size:48px">🧺</div><h1 style="font-size:20px">You're offline</h1>
       <p>Open Pantrio once while you're online and it will work offline from then on.</p></div>
     </body>`,
    { status: 503, headers: { "Content-Type": "text/html; charset=utf-8" } },
  );
}
