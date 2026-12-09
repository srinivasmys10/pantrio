import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  applyPlanOps, copyFromWeek, defrostFor, dishEmoji, emptyDays, mealsLabel, normalizeMeals, sortPlan, toUseUp, weekDays, weekLabel,
  weekName, weekShopping, weekStartOf, weekText, dayParts,
} from "@/lib/meal-plan";
import { kitchenIndex } from "@/lib/recipes";
import type { ListEntry, Recipe } from "@/lib/types";
import { makeId, makeIngredient, makeItem, makePlan, makeRecipe } from "../helpers/factories";

const TODAY = "2026-12-08"; // a Tuesday
beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date(2026, 11, 8, 12));
});

describe("meals", () => {
  it.each([
    [["dinner", "breakfast"], ["breakfast", "dinner"]], [["lunch", "lunch", "dinner"], ["lunch", "dinner"]], [[], ["lunch", "dinner"]],
    [null, ["lunch", "dinner"]], [undefined, ["lunch", "dinner"]], [["brunch"], ["lunch", "dinner"]], [["brunch", "dinner"], ["dinner"]],
    [["dinner", "lunch", "breakfast"], ["breakfast", "lunch", "dinner"]],
  ])("normalizeMeals(%j) = %j", (input, want) => expect(normalizeMeals(input as string[])).toEqual(want));
  it.each([
    [["dinner"], "Dinner"], [["breakfast"], "Breakfast"], [["lunch", "dinner"], "Lunch & dinner"], [["breakfast", "dinner"], "Breakfast & dinner"],
    [["breakfast", "lunch", "dinner"], "Breakfast, lunch & dinner"], [[], "Lunch & dinner"],
  ])("mealsLabel(%j) = %s", (input, want) => expect(mealsLabel(input as never)).toBe(want));
  it("dishEmoji uses a food emoji when it knows one, otherwise a plate", () => {
    expect(dishEmoji("Free range eggs")).toBe("🥚");
    expect(dishEmoji("Chef's mystery special")).toBe("🍽️");
  });
});

describe("weeks", () => {
  it("weekStartOf finds the first day of the week, Monday or Sunday based", () => {
    expect(weekStartOf("2026-12-08", "monday")).toBe("2026-12-07");
    expect(weekStartOf("2026-12-08", "sunday")).toBe("2026-12-06");
    expect(weekStartOf("2026-12-07", "monday")).toBe("2026-12-07"); // a Monday is its own week start
    expect(weekStartOf("2026-12-13", "monday")).toBe("2026-12-07"); // a Sunday belongs to the week before
    expect(weekStartOf("2026-12-13", "sunday")).toBe("2026-12-13");
    expect(weekStartOf("2026-12-06", "sunday")).toBe("2026-12-06");
    expect(weekStartOf("2026-12-06", "monday")).toBe("2026-11-30");
    expect(weekStartOf("2027-01-01", "monday")).toBe("2026-12-28"); // across the new year
  });
  it("weekDays is seven consecutive days, even across a month or year end", () => {
    expect(weekDays("2026-12-07")).toEqual(["2026-12-07", "2026-12-08", "2026-12-09", "2026-12-10", "2026-12-11", "2026-12-12", "2026-12-13"]);
    expect(weekDays("2026-12-28").slice(-3)).toEqual(["2027-01-01", "2027-01-02", "2027-01-03"]);
  });
  it("weekName speaks relative to this week", () => {
    expect(weekName("2026-12-07", TODAY, "monday")).toBe("This week");
    expect(weekName("2026-12-14", TODAY, "monday")).toBe("Next week");
    expect(weekName("2026-11-30", TODAY, "monday")).toBe("Last week");
    expect(weekName("2026-12-28", TODAY, "monday")).toBe("In 3 weeks");
    expect(weekName("2026-11-16", TODAY, "monday")).toBe("3 weeks ago");
    expect(weekName("2026-12-06", TODAY, "sunday")).toBe("This week");
    expect(weekName("2026-12-13", TODAY, "sunday")).toBe("Next week");
  });
  it("weekLabel shows the range, and the year only when it isn't this year", () => {
    expect(weekLabel("2026-12-07")).toMatch(/7.*13/);
    expect(weekLabel("2026-12-07")).not.toMatch(/2026/);
    expect(weekLabel("2026-12-28")).toMatch(/2027/); // crosses into next year
    expect(weekLabel("2025-03-03")).toMatch(/2025/);
  });
  it("dayParts gives a short weekday, the date and a long name", () => {
    const p = dayParts("2026-12-07");
    expect(p.date).toBe("7");
    expect(p.weekday.length).toBeGreaterThan(1);
    expect(p.long).toMatch(/7/);
  });
});

