import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createDb, type TestDb, type TestUser } from "./db";

let db: TestDb;
let alice: TestUser, bob: TestUser, hA: string, hB: string;
beforeAll(async () => {
  db = await createDb();
  alice = await db.user("Alice");
  bob = await db.user("Bob");
  hA = await db.rpc(alice, "ensure_household");
  hB = await db.rpc(bob, "ensure_household");
});
afterAll(async () => db.close());

const uuid = () => crypto.randomUUID();
const rejects = (p: Promise<unknown>, re: RegExp) => expect(p).rejects.toThrow(re);
const newItem = async (u: TestUser, name = "Milk", quantity = 1) => (await db.as<{ id: string }>(u, `insert into items (name, quantity) values ($1, $2) returning id`, [name, quantity]))[0].id;
const qty = async (id: string) => Number((await db.admin<{ quantity: string }>(`select quantity from items where id = $1`, [id]))[0].quantity);

describe("AI allowance: ai_quota_take / ai_quota_give_back", () => {
  const take = (user: string, kind = "scan", limit = 3, global: number | null = null, tz = "UTC") =>
    db.service<{ r: any }>(`select public.ai_quota_take($1, $2, $3, $4, $5) as r`, [user, kind, limit, global, tz]).then((r) => r[0].r);
  const giveBack = (user: string, kind = "scan", tz = "UTC") => db.service(`select public.ai_quota_give_back($1, $2, $3)`, [user, kind, tz]);
  const used = async (user: string, kind: string) => Number((await db.admin<{ c: number }>(`select coalesce(sum(calls), 0) as c from ai_usage where user_id = $1 and kind = $2`, [user, kind]))[0].c);
  let u: TestUser;
  beforeAll(async () => void (u = await db.user("Quota")));

  it("counts up to the limit, then says no and stops counting", async () => {
    const q = await db.user("Q1");
    const results = [];
    for (let i = 0; i < 5; i++) results.push(await take(q.id, "scan", 3));
    expect(results.map((r) => r.ok)).toEqual([true, true, true, false, false]);
    expect(results.map((r) => r.used)).toEqual([1, 2, 3, 3, 3]);
    expect(results[3]).toMatchObject({ ok: false, reason: "user", limit: 3 });
    expect(await used(q.id, "scan")).toBe(3);
  });
  it("each kind of AI use has its own allowance", async () => {
    const q = await db.user("Q2");
    expect((await take(q.id, "scan", 1)).ok).toBe(true);
    expect((await take(q.id, "scan", 1)).ok).toBe(false);
    for (const kind of ["recipes", "command", "dictate", "card"]) expect((await take(q.id, kind, 1)).ok).toBe(true);
  });
  it("each person has their own allowance", async () => {
    const a = await db.user("Q3a"), b = await db.user("Q3b");
    expect((await take(a.id, "scan", 1)).ok).toBe(true);
    expect((await take(a.id, "scan", 1)).ok).toBe(false);
    expect((await take(b.id, "scan", 1)).ok).toBe(true);
  });
  it("a limit of zero always says no", async () => expect((await take((await db.user("Q4")).id, "scan", 0)).ok).toBe(false));
  it("an overall daily cap stops everyone once reached, and says so", async () => {
    const kind = "dictate"; // a kind nothing else in this file uses today
    const base = Number((await db.admin<{ c: number }>(`select coalesce(sum(calls), 0) as c from ai_usage where day = (now() at time zone 'UTC')::date`))[0].c);
    const a = await db.user("G1"), b = await db.user("G2");
    expect((await take(a.id, kind, 10, base + 1)).ok).toBe(true);
    const refused = await take(b.id, kind, 10, base + 1);
    expect(refused).toMatchObject({ ok: false, reason: "global" });
    expect(await used(b.id, kind)).toBe(0);
  });
  it("giving one back frees a slot and never goes below zero", async () => {
    const q = await db.user("Q5");
    await take(q.id, "scan", 1);
    expect((await take(q.id, "scan", 1)).ok).toBe(false);
    await giveBack(q.id);
    expect(await used(q.id, "scan")).toBe(0);
    expect((await take(q.id, "scan", 1)).ok).toBe(true);
    await giveBack(q.id);
    await giveBack(q.id);
    await giveBack(q.id);
    expect(await used(q.id, "scan")).toBe(0);
  });
  it("only gives back today's, and only for that kind", async () => {
    const q = await db.user("Q6");
    await take(q.id, "scan", 5);
    await take(q.id, "recipes", 5);
    await giveBack(q.id, "recipes");
    expect(await used(q.id, "scan")).toBe(1);
    expect(await used(q.id, "recipes")).toBe(0);
  });
  it("tells you when the allowance resets: the next midnight in the person's time zone", async () => {
    const r = await take((await db.user("Q7")).id, "scan", 5, null, "Australia/Sydney");
    const [{ ok }] = await db.admin<{ ok: boolean }>(
      `select ($1::timestamptz > now() and $1::timestamptz <= now() + interval '24 hours 5 minutes'
               and ($1::timestamptz at time zone 'Australia/Sydney')::time = '00:00') as ok`, [r.resets_at]);
    expect(ok).toBe(true);
  });
  it("counts the day in the person's own time zone", async () => {
    const q = await db.user("Q8");
    // Kiritimati (UTC+14) and Pago Pago (UTC-11) are always on different calendar days
    expect((await take(q.id, "scan", 1, null, "Pacific/Kiritimati")).ok).toBe(true);
    expect((await take(q.id, "scan", 1, null, "Pacific/Kiritimati")).ok).toBe(false);
    expect((await take(q.id, "scan", 1, null, "Pacific/Pago_Pago")).ok).toBe(true); // a different day over there
    const days = await db.admin<{ day: string }>(`select day::text from ai_usage where user_id = $1 order by day`, [q.id]);
    expect(new Set(days.map((d) => d.day)).size).toBe(2);
  });
  it("tidies up counters older than 90 days", async () => {
    const q = await db.user("Q9");
    await db.admin(`insert into ai_usage (user_id, day, kind, calls) values ($1, current_date - 100, 'scan', 4), ($1, current_date - 30, 'scan', 4)`, [q.id]);
    await take(q.id, "scan", 5);
    const days = (await db.admin<{ age: number }>(`select (current_date - day)::int as age from ai_usage where user_id = $1 order by day`, [q.id])).map((r) => r.age);
    expect(days.some((a) => a >= 90)).toBe(false);
    expect(days).toContain(30);
  });
  it("two callers at once can't both take the last slot", async () => {
    const q = await db.user("Q10");
    const results = await Promise.all([take(q.id, "scan", 1), take(q.id, "scan", 1), take(q.id, "scan", 1)]);
    expect(results.filter((r) => r.ok)).toHaveLength(1);
    expect(await used(q.id, "scan")).toBe(1);
  });
  it("rejects a kind it doesn't know", async () => {
    await rejects(take(u.id, "hack", 5), /check constraint|violates/);
  });
});

