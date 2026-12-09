import { beforeEach, describe, expect, it, vi } from "vitest";
import { fakeQueryClient, type FakeQueryClient } from "../helpers/hook-mocks";
import { makeItem } from "../helpers/factories";

let qc: FakeQueryClient;
let userId: string | undefined;
const from = vi.fn();
vi.mock("react", async (orig) => ({ ...(await orig<typeof import("react")>()), useMemo: (fn: () => unknown) => fn() }));
vi.mock("@tanstack/react-query", () => ({ useQuery: vi.fn(), useQueryClient: () => qc }));
vi.mock("@/lib/auth", () => ({ useAuth: () => ({ user: userId ? { id: userId } : null }) }));
vi.mock("@/lib/supabase", () => ({ supabase: { from: (...a: unknown[]) => from(...a), rpc: vi.fn(), auth: { getSession: vi.fn() }, channel: vi.fn() } }));

import { ITEMS_KEY, aliasKey, loadAliases, saveAliases, useInventory } from "@/lib/inventory";
import { readOps, type Op } from "@/lib/offline";
import type { Item, NewItem } from "@/lib/types";

let n = 0;
let inv: ReturnType<typeof useInventory>;
const setup = (items: Item[] = []) => {
  userId = `inv-user-${++n}`;
  qc = fakeQueryClient();
  qc.seed(ITEMS_KEY, items);
  inv = useInventory();
};
const ops = () => readOps(userId!);
const kinds = () => ops().map((o) => o.kind);
const opsOf = <K extends Op["kind"]>(kind: K) => ops().filter((o): o is Extract<Op, { kind: K }> => o.kind === kind);
const cached = () => qc.read<Item[]>(ITEMS_KEY);
const row = (o: Partial<NewItem> = {}): NewItem => ({
  name: "Milk", category: "Dairy & Eggs", quantity: 1, unit: null, location: "fridge", low_threshold: 0, expiry_date: null, ...o,
}) as NewItem;

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date(2026, 11, 8, 12));
  from.mockReset();
  setup();
});

