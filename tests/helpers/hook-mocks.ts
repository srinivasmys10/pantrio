import { vi } from "vitest";
import type { QueryKey } from "@tanstack/react-query";

/** A stand-in for the react-query cache: just enough for the actions (getQueryData / setQueryData / invalidate). */
export function fakeQueryClient() {
  const data = new Map<string, unknown>();
  const k = (key: QueryKey) => JSON.stringify(key);
  return {
    data,
    getQueryData: (key: QueryKey) => data.get(k(key)),
    setQueryData: (key: QueryKey, v: unknown) => {
      const next = typeof v === "function" ? (v as (old: unknown) => unknown)(data.get(k(key))) : v;
      data.set(k(key), next);
      return next;
    },
    invalidateQueries: vi.fn(),
    seed: (key: QueryKey, v: unknown) => void data.set(k(key), v),
    read: <T>(key: QueryKey) => data.get(k(key)) as T,
  };
}
export type FakeQueryClient = ReturnType<typeof fakeQueryClient>;