describe("sortPlan", () => {
  it("orders by day, then breakfast < lunch < dinner, then position, then when added", () => {
    const a = makePlan({ title: "Dinner Tue", day: "2026-12-08", meals: ["dinner"] });
    const b = makePlan({ title: "Lunch Tue", day: "2026-12-08", meals: ["lunch"] });
    const c = makePlan({ title: "Breakfast Tue", day: "2026-12-08", meals: ["breakfast"] });
    const d = makePlan({ title: "Mon", day: "2026-12-07", meals: ["dinner"] });
    const e = makePlan({ title: "Dinner Tue second", day: "2026-12-08", meals: ["dinner"], position: 1 });
    const f = makePlan({ title: "Dinner Tue late", day: "2026-12-08", meals: ["dinner"], position: 1, created_at: "2026-12-02T00:00:00Z" });
    expect(sortPlan([a, b, c, d, e, f]).map((x) => x.title)).toEqual(["Mon", "Breakfast Tue", "Lunch Tue", "Dinner Tue", "Dinner Tue second", "Dinner Tue late"]);
  });
  it("a dish for several meals sorts by its earliest", () => {
    const both = makePlan({ title: "Both", meals: ["lunch", "dinner"] });
    const dinner = makePlan({ title: "Dinner", meals: ["dinner"] });
    expect(sortPlan([dinner, both]).map((x) => x.title)).toEqual(["Both", "Dinner"]);
  });
  it("doesn't change the list it's given", () => {
    const input = [makePlan({ day: "2026-12-09" }), makePlan({ day: "2026-12-08" })];
    sortPlan(input);
    expect(input[0].day).toBe("2026-12-09");
  });
});

describe("applyPlanOps (a week's dishes plus changes not synced yet)", () => {
  const start = "2026-12-07";
  const mon = makePlan({ day: "2026-12-07", title: "Mon" }), tue = makePlan({ day: "2026-12-08", title: "Tue" });
  it("adds a new dish once, and keeps only this week's", () => {
    const row = makePlan({ day: "2026-12-09", title: "Wed" });
    const out = applyPlanOps([mon], [{ id: "1", kind: "plan_insert", row }, { id: "2", kind: "plan_insert", row }], start);
    expect(out.map((e) => e.title)).toEqual(["Mon", "Wed"]);
    expect(applyPlanOps([mon], [{ id: "1", kind: "plan_insert", row: makePlan({ day: "2026-12-20" }) }], start)).toEqual([mon]);
  });
  it("edits a dish", () => {
    const out = applyPlanOps([mon], [{ id: "1", kind: "plan_update", entryId: mon.id, patch: { title: "Changed", note: "hi" } }], start);
    expect(out[0]).toMatchObject({ title: "Changed", note: "hi" });
  });
  it("moving a dish to another day of the week re-sorts it", () => {
    const out = applyPlanOps([mon, tue], [{ id: "1", kind: "plan_update", entryId: mon.id, patch: { day: "2026-12-10" } }], start);
    expect(out.map((e) => e.title)).toEqual(["Tue", "Mon"]);
  });
  it("moving a dish out of the week removes it from this week's view", () => {
    expect(applyPlanOps([mon], [{ id: "1", kind: "plan_update", entryId: mon.id, patch: { day: "2026-12-21" } }], start)).toEqual([]);
  });
  it("a dish moved in from another week appears, using the row the change carries", () => {
    const away = makePlan({ day: "2026-12-21", title: "Away" });
    const out = applyPlanOps([], [{ id: "1", kind: "plan_update", entryId: away.id, patch: { day: "2026-12-10" }, row: away }], start);
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({ title: "Away", day: "2026-12-10" });
  });
  it("an edit to a dish that isn't here (and has no row) is ignored", () => {
    expect(applyPlanOps([mon], [{ id: "1", kind: "plan_update", entryId: "ghost", patch: { title: "x" } }], start)).toEqual([mon]);
  });
  it("deletes a dish", () => expect(applyPlanOps([mon, tue], [{ id: "1", kind: "plan_delete", entryId: mon.id }], start)).toEqual([tue]));
  it("the first and last days of the week are both included", () => {
    const first = makePlan({ day: "2026-12-07" }), last = makePlan({ day: "2026-12-13" }), before = makePlan({ day: "2026-12-06" }), after = makePlan({ day: "2026-12-14" });
    expect(applyPlanOps([first, last, before, after], [], start)).toHaveLength(2);
  });
  it("ignores changes that aren't about the menu", () => {
    expect(applyPlanOps([mon], [{ id: "1", kind: "delete", itemId: "x" }], start)).toEqual([mon]);
  });
});

