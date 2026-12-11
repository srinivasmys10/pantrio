/**
 * What kind of food something is, from its name: the icon to draw and a likely category
 * (used for aisles in store mode and for things typed into the shopping list).
 */

export type FoodIconKey =
  | "milk" | "egg" | "cheese" | "yoghurt" | "bread" | "apple" | "banana" | "citrus" | "grape" | "berry"
  | "carrot" | "leafy" | "veg" | "bean" | "nut" | "beef" | "chicken" | "ham" | "fish" | "shell" | "grain"
  | "soup" | "can" | "oil" | "coffee" | "drink" | "wine" | "beer" | "icecream" | "frozen" | "snack"
  | "candy" | "cookie" | "cake" | "pizza" | "sandwich" | "herb" | "tofu" | "clean" | "care" | "basket";

import { atWordStart } from "./utils";

const RAW_RULES: [RegExp, FoodIconKey, string][] = [
  [/ice ?cream|gelato|sorbet/, "icecream", "Frozen"],
  [/frozen|ice cubes?/, "frozen", "Frozen"],
  [/diced|canned|tinned|\btins?\b|\bcans?\b|baked beans|passata|chickpeas|kidney beans|lentils/, "can", "Pantry Staples"],
  [/toilet|tissue|paper towel|detergent|dishwash|laundry|bleach|cleaner|sponge|bin bags?|\bfoil\b|cling|plastic wrap|baking paper/, "clean", "Household"],
  [/shampoo|conditioner|soap|toothpaste|deodorant|razor|body wash|hand wash|sunscreen|moisturi/, "care", "Personal Care"],
  [/peanut butter|nut butter|almond butter|nutella/, "nut", "Pantry Staples"],
  [/coconut milk|almond milk|oat milk|soy milk|milk/, "milk", "Dairy & Eggs"],
  [/eggs?\b/, "egg", "Dairy & Eggs"],
  [/cheese|feta|parmesan|cheddar|mozzarella|halloumi|ricotta|brie/, "cheese", "Dairy & Eggs"],
  [/yoghurt|yogurt|cream|butter|custard|sour cream/, "yoghurt", "Dairy & Eggs"],
  [/bread|loaf|sourdough|baguette|\brolls?\b|\bbuns?\b|\bwraps?\b|tortilla|pita|croissant|bagel|muffin/, "bread", "Bakery"],
  [/cake|brownie|donut|doughnut/, "cake", "Bakery"],
  [/chips|crisps|popcorn|pretzel/, "snack", "Snacks"],
  [/apples?\b|pears?\b/, "apple", "Produce"],
  [/banana/, "banana", "Produce"],
  [/lemon\b|lemons\b|limes?\b|orange|mandarin|grapefruit/, "citrus", "Produce"],
  [/grape/, "grape", "Produce"],
  [/\w*berr|cherr(?!y tomato)|plum|peach|nectarine|apricot|mango|kiwi|\w*melon|pineapple/, "berry", "Produce"],
  [/carrot|beetroot|potato|sweet potato|parsnip|radish|onion|garlic|ginger/, "carrot", "Produce"],
  [/lettuce|spinach|kale|cabbage|bok choy|broccoli|zucchini|courgette|cucumber|celery|leek|silverbeet|rocket/, "leafy", "Produce"],
  [/basil|coriander|parsley|mint|herb|dill|thyme|rosemary/, "herb", "Produce"],
  [/tomato|mushroom|capsicum|bell peppers?|eggplant|\bcorn\b(?! chips)|sweetcorn|avocado|pumpkin|cauliflower|salad|asparagus|green beans?|snow peas|\bpeas?\b/, "veg", "Produce"],
  [/tofu|tempeh/, "tofu", "Dairy & Eggs"],
  [/almond|cashew|walnut|peanut|pistachio|\bnuts?\b|\bseeds?\b/, "nut", "Pantry Staples"],
  [/chicken|turkey|drumstick|wings?\b/, "chicken", "Meat & Seafood"],
  [/\bham\b|bacon|salami|prosciutto|sausage/, "ham", "Meat & Seafood"],
  [/beef|steak|mince|lamb|pork|veal/, "beef", "Meat & Seafood"],
  [/prawn|shrimp|mussel|oyster|squid|calamari|crab/, "shell", "Meat & Seafood"],
  [/fish|salmon|tuna|cod|barramundi|snapper|sardine/, "fish", "Meat & Seafood"],
  [/rice\b|flour|oats?\b|pasta|penne|spaghetti|noodle|cereal|quinoa|couscous|muesli|polenta|sugar/, "grain", "Pantry Staples"],
  [/soup|stock|broth/, "soup", "Pantry Staples"],
  [/\boil\b|vinegar|sauce|ketchup|mayo|mustard|honey|syrup|\bjam\b|spread|\bsoy\b/, "oil", "Pantry Staples"],
  [/coffee|\btea\b|cocoa|milo/, "coffee", "Beverages"],
  [/wine|prosecco|champagne/, "wine", "Beverages"],
  [/beer|cider/, "beer", "Beverages"],
  [/juice|\bwater\b|soda|\bcola\b|lemonade|kombucha|drink/, "drink", "Beverages"],
  [/chocolate|lolly|lollies|candy|gum/, "candy", "Snacks"],
  [/biscuit|cookie|cracker/, "cookie", "Snacks"],
  [/pizza/, "pizza", "Frozen"],
  [/sandwich/, "sandwich", "Other"],
];