describe("apply_quantity_delta (+/- taps, safe to retry)", () => {
  it("adds and subtracts", async () => {
    const id = await newItem(alice, "Eggs", 6);
    await db.rpc(alice, "apply_quantity_delta", [uuid(), id, 2]);
    expect(await qty(id)).toBe(8);
    await db.rpc(alice, "apply_quantity_delta", [uuid(), id, -3]);
    expect(await qty(id)).toBe(5);
  });
  it("applies a retried change only once", async () => {
    const id = await newItem(alice, "Rice", 1);
    const op = uuid();
    for (let i = 0; i < 4; i++) await db.rpc(alice, "apply_quantity_delta", [op, id, 5]);
    expect(await qty(id)).toBe(6);
  });
  it("two devices' different changes both count", async () => {
    const id = await newItem(alice, "Pasta", 10);
    await db.rpc(alice, "apply_quantity_delta", [uuid(), id, -2]); // phone, offline in the shop
    await db.rpc(alice, "apply_quantity_delta", [uuid(), id, 12]); // laptop, bought more
    expect(await qty(id)).toBe(20);
  });
  it("never goes below zero", async () => {
    const id = await newItem(alice, "Jam", 1);
    await db.rpc(alice, "apply_quantity_delta", [uuid(), id, -10]);
    expect(await qty(id)).toBe(0);
  });
  it("rounds away floating point noise", async () => {
    const id = await newItem(alice, "Salt", 0.1);
    await db.rpc(alice, "apply_quantity_delta", [uuid(), id, 0.2]);
    expect(await qty(id)).toBe(0.3);
  });
  it("an item that no longer exists is not an error", async () => {
    await expect(db.rpc(alice, "apply_quantity_delta", [uuid(), uuid(), 1])).resolves.not.toThrow();
  });
});

