import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fakeSb, type FakeSb } from "../helpers/fake-sb";

let admin: FakeSb;
const createClient = vi.fn((..._a: unknown[]) => admin);
vi.mock("@supabase/supabase-js", () => ({ createClient: (...a: unknown[]) => createClient(...a) }));

import { GET, POST } from "@/app/api/storage-cleanup/route";

const ENV = { ...process.env };
const paths = (n: number, from = 0) => Array.from({ length: n }, (_, i) => ({ path: `receipt-${from + i}.jpg` }));

/** The trash table answers each "select" with the next page from `pages`, then runs dry. */
function setup(o: { pages?: { path: string }[][]; selectError?: string; deleteError?: string; removeError?: string; user?: unknown } = {}) {
  const pages = [...(o.pages ?? [paths(3)])];
  admin = fakeSb({
    storage_trash: (op) => {
      if (op === "select") return o.selectError ? { data: null, error: { message: o.selectError } } : { data: pages.shift() ?? [], error: null };
      return o.deleteError ? { error: { message: o.deleteError } } : { error: null };
    },
    "storage.remove": o.removeError ? { data: null, error: { message: o.removeError } } : { data: [], error: null },
  });
  admin.getUser.mockResolvedValue({ data: { user: o.user === undefined ? { id: "u1" } : o.user } });
}
const call = (method: "GET" | "POST" = "POST", token: string | null = "user-token") =>
  (method === "GET" ? GET : POST)(new Request("http://localhost/api/storage-cleanup", { method, headers: token ? { authorization: `Bearer ${token}` } : {} }));
const removed = () => admin.log.filter((l) => l.op === "storage.remove").flatMap((l) => l.arg as string[]);
const deleted = () => admin.log.filter((l) => l.table === "storage_trash" && l.op === "delete");

beforeEach(() => {
  process.env.NEXT_PUBLIC_SUPABASE_URL = "https://x.supabase.co";
  process.env.SUPABASE_SERVICE_ROLE_KEY = "service";
  delete process.env.CRON_SECRET;
  createClient.mockClear();
  setup();
});
afterEach(() => void (process.env = { ...ENV }));

describe("who can run it", () => {
  it("needs the server to have its service key", async () => {
    delete process.env.SUPABASE_SERVICE_ROLE_KEY;
    const r = await call();
    expect(r.status).toBe(500);
    expect((await r.json()).error).toMatch(/SUPABASE_SERVICE_ROLE_KEY/);
  });
  it("needs some token", async () => {
    expect((await call("POST", null)).status).toBe(401);
    expect(admin.getUser).not.toHaveBeenCalled();
  });
  it("a signed-in person can run it (the app does this after someone joins a household)", async () => {
    const r = await call("POST", "user-token");
    expect(r.status).toBe(200);
    expect(admin.getUser).toHaveBeenCalledWith("user-token");
  });
  it("a token that isn't a real sign-in is refused, and nothing is deleted", async () => {
    setup({ user: null });
    expect((await call("POST", "forged")).status).toBe(401);
    expect(removed()).toEqual([]);
    expect(deleted()).toEqual([]);
  });
  it("the daily scheduled job can run it with the shared secret, without a user", async () => {
    process.env.CRON_SECRET = "s3cret";
    const r = await call("GET", "s3cret");
    expect(r.status).toBe(200);
    expect(admin.getUser).not.toHaveBeenCalled();
  });
  it("a wrong secret is treated as an ordinary token, which then has to be a real sign-in", async () => {
    process.env.CRON_SECRET = "s3cret";
    setup({ user: null });
    process.env.CRON_SECRET = "s3cret";
    expect((await call("GET", "s3creT")).status).toBe(401);
    expect((await call("GET", "s3cret-longer")).status).toBe(401);
    expect(admin.getUser).toHaveBeenCalledTimes(2);
  });
  it("the secret is only honoured when one is set", async () => {
    setup({ user: null });
    expect((await call("GET", "undefined")).status).toBe(401);
    expect((await call("GET", "")).status).toBe(401);
  });
  it("both the scheduled job (GET) and the app (POST) work", async () => {
    expect((await call("GET")).status).toBe(200);
    expect((await call("POST")).status).toBe(200);
  });
  it("uses the service key to talk to the database", async () => {
    await call();
    expect(createClient.mock.calls[0].slice(0, 2)).toEqual(["https://x.supabase.co", "service"]);
  });
});