describe("add: new items", () => {
  it("creates the item, shows it straight away, and records the purchase", () => {
    expect(inv.add([row({ name: "  Milk  ", quantity: 2, unit: "2 L", expiry_date: "2026-12-20" })])).toEqual({ inserted: 1, merged: 0 });
    const [ins] = opsOf("insert");
    expect(ins.row).toMatchObject({
      user_id: userId, name: "Milk", category: "Dairy & Eggs", quantity: 2, unit: "2 L", location: "fridge", low_threshold: 0, purchase_date: "2026-12-08",
      expiry_date: "2026-12-20", barcode: null, image_url: null, receipt_id: null, last_store: null, last_price: null, tracking: null, usage_days: null, usage_samples: 0,
    });
    expect(ins.row.id).toMatch(/^[0-9a-f-]{36}$/);
    expect(cached().map((i) => i.name)).toEqual(["Milk"]);
    expect(opsOf("purchase")).toHaveLength(1);
  });
  it("records the purchase with its store, price, date and receipt", () => {
    inv.add([row({ quantity: 2, price: 3.5, store: "  Coles   Metro ", purchase_date: "2026-12-05", receipt_id: "rc1" })]);
    const [p] = opsOf("purchase");
    expect(p.row).toMatchObject({ item_name: "Milk", store: "Coles Metro", quantity: 2, unit_price: 3.5, total_price: 7, purchased_on: "2026-12-05", receipt_id: "rc1", user_id: userId });
    expect(p.itemId).toBe(p.row.item_id);
  });
  it("uses the receipt's line total when there is one", () => {
    inv.add([row({ quantity: 3, price: 1.1, total_price: 3 })]);
    expect(opsOf("purchase")[0].row).toMatchObject({ unit_price: 1.1, total_price: 3 });
  });
  it("works out the total from the price and quantity, to the cent", () => {
    inv.add([row({ quantity: 3, price: 1.1 })]);
    expect(opsOf("purchase")[0].row.total_price).toBe(3.3);
  });
  it("only believes believable money", () => {
    inv.add([row({ name: "A", price: -2 }), row({ name: "B", price: NaN }), row({ name: "C", price: null }), row({ name: "D", price: 0 }), row({ name: "E", price: 2.456 })]);
    const prices = Object.fromEntries(opsOf("insert").map((o) => [o.row.name, o.row.last_price]));
    expect(prices).toEqual({ A: null, B: null, C: null, D: 0, E: 2.46 });
  });
  it("cleans up the store name: trimmed, one space between words, 80 characters", () => {
    inv.add([row({ store: "  A   B  " }), row({ name: "X", store: "s".repeat(200) }), row({ name: "Y", store: "   " })]);
    const stores = opsOf("insert").map((o) => o.row.last_store);
    expect(stores).toEqual(["A B", "s".repeat(80), null]);
  });
  it("skips lines with no name, and treats a bad quantity as none", () => {
    inv.add([row({ name: "   " }), row({ name: "" }), row({ name: "A", quantity: -5 }), row({ name: "B", quantity: NaN }), row({ name: "C", quantity: "2" as unknown as number })]);
    expect(opsOf("insert").map((o) => [o.row.name, o.row.quantity])).toEqual([["A", 0], ["B", 0], ["C", 2]]);
  });
  it("a purchase is only recorded when something was bought or priced", () => {
    inv.add([row({ name: "A", quantity: 0 }), row({ name: "B", quantity: 0, price: 2 }), row({ name: "C", quantity: 1 })]);
    expect(opsOf("purchase").map((o) => o.row.item_name)).toEqual(["B", "C"]);
  });
  it("does nothing when signed out", () => {
    userId = undefined;
    inv = useInventory();
    expect(inv.add([row()])).toEqual({ inserted: 0, merged: 0 });
    expect(cached()).toEqual([]);
  });
  it("sends items to the server before their purchase history", () => {
    inv.add([row({ name: "A", price: 1 }), row({ name: "B", price: 1 })]);
    expect(kinds()).toEqual(["insert", "insert", "purchase", "purchase"]);
  });

  describe("staples (tracked by level)", () => {
    const rice = (o: Partial<NewItem> = {}) => row({ name: "Rice", category: "Pantry Staples", unit: "1kg", location: "pantry", ...o });
    it("start Full, or Out if there's none", () => {
      inv.add([rice(), rice({ name: "Flour", quantity: 0 })]);
      expect(opsOf("insert").map((o) => o.row.level)).toEqual([1, 0]);
    });
    it("keep a level you chose", () => {
      inv.add([rice({ level: 0.5 })]);
      expect(opsOf("insert")[0].row.level).toBe(0.5);
    });
    it("fresh food has no level", () => {
      inv.add([row({ category: "Produce", name: "Spinach" })]);
      expect(opsOf("insert")[0].row.level).toBeNull();
    });
    it("tracking can be chosen explicitly", () => {
      inv.add([row({ name: "Beans", category: "Snacks", unit: null, tracking: "staple" })]);
      expect(opsOf("insert")[0].row).toMatchObject({ tracking: "staple", level: 1 });
    });
  });

  describe("two lines for the same thing in one go", () => {
    it("become one item with the quantities added, and two purchases", () => {
      expect(inv.add([row({ quantity: 1, price: 2, store: "A" }), row({ quantity: 2, price: 2.5, store: "B" })])).toEqual({ inserted: 1, merged: 0 });
      expect(opsOf("insert")).toHaveLength(1);
      expect(opsOf("insert")[0].row).toMatchObject({ quantity: 3, last_price: 2.5, last_store: "B" });
      expect(opsOf("purchase")).toHaveLength(2);
      expect(opsOf("purchase")[0].itemId).toBe(opsOf("purchase")[1].itemId);
    });
    it("even if spelled differently (plural, case)", () => {
      inv.add([row({ name: "Tomatoes", location: "fridge" }), row({ name: "tomato", location: "fridge" })]);
      expect(opsOf("insert")).toHaveLength(1);
    });
    it("but the same food in two places stays two items", () => {
      inv.add([row({ name: "Peas", location: "freezer" }), row({ name: "Peas", location: "pantry" })]);
      expect(opsOf("insert")).toHaveLength(2);
    });
    it("a barcode line joins the item with that barcode, whatever it's called", () => {
      inv.add([row({ name: "Cola", barcode: "999", quantity: 1 }), row({ name: "Coca Cola Classic", barcode: "999", quantity: 1 })]);
      expect(opsOf("insert")).toHaveLength(1);
      expect(opsOf("insert")[0].row.quantity).toBe(2);
    });
  });
});

