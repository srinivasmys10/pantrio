import { describe, expect, it } from "vitest";
import { inRange, lineTotal, periodRange, tripKey } from "@/lib/spending";
import { priceStats } from "@/lib/purchases";
import { makePurchase } from "../helpers/factories";

const at = (y: number, m: number, d: number) => new Date(y, m - 1, d, 12);

describe("periodRange", () => {
  const now = at(2026, 12, 8);
  it("this month compares with the same stretch of last month", () => {
    expect(periodRange("month", now)).toEqual({
      current: { start: "2026-12-01", end: "2026-12-08" }, previous: { start: "2026-11-01", end: "2026-11-08" }, compareLabel: "vs same time last month",
    });
  });
  it("last month is the whole of last month vs the one before", () => {
    const r = periodRange("last_month", now);
    expect(r.current).toEqual({ start: "2026-11-01", end: "2026-11-30" });
    expect(r.previous).toEqual({ start: "2026-10-01", end: "2026-10-31" });
  });
  it("3 months and 12 months", () => {
    const r3 = periodRange("3m", now);
    expect(r3.current).toEqual({ start: "2026-10-01", end: "2026-12-08" });
    expect(r3.previous).toEqual({ start: "2026-07-01", end: "2026-09-30" });
    const r12 = periodRange("12m", now);
    expect(r12.current).toEqual({ start: "2026-01-01", end: "2026-12-08" });
    expect(r12.previous).toEqual({ start: "2025-01-01", end: "2025-12-31" });
  });
  it("clamps the comparison to the shorter month (31 Mar vs February)", () => {
    expect(periodRange("month", at(2026, 3, 31)).previous).toEqual({ start: "2026-02-01", end: "2026-02-28" });
    expect(periodRange("month", at(2028, 3, 30)).previous).toEqual({ start: "2028-02-01", end: "2028-02-29" });
  });
  it("rolls back across New Year", () => {
    const jan = at(2026, 1, 15);
    expect(periodRange("last_month", jan).current).toEqual({ start: "2025-12-01", end: "2025-12-31" });
    expect(periodRange("last_month", jan).previous).toEqual({ start: "2025-11-01", end: "2025-11-30" });
    expect(periodRange("12m", jan).current.start).toBe("2025-02-01");
    expect(periodRange("12m", jan).previous).toEqual({ start: "2024-02-01", end: "2025-01-31" });
    expect(periodRange("3m", jan).current.start).toBe("2025-11-01");
  });
  it("periods never overlap and the previous one ends before the current starts", () => {
    for (const p of ["month", "last_month", "3m", "12m"] as const)
      for (const d of [at(2026, 1, 31), at(2026, 3, 31), at(2026, 12, 8), at(2028, 2, 29), at(2026, 7, 1)]) {
        const r = periodRange(p, d);
        expect(r.previous.end < r.current.start, `${p} ${d.toDateString()}`).toBe(true);
        expect(r.previous.start <= r.previous.end).toBe(true);
        expect(r.current.start <= r.current.end).toBe(true);
      }
  });
});

describe("inRange", () => {
  const r = { start: "2026-12-01", end: "2026-12-08" };
  it("is inclusive at both ends", () => {
    expect(inRange(makePurchase({ purchased_on: "2026-12-01" }), r)).toBe(true);
    expect(inRange(makePurchase({ purchased_on: "2026-12-08" }), r)).toBe(true);
    expect(inRange(makePurchase({ purchased_on: "2026-11-30" }), r)).toBe(false);
    expect(inRange(makePurchase({ purchased_on: "2026-12-09" }), r)).toBe(false);
  });
});

describe("lineTotal", () => {
  it("uses the recorded total, even if it is zero", () => {
    expect(lineTotal(makePurchase({ total_price: 12.5, unit_price: 1 }))).toBe(12.5);
    expect(lineTotal(makePurchase({ total_price: 0, unit_price: 5 }))).toBe(0);
    expect(lineTotal(makePurchase({ total_price: "7.25" as unknown as number }))).toBe(7.25);
  });
  it("otherwise multiplies the unit price and rounds to cents", () => {
    expect(lineTotal(makePurchase({ total_price: null, unit_price: 1.1, quantity: 3 }))).toBe(3.3);
    expect(lineTotal(makePurchase({ total_price: null, unit_price: 2.99, quantity: 2 }))).toBe(5.98);
    expect(lineTotal(makePurchase({ total_price: null, unit_price: 0.1, quantity: 0.3 }))).toBe(0.03);
  });
  it("is null when nothing was priced", () => expect(lineTotal(makePurchase({ total_price: null, unit_price: null }))).toBeNull());
});

describe("tripKey", () => {
  it("groups a receipt's lines together", () => {
    expect(tripKey(makePurchase({ receipt_id: "r1", store: "A" }))).toBe(tripKey(makePurchase({ receipt_id: "r1", store: "B", purchased_on: "2020-01-01" })));
  });
  it("groups manual adds by day + store + person", () => {
    const base = { receipt_id: null, purchased_on: "2026-12-01", store: "Coles", user_id: "u1" };
    expect(tripKey(makePurchase(base))).toBe(tripKey(makePurchase(base)));
    for (const change of [{ purchased_on: "2026-12-02" }, { store: "Aldi" }, { user_id: "u2" }]) expect(tripKey(makePurchase({ ...base, ...change }))).not.toBe(tripKey(makePurchase(base)));
  });
  it("copes with no store or person", () => expect(tripKey(makePurchase({ receipt_id: null, store: null, user_id: null, purchased_on: "2026-12-01" }))).toBe("2026-12-01||"));
});

describe("priceStats (purchases are newest first)", () => {
  const p = (unit_price: number | null, purchased_on = "2026-12-01") => makePurchase({ unit_price, purchased_on });
  it("is null with nothing priced", () => {
    expect(priceStats([])).toBeNull();
    expect(priceStats([p(null), p(null)])).toBeNull();
  });
  it("summarises last, change, lowest, average and the sparkline", () => {
    const s = priceStats([p(3), p(2), p(4)])!;
    expect(s.last.unit_price).toBe(3);
    expect(s.change).toBeCloseTo(0.5); // 3 vs 2: 50% more
    expect(s.lowest.unit_price).toBe(2);
    expect(s.average).toBe(3);
    expect(s.count).toBe(3);
    expect(s.series).toEqual([4, 2, 3]); // oldest -> newest
  });
  it("skips unpriced purchases", () => {
    const s = priceStats([p(null), p(5), p(null), p(4)])!;
    expect(s.count).toBe(2);
    expect(s.change).toBeCloseTo(0.25);
  });
  it("has no change with one price or a zero previous price", () => {
    expect(priceStats([p(3)])!.change).toBeNull();
    expect(priceStats([p(3), p(0)])!.change).toBeNull();
  });
  it("shows a drop as a negative change", () => expect(priceStats([p(1.5), p(2)])!.change).toBeCloseTo(-0.25));
  it("treats a zero price as a real price", () => expect(priceStats([p(0)])!.lowest.unit_price).toBe(0));
});
