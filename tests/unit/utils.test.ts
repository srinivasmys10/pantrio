import { describe, expect, it, vi } from "vitest";
import {
  addDays, containsWords, daysUntil, emojiFor, expiryLabel, formatMoney, formatQty, isExpiringSoon, matchesQuery,
  mergeKey, nameKey, normalize, sameProduct, stockStatus, titleCase, toISODate, todayISO,
} from "@/lib/utils";

describe("normalize / nameKey / mergeKey", () => {
  it("lowercases, strips accents and punctuation, collapses spaces", () => {
    expect(normalize("  Crème   Fraîche!! ")).toBe("creme fraiche");
    expect(normalize("Mac & Cheese (500g)")).toBe("mac cheese 500g");
  });
  it("treats singular/plural and case as the same thing", () => {
    expect(nameKey("Tomatoes")).toBe(nameKey("tomato"));
    expect(nameKey("Eggs")).toBe(nameKey("egg"));
    expect(nameKey("Berries")).toBe(nameKey("Berry"));
    expect(nameKey("Peaches")).toBe(nameKey("peach"));
    expect(nameKey("Dishes")).toBe(nameKey("dish"));
  });
  it("leaves short words alone", () => {
    expect(nameKey("gas")).toBe("gas");
    expect(nameKey("oats")).toBe("oat");
  });
  it("mergeKey separates the same food in different places", () => {
    expect(mergeKey("Peas", "freezer")).not.toBe(mergeKey("Peas", "pantry"));
    expect(mergeKey("Peas", "freezer")).toBe(mergeKey("pea", "freezer"));
  });
});

describe("matchesQuery (search as you type)", () => {
  it.each([
    ["Tomatoes", "tom", true],
    ["Full Cream Milk", "cream mi", true],
    ["Full Cream Milk", "milk cream", true], // word order doesn't matter
    ["Tomatoes", "tomatos", true],
    ["Steak", "tea", false],
    ["Toilet Paper", "oil", false],
    ["Licorice", "rice", false],
    ["Anything", "", true],
    ["Anything", "   ", true],
    ["Café au lait", "cafe", true],
  ])("%s ~ %s -> %s", (text, q, want) => expect(matchesQuery(text, q)).toBe(want));
});

describe("containsWords / sameProduct (whole words, used when data changes)", () => {
  it.each([
    ["Peanut Butter", "Peas"], ["Toilet Paper", "Oil"], ["Steak", "Tea"], ["Eggplant", "Eggs"],
    ["Popcorn", "Corn"], ["Licorice", "Rice"], ["Hamburger Buns", "Ham"], ["Peaches", "Pear"], ["Pancake mix", "Pan"],
  ])("%s does not contain %s", (text, words) => {
    expect(containsWords(text, words)).toBe(false);
    expect(sameProduct(text, words)).toBe(false);
  });
  it.each([
    ["Full Cream Milk", "Milk"], ["Tomatoes", "Tomato"], ["Free Range Eggs", "egg"], ["Basmati Rice", "rice"], ["Cheddar Cheese Block", "cheese block"],
  ])("%s contains %s", (text, words) => expect(containsWords(text, words)).toBe(true));
  it("is directional: the shorter name must be the 'words'", () => {
    expect(containsWords("Milk", "Full Cream Milk")).toBe(false);
    expect(sameProduct("Milk", "Full Cream Milk")).toBe(true);
  });
  it("never matches an empty or symbol-only phrase (so a bad call can't match everything)", () => {
    expect(containsWords("Milk", "")).toBe(false);
    expect(containsWords("Milk", " !! ")).toBe(false);
    expect(sameProduct("", "")).toBe(false);
  });
});

describe("stockStatus", () => {
  it.each([
    [0, 1, "out"], [-2, 1, "out"], [1, 1, "low"], [0.5, 1, "low"], [2, 1, "ok"], [1, null, "ok"], ["3" as unknown as number, 2, "ok"],
  ])("qty %s threshold %s -> %s", (quantity, low_threshold, want) => expect(stockStatus({ quantity, low_threshold } as never)).toBe(want));
});

