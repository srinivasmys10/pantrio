import { describe, expect, it } from "vitest";
import { AISLES, aisleFor, foodInfo, guessPlacement, toneFor } from "@/lib/food";

describe("foodInfo (picture and category from a name)", () => {
  it("remembers answers, but a caller can't change the remembered one", () => {
    const a = foodInfo("Full Cream Milk");
    a.icon = "egg";
    expect(foodInfo("Full Cream Milk")).toEqual({ icon: "milk", category: "Dairy & Eggs" });
  });
  it.each([
    ["Full Cream Milk", "milk", "Dairy & Eggs"], ["Free Range Eggs", "egg", "Dairy & Eggs"], ["Cheddar Cheese", "cheese", "Dairy & Eggs"], ["Greek Yoghurt", "yoghurt", "Dairy & Eggs"],
    ["Almond Milk", "milk", "Dairy & Eggs"], ["Peanut Butter", "nut", "Pantry Staples"], ["Ice Cream", "icecream", "Frozen"], ["Frozen Peas", "frozen", "Frozen"],
    ["Tinned Tomatoes", "can", "Pantry Staples"], ["Toilet Paper", "clean", "Household"], ["Toothpaste", "care", "Personal Care"], ["Sourdough Loaf", "bread", "Bakery"],
    ["Chocolate Cake", "cake", "Bakery"], ["Green Tea", "coffee", "Beverages"], ["Steak", "beef", "Meat & Seafood"], ["Chicken Thighs", "chicken", "Meat & Seafood"],
    ["Bacon", "ham", "Meat & Seafood"], ["Salmon Fillets", "fish", "Meat & Seafood"], ["Prawns", "shell", "Meat & Seafood"], ["Basmati Rice", "grain", "Pantry Staples"],
    ["Spaghetti", "grain", "Pantry Staples"], ["Olive Oil", "oil", "Pantry Staples"], ["Baby Spinach", "leafy", "Produce"], ["Carrots", "carrot", "Produce"],
    ["Bananas", "banana", "Produce"], ["Cherry Tomatoes", "veg", "Produce"], ["Orange Juice", "citrus", "Produce"], ["Red Wine", "wine", "Beverages"],
  ])("%s -> %s, %s", (name, icon, category) => expect(foodInfo(name)).toEqual({ icon, category }));

  it("ignores case and punctuation", () => {
    expect(foodInfo("MILK!!").icon).toBe("milk");
    expect(foodInfo("  free-range   EGGS (12) ").icon).toBe("egg");
  });
  it("matches whole words where it matters (tea is not in steak or instead)", () => {
    expect(foodInfo("Steak").icon).toBe("beef");
    expect(foodInfo("Toilet Paper").icon).toBe("clean"); // not 'oil'
    expect(foodInfo("Instead").icon).toBe("basket");
  });
  it("falls back to the category's picture when the name isn't recognised, but doesn't invent a category", () => {
    expect(foodInfo("Mystery thing", "Produce")).toEqual({ icon: "leafy", category: null });
    expect(foodInfo("Mystery thing", "Beverages")).toEqual({ icon: "drink", category: null });
    expect(foodInfo("Mystery thing", "Nonsense")).toEqual({ icon: "basket", category: null });
    expect(foodInfo("Mystery thing", null)).toEqual({ icon: "basket", category: null });
    expect(foodInfo("")).toEqual({ icon: "basket", category: null });
  });
});

describe("rules that could clash", () => {
  it("cherry tomatoes are tomatoes, but cherries are still berries", () => {
    expect(foodInfo("Cherry Tomatoes")).toEqual({ icon: "veg", category: "Produce" });
    expect(foodInfo("Cherries").icon).toBe("berry");
    expect(foodInfo("Fresh Cherry").icon).toBe("berry");
    expect(foodInfo("Strawberries").icon).toBe("berry");
  });
  it("corn chips are a snack, but corn is still a vegetable", () => {
    expect(foodInfo("Corn Chips")).toEqual({ icon: "snack", category: "Snacks" });
    expect(aisleFor("Corn Chips")).toBe("Snacks & drinks");
    expect(guessPlacement("Corn Chips").category).toBe("Snacks");
    for (const name of ["Corn", "Sweetcorn", "Corn on the cob"]) expect(foodInfo(name), name).toEqual({ icon: "veg", category: "Produce" });
    expect(foodInfo("Popcorn").icon).toBe("snack");
  });
});

