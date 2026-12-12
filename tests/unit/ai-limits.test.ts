import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const rpc = vi.fn();
const createClient = vi.fn((..._a: unknown[]) => ({ rpc: (...a: unknown[]) => rpc(...a) }));
vi.mock("@supabase/supabase-js", () => ({ createClient: (...a: unknown[]) => createClient(...a) }));

const ENV = { ...process.env };
const load = async () => {
  vi.resetModules(); // the service client is created once per load
  return import("@/lib/ai-limits");
};
beforeEach(() => {
  rpc.mockReset();
  createClient.mockClear();
  process.env.NEXT_PUBLIC_SUPABASE_URL = "https://x.supabase.co";
  process.env.SUPABASE_SERVICE_ROLE_KEY = "service-key";
  for (const k of ["AI_DAILY_SCANS", "AI_DAILY_RECIPES", "AI_DAILY_COMMANDS", "AI_DAILY_DICTATIONS", "AI_DAILY_CARDS", "AI_DAILY_LIMIT_ALL_USERS", "AI_LIMIT_TIMEZONE"]) delete process.env[k];
  rpc.mockResolvedValue({ data: { ok: true, used: 1, limit: 30, resets_at: new Date(Date.now() + 3_600_000).toISOString() }, error: null });
});
afterEach(() => void (process.env = { ...ENV }));

const args = () => rpc.mock.calls[0][1] as Record<string, unknown>;

describe("takeAiQuota: what it asks the database", () => {
  it("asks for this person's allowance for this kind of use", async () => {
    const { takeAiQuota } = await load();
    await takeAiQuota("u1", "scan");
    expect(rpc).toHaveBeenCalledWith("ai_quota_take", expect.objectContaining({ p_user: "u1", p_kind: "scan" }));
  });
  it.each([["scan", 30], ["recipes", 15], ["command", 100], ["dictate", 20], ["card", 30]] as const)("the default daily allowance for %s is %i", async (kind, limit) => {
    const { takeAiQuota } = await load();
    await takeAiQuota("u1", kind);
    expect(args().p_limit).toBe(limit);
  });
  it.each([["scan", "AI_DAILY_SCANS"], ["recipes", "AI_DAILY_RECIPES"], ["command", "AI_DAILY_COMMANDS"], ["dictate", "AI_DAILY_DICTATIONS"], ["card", "AI_DAILY_CARDS"]] as const)("%s can be changed with %s", async (kind, env) => {
    process.env[env] = "7";
    const { takeAiQuota } = await load();
    await takeAiQuota("u1", kind);
    expect(args().p_limit).toBe(7);
  });
  it("0 turns a feature off", async () => {
    process.env.AI_DAILY_SCANS = "0";
    const { takeAiQuota } = await load();
    await takeAiQuota("u1", "scan");
    expect(args().p_limit).toBe(0);
  });
  it.each([["abc"], ["-5"], [""], ["   "], ["NaN"], ["Infinity"]])("a setting of %j is ignored (the default is used)", async (value) => {
    process.env.AI_DAILY_SCANS = value;
    const { takeAiQuota } = await load();
    await takeAiQuota("u1", "scan");
    expect(args().p_limit).toBe(30);
  });
  it("rounds a fractional setting down", async () => {
    process.env.AI_DAILY_SCANS = "7.9";
    const { takeAiQuota } = await load();
    await takeAiQuota("u1", "scan");
    expect(args().p_limit).toBe(7);
  });
  it("caps everyone together by default (2,000 a day), so open sign-up can't run up the AI bill", async () => {
    const m = await load();
    await m.takeAiQuota("u1", "scan");
    expect(args().p_global_limit).toBe(2000);
  });
  it("the overall cap can be changed", async () => {
    process.env.AI_DAILY_LIMIT_ALL_USERS = "500";
    const m = await load();
    await m.takeAiQuota("u1", "scan");
    expect(args().p_global_limit).toBe(500);
  });
  it("0 stops all AI use for everyone", async () => {
    process.env.AI_DAILY_LIMIT_ALL_USERS = "0";
    const m = await load();
    await m.takeAiQuota("u1", "scan");
    expect(args().p_global_limit).toBe(0);
  });
  it.each([["off"], ["none"], ["UNLIMITED"], [" Off "]])("%j removes the overall cap, on purpose", async (v) => {
    process.env.AI_DAILY_LIMIT_ALL_USERS = v;
    const m = await load();
    await m.takeAiQuota("u1", "scan");
    expect(args().p_global_limit).toBeNull();
  });
  it.each([["abc"], ["-1"], [""]])("a typo (%j) keeps the default cap rather than silently removing it", async (v) => {
    process.env.AI_DAILY_LIMIT_ALL_USERS = v;
    const m = await load();
    await m.takeAiQuota("u1", "scan");
    expect(args().p_global_limit).toBe(2000);
  });
  it("counts the day in Sydney unless told otherwise, and falls back to UTC for a time zone that doesn't exist", async () => {
    let m = await load();
    await m.takeAiQuota("u1", "scan");
    expect(args().p_tz).toBe("Australia/Sydney");
    rpc.mockClear();
    process.env.AI_LIMIT_TIMEZONE = "America/New_York";
    m = await load();
    await m.takeAiQuota("u1", "scan");
    expect(args().p_tz).toBe("America/New_York");
    rpc.mockClear();
    process.env.AI_LIMIT_TIMEZONE = "Not/AZone";
    m = await load();
    await m.takeAiQuota("u1", "scan");
    expect(args().p_tz).toBe("UTC");
  });
  it("talks to the database with the server's own key, never a user's", async () => {
    const { takeAiQuota } = await load();
    await takeAiQuota("u1", "scan");
    expect(createClient.mock.calls[0].slice(0, 2)).toEqual(["https://x.supabase.co", "service-key"]);
    expect(createClient.mock.calls[0][2]).toMatchObject({ auth: { persistSession: false } });
  });
  it("creates that connection once, not on every call", async () => {
    const { takeAiQuota } = await load();
    await takeAiQuota("u1", "scan");
    await takeAiQuota("u2", "recipes");
    expect(createClient).toHaveBeenCalledTimes(1);
  });
});