describe("emptyDays", () => {
  const days = weekDays("2026-12-07");
  it("lists days from today with no lunch or dinner planned", () => {
    const entries = [makePlan({ day: "2026-12-08", meals: ["dinner"] }), makePlan({ day: "2026-12-10", meals: ["lunch"] })];
    expect(emptyDays(days, entries, "2026-12-08")).toEqual(["2026-12-09", "2026-12-11", "2026-12-12", "2026-12-13"]);
  });
  it("a day with only breakfast still counts as empty", () => {
    expect(emptyDays(days, [makePlan({ day: "2026-12-09", meals: ["breakfast"] })], "2026-12-09")).toContain("2026-12-09");
  });
  it("skips days before the start day, and returns nothing when the week is full", () => {
    expect(emptyDays(days, [], "2026-12-12")).toEqual(["2026-12-12", "2026-12-13"]);
    expect(emptyDays(days, days.map((d) => makePlan({ day: d })), "2026-12-07")).toEqual([]);
  });
});

describe("weekText (for sharing)", () => {
  it("lists every day, marks empty ones, names the cook, and signs off", () => {
    const entries = [
      makePlan({ day: "2026-12-07", title: "Spaghetti", emoji: "🍝", meals: ["dinner"], cook_id: "u1" }),
      makePlan({ day: "2026-12-09", title: "Curry", kind: "leftovers", meals: ["lunch"] }),
      makePlan({ day: "2026-12-09", title: "Leftovers", kind: "leftovers", meals: ["dinner"] }),
    ];
    const lines = weekText("2026-12-07", entries, (id) => (id === "u1" ? "Sam" : null)).split("\n");
    expect(lines[0]).toMatch(/^🗓️ Our menu · /);
    expect(lines).toHaveLength(2 + 7 + 2);
    expect(lines.at(-1)).toBe("Planned with Pantrio");
    expect(lines[2]).toMatch(/🍝 Spaghetti \(dinner, Sam cooking\)/);
    expect(lines[3]).toMatch(/: –$/); // Tuesday: nothing
    expect(lines[4]).toMatch(/Leftovers: Curry \(lunch\)/);
    expect(lines[4]).toMatch(/🍽️ Leftovers \(dinner\)/);
    expect(lines[4]).not.toMatch(/Leftovers: Leftovers/);
  });
  it("is all dashes for an empty week", () => {
    const lines = weekText("2026-12-07", [], () => null).split("\n");
    expect(lines.slice(2, 9).every((l) => l.endsWith(": –"))).toBe(true);
  });
  it("doesn't name a cook it can't find", () => {
    expect(weekText("2026-12-07", [makePlan({ day: "2026-12-07", title: "Soup", cook_id: "gone" })], () => null)).not.toMatch(/cooking/);
  });
});

