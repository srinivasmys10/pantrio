import { describe, expect, it } from "vitest";
import {
  ago, autoKey, daysBetween, defaultTracking, freshness, isDismissed, isInStock, levelLabel, localDate, purchasesSeen,
  shouldAutoList, spanText, stockOf, toLevel, trackingOf,
} from "@/lib/stock";
import { makeItem } from "../helpers/factories";

const TODAY = "2026-12-08";

describe("defaultTracking", () => {
  it.each(["Produce", "Dairy & Eggs", "Meat & Seafood", "Bakery"])("%s is perishable", (c) => expect(defaultTracking(c, "1kg")).toBe("perishable"));
  it.each([
    ["1kg", "staple"], ["500g", "staple"], ["499g", "count"], ["400 g", "count"], ["2 L", "staple"], ["1l", "staple"],
    ["750ml", "staple"], ["250ml", "count"], ["500 ml", "staple"], ["1,5 kg", "staple"], ["1.5kg", "staple"], ["litre", "staple"],
    ["12 pack", "count"], ["", "count"],
  ])("Pantry Staples %s -> %s", (unit, want) => expect(defaultTracking("Pantry Staples", unit)).toBe(want));
  it("is count when there's no unit, and for other categories", () => {
    expect(defaultTracking("Pantry Staples", null)).toBe("count");
    expect(defaultTracking("Pantry Staples", undefined)).toBe("count");
    expect(defaultTracking("Frozen", "2kg")).toBe("count");
    expect(defaultTracking("Household", "1kg")).toBe("count");
  });
  it("trackingOf prefers an explicit choice", () => {
    expect(trackingOf({ tracking: "count", category: "Produce", unit: null })).toBe("count");
    expect(trackingOf({ tracking: null, category: "Produce", unit: null })).toBe("perishable");
  });
});

describe("levels", () => {
  it.each([[1, 1], [0.75, 1], [0.74, 0.5], [0.375, 0.5], [0.37, 0.25], [0.09, 0.25], [0.08, 0], [0, 0], [-1, 0], [2, 1]])("toLevel(%s) = %s", (x, want) => expect(toLevel(x)).toBe(want));
  it.each([[1, "Full"], [0.6, "Half"], [0.2, "Low"], [0, "Out"]])("levelLabel(%s) = %s", (v, want) => expect(levelLabel(v)).toBe(want));
});

describe("date helpers", () => {
  it("daysBetween counts whole days, including across month and year ends", () => {
    expect(daysBetween("2026-12-01", "2026-12-08")).toBe(7);
    expect(daysBetween("2026-12-08", "2026-12-01")).toBe(-7);
    expect(daysBetween("2026-12-31", "2027-01-01")).toBe(1);
    expect(daysBetween("2028-02-28", "2028-03-01")).toBe(2);
  });
  it("localDate accepts a date, a timestamp, or nothing", () => {
    expect(localDate(null)).toBeNull();
    expect(localDate(undefined)).toBeNull();
    expect(localDate("")).toBeNull();
    expect(localDate("2026-12-08")).toBe("2026-12-08");
    expect(localDate("2026-12-08T10:30:00")).toBe("2026-12-08");
  });
  it.each([[0, "today"], [-3, "today"], [1, "yesterday"], [5, "5 days ago"], [13, "13 days ago"], [14, "2 weeks ago"], [59, "8 weeks ago"], [60, "2 months ago"], [90, "3 months ago"]])("ago(%i) = %s", (d, want) => expect(ago(d)).toBe(want));
  it.each([[0.2, "1 day"], [1, "1 day"], [5, "5 days"], [14, "2 weeks"], [20, "3 weeks"], [60, "2 months"]])("spanText(%s) = %s", (d, want) => expect(spanText(d)).toBe(want));
});