describe("add: things you already have", () => {
  const existing = (o: Partial<Item> = {}) => makeItem({ id: "ex", name: "Milk", category: "Dairy & Eggs", location: "fridge", quantity: 1, purchase_date: "2026-12-01", expiry_date: "2026-12-05", last_price: 2, last_store: "Aldi", ...o });

  it("matches by name and place, however it's written", () => {
    setup([existing({ name: "Tomatoes", category: "Produce" })]);
    expect(inv.add([row({ name: "tomato", category: "Produce", quantity: 4 })])).toEqual({ inserted: 0, merged: 1 });
    expect(opsOf("insert")).toEqual([]);
  });
  it("doesn't match the same food kept somewhere else", () => {
    setup([existing({ location: "freezer" })]);
    expect(inv.add([row()])).toEqual({ inserted: 1, merged: 0 });
  });
  it("doesn't mistake a different product for it", () => {
    setup([existing({ name: "Peas", category: "Snacks" })]);
    inv.add([row({ name: "Peanut Butter", category: "Snacks", location: "fridge" })]);
    expect(opsOf("insert")).toHaveLength(1);
  });

  describe("fresh food: the new purchase replaces the old (it's been used up)", () => {
    it("sets the quantity rather than adding to it, and refreshes dates, price and store", () => {
      setup([existing({ quantity: 3 })]);
      inv.add([row({ quantity: 2, price: 2.5, store: "Coles", purchase_date: "2026-12-08", expiry_date: "2026-12-15" })]);
      expect(opsOf("set_qty")).toEqual([expect.objectContaining({ itemId: "ex", quantity: 2 })]);
      expect(opsOf("delta")).toEqual([]);
      const [u] = opsOf("update");
      expect(u.patch).toMatchObject({ purchase_date: "2026-12-08", last_store: "Coles", last_price: 2.5, expiry_date: "2026-12-15" });
      expect(u.patch.confirmed_at).toBeTruthy();
      expect(cached()[0].quantity).toBe(2);
    });
    it("only changes what's different", () => {
      setup([existing()]);
      inv.add([row({ price: 2, store: "Aldi", purchase_date: "2026-12-01" })]);
      const patch = opsOf("update")[0].patch;
      expect(Object.keys(patch)).toEqual(["confirmed_at"]);
    });
    it("a second line for it in the same go adds on top instead of replacing again", () => {
      setup([existing({ quantity: 5 })]);
      inv.add([row({ quantity: 2 }), row({ quantity: 3 })]);
      expect(opsOf("set_qty")).toHaveLength(1);
      expect(opsOf("delta")).toEqual([expect.objectContaining({ delta: 3 })]);
      expect(inv.add).toBeDefined();
    });
    it("an old receipt scanned late doesn't restock (or change anything on the item)", () => {
      setup([existing({ quantity: 1, purchase_date: "2026-12-05" })]);
      inv.add([row({ quantity: 6, purchase_date: "2026-11-20", price: 9 })]);
      expect(opsOf("set_qty")).toEqual([]);
      expect(opsOf("delta")).toEqual([]);
      expect(opsOf("update")).toEqual([]);
      expect(cached()[0].quantity).toBe(1);
      expect(opsOf("purchase")).toHaveLength(1); // but it still counts as a purchase in your history
      expect(opsOf("purchase")[0].row.purchased_on).toBe("2026-11-20");
    });
    it("a receipt from the same day does restock", () => {
      setup([existing({ purchase_date: "2026-12-05" })]);
      inv.add([row({ quantity: 4, purchase_date: "2026-12-05" })]);
      expect(opsOf("set_qty")[0].quantity).toBe(4);
    });
    it("an item with no purchase date is always restocked", () => {
      setup([existing({ purchase_date: null })]);
      inv.add([row({ quantity: 4, purchase_date: "2020-01-01" })]);
      expect(opsOf("set_qty")[0].quantity).toBe(4);
    });
    it("a new use-by date replaces the old one", () => {
      setup([existing({ expiry_date: "2026-12-05" })]);
      inv.add([row({ purchase_date: "2026-12-08", expiry_date: "2026-12-20" })]);
      expect(opsOf("update")[0].patch.expiry_date).toBe("2026-12-20");
    });
  });

  describe("packs and other things: the new ones are added on top", () => {
    const snack = (o: Partial<Item> = {}) => existing({ name: "Crackers", category: "Snacks", location: "pantry", quantity: 2, expiry_date: "2027-03-01", ...o });
    const buy = (o: Partial<NewItem> = {}) => row({ name: "Crackers", category: "Snacks", location: "pantry", ...o });
    it("adds to the quantity", () => {
      setup([snack()]);
      inv.add([buy({ quantity: 3 })]);
      expect(opsOf("delta")).toEqual([expect.objectContaining({ itemId: "ex", delta: 3 })]);
      expect(opsOf("set_qty")).toEqual([]);
      expect(cached()[0].quantity).toBe(5);
    });
    it("keeps the existing use-by date unless there's none or it's all gone", () => {
      setup([snack()]);
      inv.add([buy({ quantity: 1, purchase_date: "2026-12-08", expiry_date: "2026-12-30" })]);
      expect(opsOf("update")[0].patch).not.toHaveProperty("expiry_date");
      setup([snack({ expiry_date: null })]);
      inv.add([buy({ quantity: 1, purchase_date: "2026-12-08", expiry_date: "2026-12-30" })]);
      expect(opsOf("update")[0].patch.expiry_date).toBe("2026-12-30");
      setup([snack({ quantity: 0 })]);
      inv.add([buy({ quantity: 1, purchase_date: "2026-12-08", expiry_date: "2026-12-30" })]);
      expect(opsOf("update")[0].patch.expiry_date).toBe("2026-12-30");
    });
    it("an old receipt still adds the packs you bought, but changes no dates", () => {
      setup([snack({ purchase_date: "2026-12-05" })]);
      inv.add([buy({ quantity: 2, purchase_date: "2026-11-01", price: 5 })]);
      expect(opsOf("delta")[0].delta).toBe(2);
      expect(opsOf("update")).toEqual([]);
    });
    it("adds nothing for a zero quantity", () => {
      setup([snack()]);
      inv.add([buy({ quantity: 0 })]);
      expect(opsOf("delta")).toEqual([]);
    });
  });

  describe("staples: back to Full", () => {
    const rice = (o: Partial<Item> = {}) => existing({ name: "Rice", category: "Pantry Staples", unit: "1kg", location: "pantry", level: 0.25, quantity: 1, ...o });
    const buy = (o: Partial<NewItem> = {}) => row({ name: "Rice", category: "Pantry Staples", unit: "1kg", location: "pantry", ...o });
    it("sets the level to Full when you buy more", () => {
      setup([rice()]);
      inv.add([buy({ purchase_date: "2026-12-08" })]);
      expect(opsOf("update")[0].patch.level).toBe(1);
    });
    it("leaves a level that's already Full", () => {
      setup([rice({ level: 1 })]);
      inv.add([buy({ purchase_date: "2026-12-08" })]);
      expect(opsOf("update")[0].patch).not.toHaveProperty("level");
    });
    it("an old receipt doesn't change the level", () => {
      setup([rice({ purchase_date: "2026-12-05" })]);
      inv.add([buy({ purchase_date: "2026-11-01" })]);
      expect(opsOf("update")).toEqual([]);
    });
  });

  describe("barcodes and pictures", () => {
    it("matches by barcode first, and records the barcode on an item that lacked it", () => {
      setup([existing({ id: "bc", name: "Pauls Milk", barcode: null }), existing({ id: "other", name: "Cola", barcode: "999", location: "pantry", category: "Beverages" })]);
      inv.add([row({ name: "Cola", barcode: "999", category: "Beverages", location: "pantry", quantity: 1 })]);
      expect(opsOf("update").map((u) => u.itemId)).toEqual(["other"]);
      setup([existing({ barcode: null })]);
      inv.add([row({ barcode: "123", image_url: "https://img/x.jpg", purchase_date: "2026-11-01" })]);
      expect(opsOf("update")[0].patch).toMatchObject({ barcode: "123", image_url: "https://img/x.jpg" });
    });
    it("never overwrites an existing barcode or picture", () => {
      setup([existing({ barcode: "111", image_url: "https://old.jpg" })]);
      inv.add([row({ barcode: "222", image_url: "https://new.jpg", purchase_date: "2026-11-01" })]);
      expect(opsOf("update")).toEqual([]);
    });
  });

  it("reports how many were new and how many were merged", () => {
    setup([existing()]);
    expect(inv.add([row(), row({ name: "Eggs" }), row({ name: "Bread", category: "Bakery", location: "pantry" })])).toEqual({ inserted: 2, merged: 1 });
  });
});

