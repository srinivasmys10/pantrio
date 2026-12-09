import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createDb, type TestDb, type TestUser } from "./db";

/**
 * Row level security is what keeps one household out of another's kitchen, spending and receipts.
 * Every table gets the same set of attacks from a signed-in stranger and from a logged-out visitor.
 */
let db: TestDb;
let alice: TestUser, bob: TestUser, hA: string, hB: string;

// One valid row for each household-owned table (the columns a real insert needs).
const TABLES: Record<string, { cols: string; vals: (h: string, tag?: string) => unknown[]; touch: string }> = {
  items: { cols: "household_id, name", vals: (h) => [h, "Rice"], touch: "name = name || '!'" },
  receipts: { cols: "household_id, store", vals: (h) => [h, "Coles"], touch: "store = 'Hacked'" },
  purchases: { cols: "household_id, item_name", vals: (h) => [h, "Rice"], touch: "item_name = 'Hacked'" },
  item_aliases: { cols: "household_id, raw_text, name", vals: (h, tag = "") => [h, `RICE 1KG${tag}`, "Rice"], touch: "name = 'Hacked'" },
  shopping_list: { cols: "household_id, name", vals: (h) => [h, "Rice"], touch: "name = 'Hacked'" },
  recipes: { cols: "household_id, batch_id, title", vals: (h) => [h, "11111111-1111-4111-8111-111111111111", "Soup"], touch: "title = 'Hacked'" },
  meal_plan: { cols: "household_id, day, title", vals: (h) => [h, "2026-12-10", "Pasta"], touch: "title = 'Hacked'" },
};
const names = Object.keys(TABLES);
const insertSql = (t: string) => `insert into ${t} (${TABLES[t].cols}) values (${TABLES[t].vals("x").map((_, i) => `$${i + 1}`).join(", ")}) returning household_id`;

beforeAll(async () => {
  db = await createDb();
  alice = await db.user("Alice");
  bob = await db.user("Bob");
  hA = await db.rpc(alice, "ensure_household");
  hB = await db.rpc(bob, "ensure_household");
  for (const t of names) for (const h of [hA, hB]) await db.admin(insertSql(t), TABLES[t].vals(h));
});
afterAll(async () => db.close());

describe.each(names)("%s", (t) => {
  it("you only see your own household's rows", async () => {
    const rows = await db.as<{ household_id: string }>(alice, `select household_id from ${t}`);
    expect(rows.length).toBeGreaterThan(0);
    expect(new Set(rows.map((r) => r.household_id))).toEqual(new Set([hA]));
  });
  it("asking for another household's rows by id finds nothing", async () => {
    expect(await db.as(alice, `select 1 from ${t} where household_id = $1`, [hB])).toEqual([]);
  });
  it("can't add rows to another household", async () => {
    await expect(db.as(alice, insertSql(t), TABLES[t].vals(hB))).rejects.toThrow(/row-level security/);
    expect(await db.admin(`select 1 from ${t} where household_id = $1`, [hB])).toHaveLength(1); // still only Bob's own
  });
  it("can add rows to your own", async () => {
    const rows = await db.as(alice, insertSql(t), TABLES[t].vals(hA, "-mine"));
    expect(rows).toHaveLength(1);
  });
  it("can't change another household's rows", async () => {
    const changed = await db.as(alice, `update ${t} set ${TABLES[t].touch} where household_id = $1 returning 1`, [hB]);
    expect(changed).toEqual([]);
    expect(await db.admin(`select 1 from ${t} where household_id = $1 and (${TABLES[t].touch.replace(/ = .*/, "")}::text ilike '%hacked%' or ${TABLES[t].touch.replace(/ = .*/, "")}::text like '%!')`, [hB])).toEqual([]);
  });
  it("can't delete another household's rows", async () => {
    expect(await db.as(alice, `delete from ${t} where household_id = $1 returning 1`, [hB])).toEqual([]);
    expect((await db.admin(`select 1 from ${t} where household_id = $1`, [hB])).length).toBeGreaterThan(0);
  });
  it("can't hand your rows over to another household", async () => {
    await expect(db.as(alice, `update ${t} set household_id = $1 where household_id = $2`, [hB, hA])).rejects.toThrow(/row-level security/);
    expect(await db.as(alice, `select 1 from ${t} where household_id = $1`, [hA])).not.toHaveLength(0);
  });
  it("a logged-out visitor sees and changes nothing", async () => {
    expect(await db.anon(`select 1 from ${t}`)).toEqual([]);
    await expect(db.anon(insertSql(t), TABLES[t].vals(hA))).rejects.toThrow(/row-level security|permission denied/);
    expect(await db.anon(`update ${t} set ${TABLES[t].touch} returning 1`)).toEqual([]);
    expect(await db.anon(`delete from ${t} returning 1`)).toEqual([]);
  });
  it("someone with no household sees nothing and can't add anything", async () => {
    const loner = await db.user("Loner"); // never asked for a household
    expect(await db.as(loner, `select 1 from ${t}`)).toEqual([]);
    await expect(db.as(loner, insertSql(t), TABLES[t].vals(hA))).rejects.toThrow(/row-level security/);
  });
});

