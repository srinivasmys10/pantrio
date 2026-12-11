import { afterEach, describe, expect, it, vi } from "vitest";
import { html, loadServiceWorker } from "../helpers/sw-harness";

let sw: ReturnType<typeof loadServiceWorker> | undefined;
afterEach(() => sw?.dispose());

const text = async (r: Promise<Response | undefined> | Response | undefined) => (await r)!.text();
/** Loads the worker and saves a page into its page cache, as a previous visit would have. */
async function withSavedPage(fetchImpl: (req: any) => Promise<Response> | Response, saved = "SAVED KITCHEN", hostname?: string) {
  sw = loadServiceWorker({ hostname, fetch: fetchImpl });
  await (await sw.cache("x") ?? undefined);
  const first = await sw.page("/kitchen"); // visit once while "online" (the fetch stub below decides)
  return first;
}

describe("page loads: network first, saved copy as a safety net", () => {
  it("shows the live page and saves it for later", async () => {
    sw = loadServiceWorker({ fetch: () => html("LIVE") });
    const r = await sw.page("/kitchen");
    expect(await text(r.response)).toContain("LIVE");
    await r.settle();
    expect(await text(sw.cache(sw.pagesCache()!)!.match("/kitchen"))).toContain("LIVE");
  });
  it("saves under the path alone, so ?query strings don't create copies", async () => {
    sw = loadServiceWorker({ fetch: () => html("LIVE") });
    await (await sw.page("/join?code=ABC123")).settle();
    const cache = sw.cache(sw.pagesCache()!)!;
    expect([...cache.entries.keys()]).toEqual(["/join"]);
  });

  describe("when the server is failing (the case F8 fixes)", () => {
    it.each([500, 502, 503, 504, 599])("a %i error shows the saved copy, not the error page", async (status) => {
      let live = true;
      sw = loadServiceWorker({ fetch: () => (live ? html("GOOD") : html("<h1>Bad gateway</h1>", status)) });
      await (await sw.page("/kitchen")).settle(); // a good visit saves it
      live = false;
      const r = await sw.page("/kitchen");
      const body = await text(r.response);
      expect(body).toContain("GOOD");
      expect(body).not.toContain("Bad gateway");
      await r.settle();
    });
    it("doesn't overwrite the saved copy with the error page", async () => {
      let live = true;
      sw = loadServiceWorker({ fetch: () => (live ? html("GOOD") : html("ERROR", 503)) });
      await (await sw.page("/kitchen")).settle();
      live = false;
      await (await sw.page("/kitchen")).settle();
      expect(await text(sw.cache(sw.pagesCache()!)!.match("/kitchen"))).toContain("GOOD");
    });
    it("with no saved copy of that page, falls back to the saved home page", async () => {
      let live = true;
      sw = loadServiceWorker({ fetch: () => (live ? html("HOME SHELL") : html("ERROR", 502)) });
      await (await sw.page("/")).settle();
      live = false;
      const r = await sw.page("/recipes");
      expect(await text(r.response)).toContain("HOME SHELL");
      await r.settle();
    });
    it("with nothing saved at all, shows the friendly offline page (not a raw server error)", async () => {
      sw = loadServiceWorker({ fetch: () => html("<h1>Bad gateway</h1>", 502) });
      const r = await sw.page("/kitchen");
      const res = await r.response!;
      const body = await res.text();
      expect(body).toContain("You're offline");
      expect(body).not.toContain("Bad gateway");
      expect(res.status).toBe(503);
      await r.settle();
    });
    it("a 4xx is a real answer and is passed through (and not saved)", async () => {
      let live = true;
      sw = loadServiceWorker({ fetch: () => (live ? html("GOOD") : html("NOT FOUND", 404)) });
      await (await sw.page("/kitchen")).settle();
      live = false;
      const r = await sw.page("/kitchen");
      const res = await r.response!;
      expect(res.status).toBe(404);
      await r.settle();
      expect(await text(sw.cache(sw.pagesCache()!)!.match("/kitchen"))).toContain("GOOD");
    });
    it("recovers on its own as soon as the server does", async () => {
      let live = false;
      sw = loadServiceWorker({ fetch: () => (live ? html("BACK") : html("ERROR", 503)) });
      await (await sw.page("/kitchen")).settle();
      live = true;
      const r = await sw.page("/kitchen");
      expect(await text(r.response)).toContain("BACK");
      await r.settle();
    });
  });

  describe("when there's no connection", () => {
    it("shows the saved copy", async () => {
      let online = true;
      sw = loadServiceWorker({ fetch: () => { if (!online) throw new TypeError("Failed to fetch"); return html("SAVED"); } });
      await (await sw.page("/kitchen")).settle();
      online = false;
      const r = await sw.page("/kitchen");
      expect(await text(r.response)).toContain("SAVED");
      await r.settle();
    });
    it("with no saved copy, shows the home page if it has it, else the offline page", async () => {
      let online = true;
      sw = loadServiceWorker({ fetch: () => { if (!online) throw new TypeError("Failed to fetch"); return html("HOME"); } });
      online = false;
      expect(await text((await sw.page("/store")).response)).toContain("You're offline");
      online = true;
      await (await sw.page("/")).settle();
      online = false;
      expect(await text((await sw.page("/store")).response)).toContain("HOME");
    });
  });

  describe("weak signal", () => {
    it("after 3 seconds shows the saved copy instead of waiting", async () => {
      let slow = false;
      sw = loadServiceWorker({ fetch: () => (slow ? new Promise<Response>((res) => setTimeout(() => res(html("LATE")), 10_000)) : html("SAVED")) });
      await (await sw.page("/kitchen")).settle();
      vi.useFakeTimers();
      slow = true;
      const r = await sw.page("/kitchen");
      let shown: string | undefined;
      void text(r.response).then((t) => (shown = t));
      await vi.advanceTimersByTimeAsync(2_900);
      expect(shown).toBeUndefined();
      await vi.advanceTimersByTimeAsync(200);
      expect(shown).toContain("SAVED");
      await vi.advanceTimersByTimeAsync(10_000);
      await r.settle();
    });
    it("tells the open page when a newer version arrives afterwards", async () => {
      let slow = false;
      sw = loadServiceWorker({ fetch: () => (slow ? new Promise<Response>((res) => setTimeout(() => res(html("NEWER")), 4_000)) : html("OLDER")) });
      await (await sw.page("/kitchen")).settle();
      vi.useFakeTimers();
      slow = true;
      const r = await sw.page("/kitchen");
      await vi.advanceTimersByTimeAsync(5_000);
      await r.settle();
      expect(sw.posted).toEqual([{ type: "NEW_VERSION" }]);
    });
    it("stays quiet when the late response is the same as what was shown", async () => {
      let slow = false;
      sw = loadServiceWorker({ fetch: () => (slow ? new Promise<Response>((res) => setTimeout(() => res(html("SAME")), 4_000)) : html("SAME")) });
      await (await sw.page("/kitchen")).settle();
      vi.useFakeTimers();
      slow = true;
      const r = await sw.page("/kitchen");
      await vi.advanceTimersByTimeAsync(5_000);
      await r.settle();
      expect(sw.posted).toEqual([]);
    });
    it("doesn't announce a 'new version' for a server error", async () => {
      let mode: "ok" | "slow-error" = "ok";
      sw = loadServiceWorker({ fetch: () => (mode === "ok" ? html("OLD") : new Promise<Response>((res) => setTimeout(() => res(html("ERR", 503)), 4_000))) });
      await (await sw.page("/kitchen")).settle();
      vi.useFakeTimers();
      mode = "slow-error";
      const r = await sw.page("/kitchen");
      await vi.advanceTimersByTimeAsync(5_000);
      await r.settle();
      expect(sw.posted).toEqual([]);
    });
  });

  it("never saves a redirect (e.g. to a login page)", async () => {
    const redirected = Object.defineProperty(html("LOGIN"), "redirected", { value: true });
    sw = loadServiceWorker({ fetch: () => redirected });
    await (await sw.page("/kitchen")).settle();
    expect([...(sw.cache(sw.pagesCache()!)?.entries.keys() ?? [])]).toEqual([]);
  });

  describe("developing on localhost", () => {
    it("shows real server errors so you can debug them", async () => {
      let live = true;
      sw = loadServiceWorker({ hostname: "localhost", fetch: () => (live ? html("GOOD") : html("DEV ERROR", 500)) });
      await (await sw.page("/kitchen")).settle();
      live = false;
      const r = await sw.page("/kitchen");
      expect((await r.response!).status).toBe(500);
      await r.settle();
    });
    it("still falls back when the dev server is down", async () => {
      let up = true;
      sw = loadServiceWorker({ hostname: "localhost", fetch: () => { if (!up) throw new TypeError("refused"); return html("GOOD"); } });
      await (await sw.page("/kitchen")).settle();
      up = false;
      expect(await text((await sw.page("/kitchen")).response)).toContain("GOOD");
    });
  });
});