// Each keyword must start a word ("apple" is not in "pineapple", "oil" is not in "toilet").
const RULES = RAW_RULES.map(([re, icon, cat]) => [atWordStart(re), icon, cat] as [RegExp, FoodIconKey, string]);

const BY_CATEGORY: Record<string, FoodIconKey> = {
  Produce: "leafy",
  "Dairy & Eggs": "milk",
  "Meat & Seafood": "beef",
  Bakery: "bread",
  "Pantry Staples": "grain",
  Frozen: "frozen",
  Snacks: "snack",
  Beverages: "drink",
  Household: "clean",
  "Personal Care": "care",
  Other: "basket",
};

const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9 ]+/g, " ");

type FoodInfo = { icon: FoodIconKey; category: string | null };
// Same name, same answer: remembered, so every tile doesn't run ~40 regexes on every render.
const infoCache = new Map<string, FoodInfo>();

export function foodInfo(name: string, category?: string | null): FoodInfo {
  const key = `${category ?? ""}\u0000${name}`;
  const hit = infoCache.get(key);
  if (hit) return { ...hit }; // a copy, so a caller can never change the cached answer
  const n = norm(name);
  const rule = RULES.find(([re]) => re.test(n));
  const info: FoodInfo = rule ? { icon: rule[1], category: rule[2] } : { icon: BY_CATEGORY[category ?? ""] ?? "basket", category: null };
  if (infoCache.size >= 2000) infoCache.clear();
  infoCache.set(key, info);
  return { ...info };
}

/** Background tint for an item's picture, by category. */
export function toneFor(category?: string | null) {
  switch (category) {
    case "Produce":
      return "bg-emerald-50 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300";
    case "Meat & Seafood":
      return "bg-rose-50 text-rose-700 dark:bg-rose-500/15 dark:text-rose-300";
    case "Bakery":
    case "Pantry Staples":
    case "Snacks":
      return "bg-amber-50 text-amber-800 dark:bg-amber-500/15 dark:text-amber-300";
    case "Frozen":
    case "Beverages":
      return "bg-indigo-50 text-indigo-700 dark:bg-indigo-500/15 dark:text-indigo-300";
    default:
      return "bg-zinc-100 text-zinc-700 dark:bg-zinc-800 dark:text-zinc-200";
  }
}

/* ---------------------------------------------------------------- aisles (store mode) */

export const AISLES = [
  "Fruit & veg",
  "Bakery",
  "Meat & seafood",
  "Dairy & eggs",
  "Pantry",
  "Snacks & drinks",
  "Frozen",
  "Household",
  "Health & beauty",
  "Other",
] as const;
export type Aisle = (typeof AISLES)[number];

const AISLE_BY_CATEGORY: Record<string, Aisle> = {
  Produce: "Fruit & veg",
  Bakery: "Bakery",
  "Meat & Seafood": "Meat & seafood",
  "Dairy & Eggs": "Dairy & eggs",
  "Pantry Staples": "Pantry",
  Snacks: "Snacks & drinks",
  Beverages: "Snacks & drinks",
  Frozen: "Frozen",
  Household: "Household",
  "Personal Care": "Health & beauty",
};

export function aisleFor(name: string, item?: { category: string; location: string } | null): Aisle {
  if (item?.location === "freezer") return "Frozen";
  const category = item?.category && item.category !== "Other" ? item.category : foodInfo(name).category;
  return (category && AISLE_BY_CATEGORY[category]) || "Other";
}

/** A likely category and storage spot for something typed in by name. */
export function guessPlacement(name: string): { category: string; location: "fridge" | "freezer" | "pantry" } {
  const category = foodInfo(name).category ?? "Other";
  const location =
    category === "Frozen" ? "freezer" : category === "Dairy & Eggs" || category === "Meat & Seafood" ? "fridge" : "pantry";
  return { category, location };
}