describe("update", () => {
  const item = () => makeItem({ id: "u1", name: "Milk", quantity: 2, location: "fridge", expiry_date: null, last_price: 2 });
  beforeEach(() => setup([item()]));

  it("sends only what changed", () => {
    inv.update(item(), { name: "Oat Milk", location: "fridge" });
    expect(opsOf("update")[0].patch).toEqual({ name: "Oat Milk" });
  });
  it("sends a quantity change as a difference (so another device's change isn't lost)", () => {
    inv.update(item(), { quantity: 5 });
    expect(opsOf("delta")).toEqual([expect.objectContaining({ itemId: "u1", delta: 3 })]);
    expect(opsOf("update")).toEqual([]);
    expect(cached()[0].quantity).toBe(5);
  });
  it("a lower quantity is a negative difference, and never goes below zero", () => {
    inv.update(item(), { quantity: 0.5 });
    expect(opsOf("delta")[0].delta).toBe(-1.5);
    setup([item()]);
    inv.update(item(), { quantity: -4 });
    expect(opsOf("delta")[0].delta).toBe(-2);
  });
  it("sends nothing when nothing changed", () => {
    inv.update(item(), { name: "Milk", quantity: 2, expiry_date: null, notes: undefined } as never);
    expect(ops()).toEqual([]);
  });
  it("treats an empty value and 'none' as the same", () => {
    inv.update(item(), { expiry_date: null });
    expect(ops()).toEqual([]);
    inv.update(item(), { expiry_date: "2026-12-30" });
    expect(opsOf("update")[0].patch).toEqual({ expiry_date: "2026-12-30" });
  });
  it("cleans the store and price it's given", () => {
    inv.update(item(), { last_store: "  Big   W ", last_price: -3 });
    expect(opsOf("update")[0].patch).toEqual({ last_store: "Big W", last_price: null });
  });
});