describe("what the worker leaves alone", () => {
  const untouched = async (path: string, o: Parameters<NonNullable<typeof sw>["request"]>[1] = {}) => {
    sw = loadServiceWorker({ fetch: () => html("X") });
    return !(await sw.request(path, o)).handled;
  };
  it("anything that isn't a GET (saving data)", async () => expect(await untouched("/kitchen", { method: "POST" })).toBe(true));
  it("other websites (Supabase, Open Food Facts)", async () => expect(await untouched("/rest/v1/items", { origin: "https://abc.supabase.co" })).toBe(true));
  it("our own API routes", async () => expect(await untouched("/api/scan")).toBe(true));
  it("Next.js internals other than static files", async () => expect(await untouched("/_next/image?url=x")).toBe(true));
});

describe("Next.js in-app navigation (RSC)", () => {
  it("goes to the network and passes the answer through", async () => {
    sw = loadServiceWorker({ fetch: () => new Response("flight") });
    const r = await sw.request("/kitchen?_rsc=1", { rsc: true });
    expect(await text(r.response)).toBe("flight");
  });
  it("fails cleanly offline so Next.js falls back to a full page load (served from the saved page)", async () => {
    sw = loadServiceWorker({ fetch: () => { throw new TypeError("offline"); } });
    const r = await sw.request("/kitchen?_rsc=1", { rsc: true });
    expect((await r.response!).type).toBe("error");
  });
  it("gives up after 3 seconds on a weak signal", async () => {
    sw = loadServiceWorker({ fetch: () => new Promise<Response>(() => {}) });
    vi.useFakeTimers();
    const r = await sw.request("/kitchen?_rsc=1", { rsc: true });
    let type: string | undefined;
    void r.response!.then((x) => (type = x.type));
    await vi.advanceTimersByTimeAsync(3_100);
    expect(type).toBe("error");
  });
});

