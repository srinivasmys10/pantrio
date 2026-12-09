import { beforeEach, describe, expect, it, vi } from "vitest";
import { itemMeasure, parseAmount, planCooking } from "@/lib/cooking";
import { kitchenIndex } from "@/lib/recipes";
import { makeIngredient, makeItem, makeRecipe } from "../helpers/factories";

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date(2026, 11, 8, 12));
});

describe("parseAmount (reading '1½ cups' or '300 g' from a recipe)", () => {
  it.each([
    ["300 g", "mass", 300], ["300g", "mass", 300], ["1.5 kg", "mass", 1500], ["1,5 kg", "mass", 1500], ["2 kilos", "mass", 2000], ["1 kg.", "mass", 1000],
    ["500ml", "vol", 500], ["1 litre", "vol", 1000], ["2 cups", "vol", 500], ["1 tbsp", "vol", 15], ["2 tsp", "vol", 10], ["1 tablespoon", "vol", 15],
    ["1½ cups", "vol", 375], ["½ tsp", "vol", 2.5], ["1 1/2 cups", "vol", 375], ["3/4 cup", "vol", 187.5], ["¼ cup", "vol", 62.5],
    ["2-3 tbsp", "vol", 45], ["2 to 3 cups", "vol", 750], ["2–3 cups", "vol", 750],
    ["1 can", "pack", 1], ["2 tins (400 g)", "pack", 2], ["3 bottles", "pack", 3], ["1 block", "pack", 1],
    ["2 large", "count", 2], ["3", "count", 3], ["3 eggs", "count", 3], ["12", "count", 12],
  ])("%j -> %s %d", (text, dim, value) => expect(parseAmount(text)).toEqual({ dim, value }));

  it.each([[""], [null], [undefined], ["a pinch"], ["to taste"], ["some"], ["0 g"], ["0"], ["2 cloves"], ["1 sprig"], ["a handful"], ["2 to 3 cloves"], ["3 slices"]])(
    "%j can't be turned into an amount", (text) => expect(parseAmount(text as string)).toBeNull());
});

describe("itemMeasure (how an item's quantity is counted)", () => {
  it.each([
    [null, "count", 1, false], ["", "count", 1, false], ["kg", "mass", 1000, true], ["KG", "mass", 1000, true], ["g", "mass", 1, true],
    ["500 g", "mass", 500, false], ["1kg", "mass", 1000, false], ["2 L", "vol", 2000, false], ["750ml", "vol", 750, false],
    ["x6", "count", 6, false], ["x 12", "count", 12, false], ["12 pk", "count", 12, false], ["tin", "count", 1, false], ["1 can", "count", 1, false],
  ])("unit %j -> %s, %d each, weighed: %s", (unit, dim, perUnit, weighed) => expect(itemMeasure({ unit })).toEqual({ dim, perUnit, weighed }));
});

