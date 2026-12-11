import { describe, expect, it } from "vitest";
import { parseDeleted } from "@/lib/live";

describe("parseDeleted (delete announcements from the database)", () => {
  it("reads the table and ids", () => {
    expect(parseDeleted({ type: "broadcast", event: "deleted", payload: { table: "items", ids: ["a", "b"] } })).toEqual({ table: "items", ids: ["a", "b"] });
  });
  it("null ids mean 'reload'", () => {
    expect(parseDeleted({ payload: { table: "items", ids: null } })).toEqual({ table: "items", ids: null });
    expect(parseDeleted({ payload: { table: "household_members" } })).toEqual({ table: "household_members", ids: null });
  });
  it("copes with one extra level of nesting", () => {
    expect(parseDeleted({ payload: { payload: { table: "recipes", ids: ["r"] } } })).toEqual({ table: "recipes", ids: ["r"] });
  });
  it("drops ids that aren't strings, and ignores anything without a table", () => {
    expect(parseDeleted({ payload: { table: "items", ids: ["a", 3, null] } })).toEqual({ table: "items", ids: ["a"] });
    for (const bad of [null, undefined, {}, { payload: null }, { payload: { ids: ["a"] } }, { payload: { table: "" } }, "x"]) expect(parseDeleted(bad)).toBeNull();
  });
});