describe("app files (/_next/static)", () => {
  it("are served from the saved copy without asking the network", async () => {
    const fetchSpy = vi.fn(() => new Response("js-from-network"));
    sw = loadServiceWorker({ fetch: fetchSpy });
    await (await sw.request("/_next/static/chunks/a.js")).response; // first time: network
    fetchSpy.mockClear();
    const again = await sw.request("/_next/static/chunks/a.js");
    expect(await text(again.response)).toBe("js-from-network");
    expect(fetchSpy).not.toHaveBeenCalled();
  });
  it("aren't saved when the download failed", async () => {
    sw = loadServiceWorker({ fetch: () => new Response("nope", { status: 404 }) });
    const r = await sw.request("/_next/static/chunks/missing.js");
    expect((await r.response!).status).toBe(404);
    expect([...(sw.cache("pp-static")?.entries.keys() ?? [])]).toEqual([]);
  });
  it("keep at most 400 saved files, dropping the oldest", async () => {
    sw = loadServiceWorker({ fetch: () => new Response("js") });
    for (let i = 0; i < 405; i++) await (await sw.request(`/_next/static/chunks/f${i}.js`)).response;
    await new Promise((r) => setTimeout(r, 50)); // trimming runs in the background
    const keys = [...sw.cache("pp-static")!.entries.keys()];
    expect(keys.length).toBeLessThanOrEqual(401);
    expect(keys).not.toContain("/_next/static/chunks/f0.js");
    expect(keys).toContain("/_next/static/chunks/f404.js");
  });
});