describe("stockOf: fresh food and packs", () => {
  it("something bought today is fine and asks no questions", () => {
    const s = stockOf(makeItem({ purchase_date: TODAY }), TODAY);
    expect(s).toMatchObject({ tracking: "perishable", status: "ok", check: null, reason: null, estimated: false, level: null });
  });
  it("nothing left = out", () => expect(stockOf(makeItem({ quantity: 0 }), TODAY)).toMatchObject({ status: "out", level: null }));
  it("quantity at or under the reminder level = low", () => {
    expect(stockOf(makeItem({ quantity: 1, low_threshold: 1 }), TODAY).status).toBe("low");
    expect(stockOf(makeItem({ quantity: 2, low_threshold: 1 }), TODAY).status).toBe("ok");
  });
  it("a bad quantity counts as none", () => expect(stockOf(makeItem({ quantity: "abc" as unknown as number }), TODAY).status).toBe("out"));

  it("past its usual lifespan: 'probably finished' and worth asking", () => {
    const s = stockOf(makeItem({ purchase_date: "2026-12-01", usage_days: 5 }), TODAY); // due 12-07
    expect(s).toMatchObject({ status: "probably", estimated: true, check: "probably", reason: "Bought 7 days ago · usually lasts ~5 days" });
  });
  it("not yet due: fine, and no question until it's close", () => {
    expect(stockOf(makeItem({ purchase_date: "2026-12-01", usage_days: 10 }), TODAY)).toMatchObject({ status: "ok", check: null });
  });
  it("close to due: a 'soon' check, unless it was just confirmed", () => {
    expect(stockOf(makeItem({ purchase_date: "2026-11-28", usage_days: 10 }), TODAY).check).toBe("soon");
    expect(stockOf(makeItem({ purchase_date: "2026-11-28", usage_days: 10, confirmed_at: "2026-12-08T09:00:00" }), TODAY).check).toBeNull();
  });
  it("'still have it' pushes the next question out", () => {
    const base = { purchase_date: "2026-12-01", usage_days: 5 };
    expect(stockOf(makeItem(base), TODAY).status).toBe("probably");
    const s = stockOf(makeItem({ ...base, confirmed_at: "2026-12-07T09:00:00" }), TODAY);
    expect(s.status).toBe("ok");
    expect(s.check).toBeNull();
  });
  it("without usage history, only asks when it's been a long time", () => {
    expect(stockOf(makeItem({ purchase_date: "2026-11-20" }), TODAY).check).toBeNull(); // 18 days
    expect(stockOf(makeItem({ purchase_date: "2026-11-10" }), TODAY)).toMatchObject({ check: "stale", reason: "Bought 4 weeks ago" });
  });
  it("stale wording changes if someone checked it more recently than it was bought", () => {
    const s = stockOf(makeItem({ purchase_date: "2026-11-01", confirmed_at: "2026-11-10T08:00:00" }), TODAY);
    expect(s).toMatchObject({ check: "stale", reason: "Last checked 4 weeks ago" });
  });
  it("count items wait 60 days before going stale", () => {
    const item = { category: "Snacks", purchase_date: "2026-10-20" }; // 49 days
    expect(stockOf(makeItem(item), TODAY).check).toBeNull();
    expect(stockOf(makeItem({ ...item, purchase_date: "2026-10-01" }), TODAY).check).toBe("stale");
  });
  it("falls back to when the item was created if it has no purchase date", () => {
    expect(stockOf(makeItem({ created_at: "2026-11-01T10:00:00", purchase_date: null }), TODAY).check).toBe("stale");
  });
  it("a future purchase date doesn't produce negative ages", () => {
    expect(stockOf(makeItem({ purchase_date: "2026-12-20" }), TODAY).check).toBeNull();
  });
});

describe("stockOf: staples tracked by level", () => {
  const staple = { category: "Pantry Staples", unit: "1kg", name: "Rice", location: "pantry" as const };
  it("a fresh pack is Full", () => {
    expect(stockOf(makeItem({ ...staple, purchase_date: TODAY }), TODAY)).toMatchObject({ tracking: "staple", status: "ok", level: 1, estimated: false, check: null });
  });
  it("the level drops over a pack's usual lifetime and asks to confirm", () => {
    const s = stockOf(makeItem({ ...staple, purchase_date: "2026-12-04", usage_days: 8 }), TODAY);
    expect(s).toMatchObject({ level: 0.5, estimated: true, status: "ok", check: "level" });
  });
  it("a pack that should be gone is 'probably' finished", () => {
    const s = stockOf(makeItem({ ...staple, purchase_date: "2026-11-18", usage_days: 20 }), TODAY);
    expect(s).toMatchObject({ level: 0, status: "probably", estimated: true, check: "probably", reason: "Full 3 weeks ago · a pack usually lasts ~3 weeks" });
  });
  it("uses the confirmed level and never estimates above it", () => {
    expect(stockOf(makeItem({ ...staple, level: 0.25 }), TODAY)).toMatchObject({ level: 0.25, status: "low" });
    expect(stockOf(makeItem({ ...staple, level: 0 }), TODAY)).toMatchObject({ level: 0, status: "out" });
    expect(stockOf(makeItem({ ...staple, quantity: 0 }), TODAY)).toMatchObject({ level: 0, status: "out" });
  });
  it("a recent confirmation silences the question", () => {
    const s = stockOf(makeItem({ ...staple, purchase_date: "2026-12-04", usage_days: 8, confirmed_at: "2026-12-07T10:00:00" }), TODAY);
    expect(s.check).toBeNull();
  });
  it("a staple with no history goes stale after 60 days", () => {
    expect(stockOf(makeItem({ ...staple, purchase_date: "2026-09-01" }), TODAY)).toMatchObject({ check: "stale", reason: "Last checked 3 months ago" });
    expect(stockOf(makeItem({ ...staple, purchase_date: "2026-11-01" }), TODAY).check).toBeNull();
  });
});