describe("mark_recipe_cooked", () => {
  const recipe = async (u: TestUser) => (await db.as<{ id: string }>(u, `insert into recipes (batch_id, title) values (gen_random_uuid(), 'Curry') returning id`))[0].id;
  const row = async (id: string) => (await db.admin<any>(`select cooked_count, last_cooked_at, saved, saved_at, saved_by from recipes where id = $1`, [id]))[0];

  it("counts a cook and remembers when", async () => {
    const id = await recipe(alice);
    await db.rpc(alice, "mark_recipe_cooked", [uuid(), id, 1, null]);
    const r = await row(id);
    expect(r.cooked_count).toBe(1);
    expect(r.last_cooked_at).not.toBeNull();
    expect(r.saved).toBe(false);
  });
  it("a retried tap counts once", async () => {
    const id = await recipe(alice);
    const op = uuid();
    await db.rpc(alice, "mark_recipe_cooked", [op, id, 1, null]);
    await db.rpc(alice, "mark_recipe_cooked", [op, id, 1, null]);
    expect((await row(id)).cooked_count).toBe(1);
  });
  it("undo takes one off, clears the date at zero, and never goes negative", async () => {
    const id = await recipe(alice);
    await db.rpc(alice, "mark_recipe_cooked", [uuid(), id, 1, null]);
    await db.rpc(alice, "mark_recipe_cooked", [uuid(), id, 1, null]);
    await db.rpc(alice, "mark_recipe_cooked", [uuid(), id, -1, null]);
    expect((await row(id)).cooked_count).toBe(1);
    expect((await row(id)).last_cooked_at).not.toBeNull();
    await db.rpc(alice, "mark_recipe_cooked", [uuid(), id, -1, null]);
    await db.rpc(alice, "mark_recipe_cooked", [uuid(), id, -1, null]);
    const r = await row(id);
    expect(r.cooked_count).toBe(0);
    expect(r.last_cooked_at).toBeNull();
  });
  it("can save it at the same time, recording who and when; and un-save", async () => {
    const id = await recipe(alice);
    await db.rpc(alice, "mark_recipe_cooked", [uuid(), id, 1, true]);
    let r = await row(id);
    expect(r).toMatchObject({ saved: true, saved_by: alice.id });
    expect(r.saved_at).not.toBeNull();
    await db.rpc(alice, "mark_recipe_cooked", [uuid(), id, 1, null]); // null leaves it alone
    expect((await row(id)).saved).toBe(true);
    await db.rpc(alice, "mark_recipe_cooked", [uuid(), id, -1, false]);
    r = await row(id);
    expect(r).toMatchObject({ saved: false, saved_at: null, saved_by: null });
  });
  it("saving keeps the original saver and date", async () => {
    const id = await recipe(alice);
    await db.rpc(alice, "mark_recipe_cooked", [uuid(), id, 0, true]);
    const first = await row(id);
    await db.admin(`update recipes set saved_by = $2 where id = $1`, [id, alice.id]);
    await db.rpc(alice, "mark_recipe_cooked", [uuid(), id, 1, true]);
    const again = await row(id);
    expect(again.saved_at).toEqual(first.saved_at);
    expect(again.saved_by).toBe(alice.id);
  });
});