describe("planCooking (what's probably left after you cook)", () => {
  const plan = (item: ReturnType<typeof makeItem>, amount: string | null, ing: Partial<ReturnType<typeof makeIngredient>> = {}) => {
    const recipe = makeRecipe({ ingredients: [makeIngredient({ name: item.name, amount, item_id: item.id, ...ing })] });
    const { rows, notTracked } = planCooking(recipe, kitchenIndex([item]));
    return { row: rows[0], rows, notTracked };
  };
  const pack = (o = {}) => makeItem({ name: "Flour", category: "Snacks", unit: "500 g", quantity: 2, ...o }); // a packaged, non-fresh item

  describe("packs and counted things", () => {
    it("uses up what the recipe needs entirely", () => {
      const onion = makeItem({ name: "Onion", category: "Snacks", quantity: 2 });
      const { row } = plan(onion, "2");
      expect(row).toMatchObject({ choice: "used", left: 2, staple: false, hint: "Recipe uses 2 · you had 2" });
    });
    it("leaves some when only part is used (a pack that's been opened still counts as a pack)", () => {
      expect(plan(pack(), "300 g").row).toMatchObject({ choice: "some", left: 2 }); // 1000 g - 300 g = 700 g, so 2 packs
      expect(plan(pack(), "600 g").row).toMatchObject({ choice: "some", left: 1 }); // 400 g left: one (opened) pack
    });
    it("counts it as used up when less than 10% would be left", () => expect(plan(pack({ quantity: 1 }), "460 g").row.choice).toBe("used"));
    it("never suggests keeping more than you had", () => expect(plan(pack({ quantity: 1 }), "10 g").row.left).toBeLessThanOrEqual(1));
    it("a recipe that says '1' of a packaged thing means one pack", () => {
      const tofu = makeItem({ name: "Tofu", category: "Snacks", unit: "300 g", quantity: 2 });
      expect(plan(tofu, "1").row).toMatchObject({ choice: "some", left: 1 });
    });
    it("'1 can' means one tin", () => {
      const beans = makeItem({ name: "Beans", category: "Snacks", unit: "400 g", quantity: 3 });
      expect(plan(beans, "1 can").row).toMatchObject({ choice: "some", left: 2 });
    });
    it("mentions what the recipe uses and what you had", () => expect(plan(pack(), "300 g").row.hint).toBe("Recipe uses 300 g · you had 2 × 500 g"));
  });

  describe("things you weigh", () => {
    const chicken = (o = {}) => makeItem({ name: "Chicken", category: "Meat & Seafood", unit: "kg", quantity: 1.2, ...o });
    it("takes the weight off, in the item's own units", () => {
      expect(plan(chicken(), "500 g").row).toMatchObject({ choice: "some", left: 0.7, step: 0.05, unitLabel: "kg", hint: "Recipe uses 500 g · you had 1.2 kg" });
    });
    it("understands kilos in the recipe too", () => expect(plan(chicken(), "0.5 kg").row.left).toBe(0.7));
    it("finished when almost nothing would be left", () => expect(plan(chicken({ quantity: 1 }), "950 g").row.choice).toBe("used"));
    it("a pack word can't be compared with a weight, so it makes no guess about how much is left", () => {
      expect(plan(chicken({ quantity: 2 }), "1 pack").row).toMatchObject({ choice: "some", left: 1 }); // fresh food: one fewer
    });
  });

  describe("when the recipe amount can't be compared", () => {
    it("fresh food: one fewer, or finished if there was only one", () => {
      const eggs = (q: number) => makeItem({ name: "Eggs", quantity: q });
      expect(plan(eggs(1), "a pinch").row).toMatchObject({ choice: "used", left: 1 });
      expect(plan(eggs(3), "a pinch").row).toMatchObject({ choice: "some", left: 2 });
      expect(plan(eggs(6), "300 g").row).toMatchObject({ choice: "some", left: 5 }); // grams of a counted thing
    });
    it("everything else: assume you still have it (a bottle of soy sauce isn't finished by one recipe)", () => {
      expect(plan(makeItem({ name: "Soy sauce", category: "Snacks", quantity: 1 }), "2 tbsp").row).toMatchObject({ choice: "some", left: 1 });
      expect(plan(makeItem({ name: "Soy sauce", category: "Snacks", quantity: 1 }), null).row).toMatchObject({ choice: "some", left: 1, hint: null });
    });
  });

  describe("staples tracked by level (a bag of rice)", () => {
    const rice = (o = {}) => makeItem({ name: "Rice", category: "Pantry Staples", unit: "1kg", quantity: 1, level: 1, ...o });
    it("lowers the level by how much the recipe uses", () => {
      expect(plan(rice(), "500 g").row).toMatchObject({ staple: true, choice: "some", level: 0.5 });
      expect(plan(rice(), "250 g").row).toMatchObject({ choice: "some", level: 1 }); // a quarter of a bag barely moves a level
    });
    it("finished if the recipe uses the lot", () => expect(plan(rice(), "1 kg").row.choice).toBe("used"));
    it("doesn't know how much, so leaves the level alone", () => expect(plan(rice({ level: 0.5 }), "a handful").row).toMatchObject({ choice: "some", level: 0.5 }));
    it("never suggests a level below Low unless it's finished", () => expect(plan(rice({ level: 0.25 }), "100 g").row.level).toBeGreaterThanOrEqual(0.25));
    it("a staple that's only optional is left alone", () => expect(plan(rice(), "500 g", { optional: true }).row.choice).toBe("none"));
  });

  it("optional ingredients default to 'didn't use it'", () => expect(plan(makeItem({ name: "Parsley", quantity: 1 }), "1 tbsp", { optional: true }).row.choice).toBe("none"));

  it("one row per kitchen item even if the recipe uses it twice", () => {
    const lime = makeItem({ name: "Lime", category: "Snacks", quantity: 4 });
    const recipe = makeRecipe({ ingredients: [makeIngredient({ name: "Lime juice", amount: "1", item_id: lime.id }), makeIngredient({ name: "Lime zest", amount: "1", item_id: lime.id })] });
    const { rows } = planCooking(recipe, kitchenIndex([lime]));
    expect(rows).toHaveLength(1);
    expect(rows[0].ingredients).toEqual(["Lime juice", "Lime zest"]);
    expect(rows[0]).toMatchObject({ choice: "some", left: 2, hint: "Recipe uses 1 + 1 · you had 4" });
  });
  it("lists what isn't in the kitchen (to buy, or optional) as not tracked", () => {
    const have = makeItem({ name: "Rice", quantity: 1 });
    const recipe = makeRecipe({ ingredients: [makeIngredient({ name: "Rice", item_id: have.id }), makeIngredient({ name: "Saffron" }), makeIngredient({ name: "Parsley", optional: true }), makeIngredient({ name: "Salt", basic: true })] });
    expect(planCooking(recipe, kitchenIndex([have])).notTracked).toEqual(["Saffron", "Parsley"]);
  });
  it("a recipe with nothing from your kitchen has no rows", () => expect(planCooking(makeRecipe({ ingredients: [makeIngredient({ name: "Saffron" })] }), kitchenIndex([])).rows).toEqual([]));
  it("never produces NaN or negative amounts", () => {
    const odd = [makeItem({ name: "A", quantity: 0.1, unit: "kg", category: "Snacks" }), makeItem({ name: "B", quantity: 1, unit: "weird", category: "Snacks" }), makeItem({ name: "C", quantity: "x" as unknown as number, category: "Snacks" })];
    for (const item of odd) for (const amount of ["5 kg", "1 pack", "0", "abc", "1/0"]) {
      const { row } = plan(item, amount);
      if (!row) continue;
      expect(Number.isFinite(row.left), `${item.name} ${amount}`).toBe(true);
      expect(row.left).toBeGreaterThanOrEqual(0);
    }
  });
});
