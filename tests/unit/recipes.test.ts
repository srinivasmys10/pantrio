import { beforeEach, describe, expect, it, vi } from "vitest";
import { applyRecipeOps, ingredientState, isOwn, kitchenIndex, recipeCutoff, summarize } from "@/lib/recipes";
import { RECIPE_TTL_DAYS } from "@/lib/recipes-core";
import { makeIngredient, makeItem, makeRecipe } from "../helpers/factories";

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date(2026, 11, 8, 12));
});

describe("isOwn / recipeCutoff", () => {
  it("your own recipes are the dictated and photographed ones", () => {
    expect(isOwn({ source: "dictated" })).toBe(true);
    expect(isOwn({ source: "photo" })).toBe(true);
    expect(isOwn({ source: "ai" })).toBe(false);
    expect(isOwn({ source: undefined })).toBe(false); // older databases: missing means a suggestion
  });
  it("suggestions are kept for 8 weeks", () => {
    expect(RECIPE_TTL_DAYS).toBe(56);
    expect(recipeCutoff()).toBe("2026-10-13");
  });
});

describe("applyRecipeOps ('I cooked this' before it has synced)", () => {
  const r = makeRecipe({ cooked_count: 1, last_cooked_at: "2026-11-01T00:00:00Z" });
  const op = (delta: number, saved: boolean | null = null) => ({ id: "1", kind: "recipe_cooked" as const, recipeId: r.id, delta, saved });

  it("counts a cook and stamps the time", () => {
    const [out] = applyRecipeOps([r], [op(1)]);
    expect(out.cooked_count).toBe(2);
    expect(out.last_cooked_at).toBe(new Date(2026, 11, 8, 12).toISOString());
  });
  it("undo takes one off, keeps the old date, and clears it at zero", () => {
    const once = makeRecipe({ cooked_count: 2, last_cooked_at: "2026-11-01T00:00:00Z" });
    expect(applyRecipeOps([once], [{ ...op(-1), recipeId: once.id }])[0]).toMatchObject({ cooked_count: 1, last_cooked_at: "2026-11-01T00:00:00Z" });
    expect(applyRecipeOps([r], [op(-1)])[0]).toMatchObject({ cooked_count: 0, last_cooked_at: null });
  });
  it("never goes below zero", () => expect(applyRecipeOps([r], [op(-1), op(-1), op(-1)])[0].cooked_count).toBe(0));
  it("can save at the same time, keeping the original saved date", () => {
    const [saved] = applyRecipeOps([r], [op(1, true)]);
    expect(saved).toMatchObject({ saved: true });
    expect(saved.saved_at).not.toBeNull();
    const already = makeRecipe({ saved: true, saved_at: "2026-10-01T00:00:00Z" });
    expect(applyRecipeOps([already], [{ ...op(1, true), recipeId: already.id }])[0].saved_at).toBe("2026-10-01T00:00:00Z");
  });
  it("un-saving clears who and when", () => {
    const s = makeRecipe({ saved: true, saved_at: "2026-10-01T00:00:00Z", saved_by: "u1" });
    expect(applyRecipeOps([s], [{ ...op(-1, false), recipeId: s.id }])[0]).toMatchObject({ saved: false, saved_at: null, saved_by: null });
  });
  it("null leaves 'saved' alone", () => {
    const s = makeRecipe({ saved: true, saved_at: "2026-10-01T00:00:00Z" });
    expect(applyRecipeOps([s], [{ ...op(1, null), recipeId: s.id }])[0].saved).toBe(true);
  });
  it("only touches the recipe it's about, ignores other kinds of change, and doesn't modify its input", () => {
    const other = makeRecipe({ cooked_count: 5 });
    const input = [r, other];
    const out = applyRecipeOps(input, [op(1), { id: "2", kind: "delete", itemId: "x" }]);
    expect(out[1]).toBe(other);
    expect(input[0].cooked_count).toBe(1);
    expect(applyRecipeOps([r], [{ ...op(1), recipeId: "ghost" }])[0]).toEqual(r);
  });
  it("copes with a missing count", () => {
    expect(applyRecipeOps([{ ...r, cooked_count: undefined as unknown as number }], [op(1)])[0].cooked_count).toBe(1);
  });
});

describe("what's in your kitchen (kitchenIndex)", () => {
  it("only counts food that's at home, but can look up everything by id", () => {
    const milk = makeItem({ name: "Milk" }), out = makeItem({ name: "Eggs", quantity: 0 });
    const k = kitchenIndex([milk, out]);
    expect(k.inStock).toEqual([milk]);
    expect([...k.inStockIds]).toEqual([milk.id]);
    expect(k.byId.get(out.id)).toBe(out);
  });
  it("is worked out once per list (and day), however many components ask", () => {
    const items = [makeItem({ name: "Milk" })];
    expect(kitchenIndex(items)).toBe(kitchenIndex(items));
    expect(kitchenIndex([...items])).not.toBe(kitchenIndex(items));
  });
  it("an index built by hand still matches ingredients by name", () => {
    const milk = makeItem({ name: "Full Cream Milk" });
    const k = { byId: new Map([[milk.id, milk]]), inStock: [milk], inStockIds: new Set([milk.id]) };
    expect(ingredientState(makeIngredient({ name: "milk" }), k)).toEqual({ status: "have", item: milk });
  });
  it("food that's probably finished doesn't count as at home", () => {
    const old = makeItem({ name: "Spinach", category: "Produce", purchase_date: "2026-11-01", usage_days: 5 });
    expect(kitchenIndex([old]).inStock).toEqual([]);
  });
});