describe("households and members", () => {
  it("you can read your own household and its members, not others", async () => {
    expect((await db.as<{ id: string }>(alice, `select id from households`)).map((r) => r.id)).toEqual([hA]);
    expect((await db.as<{ household_id: string }>(alice, `select household_id from household_members`)).every((r) => r.household_id === hA)).toBe(true);
  });
  it("nobody can write to these tables directly (only the checked functions can)", async () => {
    await expect(db.as(alice, `insert into households (name) values ('Mine')`)).rejects.toThrow(/row-level security|permission denied/);
    expect(await db.as(alice, `update households set name = 'Renamed' where id = $1 returning 1`, [hA])).toEqual([]);
    expect(await db.as(alice, `update households set invite_code = 'AAAAAAAAAA' where id = $1 returning 1`, [hA])).toEqual([]);
    expect(await db.as(alice, `delete from households where id = $1 returning 1`, [hA])).toEqual([]);
    await expect(db.as(alice, `insert into household_members (user_id, household_id, role) values ($1, $2, 'owner')`, [bob.id, hA])).rejects.toThrow(/row-level security/);
    expect(await db.as(alice, `delete from household_members where household_id = $1 returning 1`, [hA])).toEqual([]);
  });
  it("a member can't make themselves owner by editing their own row", async () => {
    const carol = await db.user("Carol");
    await db.rpc(carol, "ensure_household");
    await db.rpc(carol, "join_household", [(await db.rpc<any>(alice, "my_household")).invite_code, true]);
    expect(await db.as(carol, `update household_members set role = 'owner' where user_id = $1 returning 1`, [carol.id])).toEqual([]);
    expect((await db.rpc<any>(carol, "my_household")).my_role).toBe("member");
  });
  it("a logged-out visitor can't read either table", async () => {
    expect(await db.anon(`select 1 from households`)).toEqual([]);
    expect(await db.anon(`select 1 from household_members`)).toEqual([]);
  });
  it("the invite code is not readable by other households", async () => {
    expect(await db.as(bob, `select invite_code from households where id = $1`, [hA])).toEqual([]);
  });
});

describe("tables only the server may touch", () => {
  it.each(["ai_usage", "storage_trash"])("%s is closed to signed-in users and visitors", async (t) => {
    const cols = t === "ai_usage" ? `(user_id, day, kind) values ($1, current_date, 'scan')` : `(path) values ('x.jpg')`;
    const args = t === "ai_usage" ? [alice.id] : [];
    expect(await db.as(alice, `select 1 from ${t}`)).toEqual([]);
    await expect(db.as(alice, `insert into ${t} ${cols}`, args)).rejects.toThrow(/row-level security/);
    expect(await db.anon(`select 1 from ${t}`)).toEqual([]);
  });
  it("you can't give yourself more AI allowance by editing the counter", async () => {
    await db.service(`select public.ai_quota_take($1, 'scan', 5, null, 'UTC')`, [alice.id]);
    expect(await db.as(alice, `update ai_usage set calls = 0 returning 1`)).toEqual([]);
    expect(Number((await db.admin<{ calls: number }>(`select calls from ai_usage where user_id = $1 and kind = 'scan'`, [alice.id]))[0].calls)).toBe(1);
  });
});

describe("applied_ops (the 'already done' ledger for retried changes)", () => {
  it("each person sees only their own, and can't write as someone else", async () => {
    const op = "22222222-2222-4222-8222-222222222222";
    await db.as(alice, `insert into applied_ops (op_id) values ($1)`, [op]);
    expect(await db.as(alice, `select 1 from applied_ops where op_id = $1`, [op])).toHaveLength(1);
    expect(await db.as(bob, `select 1 from applied_ops where op_id = $1`, [op])).toEqual([]);
    await expect(db.as(bob, `insert into applied_ops (op_id, user_id) values ('33333333-3333-4333-8333-333333333333', $1)`, [alice.id])).rejects.toThrow(/row-level security/);
    expect(await db.as(bob, `delete from applied_ops returning 1`)).toEqual([]);
  });
});