describe("a keyword only counts at the start of a word", () => {
  it.each([
    ["Pineapple", "berry"], ["Pineapple Juice", "berry"], ["Apple", "apple"], ["Green Apples", "apple"], ["Pears", "apple"], ["Watermelon", "berry"], ["Rockmelon", "berry"],
    ["Toilet Paper", "clean"], ["Hand Wash", "care"], ["Eggplant", "veg"], ["Goat Cheese", "cheese"], ["Potato Chips", "snack"], ["Bell Pepper", "veg"], ["Red Capsicum", "veg"],
    ["Blueberries", "berry"], ["Raspberries", "berry"], ["Strawberries", "berry"], ["Lemonade", "drink"], ["Lemon", "citrus"], ["Limes", "citrus"],
  ])("%s -> %s", (name, icon) => expect(foodInfo(name).icon).toBe(icon));
  it.each([["Pineapple", "apple"], ["Toilet Paper", "oil"], ["Licorice", "grain"], ["Goat Cheese", "grain"], ["Eggplant", "egg"], ["Lemonade", "citrus"]])("%s is not %s", (name, wrong) => expect(foodInfo(name).icon).not.toBe(wrong));
  it("uses the category's picture, or a basket, when it isn't sure", () => {
    expect(foodInfo("Pepper")).toEqual({ icon: "basket", category: null });
    expect(foodInfo("Black Pepper")).toEqual({ icon: "basket", category: null });
    expect(foodInfo("Pepper", "Pantry Staples").icon).toBe("grain");
    expect(foodInfo("Licorice").icon).toBe("basket");
  });
});

describe("toneFor", () => {
  it.each([
    ["Produce", /emerald/], ["Meat & Seafood", /rose/], ["Bakery", /amber/], ["Pantry Staples", /amber/], ["Snacks", /amber/], ["Frozen", /indigo/], ["Beverages", /indigo/],
    ["Household", /zinc/], ["Other", /zinc/], [null, /zinc/], [undefined, /zinc/], ["Nonsense", /zinc/],
  ])("%s", (category, colour) => expect(toneFor(category as string)).toMatch(colour));
  it("has a dark-mode version of every tone", () => {
    for (const c of ["Produce", "Meat & Seafood", "Bakery", "Frozen", "Other"]) expect(toneFor(c)).toMatch(/dark:/);
  });
});

describe("aisleFor (store mode)", () => {
  it("anything in the freezer is in the frozen aisle", () => expect(aisleFor("Peas", { category: "Produce", location: "freezer" })).toBe("Frozen"));
  it("uses the item's category", () => {
    expect(aisleFor("Anything", { category: "Produce", location: "fridge" })).toBe("Fruit & veg");
    expect(aisleFor("Anything", { category: "Beverages", location: "pantry" })).toBe("Snacks & drinks");
    expect(aisleFor("Anything", { category: "Personal Care", location: "other" })).toBe("Health & beauty");
  });
  it("works out the aisle from the name when there's no item or no useful category", () => {
    expect(aisleFor("Milk")).toBe("Dairy & eggs");
    expect(aisleFor("Toilet paper", null)).toBe("Household");
    expect(aisleFor("Bread", { category: "Other", location: "pantry" })).toBe("Bakery");
  });
  it("puts what it can't place in Other", () => {
    expect(aisleFor("xyzzy")).toBe("Other");
    expect(aisleFor("xyzzy", { category: "Nonsense", location: "pantry" })).toBe("Other");
  });
  it("every aisle it can return is a known aisle", () => {
    for (const name of ["Milk", "Bread", "Steak", "Rice", "Toothpaste", "Chips", "Ice cream", "Apple", "xyzzy"]) expect(AISLES).toContain(aisleFor(name));
    expect(AISLES).toHaveLength(10);
  });
});

describe("guessPlacement (where something typed in probably lives)", () => {
  it.each([
    ["Ice cream", "Frozen", "freezer"], ["Milk", "Dairy & Eggs", "fridge"], ["Chicken breast", "Meat & Seafood", "fridge"], ["Rice", "Pantry Staples", "pantry"],
    ["Banana", "Produce", "pantry"], ["Toilet paper", "Household", "pantry"], ["xyzzy", "Other", "pantry"],
  ])("%s -> %s in the %s", (name, category, location) => expect(guessPlacement(name)).toEqual({ category, location }));
});