describe("copyFromWeek", () => {
  const src = [
    makePlan({ day: "2026-12-07", title: "Pasta", meals: ["dinner"], note: "n", emoji: "🍝", cook_id: "c", kind: "custom", recipe_id: "r1" }),
    makePlan({ day: "2026-12-08", title: "Soup" }),
  ];
  it("moves each dish a week on, keeping its details", () => {
    const out = copyFromWeek(src, []);
    expect(out.map((d) => d.day)).toEqual(["2026-12-14", "2026-12-15"]);
    expect(out[0]).toEqual({ day: "2026-12-14", meals: ["dinner"], recipeId: "r1", title: "Pasta", emoji: "🍝", note: "n", kind: "custom", cookId: "c" });
  });
  it("skips dishes already planned that day, however the name is spelled", () => {
    const existing = [makePlan({ day: "2026-12-14", title: "pasta" })];
    expect(copyFromWeek(src, existing).map((d) => d.title)).toEqual(["Soup"]);
  });
  it("doesn't copy the same dish twice", () => {
    expect(copyFromWeek([src[0], { ...src[0], id: "dup" }], [])).toHaveLength(1);
  });
  it("can move by other amounts", () => expect(copyFromWeek(src, [], 1).map((d) => d.day)).toEqual(["2026-12-08", "2026-12-09"]));
  it("copying nothing gives nothing", () => expect(copyFromWeek([], [])).toEqual([]));
});