describe("links can't point into another household (keep_links_in_household, meal_plan_check_recipe)", () => {
  let bItem: string, bReceipt: string, bRecipe: string, aItem: string, aReceipt: string, aRecipe: string;
  beforeAll(async () => {
    bItem = await newItem(bob, "Bob's item");
    aItem = await newItem(alice, "Alice's item");
    bReceipt = (await db.as<{ id: string }>(bob, `insert into receipts (store) values ('B') returning id`))[0].id;
    aReceipt = (await db.as<{ id: string }>(alice, `insert into receipts (store) values ('A') returning id`))[0].id;
    bRecipe = (await db.as<{ id: string }>(bob, `insert into recipes (batch_id, title) values (gen_random_uuid(), 'B') returning id`))[0].id;
    aRecipe = (await db.as<{ id: string }>(alice, `insert into recipes (batch_id, title) values (gen_random_uuid(), 'A') returning id`))[0].id;
  });
  it("a purchase can't link to someone else's item or receipt, but can to its own", async () => {
    const [bad] = await db.as<any>(alice, `insert into purchases (item_name, item_id, receipt_id) values ('x', $1, $2) returning item_id, receipt_id`, [bItem, bReceipt]);
    expect(bad).toEqual({ item_id: null, receipt_id: null });
    const [ok] = await db.as<any>(alice, `insert into purchases (item_name, item_id, receipt_id) values ('x', $1, $2) returning item_id, receipt_id`, [aItem, aReceipt]);
    expect(ok).toEqual({ item_id: aItem, receipt_id: aReceipt });
  });
  it("a purchase updated to point elsewhere loses the link", async () => {
    const [p] = await db.as<{ id: string }>(alice, `insert into purchases (item_name, item_id) values ('x', $1) returning id`, [aItem]);
    const [after] = await db.as<any>(alice, `update purchases set item_id = $2 where id = $1 returning item_id`, [p.id, bItem]);
    expect(after.item_id).toBeNull();
  });
  it("a shopping list entry can't link to someone else's item", async () => {
    const [bad] = await db.as<any>(alice, `insert into shopping_list (name, item_id) values ('x', $1) returning item_id`, [bItem]);
    expect(bad.item_id).toBeNull();
    const [ok] = await db.as<any>(alice, `insert into shopping_list (name, item_id) values ('x', $1) returning item_id`, [aItem]);
    expect(ok.item_id).toBe(aItem);
  });
  it("an item can't link to someone else's receipt", async () => {
    const [bad] = await db.as<any>(alice, `insert into items (name, receipt_id) values ('x', $1) returning receipt_id`, [bReceipt]);
    expect(bad.receipt_id).toBeNull();
    const [ok] = await db.as<any>(alice, `insert into items (name, receipt_id) values ('x', $1) returning receipt_id`, [aReceipt]);
    expect(ok.receipt_id).toBe(aReceipt);
  });
  it("a menu dish can't link to someone else's recipe", async () => {
    const [bad] = await db.as<any>(alice, `insert into meal_plan (day, title, recipe_id) values ('2026-12-10', 'x', $1) returning recipe_id`, [bRecipe]);
    expect(bad.recipe_id).toBeNull();
    const [ok] = await db.as<any>(alice, `insert into meal_plan (day, title, recipe_id) values ('2026-12-10', 'x', $1) returning recipe_id`, [aRecipe]);
    expect(ok.recipe_id).toBe(aRecipe);
    const [moved] = await db.as<any>(alice, `update meal_plan set recipe_id = $2 where id = (select id from meal_plan where recipe_id = $1 limit 1) returning recipe_id`, [aRecipe, bRecipe]);
    expect(moved.recipe_id).toBeNull();
  });
});

describe("learning how fast something is used (purchases -> items.usage_days)", () => {
  const buy = (u: TestUser, item: string, on: string) => db.as(u, `insert into purchases (item_name, item_id, purchased_on) values ('x', $1, $2) returning id`, [item, on]);
  const usage = async (id: string) => (await db.admin<{ usage_days: string | null; usage_samples: number }>(`select usage_days, usage_samples from items where id = $1`, [id]))[0];

  it("learns nothing from one or two purchases", async () => {
    const id = await newItem(alice, "Bread");
    await buy(alice, id, "2026-11-01");
    expect(await usage(id)).toEqual({ usage_days: null, usage_samples: 0 });
    await buy(alice, id, "2026-11-08");
    expect(await usage(id)).toEqual({ usage_days: null, usage_samples: 1 });
  });
  it("after three purchases on different days, uses the median gap", async () => {
    const id = await newItem(alice, "Milk2");
    for (const d of ["2026-10-01", "2026-10-11", "2026-10-31"]) await buy(alice, id, d); // gaps 10 and 20
    expect(await usage(id)).toEqual({ usage_days: "15.0", usage_samples: 2 });
  });
  it("ignores several purchases on the same day", async () => {
    const id = await newItem(alice, "Yoghurt");
    for (const d of ["2026-10-01", "2026-10-01", "2026-10-01", "2026-10-08", "2026-10-15"]) await buy(alice, id, d);
    expect(await usage(id)).toEqual({ usage_days: "7.0", usage_samples: 2 });
  });
  it("is recalculated when a purchase is deleted", async () => {
    const id = await newItem(alice, "Butter");
    const ids: string[] = [];
    for (const d of ["2026-10-01", "2026-10-08", "2026-10-15"]) ids.push((await buy(alice, id, d))[0].id);
    expect((await usage(id)).usage_samples).toBe(2);
    await db.as(alice, `delete from purchases where id = $1`, [ids[2]]);
    expect(await usage(id)).toEqual({ usage_days: null, usage_samples: 1 });
  });
  it("keeps the estimate between 1 and 365 days", async () => {
    const id = await newItem(alice, "Saffron");
    for (const d of ["2020-01-01", "2023-01-01", "2026-01-01"]) await buy(alice, id, d);
    expect(Number((await usage(id)).usage_days)).toBe(365);
  });
});