describe("takeAiQuota: the answer", () => {
  it("lets the call through, and can give it back", async () => {
    const { takeAiQuota } = await load();
    const q = await takeAiQuota("u1", "recipes");
    expect(q.ok).toBe(true);
    rpc.mockClear();
    rpc.mockResolvedValue({ data: null, error: null });
    if (q.ok) await q.giveBack();
    expect(rpc).toHaveBeenCalledWith("ai_quota_give_back", { p_user: "u1", p_kind: "recipes", p_tz: "Australia/Sydney" });
  });
  it("giving back never throws, even if the database is down", async () => {
    const { takeAiQuota } = await load();
    const q = await takeAiQuota("u1", "scan");
    rpc.mockRejectedValue(new Error("down"));
    await expect(q.ok && q.giveBack()).resolves.toBeUndefined();
  });
  const refuse = (extra: Record<string, unknown>) => rpc.mockResolvedValue({ data: { ok: false, used: 30, limit: 30, resets_at: new Date(Date.now() + 5 * 3_600_000).toISOString(), ...extra }, error: null });

  it("says no with a 429, a clear message and how long to wait", async () => {
    refuse({ reason: "user" });
    const { takeAiQuota } = await load();
    const q = await takeAiQuota("u1", "scan");
    expect(q.ok).toBe(false);
    if (q.ok) return;
    expect(q.response.status).toBe(429);
    const body = await q.response.json();
    expect(body).toMatchObject({ code: "daily_limit", error: "You've used today's 30 receipt scans. More tomorrow." });
    expect(Number(q.response.headers.get("Retry-After"))).toBeGreaterThan(5 * 3600 - 5);
    expect(Number(q.response.headers.get("Retry-After"))).toBeLessThanOrEqual(5 * 3600);
    expect(body.resets_at).toBeTruthy();
  });
  it.each([["scan", "receipt scans"], ["recipes", "recipe requests"], ["command", "smart commands"], ["dictate", "recipes added by voice or photo"], ["card", "engineer's cards"]] as const)("names %s as '%s'", async (kind, label) => {
    refuse({ reason: "user", limit: 9 });
    const { takeAiQuota } = await load();
    const q = await takeAiQuota("u1", kind);
    expect(q.ok === false && (await q.response.json()).error).toBe(`You've used today's 9 ${label}. More tomorrow.`);
  });
  it("says so when a feature is turned off", async () => {
    refuse({ reason: "user", limit: 0 });
    const { takeAiQuota } = await load();
    const q = await takeAiQuota("u1", "dictate");
    expect(q.ok === false && (await q.response.json()).error).toBe("Recipes added by voice or photo are turned off.");
  });
  it("says so when the overall cap is hit", async () => {
    refuse({ reason: "global" });
    const { takeAiQuota } = await load();
    const q = await takeAiQuota("u1", "scan");
    expect(q.ok === false && (await q.response.json()).error).toMatch(/reached its limit for today/);
  });
  it("asks to wait at least a minute, even if the reset is imminent or in the past", async () => {
    refuse({ resets_at: new Date(Date.now() + 5_000).toISOString() });
    let m = await load();
    let q = await m.takeAiQuota("u1", "scan");
    expect(q.ok === false && q.response.headers.get("Retry-After")).toBe("60");
    refuse({ resets_at: new Date(Date.now() - 99_000).toISOString() });
    m = await load();
    q = await m.takeAiQuota("u1", "scan");
    expect(q.ok === false && q.response.headers.get("Retry-After")).toBe("60");
  });
  it("asks to wait an hour if the reset time isn't readable", async () => {
    refuse({ resets_at: "garbage" });
    const { takeAiQuota } = await load();
    const q = await takeAiQuota("u1", "scan");
    expect(q.ok === false && q.response.headers.get("Retry-After")).toBe("3600");
  });
  it("won't let anyone through if the check itself fails (no free rides)", async () => {
    const { takeAiQuota } = await load();
    for (const reply of [{ data: null, error: { message: "db down" } }, { data: null, error: null }]) {
      rpc.mockResolvedValue(reply);
      const q = await takeAiQuota("u1", "scan");
      expect(q.ok).toBe(false);
      expect(q.ok === false && q.response.status).toBe(503);
    }
  });
  it("says what's wrong when the server has no service key, without calling the database", async () => {
    delete process.env.SUPABASE_SERVICE_ROLE_KEY;
    const { takeAiQuota } = await load();
    const q = await takeAiQuota("u1", "scan");
    expect(q.ok === false && q.response.status).toBe(500);
    expect(q.ok === false && (await q.response.json()).error).toMatch(/SUPABASE_SERVICE_ROLE_KEY/);
    expect(rpc).not.toHaveBeenCalled();
  });
});

