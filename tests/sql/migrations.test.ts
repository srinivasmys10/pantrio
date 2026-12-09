import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createDb, type TestDb } from "./db";

/** The README promises schema.sql and every migration are safe to run again. This makes that true. */
const root = join(__dirname, "..", "..", "supabase");
const read = (p: string) => readFileSync(join(root, p), "utf8");
const migrations = readdirSync(join(root, "migrations")).filter((f) => f.endsWith(".sql")).sort();

let db: TestDb;
beforeAll(async () => void (db = await createDb()));
afterAll(async () => db.close());

describe("supabase/schema.sql", () => {
  it("runs again on a database that already has it, without errors", async () => {
    await db.pg.exec(read("schema.sql"));
  });
  it("keeps the data when it is run again", async () => {
    const u = await db.user("Keeper");
    await db.rpc(u, "ensure_household");
    await db.as(u, `insert into items (name, quantity) values ('Survivor', 3)`);
    await db.as(u, `insert into shopping_list (name) values ('Eggs')`);
    const before = (await db.rpc<any>(u, "my_household")).invite_code;
    await db.pg.exec(read("schema.sql"));
    expect((await db.as<{ name: string }>(u, `select name from items`)).map((r) => r.name)).toEqual(["Survivor"]);
    expect(await db.as(u, `select 1 from shopping_list`)).toHaveLength(1);
    expect((await db.rpc<any>(u, "my_household")).invite_code).toBe(before);
  });
  it("still locks things down after being run again", async () => {
    await expect(db.anon(`select public.my_household()`)).rejects.toThrow(/permission denied/);
    const u = await db.user("Again");
    await expect(db.as(u, `select public.new_invite_code()`)).rejects.toThrow(/permission denied/);
    const tables = await db.admin<{ relname: string; relrowsecurity: boolean }>(
      `select c.relname, c.relrowsecurity from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'public' and c.relkind = 'r'`);
    for (const t of tables) expect(t.relrowsecurity, `row level security on ${t.relname}`).toBe(true);
  });
});

describe("migrations", () => {
  it("there is one for each step, in order", () => {
    expect(migrations.length).toBeGreaterThanOrEqual(7);
    migrations.forEach((m, i) => expect(m.startsWith(String(i + 1).padStart(2, "0")), m).toBe(true));
  });
  it.each(migrations)("%s can be run on a current database, twice, without errors", async (file) => {
    await db.pg.exec(read(`migrations/${file}`));
    await db.pg.exec(read(`migrations/${file}`));
  });
  it("the database still works and is still locked down after all of them", async () => {
    const u = await db.user("After");
    const h = await db.rpc<any>(u, "my_household");
    expect(h.my_role).toBe("owner");
    await expect(db.anon(`select public.my_household()`)).rejects.toThrow(/permission denied/);
    const tables = await db.admin<{ relname: string; relrowsecurity: boolean }>(
      `select c.relname, c.relrowsecurity from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'public' and c.relkind = 'r'`);
    for (const t of tables) expect(t.relrowsecurity, t.relname).toBe(true);
  });
});