describe("dates (local time, not UTC)", () => {
  it("toISODate pads and uses local fields", () => expect(toISODate(new Date(2026, 0, 5, 23, 59))).toBe("2026-01-05"));
  it("todayISO follows the clock", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 11, 8, 0, 5));
    expect(todayISO()).toBe("2026-12-08");
    vi.setSystemTime(new Date(2026, 11, 8, 23, 55));
    expect(todayISO()).toBe("2026-12-08");
  });
  it.each([
    ["2026-12-08", 1, "2026-12-09"], ["2026-12-31", 1, "2027-01-01"], ["2026-03-01", -1, "2026-02-28"],
    ["2028-02-28", 1, "2028-02-29"], ["2026-12-08", 0, "2026-12-08"], ["2026-12-08", 400, "2028-01-12"], ["2026-01-31", 30, "2026-03-02"],
  ])("addDays(%s, %i) = %s", (d, n, want) => expect(addDays(d, n)).toBe(want));
  it("daysUntil counts whole local days and ignores the time of day", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 11, 8, 23, 59));
    expect(daysUntil("2026-12-08")).toBe(0);
    expect(daysUntil("2026-12-09")).toBe(1);
    expect(daysUntil("2026-12-01")).toBe(-7);
    expect(daysUntil(null)).toBeNull();
    expect(daysUntil("")).toBeNull();
  });
  it("copes with daylight-saving changes", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 9, 3, 12)); // around Sydney's October change
    expect(daysUntil("2026-10-10")).toBe(7);
  });
});

describe("expiry", () => {
  const at = (d: string) => { vi.useFakeTimers(); vi.setSystemTime(new Date(2026, 11, 8, 12)); return d; };
  it("isExpiringSoon: within 3 days and still in stock", () => {
    at("");
    expect(isExpiringSoon({ expiry_date: "2026-12-11", quantity: 1 })).toBe(true);
    expect(isExpiringSoon({ expiry_date: "2026-12-12", quantity: 1 })).toBe(false);
    expect(isExpiringSoon({ expiry_date: "2026-12-05", quantity: 1 })).toBe(true); // already expired counts
    expect(isExpiringSoon({ expiry_date: "2026-12-09", quantity: 0 })).toBe(false); // nothing left to expire
    expect(isExpiringSoon({ expiry_date: null, quantity: 5 })).toBe(false);
  });
  it("expiryLabel picks the right words and colour", () => {
    at("");
    expect(expiryLabel(null)).toBeNull();
    expect(expiryLabel("2026-12-05")).toEqual({ text: "Expired 3d ago", tone: "red" });
    expect(expiryLabel("2026-12-08")).toEqual({ text: "Expires today", tone: "red" });
    expect(expiryLabel("2026-12-10")).toEqual({ text: "2d left", tone: "amber" });
    expect(expiryLabel("2026-12-11")).toEqual({ text: "3d left", tone: "amber" });
    expect(expiryLabel("2026-12-12")).toEqual({ text: "4d left", tone: "zinc" });
    expect(expiryLabel("2027-01-07")).toEqual({ text: "30d left", tone: "zinc" });
    expect(expiryLabel("2027-01-08")?.text).toMatch(/^Exp /);
  });
});

describe("formatting", () => {
  it("formatQty drops needless decimals and rounds to 2 places", () => {
    expect(formatQty(3)).toBe("3");
    expect(formatQty(1.5)).toBe("1.5");
    expect(formatQty(0.333333)).toBe("0.33");
    expect(formatQty("2" as unknown as number)).toBe("2");
  });
  it("titleCase capitalises each word", () => expect(titleCase("full cream milk")).toBe("Full Cream Milk"));
  it("formatMoney shows a dash for missing or invalid amounts", () => {
    for (const v of [null, undefined, "", "abc", NaN, Infinity]) expect(formatMoney(v as never)).toBe("—");
    expect(formatMoney(12.5)).toMatch(/12\.50/);
    expect(formatMoney("3")).toMatch(/3\.00/);
    expect(formatMoney(0)).toMatch(/0\.00/);
  });
});