describe("adjust (+ and − buttons)", () => {
  const milk = (q: number) => makeItem({ id: "m", quantity: q });
  const at = (q: number) => { setup([milk(q)]); };
  it("sends the difference", () => {
    at(3);
    inv.adjust("m", 1);
    expect(opsOf("delta")).toEqual([expect.objectContaining({ itemId: "m", delta: 1 })]);
    expect(opsOf("update")).toEqual([]);
    expect(cached()[0].quantity).toBe(4);
  });
  it("counts as 'checked' when it reaches zero or comes back from zero", () => {
    at(1);
    inv.adjust("m", -1);
    expect(opsOf("update")[0].patch.confirmed_at).toBeTruthy();
    at(0);
    inv.adjust("m", 1);
    expect(opsOf("update")[0].patch.confirmed_at).toBeTruthy();
  });
  it("going past zero counts as reaching zero", () => {
    at(1);
    inv.adjust("m", -5);
    expect(opsOf("update")).toHaveLength(1);
    expect(cached()[0].quantity).toBe(0);
  });
  it("staying above zero, or at zero, isn't a check", () => {
    at(5);
    inv.adjust("m", -2);
    expect(opsOf("update")).toEqual([]);
    at(0);
    inv.adjust("m", -1);
    expect(opsOf("update")).toEqual([]);
  });
  it("does nothing for a zero change", () => {
    at(2);
    inv.adjust("m", 0);
    expect(ops()).toEqual([]);
  });
  it("rounds the amount", () => {
    at(2);
    inv.adjust("m", 0.1 + 0.2);
    expect(opsOf("delta")[0].delta).toBe(0.3);
  });
  it("still sends the change for an item it can't find locally", () => {
    at(2);
    inv.adjust("ghost", 1);
    expect(opsOf("delta")).toHaveLength(1);
  });
});

