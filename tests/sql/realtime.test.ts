import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createDb, type TestDb, type TestUser } from "./db";

/** Deletes are announced on the private topic household:<id>, and only that household can listen. */
let db: TestDb;
let alice: TestUser, bob: TestUser, hA: string, hB: string;

type Msg = { topic: string; event: string; payload: { table: string; ids: string[] | null } };
const messages = () => db.admin<Msg>(`select topic, event, payload from realtime.messages order by id`);
/**
 * What `u` would receive after joining `topic`. Like Supabase Realtime: the policy decides whether they
 * may join, and only messages sent to that topic are delivered.
 */
async function listen(u: TestUser, topic: string) {
  await db.admin(`select set_config('realtime.topic', $1, false)`, [topic]);
  return db.as<Msg>(u, `select topic, event, payload from realtime.messages where topic = $1`, [topic]);
}

beforeAll(async () => {
  db = await createDb();
  alice = await db.user("Alice");
  bob = await db.user("Bob");
  hA = await db.rpc(alice, "ensure_household");
  hB = await db.rpc(bob, "ensure_household");
});
beforeEach(async () => void (await db.admin(`delete from realtime.messages`)));
afterAll(async () => db.close());

describe("deletes are announced to the household only", () => {
  it("one message per delete statement, with the ids, on the household's topic", async () => {
    const ids = (await db.as<{ id: string }>(alice, `insert into items (name) values ('Milk'), ('Eggs'), ('Rice') returning id`)).map((r) => r.id);
    await db.as(alice, `delete from items where name in ('Milk', 'Eggs', 'Rice')`);
    const msgs = await messages();
    expect(msgs).toHaveLength(1);
    expect(msgs[0].topic).toBe(`household:${hA}`);
    expect(msgs[0].event).toBe("deleted");
    expect(msgs[0].payload.table).toBe("items");
    expect([...(msgs[0].payload.ids ?? [])].sort()).toEqual([...ids].sort());
  });

  it.each(["recipes", "shopping_list", "meal_plan"])("%s deletes are announced too", async (table) => {
    const insert: Record<string, string> = {
      recipes: `insert into recipes (batch_id, title) values (gen_random_uuid(), 'Soup') returning id`,
      shopping_list: `insert into shopping_list (name) values ('Eggs') returning id`,
      meal_plan: `insert into meal_plan (day, title) values ('2026-12-10', 'Pasta') returning id`,
    };
    const [{ id }] = await db.as<{ id: string }>(alice, insert[table]);
    await db.as(alice, `delete from ${table} where id = $1`, [id]);
    expect((await messages()).map((m) => [m.topic, m.payload.table, m.payload.ids])).toEqual([[`household:${hA}`, table, [id]]]);
  });

  it("a delete that removes nothing sends nothing", async () => {
    await db.as(alice, `delete from items where name = 'Nothing like this'`);
    expect(await messages()).toEqual([]);
  });

  it("a big delete just says 'reload' instead of listing every id", async () => {
    await db.as(alice, `insert into items (name) select 'Thing ' || g from generate_series(1, 201) g`);
    await db.as(alice, `delete from items where name like 'Thing %'`);
    const [m] = await messages();
    expect(m.payload).toEqual({ table: "items", ids: null });
  });

  it("only members can listen to a household's topic", async () => {
    const [{ id }] = await db.as<{ id: string }>(alice, `insert into items (name) values ('Secret') returning id`);
    await db.as(alice, `delete from items where id = $1`, [id]);
    expect(await listen(alice, `household:${hA}`)).toHaveLength(1);
    expect(await listen(bob, `household:${hA}`)).toEqual([]); // joining someone else's topic gets nothing
    expect(await listen(bob, `household:${hB}`)).toEqual([]); // his own topic: allowed, but nothing was sent there
    await db.as(bob, `insert into items (name) values ('Bob''s') returning id`);
    await db.as(bob, `delete from items where name = 'Bob''s'`);
    expect(await listen(bob, `household:${hB}`)).toHaveLength(1); // and he does get his own household's deletes
    await expect(db.anon(`select 1 from realtime.messages`)).resolves.toEqual([]);
  });

  it("carries no row contents, only ids", async () => {
    const [{ id }] = await db.as<{ id: string }>(alice, `insert into items (name, last_price) values ('Saffron', 19.99) returning id`);
    await db.as(alice, `delete from items where id = $1`, [id]);
    const [m] = await messages();
    expect(JSON.stringify(m.payload)).not.toContain("Saffron");
  });
});