describe("providerBusy", () => {
  it.each([[429, true], [500, true], [503, true], [504, true], [400, false], [401, false], [404, false], [502, false], [undefined, false]])("status %s -> %s", async (status, want) => {
    const { providerBusy } = await load();
    expect(providerBusy({ status })).toBe(want);
  });
  it("copes with things that aren't errors", async () => {
    const { providerBusy } = await load();
    for (const v of [null, undefined, "x", 5, {}]) expect(providerBusy(v)).toBe(false);
  });
});

describe("when the database can't be reached", () => {
  it("answers 503 'try again' if the allowance call throws, instead of crashing the request", async () => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    rpc.mockRejectedValue(new TypeError("fetch failed"));
    const { takeAiQuota } = await load();
    const q = await takeAiQuota("u1", "scan");
    expect(q.ok).toBe(false);
    if (!q.ok) {
      expect(q.response.status).toBe(503);
      expect(JSON.stringify(await q.response.json())).not.toContain("fetch failed");
    }
    expect(rpc).toHaveBeenCalledTimes(1); // never repeated: taking an allowance twice would double-count
    spy.mockRestore();
  });
});

describe("giveBack", () => {
  const taken = async () => {
    const { takeAiQuota } = await load();
    const q = await takeAiQuota("u1", "scan");
    if (!q.ok) throw new Error("expected an allowance");
    rpc.mockClear();
    return q;
  };
  it("returns the allowance with one call when all is well", async () => {
    const q = await taken();
    rpc.mockResolvedValue({ data: null, error: null });
    await q.giveBack();
    expect(rpc).toHaveBeenCalledTimes(1);
    expect(rpc).toHaveBeenCalledWith("ai_quota_give_back", expect.objectContaining({ p_user: "u1", p_kind: "scan" }));
  });
  it("tries again once if the first call fails, so a blip doesn't cost the person a scan", async () => {
    const q = await taken();
    rpc.mockResolvedValueOnce({ data: null, error: { message: "blip" } }).mockResolvedValue({ data: null, error: null });
    await q.giveBack();
    expect(rpc).toHaveBeenCalledTimes(2);
  });
  it("tries again once if the call throws", async () => {
    const q = await taken();
    rpc.mockRejectedValueOnce(new TypeError("fetch failed")).mockResolvedValue({ data: null, error: null });
    await q.giveBack();
    expect(rpc).toHaveBeenCalledTimes(2);
  });
  it("gives up quietly after two failures (and logs it) rather than breaking the response", async () => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    const q = await taken();
    rpc.mockResolvedValue({ data: null, error: { message: "down" } });
    await expect(q.giveBack()).resolves.toBeUndefined();
    expect(rpc).toHaveBeenCalledTimes(2);
    expect(spy).toHaveBeenCalledWith("ai quota give-back failed", expect.anything());
    spy.mockRestore();
  });
});
