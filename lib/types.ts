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
  receipt_id: string | null;
  last_store: string | null; // where you last bought it (optional)
  last_price: number | null; // what you last paid per pack / per kg (optional)
  created_at: string;
  updated_at: string;
};

/** Item columns that can be edited directly. */
export type ItemFields = Pick<
  Item,
  "name" | "category" | "unit" | "location" | "low_threshold" | "purchase_date" | "expiry_date" | "receipt_id" | "last_store" | "last_price"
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
  created_at: string;
};