describe("ingredientState", () => {
  const rice = makeItem({ name: "Basmati Rice" });
  const gone = makeItem({ name: "Garlic", quantity: 0 });
  const k = kitchenIndex([rice, gone, makeItem({ name: "Toilet Cleaner" }), makeItem({ name: "Tomatoes" }), makeItem({ name: "Full Cream Milk" })]);

  it("have: linked item is in stock", () => expect(ingredientState(makeIngredient({ name: "Rice", item_id: rice.id }), k)).toEqual({ status: "have", item: rice }));
  it("have: found by name when there's no link", () => {
    expect(ingredientState(makeIngredient({ name: "Tomato" }), k).status).toBe("have"); // singular vs plural
    expect(ingredientState(makeIngredient({ name: "milk" }), k).item?.name).toBe("Full Cream Milk");
    expect(ingredientState(makeIngredient({ name: "rice" }), k).item?.name).toBe("Basmati Rice");
  });
  it("have: found by the name it was matched to when suggested", () => {
    expect(ingredientState(makeIngredient({ name: "Jasmine", item_name: "Basmati Rice" }), k).status).toBe("have");
  });
  it("used: it was matched to something that has since run out", () => {
    expect(ingredientState(makeIngredient({ name: "Garlic", item_id: gone.id }), k)).toEqual({ status: "used", item: gone });
  });
  it("need: nothing matches", () => expect(ingredientState(makeIngredient({ name: "Saffron" }), k)).toEqual({ status: "need" }));
  it("an unlinked ingredient for something that's run out is 'need', not 'used'", () => {
    expect(ingredientState(makeIngredient({ name: "Garlic" }), k).status).toBe("need");
  });
  it("basic: water, salt and oil are assumed unless you have them", () => {
    expect(ingredientState(makeIngredient({ name: "Salt", basic: true }), k)).toEqual({ status: "basic" });
    expect(ingredientState(makeIngredient({ name: "Garlic", basic: true, item_id: gone.id }), k).status).toBe("used");
  });
  it("a link to an item that no longer exists falls back to matching by name", () => {
    expect(ingredientState(makeIngredient({ name: "Rice", item_id: "deleted" }), k).status).toBe("have");
    expect(ingredientState(makeIngredient({ name: "Saffron", item_id: "deleted" }), k).status).toBe("need");
  });

  describe("doesn't mistake one thing for another that merely contains the letters", () => {
    it.each([["Oil", "Toilet Cleaner"], ["Pea", "Peanut Butter"], ["Tea", "Steak"], ["Egg", "Eggplant"], ["Corn", "Popcorn"]])("%s is not found in %s", (ingredient, owned) => {
      const kit = kitchenIndex([makeItem({ name: owned })]);
      expect(ingredientState(makeIngredient({ name: ingredient }), kit).status).toBe("need");
    });
  });
});

describe("summarize (what a recipe needs)", () => {
  const rice = makeItem({ name: "Rice" }), gone = makeItem({ name: "Garlic", quantity: 0 });
  const k = kitchenIndex([rice, gone]);
  const recipe = makeRecipe({
    ingredients: [
      makeIngredient({ name: "Rice", item_id: rice.id }), makeIngredient({ name: "Garlic", item_id: gone.id }), makeIngredient({ name: "Saffron" }),
      makeIngredient({ name: "Parsley", optional: true }), makeIngredient({ name: "Salt", basic: true }), makeIngredient({ name: "Chilli", optional: true, item_id: gone.id }),
    ],
  });
  const s = summarize(recipe, k);
  it("sorts every ingredient into one place", () => {
    expect(s.rows).toHaveLength(6);
    expect(s.have.map((r) => r.ing.name)).toEqual(["Rice"]);
    expect(s.basics.map((r) => r.ing.name)).toEqual(["Salt"]);
  });
  it("to buy: what's missing or finished, but not optional extras", () => expect(s.toBuy.map((r) => r.ing.name)).toEqual(["Garlic", "Saffron"]));
  it("optional extras are listed separately", () => expect(s.optional.map((r) => r.ing.name)).toEqual(["Parsley", "Chilli"]));
  it("every ingredient is in exactly one group", () => {
    const total = s.have.length + s.toBuy.length + s.optional.length + s.basics.length;
    expect(total).toBe(s.rows.length);
  });
  it("a recipe with no ingredients is empty", () => expect(summarize(makeRecipe(), k)).toMatchObject({ rows: [], have: [], toBuy: [], optional: [], basics: [] }));
});