describe("what to use up, what to defrost, what to buy", () => {
  const recipes = (...rs: Recipe[]) => new Map(rs.map((r) => [r.id, r]));
  const kit = (...items: ReturnType<typeof makeItem>[]) => kitchenIndex(items);

  describe("toUseUp", () => {
    it("lists in-stock food that expires this week, soonest first, then by name", () => {
      const k = kit(
        makeItem({ name: "Spinach", expiry_date: "2026-12-10", location: "fridge" }), makeItem({ name: "Milk", expiry_date: "2026-12-09" }),
        makeItem({ name: "Apples", expiry_date: "2026-12-10" }), makeItem({ name: "Cheese", expiry_date: "2026-12-30" }), makeItem({ name: "Old", expiry_date: "2026-12-01" }),
      );
      expect(toUseUp([], new Map(), k, TODAY, "2026-12-13").map((u) => [u.item.name, u.by])).toEqual([["Milk", "2026-12-09"], ["Apples", "2026-12-10"], ["Spinach", "2026-12-10"]]);
    });
    it("leaves out frozen food and things already in a planned dish", () => {
      const spinach = makeItem({ name: "Spinach", expiry_date: "2026-12-10" });
      const peas = makeItem({ name: "Peas", expiry_date: "2026-12-10", location: "freezer" });
      const k = kit(spinach, peas);
      const r = makeRecipe({ ingredients: [makeIngredient({ name: "Spinach", item_id: spinach.id })] });
      const planned = makePlan({ day: "2026-12-09", recipe_id: r.id });
      expect(toUseUp([planned], recipes(r), k, TODAY, "2026-12-13")).toEqual([]);
    });
    it("a typed-in dish counts as using what it names, by whole word", () => {
      const spinach = makeItem({ name: "Spinach", expiry_date: "2026-12-10" });
      const pea = makeItem({ name: "Pea", expiry_date: "2026-12-10" });
      const dish = makePlan({ day: "2026-12-09", title: "Spinach pie and peanut sauce", recipe_id: null });
      const out = toUseUp([dish], new Map(), kit(spinach, pea), TODAY, "2026-12-13");
      expect(out.map((u) => u.item.name)).toEqual(["Pea"]); // "peanut" is not "pea"
    });
    it("ignores dishes already cooked, eaten out, or in the past", () => {
      const spinach = makeItem({ name: "Spinach", expiry_date: "2026-12-10" });
      const k = kit(spinach);
      for (const dish of [makePlan({ title: "Spinach pie", cooked_at: "2026-12-08T10:00:00Z" }), makePlan({ title: "Spinach pie", kind: "eating_out" }), makePlan({ title: "Spinach pie", day: "2026-12-01" })])
        expect(toUseUp([dish], new Map(), k, TODAY, "2026-12-13")).toHaveLength(1);
    });
    it("with no use-by date, flags fresh food it expects to be finished soon", () => {
      const bread = makeItem({ name: "Bread", category: "Bakery", purchase_date: "2026-11-28", usage_days: 10 });
      const fresh = makeItem({ name: "Lettuce", category: "Produce", purchase_date: "2026-12-08" });
      expect(toUseUp([], new Map(), kit(bread, fresh), TODAY, "2026-12-13").map((u) => [u.item.name, u.by])).toEqual([["Bread", null]]);
    });
    it("shows at most six", () => {
      const k = kit(...Array.from({ length: 10 }, (_, i) => makeItem({ name: `Item ${i}`, expiry_date: "2026-12-10" })));
      expect(toUseUp([], new Map(), k, TODAY, "2026-12-13")).toHaveLength(6);
    });
    it("is empty when nothing is in stock", () => expect(toUseUp([], new Map(), kit(makeItem({ quantity: 0, expiry_date: "2026-12-10" })), TODAY, "2026-12-13")).toEqual([]));
  });

  describe("defrostFor", () => {
    const peas = makeItem({ name: "Peas", location: "freezer" }), mince = makeItem({ name: "Mince", location: "freezer" }), onion = makeItem({ name: "Onion" });
    const r1 = makeRecipe({ ingredients: [makeIngredient({ name: "Peas", item_id: peas.id }), makeIngredient({ name: "Onion", item_id: onion.id })] });
    const r2 = makeRecipe({ ingredients: [makeIngredient({ name: "Peas", item_id: peas.id }), makeIngredient({ name: "Mince", item_id: mince.id })] });
    const k = kit(peas, mince, onion);
    it("lists frozen ingredients that a day's dishes need, with the dishes", () => {
      const entries = [makePlan({ day: "2026-12-09", title: "Pie", recipe_id: r1.id }), makePlan({ day: "2026-12-09", title: "Bolognese", recipe_id: r2.id })];
      const out = defrostFor(entries, "2026-12-09", recipes(r1, r2), k);
      expect(out.map((d) => d.item.name).sort()).toEqual(["Mince", "Peas"]);
      expect(out.find((d) => d.item.name === "Peas")!.dishes).toEqual(["Pie", "Bolognese"]);
      expect(out.find((d) => d.item.name === "Mince")!.dishes).toEqual(["Bolognese"]);
    });
    it("ignores other days, cooked dishes, typed-in dishes and unknown recipes", () => {
      const entries = [
        makePlan({ day: "2026-12-10", recipe_id: r1.id }), makePlan({ day: "2026-12-09", recipe_id: r1.id, cooked_at: "2026-12-09T10:00:00Z" }),
        makePlan({ day: "2026-12-09", recipe_id: null }), makePlan({ day: "2026-12-09", recipe_id: "gone" }),
      ];
      expect(defrostFor(entries, "2026-12-09", recipes(r1), k)).toEqual([]);
    });
    it("doesn't list the same dish twice for one item", () => {
      const entries = [makePlan({ day: "2026-12-09", title: "Pie", recipe_id: r1.id }), makePlan({ day: "2026-12-09", title: "Pie", recipe_id: r1.id })];
      expect(defrostFor(entries, "2026-12-09", recipes(r1), k)[0].dishes).toEqual(["Pie"]);
    });
  });

  describe("weekShopping", () => {
    const rice = makeItem({ name: "Rice", quantity: 0 });
    const curry = makeRecipe({ title: "Curry", ingredients: [
      makeIngredient({ name: "Coconut milk", amount: "1 can" }), makeIngredient({ name: "Rice", amount: "1 cup", item_id: rice.id }),
      makeIngredient({ name: "Salt", basic: true }), makeIngredient({ name: "Chilli", optional: true }),
    ] });
    const stirfry = makeRecipe({ title: "Stir fry", ingredients: [makeIngredient({ name: "rice", amount: "2 cups" }), makeIngredient({ name: "Coconut milk", amount: "1 can" })] });
    const k = kit(rice);
    const entry = (o = {}) => makePlan({ day: "2026-12-10", meals: ["dinner"], ...o });
    const list = (...names: string[]): ListEntry[] => names.map((name) => ({ id: makeId(), added_by: null, item_id: null, name, quantity: 1, note: null, checked: false, auto_key: null, created_at: "x" }));

    it("combines what's missing across dishes: each ingredient once, with every meal it's for", () => {
      const w = weekShopping([entry({ recipe_id: curry.id }), entry({ day: "2026-12-12", recipe_id: stirfry.id, meals: ["lunch", "dinner"] })], recipes(curry, stirfry), k, [], TODAY);
      expect(w.dishes).toBe(2);
      expect(w.lines.map((l) => l.name)).toEqual(["Coconut Milk", "Rice"]);
      const coconut = w.lines[0];
      expect(coconut.amounts).toEqual(["1 can"]); // same amount isn't repeated
      expect(coconut.meals).toHaveLength(2);
      expect(coconut.meals[0]).toMatch(/dinner$/);
      expect(coconut.meals[1]).toMatch(/lunch & dinner$/);
      const riceLine = w.lines[1];
      expect(riceLine.amounts).toEqual(["1 cup", "2 cups"]);
      expect(riceLine.item?.id).toBe(rice.id); // finished since: linked to the kitchen item
    });
    it("leaves out basics and optional extras", () => {
      const w = weekShopping([entry({ recipe_id: curry.id })], recipes(curry), k, [], TODAY);
      expect(w.lines.map((l) => l.name)).not.toContain("Salt");
      expect(w.lines.map((l) => l.name)).not.toContain("Chilli");
    });
    it("skips cooked dishes, leftovers, eating out and days already past", () => {
      const skipped = [
        entry({ recipe_id: curry.id, cooked_at: "2026-12-08T10:00:00Z" }), entry({ recipe_id: curry.id, kind: "leftovers" }),
        entry({ recipe_id: curry.id, kind: "eating_out" }), entry({ recipe_id: curry.id, day: "2026-12-07" }),
      ];
      const w = weekShopping(skipped, recipes(curry), k, [], TODAY);
      expect(w).toMatchObject({ lines: [], dishes: 0, noRecipe: [], loading: 0 });
    });
    it("counts typed-in dishes (no recipe) and recipes that haven't loaded yet", () => {
      const typed = entry({ title: "Spinach pie", recipe_id: null });
      const w = weekShopping([typed, entry({ recipe_id: "not-loaded" })], new Map(), k, [], TODAY);
      expect(w.noRecipe).toEqual([typed]);
      expect(w.loading).toBe(1);
      expect(w.dishes).toBe(0);
    });
    it("marks what's already on the shopping list and puts the rest first", () => {
      const w = weekShopping([entry({ recipe_id: curry.id })], recipes(curry), k, list("Coconut milk"), TODAY); // matches "Coconut Milk" however it is cased
      expect(w.lines.map((l) => [l.name, l.onList])).toEqual([["Rice", false], ["Coconut Milk", true]]);
      expect(w.toAdd.map((l) => l.name)).toEqual(["Rice"]);
    });
    it("a similarly-named item on the list is not the same thing", () => {
      const w = weekShopping([entry({ recipe_id: curry.id })], recipes(curry), k, list("Coconut"), TODAY);
      expect(w.lines.find((l) => l.name === "Coconut Milk")!.onList).toBe(false);
    });
    it("doesn't ask you to buy what you have", () => {
      const have = makeItem({ name: "Coconut milk" });
      const w = weekShopping([entry({ recipe_id: curry.id })], recipes(curry), kit(rice, have), [], TODAY);
      expect(w.lines.map((l) => l.name)).toEqual(["Rice"]);
    });
  });
});