describe("staples: levels, 'still have it', finished", () => {
  const rice = (o: Partial<Item> = {}) => makeItem({ id: "r", name: "Rice", category: "Pantry Staples", unit: "1kg", level: 1, quantity: 1, ...o });
  const milk = (o: Partial<Item> = {}) => makeItem({ id: "m", name: "Milk", quantity: 2, ...o });

  it("setLevel records the level and when it was checked", () => {
    setup([rice()]);
    inv.setLevel(rice(), 0.5);
    expect(opsOf("update")[0].patch).toMatchObject({ level: 0.5 });
    expect(opsOf("update")[0].patch.confirmed_at).toBeTruthy();
    expect(opsOf("set_qty")).toEqual([]);
  });
  it("Out also sets the quantity to 0, and anything above Out brings it back to 1", () => {
    setup([rice()]);
    inv.setLevel(rice(), 0);
    expect(opsOf("set_qty")).toEqual([expect.objectContaining({ quantity: 0 })]);
    setup([rice({ quantity: 0, level: 0 })]);
    inv.setLevel(rice({ quantity: 0, level: 0 }), 0.5);
    expect(opsOf("set_qty")).toEqual([expect.objectContaining({ quantity: 1 })]);
  });
  it("Out when it's already at 0 doesn't send another change", () => {
    setup([rice({ quantity: 0, level: 0 })]);
    inv.setLevel(rice({ quantity: 0, level: 0 }), 0);
    expect(opsOf("set_qty")).toEqual([]);
  });

  it("confirmHave on a staple keeps (or sets) the level, never below Low", () => {
    setup([rice({ level: 0.5 })]);
    inv.confirmHave(rice({ level: 0.5 }));
    expect(opsOf("update")[0].patch.level).toBe(0.5);
    setup([rice({ level: 0.5 })]);
    inv.confirmHave(rice({ level: 0.5 }), 0);
    expect(opsOf("update")[0].patch.level).toBe(0.25);
    setup([rice({ level: null })]);
    inv.confirmHave(rice({ level: null }));
    expect(opsOf("update")[0].patch.level).toBe(1);
  });
  it("confirmHave on anything else just records the check, and puts one back if it showed none", () => {
    setup([milk()]);
    inv.confirmHave(milk());
    expect(kinds()).toEqual(["update"]);
    setup([milk({ quantity: 0 })]);
    inv.confirmHave(milk({ quantity: 0 }));
    expect(opsOf("set_qty")).toEqual([expect.objectContaining({ quantity: 1 })]);
  });

  it("markFinished: staples go to Out; everything else to zero, and checked", () => {
    setup([rice()]);
    inv.markFinished(rice());
    expect(opsOf("update")[0].patch.level).toBe(0);
    expect(opsOf("set_qty")[0].quantity).toBe(0);
    setup([milk()]);
    inv.markFinished(milk());
    expect(opsOf("set_qty")[0].quantity).toBe(0);
    expect(opsOf("update")[0].patch.confirmed_at).toBeTruthy();
    expect(cached()[0].quantity).toBe(0);
  });

  describe("setRemaining (after cooking)", () => {
    it("sends how much was used as a difference, and records the check", () => {
      setup([milk({ quantity: 2 })]);
      inv.setRemaining(milk({ quantity: 2 }), 0.75);
      expect(opsOf("delta")[0].delta).toBe(-1.25);
      expect(opsOf("update")[0].patch.confirmed_at).toBeTruthy();
    });
    it("nothing left means finished", () => {
      setup([milk()]);
      inv.setRemaining(milk(), 0);
      expect(opsOf("set_qty")[0].quantity).toBe(0);
      setup([milk()]);
      inv.setRemaining(milk(), -3);
      expect(opsOf("set_qty")[0].quantity).toBe(0);
    });
    it("the same amount sends no difference", () => {
      setup([milk({ quantity: 2 })]);
      inv.setRemaining(milk({ quantity: 2 }), 2);
      expect(opsOf("delta")).toEqual([]);
    });
  });

  describe("restore (undo)", () => {
    it("puts the quantity, level and check time back", () => {
      const before = rice({ level: 0.5, confirmed_at: "2026-12-01T00:00:00Z", quantity: 1 });
      setup([{ ...before, quantity: 0, level: 0, confirmed_at: "2026-12-08T00:00:00Z" }]);
      inv.restore(before);
      expect(opsOf("set_qty")[0].quantity).toBe(1);
      expect(opsOf("update")[0].patch).toEqual({ level: 0.5, confirmed_at: "2026-12-01T00:00:00Z" });
    });
    it("doesn't touch the quantity if it hasn't changed", () => {
      const before = milk();
      setup([before]);
      inv.restore(before);
      expect(opsOf("set_qty")).toEqual([]);
    });
    it("does nothing if the item has been deleted since", () => {
      setup([]);
      inv.restore(milk());
      expect(ops()).toEqual([]);
    });
  });

  it("remove deletes it, and takes it off screen", () => {
    setup([milk(), makeItem({ id: "x", name: "Eggs" })]);
    inv.remove("m");
    expect(opsOf("delete")).toEqual([expect.objectContaining({ itemId: "m" })]);
    expect(cached().map((i) => i.id)).toEqual(["x"]);
  });
});