describe("emojiFor", () => {
  it("gives the same answer when asked again (it's remembered)", () => {
    expect(emojiFor("Free Range Eggs")).toBe(emojiFor("Free Range Eggs"));
    expect(emojiFor("Mystery item", "Frozen")).toBe("🧊");
    expect(emojiFor("Mystery item")).toBe("🛒"); // a different category is a different answer
  });
  it.each([["Free Range Eggs", "🥚"], ["Full Cream Milk", "🥛"], ["Cherry Tomatoes", "🍅"], ["Green Tea", "🍵"], ["Ice Cream", "🍨"]])("%s -> %s", (n, want) => expect(emojiFor(n)).toBe(want));
  it("falls back to the category, then to a basket", () => {
    expect(emojiFor("Mystery item", "Frozen")).toBe("🧊");
    expect(emojiFor("Mystery item", "Nope")).toBe("🛒");
    expect(emojiFor("Mystery item")).toBe("🛒");
  });

  describe("a keyword only counts at the start of a word", () => {
    it.each([
      ["Pineapple", "🍍"], ["Pineapple Juice", "🍍"], ["Apple", "🍎"], ["Green Apples", "🍎"], ["Apple Juice", "🍎"], ["Pear", "🍐"],
      ["Toilet Paper", "🧻"], ["Paper Towels", "🧻"], ["Tissues", "🧻"], ["Oil", "🫒"], ["Olive Oil", "🫒"],
      ["Eggplant", "🍆"], ["Eggs", "🥚"], ["Rice", "🍚"], ["Oats", "🥣"], ["Corn", "🌽"], ["Popcorn", "🍿"], ["Watermelon", "🍉"],
      ["Blueberries", "🍓"], ["Strawberry", "🍓"], ["Raspberries", "🍓"], ["Goat Cheese", "🧀"], ["Bunch of Bananas", "🍌"], ["Lemon", "🍋"], ["Limes", "🍋"],
      ["Steak", "🥩"], ["Tea", "🍵"], ["Potato Chips", "🥔"], ["Dishwashing Liquid", "🧴"], ["Hand Wash", "🧴"], ["Salted Butter", "🧈"], ["Peanut Butter", "🥜"],
    ])("%s -> %s", (name, want) => expect(emojiFor(name)).toBe(want));

    it.each([
      ["Pineapple", "🍎"], ["Toilet Paper", "🫒"], ["Licorice", "🍚"], ["Goat Cheese", "🥣"], ["Eggplant", "🥚"], ["Chipotle Sauce", "🥔"], ["Steak", "🍵"], ["Popcorn", "🌽"],
    ])("%s is not %s", (name, wrong) => expect(emojiFor(name)).not.toBe(wrong));
  });

  describe("when it isn't sure it uses the default", () => {
    it.each(["Pepper", "Black Pepper", "Ground Pepper", "Mystery Item", "Lemonade", "Licorice", "Chipotle Sauce"])("%s", (name) => expect(emojiFor(name)).toBe("🛒"));
    it("or the category's emoji when there is one", () => {
      expect(emojiFor("Pepper", "Pantry Staples")).toBe("🥫");
      expect(emojiFor("Pepper", "Produce")).toBe("🥦");
    });
    it("a pepper is only a bell pepper when it says so", () => {
      for (const name of ["Bell Pepper", "Red Peppers", "Green Pepper", "Capsicum", "Red Capsicum"]) expect(emojiFor(name), name).toBe("🫑");
    });
  });
});