describe("clearing the trash", () => {
  it("removes the photos that are queued, then forgets them", async () => {
    setup({ pages: [paths(3)] });
    const r = await call();
    expect(await r.json()).toEqual({ removed: 3 });
    expect(removed()).toEqual(["receipt-0.jpg", "receipt-1.jpg", "receipt-2.jpg"]);
    expect(deleted()).toHaveLength(1);
    expect((deleted()[0] as { table: string }).table).toBe("storage_trash");
  });
  it("does nothing when there's nothing to remove", async () => {
    setup({ pages: [[]] });
    expect(await (await call()).json()).toEqual({ removed: 0 });
    expect(removed()).toEqual([]);
  });
  it("only touches the receipts bucket", async () => {
    await call();
    expect(admin.log.filter((l) => l.op === "storage.remove").every((l) => l.table === "receipts")).toBe(true);
  });
  it("works in batches of 500 until it runs dry", async () => {
    setup({ pages: [paths(500), paths(500, 500), paths(120, 1000)] });
    expect(await (await call()).json()).toEqual({ removed: 1120 });
    expect(removed()).toHaveLength(1120);
    expect(admin.log.filter((l) => l.op === "storage.remove")).toHaveLength(3);
  });
  it("stops after a short batch without asking again", async () => {
    setup({ pages: [paths(499), paths(5, 1000)] });
    await call();
    expect(removed()).toHaveLength(499);
  });
  it("stops after 10 rounds so one call can't run forever", async () => {
    setup({ pages: Array.from({ length: 20 }, (_, i) => paths(500, i * 500)) });
    expect(await (await call()).json()).toEqual({ removed: 5000 });
  });
  it("only forgets what it actually removed", async () => {
    setup({ pages: [paths(2)], removeError: "storage down" });
    const r = await call();
    expect(r.status).toBe(502);
    expect(deleted()).toEqual([]); // still queued, so it'll be retried
  });
  it("reports how many were done before a failure", async () => {
    setup({ pages: [paths(500), paths(10, 500)], removeError: "x" });
    admin.from("storage_trash"); // (no-op: keep types happy)
    const r = await call();
    expect(r.status).toBe(502);
    expect((await r.json()).removed).toBe(0);
  });
  it.each([
    ["reading the trash fails", { selectError: "db down" }, 500],
    ["forgetting fails", { deleteError: "db down" }, 500],
    ["removing fails", { removeError: "db down" }, 502],
  ] as const)("%s", async (_n, opts, status) => {
    setup(opts);
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    const r = await call();
    expect(r.status).toBe(status);
    const body = await r.json();
    expect(body.removed).toBe(0);
    expect(body.error).toMatch(/^Couldn't /);
    expect(JSON.stringify(body)).not.toContain("db down"); // the caller doesn't see the database's own words...
    expect(spy).toHaveBeenCalledWith(expect.stringContaining("storage-cleanup"), "db down"); // ...but the server log does
    spy.mockRestore();
  });
});

describe("error messages", () => {
  it("never include table names or other internals", async () => {
    setup({ selectError: 'relation "storage_trash" does not exist' });
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    const body = JSON.stringify(await (await call()).json());
    expect(body).not.toMatch(/storage_trash|relation/);
    spy.mockRestore();
  });
});

describe("when Supabase hiccups", () => {
  it("removes the photos on a second try if the first fails, and never forgets them before they're gone", async () => {
    let calls = 0;
    setup({ pages: [paths(2)] });
    const original = admin.storage.from;
    admin.storage.from = (bucket: string) => {
      const real = original(bucket);
      return { remove: vi.fn(async (p: string[]) => (++calls === 1 ? { data: null, error: { message: "blip" } } : real.remove(p))) };
    };
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    const r = await call();
    expect(r.status).toBe(200);
    expect(await r.json()).toEqual({ removed: 2 });
    expect(calls).toBe(2);
    spy.mockRestore();
  });
  it("a failure that persists is still reported (after the second try)", async () => {
    setup({ pages: [paths(2)], removeError: "storage down" });
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    const r = await call();
    expect(r.status).toBe(502);
    expect(deleted()).toEqual([]);
    spy.mockRestore();
  });
  it("answers 503 (try again) when the sign-in check can't reach Supabase, and removes nothing", async () => {
    setup();
    admin.getUser.mockRejectedValue(new TypeError("fetch failed"));
    const r = await call("POST", "user-token");
    expect(r.status).toBe(503);
    expect(removed()).toEqual([]);
  });
  it("a crash comes back as JSON", async () => {
    setup();
    createClient.mockImplementationOnce(() => {
      throw new Error("kaboom");
    });
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    const r = await call();
    expect(r.status).toBe(500);
    expect((await r.json()).error).toBeTruthy();
    spy.mockRestore();
  });
});