describe("receipt photos are queued for deletion with their receipt (receipts_trash_photo)", () => {
  const trash = async () => (await db.admin<{ path: string }>(`select path from storage_trash`)).map((r) => r.path);
  it("deleting a receipt queues its photo", async () => {
    const [r] = await db.as<{ id: string }>(alice, `insert into receipts (store) values ('S') returning id`);
    await db.as(alice, `delete from receipts where id = $1`, [r.id]);
    expect(await trash()).toContain(`${r.id}.jpg`);
  });
  it("also queues the recorded path when it belongs to that receipt", async () => {
    const [r] = await db.as<{ id: string }>(alice, `insert into receipts (store, image_path) values ('S', $1 || '.jpg') returning id`, [uuid()]);
    const own = `${alice.id}/${r.id}.jpg`;
    await db.admin(`update receipts set image_path = $2 where id = $1`, [r.id, own]);
    await db.as(alice, `delete from receipts where id = $1`, [r.id]);
    expect(await trash()).toContain(own);
  });
  it("never queues a path that points at some other file", async () => {
    const other = `${uuid()}.jpg`;
    const [r] = await db.as<{ id: string }>(alice, `insert into receipts (store, image_path) values ('S', $1) returning id`, [other]);
    await db.as(alice, `delete from receipts where id = $1`, [r.id]);
    expect(await trash()).not.toContain(other);
    const [r2] = await db.as<{ id: string }>(alice, `insert into receipts (store, image_path) values ('S', '../../secret.jpg') returning id`);
    await db.as(alice, `delete from receipts where id = $1`, [r2.id]);
    expect((await trash()).some((p) => p.includes(".."))).toBe(false);
  });
  it("deleting a household removes its receipts and queues their photos", async () => {
    const solo = await db.user("Solo"), hid = await db.rpc<string>(solo, "ensure_household");
    const [r] = await db.as<{ id: string }>(solo, `insert into receipts (store) values ('S') returning id`);
    await db.admin(`delete from households where id = $1`, [hid]);
    expect(await trash()).toContain(`${r.id}.jpg`);
  });
});