describe("other files (icons, manifest): saved copy now, refreshed in the background", () => {
  it("first time waits for the network", async () => {
    sw = loadServiceWorker({ fetch: () => new Response("icon-v1") });
    expect(await text((await sw.request("/icon-192.png")).response)).toBe("icon-v1");
  });
  it("later shows the saved copy immediately and updates it behind the scenes", async () => {
    let version = "icon-v1";
    sw = loadServiceWorker({ fetch: () => new Response(version) });
    const first = await sw.request("/icon-192.png");
    await first.response;
    await first.settle();
    version = "icon-v2";
    const second = await sw.request("/icon-192.png");
    expect(await text(second.response)).toBe("icon-v1"); // instant
    await second.settle();
    expect(await text((await sw.request("/icon-192.png")).response)).toBe("icon-v2"); // refreshed
  });
  it("works offline once saved", async () => {
    let online = true;
    sw = loadServiceWorker({ fetch: () => { if (!online) throw new TypeError("offline"); return new Response("icon"); } });
    const first = await sw.request("/icon-192.png");
    await first.response;
    await first.settle();
    online = false;
    expect(await text((await sw.request("/icon-192.png")).response)).toBe("icon");
  });
});

describe("install", () => {
  const pages: Record<string, string> = {
    "/": `<script src="/_next/static/chunks/main.js"></script><link href="/_next/static/css/app.css">`,
    "/kitchen": `<script src="/_next/static/chunks/main.js"></script><script src="/_next/static/chunks/kitchen.js"></script>`,
    "/shopping": `<script src="/_next/static/chunks/main.js"></script>`,
  };
  const site = (calls: string[] = []) => (req: any) => {
    const p = typeof req === "string" ? req : req.url;
    calls.push(p);
    return pages[p] !== undefined ? html(pages[p]) : p.startsWith("/_next") ? new Response("asset") : new Response("", { status: 404 });
  };

  it("saves only the home page and its files, so a first visit isn't slowed down", async () => {
    const calls: string[] = [];
    sw = loadServiceWorker({ fetch: site(calls) });
    await sw.install();
    expect([...sw.cache(sw.pagesCache()!)!.entries.keys()]).toEqual(["/"]);
    expect([...sw.cache("pp-static")!.entries.keys()].sort()).toEqual(["/_next/static/chunks/main.js", "/_next/static/css/app.css"]);
    expect(calls).not.toContain("/kitchen");
    expect(sw.state.skipWaiting).toBe(1);
  });
  it("survives being offline during install", async () => {
    sw = loadServiceWorker({ fetch: () => { throw new TypeError("offline"); } });
    await expect(sw.install()).resolves.toBeDefined();
    expect(sw.state.skipWaiting).toBe(1);
    expect([...(sw.cache(sw.pagesCache()!)?.entries.keys() ?? [])]).toEqual([]);
  });

  it("once the app is idle, saves every other main page and the files each needs, skipping missing pages", async () => {
    sw = loadServiceWorker({ fetch: site() });
    await sw.install();
    await sw.message({ type: "PRECACHE_PAGES" });
    const saved = [...sw.cache(sw.pagesCache()!)!.entries.keys()];
    expect(saved).toEqual(expect.arrayContaining(["/", "/kitchen", "/shopping"]));
    expect(saved).not.toContain("/settings"); // 404: skipped
    expect([...sw.cache("pp-static")!.entries.keys()].sort()).toEqual(["/_next/static/chunks/kitchen.js", "/_next/static/chunks/main.js", "/_next/static/css/app.css"]);
  });
  it("doesn't download pages or files it already has", async () => {
    const calls: string[] = [];
    sw = loadServiceWorker({ fetch: site(calls) });
    await sw.install();
    await sw.message({ type: "PRECACHE_PAGES" });
    calls.length = 0;
    await sw.message({ type: "PRECACHE_PAGES" });
    expect(calls.filter((c) => pages[c] !== undefined || c.startsWith("/_next"))).toEqual([]);
  });
  it("downloads at most two pages at once", async () => {
    let open = 0, most = 0;
    sw = loadServiceWorker({
      fetch: async (req: any) => {
        const p = typeof req === "string" ? req : req.url;
        if (p.startsWith("/_next")) return new Response("asset");
        open++;
        most = Math.max(most, open);
        await new Promise((r) => setTimeout(r, 5));
        open--;
        return html("<p>page</p>");
      },
    });
    await sw.message({ type: "PRECACHE_PAGES" });
    expect(most).toBe(2);
    expect(sw.cache(sw.pagesCache()!)!.entries.size).toBeGreaterThan(2);
  });
  it("skips pages that redirect (not signed in) and survives going offline part-way", async () => {
    let n = 0;
    sw = loadServiceWorker({
      fetch: (req: any) => {
        const p = typeof req === "string" ? req : req.url;
        if (p === "/kitchen") return Object.defineProperty(html("login"), "redirected", { value: true });
        if (++n > 3) throw new TypeError("offline");
        return html("<p>ok</p>");
      },
    });
    await expect(sw.message({ type: "PRECACHE_PAGES" })).resolves.toBeDefined();
    expect([...sw.cache(sw.pagesCache()!)!.entries.keys()]).not.toContain("/kitchen");
  });
});

