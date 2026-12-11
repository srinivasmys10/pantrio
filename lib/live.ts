/**
 * Messages the database sends on the private Realtime topic household:<id> when rows are deleted
 * (see broadcast_deletes in supabase/schema.sql): { table, ids }. ids is null for big deletes ("reload").
 */
export type Deleted = { table: string; ids: string[] | null };

/** Reads a broadcast message defensively: it comes over the network, so anything odd is ignored. */
export function parseDeleted(message: unknown): Deleted | null {
  const outer = message as { payload?: unknown } | null;
  // supabase-js hands over { type, event, payload }; be lenient about one extra level of nesting.
  let p = outer?.payload as { table?: unknown; ids?: unknown; payload?: unknown } | undefined;
  if (p && typeof p.table !== "string" && p.payload && typeof p.payload === "object") p = p.payload as typeof p;
  if (!p || typeof p.table !== "string" || !p.table) return null;
  const ids = Array.isArray(p.ids) ? p.ids.filter((x): x is string => typeof x === "string") : null;
  return { table: p.table, ids };
}
