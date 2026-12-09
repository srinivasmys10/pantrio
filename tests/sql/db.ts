import { PGlite } from "@electric-sql/pglite";
import { pg_trgm } from "@electric-sql/pglite/contrib/pg_trgm";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const root = join(__dirname, "..", "..");
const read = (p: string) => readFileSync(join(root, p), "utf8");

export type TestUser = { id: string; email: string; name: string };
export type Role = "authenticated" | "anon" | "service_role";

export type TestDb = {
  pg: PGlite;
  /** Creates a signed-up user (a row in auth.users). */
  user(name: string): Promise<TestUser>;
  /** Runs SQL as a signed-in user, with row level security and function grants applied exactly as in Supabase. */
  as<T = Record<string, any>>(u: TestUser, sql: string, params?: unknown[]): Promise<T[]>;
  /** Runs SQL as the logged-out `anon` role. */
  anon<T = Record<string, any>>(sql: string, params?: unknown[]): Promise<T[]>;
  /** Runs SQL as the server's service-role key. */
  service<T = Record<string, any>>(sql: string, params?: unknown[]): Promise<T[]>;
  /** Runs SQL as the database owner (bypasses everything): for arranging data and inspecting results. */
  admin<T = Record<string, any>>(sql: string, params?: unknown[]): Promise<T[]>;
  /** Calls an RPC as a user: `rpc(u, "join_household", [code, true])`. */
  rpc<T = any>(u: TestUser, fn: string, args?: unknown[]): Promise<T>;
  close(): Promise<void>;
};

/** A fresh database with the Supabase stand-ins and the real supabase/schema.sql loaded. */
export async function createDb(opts: { schemaFile?: string; extraFiles?: string[] } = {}): Promise<TestDb> {
  const pg = await PGlite.create({ extensions: { pg_trgm } });
  await pg.exec(read("tests/sql/shim.sql"));
  await pg.exec(read(opts.schemaFile ?? "supabase/schema.sql"));
  for (const f of opts.extraFiles ?? []) await pg.exec(read(f));

  async function run<T>(role: Role | null, claims: Record<string, unknown> | null, sql: string, params?: unknown[]) {
    try {
      if (role) {
        await pg.query(`select set_config('request.jwt.claims', $1, false), set_config('request.jwt.claim.sub', $2, false), set_config('request.jwt.claim.role', $3, false)`, [
          claims ? JSON.stringify(claims) : "",
          (claims?.sub as string) ?? "",
          role,
        ]);
        await pg.exec(`set role ${role}`);
      }
      const res = await pg.query<T>(sql, params as any[]);
      return res.rows as T[];
    } finally {
      await pg.exec("reset role");
      await pg.query(`select set_config('request.jwt.claims', '', false), set_config('request.jwt.claim.sub', '', false), set_config('request.jwt.claim.role', '', false)`);
    }
  }

  return {
    pg,
    async user(name) {
      const email = `${name.toLowerCase()}@test.dev`;
      const { rows } = await pg.query<{ id: string }>(
        `insert into auth.users (email, raw_user_meta_data) values ($1, $2) returning id`,
        [email, JSON.stringify({ name })],
      );
      return { id: rows[0].id, email, name };
    },
    as: (u, sql, params) => run("authenticated", { sub: u.id, email: u.email, role: "authenticated", user_metadata: { name: u.name } }, sql, params),
    anon: (sql, params) => run("anon", null, sql, params),
    service: (sql, params) => run("service_role", { role: "service_role" }, sql, params),
    admin: (sql, params) => run(null, null, sql, params),
    async rpc(u, fn, args = []) {
      const ph = args.map((_, i) => `$${i + 1}`).join(", ");
      const rows = await run<Record<string, any>>("authenticated", { sub: u.id, email: u.email, role: "authenticated", user_metadata: { name: u.name } }, `select public.${fn}(${ph}) as r`, args);
      return rows[0].r;
    },
    close: () => pg.close(),
  };
}