describe("who can call which function", () => {
  const SIGNED_IN_ONLY = [
    "ensure_household()", "my_household()", "preview_invite('X')", "join_household('X', true)", "leave_household()",
    "remove_member(gen_random_uuid())", "rename_household('X')", "reset_invite_code()", "set_display_name('X')",
    "purge_old_recipes()", "mark_recipe_cooked(gen_random_uuid(), gen_random_uuid(), 1, null)", "apply_quantity_delta(gen_random_uuid(), gen_random_uuid(), 1)",
  ];
  it.each(SIGNED_IN_ONLY)("%s: refused for a logged-out visitor", async (call) => {
    await expect(db.anon(`select public.${call}`)).rejects.toThrow(/permission denied/);
  });

  const INTERNAL = [
    "move_household_data(gen_random_uuid(), gen_random_uuid())", "promote_next_owner(gen_random_uuid())", "new_invite_code()",
    "refresh_item_usage(gen_random_uuid())", "ai_quota_take(gen_random_uuid(), 'scan', 1, null, 'UTC')", "ai_quota_give_back(gen_random_uuid(), 'scan', 'UTC')",
    "receipt_file_household('x.jpg')",
  ];
  it.each(INTERNAL)("%s: refused for signed-in users and visitors", async (call) => {
    await expect(db.as(alice, `select public.${call}`)).rejects.toThrow(/permission denied/);
    await expect(db.anon(`select public.${call}`)).rejects.toThrow(/permission denied/);
  });
  it("the server's service role can use the AI allowance functions", async () => {
    const r = await db.service<{ r: any }>(`select public.ai_quota_take($1, 'command', 100, null, 'UTC') as r`, [alice.id]);
    expect(r[0].r.ok).toBe(true);
    await db.service(`select public.ai_quota_give_back($1, 'command', 'UTC')`, [alice.id]);
  });
  it("trigger functions can't be called directly", async () => {
    for (const f of ["household_members_after_delete", "receipts_trash_photo", "meal_plan_check_recipe", "keep_links_in_household", "purchases_usage_trigger"])
      await expect(db.as(alice, `select public.${f}()`)).rejects.toThrow(/permission denied/);
  });
});

describe("one person's actions never reach another household through the functions", () => {
  it("apply_quantity_delta on someone else's item changes nothing", async () => {
    const [{ id }] = await db.admin<{ id: string }>(`select id from items where household_id = $1 limit 1`, [hB]);
    const before = (await db.admin<{ quantity: string }>(`select quantity from items where id = $1`, [id]))[0].quantity;
    await db.rpc(alice, "apply_quantity_delta", ["44444444-4444-4444-8444-444444444444", id, 50]);
    expect((await db.admin<{ quantity: string }>(`select quantity from items where id = $1`, [id]))[0].quantity).toBe(before);
  });
  it("mark_recipe_cooked on someone else's recipe changes nothing", async () => {
    const [{ id }] = await db.admin<{ id: string }>(`select id from recipes where household_id = $1 limit 1`, [hB]);
    await db.rpc(alice, "mark_recipe_cooked", ["55555555-5555-4555-8555-555555555555", id, 3, true]);
    const [r] = await db.admin<{ cooked_count: number; saved: boolean }>(`select cooked_count, saved from recipes where id = $1`, [id]);
    expect(r).toEqual({ cooked_count: 0, saved: false });
  });
  it("purge_old_recipes only ever removes old, unsaved, suggested recipes", async () => {
    const old = "now() - interval '60 days'";
    await db.admin(`insert into recipes (household_id, batch_id, title, created_at, saved, source) values
      ($1, gen_random_uuid(), 'old idea', ${old}, false, 'ai'), ($1, gen_random_uuid(), 'old saved', ${old}, true, 'ai'),
      ($1, gen_random_uuid(), 'old own', ${old}, false, 'dictated'), ($1, gen_random_uuid(), 'fresh idea', now(), false, 'ai')`, [hB]);
    await db.rpc(alice, "purge_old_recipes");
    const left = (await db.admin<{ title: string }>(`select title from recipes where household_id = $1 and title like any (array['old%', 'fresh%'])`, [hB])).map((r) => r.title).sort();
    expect(left).toEqual(["fresh idea", "old own", "old saved"]);
  });
});
