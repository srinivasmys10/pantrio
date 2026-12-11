import { describe, expect, it, vi } from "vitest";
import { dropSaved, flushSaved, forgetSaved, readSaved, saveLater } from "@/lib/saved";
import { store } from "../setup";

describe("saveLater (localStorage writes in idle time)", () => {
  it("is readable straight away, but written only later, once for several saves", () => {
    const set = vi.spyOn(store, "set");
    saveLater("pantrio:t1", [1]);
    saveLater("pantrio:t1", [1, 2]);
    expect(readSaved("pantrio:t1")).toEqual([1, 2]);
    expect(store.has("pantrio:t1")).toBe(false);
    flushSaved();
    expect(set.mock.calls.filter(([k]) => k === "pantrio:t1")).toHaveLength(1);
    expect(JSON.parse(store.get("pantrio:t1")!)).toEqual([1, 2]);
    set.mockRestore();
  });
  it("writes by itself when the browser has time", async () => {
    vi.useFakeTimers();
    saveLater("pantrio:t2", { a: 1 });
    await vi.advanceTimersByTimeAsync(1100);
    expect(JSON.parse(store.get("pantrio:t2")!)).toEqual({ a: 1 });
  });
  it("reads what an earlier visit saved, and copes with a broken value", () => {
    store.set("pantrio:t3", JSON.stringify(["x"]));
    expect(readSaved("pantrio:t3")).toEqual(["x"]);
    store.set("pantrio:t4", "{nope");
    expect(readSaved("pantrio:t4")).toBeUndefined();
    expect(readSaved("pantrio:missing")).toBeUndefined();
  });
  it("forgetting removes both a pending and a written value", () => {
    store.set("pantrio:t5", "[1]");
    saveLater("pantrio:t5", [2]);
    forgetSaved("pantrio:t5");
    flushSaved();
    expect(readSaved("pantrio:t5")).toBeUndefined();
  });
  it("dropped saves are never written (e.g. after sign-out)", () => {
    saveLater("pantrio:items:u-drop", [1]);
    saveLater("pantrio:items:u-keep", [1]);
    dropSaved((k) => k.includes("u-drop"));
    flushSaved();
    expect(store.has("pantrio:items:u-drop")).toBe(false);
    expect(store.has("pantrio:items:u-keep")).toBe(true);
  });
});