describe("receipt abbreviations the app learns", () => {
  const chain = (data: unknown = []) => {
    const c: Record<string, unknown> = {};
    c.select = vi.fn(() => c);
    c.in = vi.fn(() => Promise.resolve({ data }));
    c.upsert = vi.fn(() => Promise.resolve({ error: null }));
    from.mockReturnValue(c);
    return c as { select: ReturnType<typeof vi.fn>; in: ReturnType<typeof vi.fn>; upsert: ReturnType<typeof vi.fn> };
  };
  it.each([["  full  crm milk ", "FULL CRM MILK"], ["bnls chkn", "BNLS CHKN"], ["", ""], ["A\tB\nC", "A B C"]])("aliasKey(%j) = %j", (raw, want) => expect(aliasKey(raw)).toBe(want));
  it("looks up each abbreviation once, in a consistent form", async () => {
    const c = chain([{ raw_text: "FULL CRM MILK", name: "Full Cream Milk", category: "Dairy & Eggs", location: "fridge" }]);
    const map = await loadAliases(["full crm milk", "FULL  CRM MILK", " Full Crm Milk ", "BREAD"]);
    expect(c.in).toHaveBeenCalledWith("raw_text", ["FULL CRM MILK", "BREAD"]);
    expect(map.get("FULL CRM MILK")?.name).toBe("Full Cream Milk");
  });
  it("doesn't ask the database about nothing", async () => {
    chain();
    expect((await loadAliases([])).size).toBe(0);
    expect((await loadAliases(["", "   "])).size).toBe(0);
    expect(from).not.toHaveBeenCalled();
  });
  it("copes with the lookup returning nothing", async () => {
    chain(null);
    expect((await loadAliases(["X"])).size).toBe(0);
  });
  it("saves what you corrected, shared with the household, one per abbreviation", async () => {
    const c = chain();
    await saveAliases([
      { raw_text: "full crm milk", name: " Full Cream Milk ", category: "Dairy & Eggs", location: "fridge" },
      { raw_text: "FULL CRM MILK", name: "Milk", category: "Dairy & Eggs", location: "fridge" }, // the later one wins
      { raw_text: "   ", name: "Nothing", category: "Other", location: "pantry" },
    ]);
    expect(c.upsert).toHaveBeenCalledWith([{ raw_text: "FULL CRM MILK", name: "Milk", category: "Dairy & Eggs", location: "fridge" }], { onConflict: "household_id,raw_text" });
  });
  it("saves nothing when there's nothing to save", async () => {
    const c = chain();
    await saveAliases([]);
    await saveAliases([{ raw_text: " ", name: "x", category: "Other", location: "pantry" }]);
    expect(c.upsert).not.toHaveBeenCalled();
  });
});
