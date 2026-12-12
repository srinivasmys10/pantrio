export const LOCATIONS = ["fridge", "freezer", "pantry", "other"] as const;
export type StorageLocation = (typeof LOCATIONS)[number];

export const LOCATION_LABEL: Record<StorageLocation, string> = {
  fridge: "Fridge",
  freezer: "Freezer",
  pantry: "Pantry",
  other: "Other",
};

export const CATEGORIES = [
  "Produce",
  "Dairy & Eggs",
  "Meat & Seafood",
  "Bakery",
  "Pantry Staples",
  "Frozen",
  "Snacks",
  "Beverages",
  "Household",
  "Personal Care",
  "Other",
] as const;
export type Category = (typeof CATEGORIES)[number];

export type Item = {
  id: string;
  household_id?: string; // filled in by the database
  user_id: string | null; // who added it
  name: string;
  category: string;
  quantity: number;
  unit: string | null;
  location: StorageLocation;
  low_threshold: number;
  purchase_date: string | null;
  expiry_date: string | null;
  barcode: string | null;
  image_url?: string | null; // product photo (from the barcode lookup)
  receipt_id: string | null;
  last_store: string | null; // where you last bought it (optional)
  last_price: number | null; // what you last paid per pack / per kg (optional)
  /** How it's used up: null = automatic from category & size (see lib/stock.ts) */
  tracking: Tracking | null;
  /** Staples only: 1 Full, 0.5 Half, 0.25 Low, 0 Out (as last confirmed) */
  level: number | null;
  /** Last time someone confirmed what's left (bought it, checked it, set the level) */
  confirmed_at: string | null;
  /** Typical days between purchases, learned from history (null until 3 purchases) */
  usage_days: number | null;
  usage_samples: number;
  /** Removed from the shopping list by hand: don't auto-add again until the next purchase */
  list_dismissed_at: string | null;
  created_at: string;
  updated_at: string;
};

/** perishable: a new one replaces the old · staple: track Full/Half/Low/Out · count: packs add up */
export type Tracking = "perishable" | "staple" | "count";

/** Item columns that can be edited directly. */
export type ItemFields = Pick<
  Item,
    | "name"
  | "category"
  | "unit"
  | "location"
  | "low_threshold"
  | "purchase_date"
  | "expiry_date"
  | "receipt_id"
  | "last_store"
  | "last_price"
  | "tracking"
  | "level"
  | "confirmed_at"
  | "list_dismissed_at"
  | "barcode"
  | "image_url"
>;

export type NewItem = {
  name: string;
  category: string;
  quantity: number;
  unit: string | null;
  location: StorageLocation;
  expiry_date: string | null;
  low_threshold?: number;
  purchase_date?: string | null;
  receipt_id?: string | null;
  /** Optional purchase details, recorded in the item's purchase history */
  store?: string | null;
  price?: number | null; // per pack / per kg
  total_price?: number | null; // for the whole line; defaults to price x quantity
  tracking?: Tracking | null;
  level?: number | null; // staples
  barcode?: string | null;
  image_url?: string | null;
};

/** One row of purchase history: every receipt line or manual add with its store and price. */
export type Purchase = {
  id: string;
  household_id?: string;
  user_id: string | null; // who bought it
  item_id: string | null;
  item_name: string;
  category: string | null; // copied from the item, for the spending dashboard
  store: string | null;
  quantity: number;
  unit: string | null;
  unit_price: number | null;
  total_price: number | null;
  purchased_on: string;
  receipt_id: string | null;
  created_at: string;
};

export type ScannedItem = {
  raw_text: string;
  name: string;
  quantity: number;
  unit: string | null;
  price: number | null;
  category: string;
  location: StorageLocation;
};

export type ScanResult = {
  store: string | null;
  date: string | null;
  total: number | null;
  items: ScannedItem[];
};

/** One line on the shared shopping list. */
export type ListEntry = {
  id: string;
  household_id?: string;
  added_by: string | null;
  item_id: string | null; // linked inventory item, if any
  name: string;
  quantity: number;
  note: string | null;
  checked: boolean; // ticked off / in the trolley
  auto_key: string | null; // set when Pantrio added it because the item is (probably) finished
  created_at: string;
};

/** Weekly menu (meal_plan table). */
export type Meal = "breakfast" | "lunch" | "dinner";
export type PlanKind = "recipe" | "custom" | "leftovers" | "eating_out";

export type PlanEntry = {
  id: string;
  household_id?: string;
  day: string; // YYYY-MM-DD, a calendar day
  meals: Meal[]; // not chosen = ["lunch", "dinner"]: one dish for both
  kind: PlanKind;
  recipe_id: string | null; // null for a dish typed in, or if the recipe was deleted
  title: string; // copied from the recipe, so the plan still reads right without it
  emoji: string | null;
  note: string | null;
  position: number; // order within the day
  cook_id: string | null;
  cooked_at: string | null;
  added_by: string | null;
  created_at: string;
  updated_at?: string;
};

export type PlanPatch = Partial<Pick<PlanEntry, "day" | "meals" | "title" | "emoji" | "note" | "position" | "recipe_id" | "kind" | "cook_id" | "cooked_at">>;

/** One ingredient of a suggested recipe. Whether you have it is worked out live from the kitchen. */
export type RecipeIngredient = {
  name: string;
  amount: string | null;
  item_id: string | null; // kitchen item it was matched to when suggested
  item_name: string | null;
  basic: boolean; // water, salt, pepper, oil: assumed unless you're out
  optional: boolean;
};

export type Recipe = {
  id: string;
  household_id?: string;
  created_by: string | null;
  batch_id: string; // recipes suggested together
  title: string;
  summary: string | null;
  emoji: string | null;
  minutes: number | null;
  servings: number | null;
  ingredients: RecipeIngredient[];
  steps: string[];
  tags: string[];
  based_on: string[]; // fresh items it was suggested for
  saved: boolean; // saved recipes are kept forever; others are deleted after 8 weeks
  saved_by: string | null;
  saved_at: string | null;
  cooked_count: number; // times someone said "I cooked this"
  last_cooked_at: string | null;
  source?: RecipeSource; // where it came from (older databases: missing = "ai")
  /** "Cooking for Engineers" card, made on request (lib/engineer-card.ts). Untrusted: read it with readCard(). */
  engineer_card?: unknown;
  created_at: string;
};

/** ai: a suggested idea · dictated: your own, said out loud or typed · photo: your own, read from a photo */
export type RecipeSource = "ai" | "dictated" | "photo";

/** A recipe read from what you dictated, before you check and save it (app/api/recipes/dictate). */
export type DictatedDraft = {
  title: string;
  emoji: string | null;
  summary: string | null;
  minutes: number | null;
  servings: number | null;
  tags: string[];
  ingredients: RecipeIngredient[];
  steps: string[];
};

export type RecipePrefs = { quick: boolean; vegetarian: boolean; noExtras: boolean };