describe("isInStock / purchasesSeen", () => {
  it("only ok and low count as at home", () => {
    for (const [status, want] of [["ok", true], ["low", true], ["probably", false], ["out", false]] as const) expect(isInStock({ status } as never)).toBe(want);
  });
  it("purchasesSeen counts the purchase being tracked", () => {
    expect(purchasesSeen(makeItem({ usage_samples: 2 }))).toBe(3);
    expect(purchasesSeen(makeItem({ usage_samples: 0, purchase_date: "2026-12-01" }))).toBe(1);
    expect(purchasesSeen(makeItem({ usage_samples: 0, purchase_date: null }))).toBe(0);
  });
});

describe("shopping-list automation", () => {
  it("autoKey changes when the item is bought or checked again", () => {
    const a = makeItem({ id: "x", purchase_date: "2026-12-01" });
    expect(autoKey(a)).toBe(autoKey({ ...a }));
    expect(autoKey(a)).not.toBe(autoKey({ ...a, purchase_date: "2026-12-05" }));
    expect(autoKey(a)).not.toBe(autoKey({ ...a, confirmed_at: "2026-12-06T10:00:00.000Z" }));
  });
  it("isDismissed: removed by hand since the last purchase or check", () => {
    expect(isDismissed(makeItem())).toBe(false);
    expect(isDismissed(makeItem({ purchase_date: "2026-12-01", list_dismissed_at: "2026-12-05T10:00:00.000Z" }))).toBe(true);
    expect(isDismissed(makeItem({ purchase_date: "2026-12-06", list_dismissed_at: "2026-12-01T10:00:00.000Z" }))).toBe(false);
    expect(isDismissed(makeItem({ purchase_date: "2026-11-01", confirmed_at: "2026-12-06T10:00:00.000Z", list_dismissed_at: "2026-12-01T10:00:00.000Z" }))).toBe(false);
  });
  it("shouldAutoList: probably finished, or recently out", () => {
    const item = makeItem({ purchase_date: "2026-12-01" });
    expect(shouldAutoList(item, { status: "probably" } as never, TODAY)).toBe(true);
    expect(shouldAutoList(item, { status: "ok" } as never, TODAY)).toBe(false);
    expect(shouldAutoList(item, { status: "low" } as never, TODAY)).toBe(false);
    expect(shouldAutoList(item, { status: "out" } as never, TODAY)).toBe(true);
  });
  it("doesn't flood the list with things finished long ago, or with no history", () => {
    expect(shouldAutoList(makeItem({ purchase_date: "2026-10-01" }), { status: "out" } as never, TODAY)).toBe(false); // 68 days
    expect(shouldAutoList(makeItem({ purchase_date: "2026-10-25" }), { status: "out" } as never, TODAY)).toBe(true); // 44 days
    expect(shouldAutoList(makeItem({ purchase_date: null }), { status: "out" } as never, TODAY)).toBe(false);
  });
});

describe("freshness ring", () => {
  // always say what "today" is for the stock estimate too, or these would quietly follow the real clock
  const ring = (item: ReturnType<typeof makeItem>) => freshness(item, stockOf(item, TODAY), TODAY);
  it("out or probably finished: empty and dashed", () => {
    expect(ring(makeItem({ quantity: 0 }))).toEqual({ f: 0, dashed: true });
    expect(ring(makeItem({ purchase_date: "2026-12-01", usage_days: 5 }))).toEqual({ f: 0, dashed: true });
  });
  it("staples show their level; low shows a short ring", () => {
    expect(ring(makeItem({ category: "Pantry Staples", unit: "1kg", level: 0.5 }))).toEqual({ f: 0.5, dashed: false });
    expect(ring(makeItem({ quantity: 1, low_threshold: 1 }))).toEqual({ f: 0.25, dashed: false });
  });
  it("shrinks with time since purchase when a usage rate is known, never below 12%", () => {
    expect(ring(makeItem({ purchase_date: "2026-12-03", usage_days: 10 })).f).toBeCloseTo(0.5);
    expect(ring(makeItem({ purchase_date: "2026-11-29", usage_days: 10 })).f).toBe(0.12);
  });
  it("full when nothing is known", () => expect(ring(makeItem())).toEqual({ f: 1, dashed: false }));
});

describe("stockOf is remembered per item and day", () => {
  it("the same item on the same day gives the same answer without working it out again", () => {
    const item = makeItem({ name: "Rice", category: "Pantry Staples", unit: "1kg", level: 0.5 });
    expect(stockOf(item, TODAY)).toBe(stockOf(item, TODAY));
  });
  it("a changed item (a new object) or another day is worked out afresh", () => {
    const milk = makeItem({ name: "Milk", category: "Dairy & Eggs", quantity: 2, purchase_date: "2026-12-01", usage_days: 5 });
    expect(stockOf(milk, "2026-12-02").status).toBe("ok");
    expect(stockOf(milk, TODAY).status).toBe("probably");
    expect(stockOf({ ...milk, quantity: 0 }, TODAY).status).toBe("out");
  });
});