describe("table rules (check constraints)", () => {
  const bad = (sql: string, params: unknown[] = []) => rejects(db.as(alice, sql, params), /check constraint|violates|invalid input|value too long|out of range/i);
  it("items", async () => {
    await bad(`insert into items (name, quantity) values ('x', -1)`);
    await bad(`insert into items (name) values ('')`);
    await bad(`insert into items (name) values ($1)`, ["n".repeat(121)]);
    await bad(`insert into items (name, location) values ('x', 'garage')`);
    await bad(`insert into items (name, last_price) values ('x', -0.01)`);
    await bad(`insert into items (name, level) values ('x', 1.5)`);
    await bad(`insert into items (name, tracking) values ('x', 'magic')`);
    expect(await db.as(alice, `insert into items (name, quantity, level, tracking, location) values ($1, 0, 0, 'staple', 'freezer') returning 1`, ["n".repeat(120)])).toHaveLength(1);
  });
  it("shopping list quantities must be positive", async () => {
    await bad(`insert into shopping_list (name, quantity) values ('x', 0)`);
    await bad(`insert into shopping_list (name) values ('')`);
  });
  it("menu entries", async () => {
    await bad(`insert into meal_plan (day, title, meals) values ('2026-12-10', 'x', '{}')`);
    await bad(`insert into meal_plan (day, title, meals) values ('2026-12-10', 'x', '{brunch}')`);
    await bad(`insert into meal_plan (day, title, meals) values ('2026-12-10', 'x', '{breakfast,lunch,dinner,dinner}')`);
    await bad(`insert into meal_plan (day, title, kind) values ('2026-12-10', 'x', 'takeaway')`);
    await bad(`insert into meal_plan (day, title, note) values ('2026-12-10', 'x', $1)`, ["n".repeat(201)]);
    expect(await db.as(alice, `insert into meal_plan (day, title) values ('2026-12-10', 'x') returning meals::text`)).toEqual([{ meals: "{lunch,dinner}" }]); // default
  });
  it("recipes", async () => {
    await bad(`insert into recipes (batch_id, title, minutes) values (gen_random_uuid(), 'x', 0)`);
    await bad(`insert into recipes (batch_id, title, minutes) values (gen_random_uuid(), 'x', 601)`);
    await bad(`insert into recipes (batch_id, title, servings) values (gen_random_uuid(), 'x', 21)`);
    await bad(`insert into recipes (batch_id, title, source) values (gen_random_uuid(), 'x', 'web')`);
    for (const source of ["ai", "dictated", "photo"]) expect(await db.as(alice, `insert into recipes (batch_id, title, source) values (gen_random_uuid(), 'x', $1) returning 1`, [source])).toHaveLength(1);
  });
  it("purchases can't have negative prices or amounts", async () => {
    await bad(`insert into purchases (item_name, unit_price) values ('x', -1)`);
    await bad(`insert into purchases (item_name, total_price) values ('x', -1)`);
    await bad(`insert into purchases (item_name, quantity) values ('x', -1)`);
  });
  it("household names must be 1 to 60 characters", async () => {
    await expect(db.admin(`insert into households (name) values ('')`)).rejects.toThrow(/check constraint/);
    await expect(db.admin(`insert into households (name) values ($1)`, ["n".repeat(61)])).rejects.toThrow(/check constraint/);
  });
  it("members have a valid role and one household each", async () => {
    await expect(db.admin(`update household_members set role = 'boss' where user_id = $1`, [alice.id])).rejects.toThrow(/check constraint/);
    await expect(db.admin(`insert into household_members (user_id, household_id) values ($1, $2)`, [alice.id, hB])).rejects.toThrow(/duplicate key/);
  });
});

describe("housekeeping", () => {
  it("updated_at moves forward when a row is edited", async () => {
    const id = await newItem(alice, "Stamp");
    const before = (await db.admin<{ t: string }>(`select updated_at::text as t from items where id = $1`, [id]))[0].t;
    await db.as(alice, `update items set quantity = 9 where id = $1`, [id]);
    const after = (await db.admin<{ later: boolean }>(`select updated_at > $2::timestamptz as later from items where id = $1`, [id, before]))[0].later;
    expect(after).toBe(true);
  });
  it("live updates are switched on for every table the app subscribes to", async () => {
    // read the list from the app itself, so adding a subscription without publishing the table fails here
    const src = (await import("node:fs")).readFileSync("components/signed-in.tsx", "utf8");
    const watched = new Set([...src.matchAll(/\["(\w+)", \w+_KEY\]/g)].map((m) => m[1]).concat([...src.matchAll(/table: "(\w+)"/g)].map((m) => m[1])));
    expect([...watched].sort()).toEqual(["household_members", "items", "meal_plan", "recipes", "shopping_list"]);
    const published = (await db.admin<{ tablename: string }>(`select tablename from pg_publication_tables where pubname = 'supabase_realtime'`)).map((r) => r.tablename);
    for (const t of watched) expect(published, t).toContain(t);
  });
  it("deleting a person removes their private bookkeeping, not the household's data", async () => {
    const x = await db.user("Leaver");
    await db.rpc(x, "ensure_household");
    await db.rpc(x, "apply_quantity_delta", [uuid(), uuid(), 1]);
    const id = await newItem(x, "Kept");
    await db.admin(`delete from auth.users where id = $1`, [x.id]);
    expect(await db.admin(`select 1 from applied_ops where user_id = $1`, [x.id])).toEqual([]);
    expect(await db.admin(`select 1 from household_members where user_id = $1`, [x.id])).toEqual([]);
    expect(await db.admin(`select 1 from items where id = $1`, [id])).toEqual([]); // their only household went with them
  });
});