describe("activate (cleaning up after an update)", () => {
  it("removes old Pantrio caches but keeps the current ones and anything not ours", async () => {
    sw = loadServiceWorker({ fetch: () => html("x") });
    const current = ["pp-static"];
    for (const n of ["pp-pages-v1", "pp-assets-v1", "pp-pages-v17", "pp-static", "other-app-cache"]) sw.seedCache(n);
    await sw.install(); // creates the current-version caches
    await sw.activate();
    const left = [...sw.stores.keys()].sort();
    expect(left).toContain("pp-static");
    expect(left).toContain("other-app-cache");
    expect(left.filter((n) => /^pp-(pages|assets)-v\d+$/.test(n)).length).toBe(2); // only this version's pages + assets
    expect(left).not.toContain("pp-pages-v1");
    expect(left).not.toContain("pp-pages-v17");
    expect(current).toBeDefined();
  });
  it("takes control of open pages straight away", async () => {
    sw = loadServiceWorker({ fetch: () => html("x") });
    await sw.activate();
    expect(sw.state.claimed).toBe(1);
  });
  it("names its caches after a version, so a change to the caching rules replaces old copies", () => {
    sw = loadServiceWorker({ fetch: () => html("x") });
    return sw.install().then(() => expect(sw!.pagesCache()).toMatch(/^pp-pages-v\d+$/));
  });
});

describe("files the page already loaded (CACHE_URLS message)", () => {
  it("saves app files that were loaded before the worker took over", async () => {
    sw = loadServiceWorker({ fetch: () => new Response("js") });
    await sw.message({ type: "CACHE_URLS", urls: ["/_next/static/chunks/early.js", "/_next/static/css/early.css"] });
    expect([...sw.cache("pp-static")!.entries.keys()].sort()).toEqual(["/_next/static/chunks/early.js", "/_next/static/css/early.css"]);
  });
  it("ignores anything that isn't an app file, other message types and bad data", async () => {
    sw = loadServiceWorker({ fetch: () => new Response("x") });
    await sw.message({ type: "CACHE_URLS", urls: ["/api/scan", "https://evil.example/_next/static/x.js", "/kitchen"] });
    await sw.message({ type: "SOMETHING_ELSE", urls: ["/_next/static/a.js"] });
    await sw.message({ type: "CACHE_URLS", urls: "nope" });
    await sw.message(undefined);
    expect([...(sw.cache("pp-static")?.entries.keys() ?? [])]).toEqual([]);
  });
  it("doesn't download a file it already has", async () => {
    const spy = vi.fn(() => new Response("js"));
    sw = loadServiceWorker({ fetch: spy });
    await sw.message({ type: "CACHE_URLS", urls: ["/_next/static/a.js"] });
    spy.mockClear();
    await sw.message({ type: "CACHE_URLS", urls: ["/_next/static/a.js"] });
    expect(spy).not.toHaveBeenCalled();
  });
});
