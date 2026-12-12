import { vi } from "vitest";

type Result = { data?: unknown; error?: { code?: string; message?: string } | null };

/**
 * A fake database client that just answers the query chains the API routes use
 * (from(t).select().gte().order().limit(), .insert().select(), .update().eq(), .delete().in(), rpc, auth.getUser).
 * Set `results.<table>` to control what each table returns.
 */
export function fakeSb(results: Record<string, Result | ((op: string, arg?: unknown) => Result)> = {}) {
  const log: { table?: string; op: string; arg?: unknown }[] = [];
  const answer = (table: string, op: string, arg?: unknown): Result => {
    log.push({ table, op, arg });
    const r = results[table] ?? results[`${table}.${op}`];
    return (typeof r === "function" ? r(op, arg) : r) ?? { data: [], error: null };
  };
  const chain = (table: string, op: string, arg?: unknown): Record<string, unknown> => {
    const c: Record<string, unknown> = {};
    for (const m of ["select", "gte", "order", "limit", "in", "eq"]) c[m] = () => c;
    c.then = (res: (v: Result) => unknown, rej?: (e: unknown) => unknown) => Promise.resolve(answer(table, op, arg)).then(res, rej);
    return c;
  };
  const sb = {
    log,
    getUser: vi.fn(),
    rpc: vi.fn(async (name: string, args?: unknown) => (log.push({ op: `rpc:${name}`, arg: args }), { data: null, error: null })),
    from: (table: string) => ({
      select: (cols?: string) => chain(table, "select", cols),
      insert: (rows: unknown) => ({ select: () => chain(table, "insert", rows) }),
      update: (patch: unknown) => chain(table, "update", patch),
      delete: () => chain(table, "delete"),
    }),
    storage: { from: (bucket: string) => ({ remove: vi.fn(async (paths: string[]) => (log.push({ table: bucket, op: "storage.remove", arg: paths }), results["storage.remove"] ?? { data: [], error: null })) }) },
    auth: { getUser: (...a: unknown[]) => sb.getUser(...a) },
  };
  return sb;
}
export type FakeSb = ReturnType<typeof fakeSb>;
