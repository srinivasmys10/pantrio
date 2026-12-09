import { describe, expect, it } from "vitest";
import { RECENT_FRESH_DAYS, freshSignal, pickIngredients } from "@/lib/recipes-core";
import { makeItem } from "../helpers/factories";

const TODAY = "2026-12-08";
const fresh = (name: string, purchase_date: string | null = TODAY, o = {}) => makeItem({ name, category: "Produce", purchase_date, ...o });
const staple = (name: string, o = {}) => makeItem({ name, category: "Pantry Staples", unit: "1kg", purchase_date: TODAY, ...o });

describe("pickIngredients (what the AI is told you have)", () => {
  it("sorts food into fresh, staples and everything else", () => {
    const p = pickIngredients([fresh("Spinach"), staple("Rice"), makeItem({ name: "Tinned tomatoes", category: "Pantry Staples", unit: "400g" })], TODAY);
    expect(p.fresh.map((f) => f.item.name)).toEqual(["Spinach"]);
    expect(p.staples.map((s) => s.item.name)).toEqual(["Rice"]);
    expect(p.other.map((i) => i.name)).toEqual(["Tinned tomatoes"]);
  });
  it("leaves out things that aren't food", () => {
    const p = pickIngredients([makeItem({ name: "Dish soap", category: "Household" }), makeItem({ name: "Shampoo", category: "Personal Care" }), fresh("Spinach")], TODAY);
    expect([...p.fresh.map((f) => f.item.name), ...p.other.map((i) => i.name)]).toEqual(["Spinach"]);
  });
  it("leaves out anything finished or probably finished", () => {
    const old = fresh("Old spinach", "2026-11-01", { usage_days: 5 });
    const p = pickIngredients([fresh("Gone", TODAY, { quantity: 0 }), old, fresh("Fine")], TODAY);
    expect(p.fresh.map((f) => f.item.name)).toEqual(["Fine"]);
  });
  it("fresh food: newest first, then by name, with how many days ago", () => {
    const p = pickIngredients([fresh("Kale", "2026-12-06"), fresh("Apples", "2026-12-08"), fresh("Beans", "2026-12-08")], TODAY);
    expect(p.fresh.map((f) => [f.item.name, f.daysAgo])).toEqual([["Apples", 0], ["Beans", 0], ["Kale", 2]]);
  });
  it(`prefers food bought in the last ${RECENT_FRESH_DAYS} days`, () => {
    const p = pickIngredients([fresh("New", "2026-12-05"), fresh("Older", "2026-11-20")], TODAY);
    expect(p.freshIsRecent).toBe(true);
    expect(p.fresh.map((f) => f.item.name)).toEqual(["New"]);
  });
  it("...but uses whatever fresh food is left if nothing is recent", () => {
    const p = pickIngredients([fresh("Older", "2026-11-25"), fresh("Oldest", "2026-11-22")], TODAY);
    expect(p.freshIsRecent).toBe(false);
    expect(p.fresh.map((f) => f.item.name)).toEqual(["Older", "Oldest"]);
  });
  it("the cut-off is inclusive at 10 days", () => {
    expect(pickIngredients([fresh("Ten", "2026-11-28")], TODAY).freshIsRecent).toBe(true);
    expect(pickIngredients([fresh("Eleven", "2026-11-27")], TODAY).freshIsRecent).toBe(false);
  });
  it("uses when it was added if there's no purchase date; 99 days ago if neither", () => {
    const a = pickIngredients([fresh("Added", null, { created_at: "2026-12-06T10:00:00" })], TODAY);
    expect(a.fresh[0].daysAgo).toBe(2);
    const b = pickIngredients([fresh("Unknown", null, { created_at: "" })], TODAY);
    expect(b.fresh[0].daysAgo).toBe(99);
  });
  it("staples must have something left, and show how much and whether it's a guess", () => {
    const p = pickIngredients([staple("Rice"), staple("Flour", { level: 0.5 }), staple("Empty", { level: 0 })], TODAY);
    expect(p.staples.map((s) => [s.item.name, s.level])).toEqual([["Flour", 0.5], ["Rice", 1]]);
  });
  it("limits how much is sent: 20 fresh, 25 staples, 40 other", () => {
    const items = [
      ...Array.from({ length: 30 }, (_, i) => fresh(`F${String(i).padStart(2, "0")}`)),
      ...Array.from({ length: 30 }, (_, i) => staple(`S${String(i).padStart(2, "0")}`)),
      ...Array.from({ length: 50 }, (_, i) => makeItem({ name: `O${String(i).padStart(2, "0")}`, category: "Snacks" })),
    ];
    const p = pickIngredients(items, TODAY);
    expect(p.fresh).toHaveLength(20);
    expect(p.staples).toHaveLength(25);
    expect(p.other).toHaveLength(40);
    expect(p.staples[0].item.name).toBe("S00"); // alphabetical, so the cut is predictable
  });
  it("nothing in the kitchen gives nothing", () => expect(pickIngredients([], TODAY)).toEqual({ fresh: [], freshIsRecent: false, staples: [], other: [] }));
});

describe("freshSignal (when fresh food last arrived)", () => {
  it("is the latest of when it was added or bought", () => {
    const p = pickIngredients([fresh("A", "2026-12-05", { created_at: "2026-12-01T10:00:00.000Z" }), fresh("B", "2026-12-02", { created_at: "2026-12-07T10:00:00.000Z" })], TODAY);
    expect(freshSignal(p)).toBe(Date.parse("2026-12-07T10:00:00.000Z"));
  });
  it("uses the purchase date when it's later than the date added", () => {
    const p = pickIngredients([fresh("A", "2026-12-06", { created_at: "2026-12-01T10:00:00.000Z" })], TODAY);
    expect(freshSignal(p)).toBe(new Date("2026-12-06T00:00:00").getTime());
  });
  it("is zero with no fresh food", () => expect(freshSignal(pickIngredients([staple("Rice")], TODAY))).toBe(0));
});
