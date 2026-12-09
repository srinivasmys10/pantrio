import { describe, expect, it, vi } from "vitest";
import { coalesceByKey } from "@/lib/coalesce";

describe("coalesceByKey (turns a burst of live-update events into one refresh)", () => {
  const setup = (wait = 400, maxWait = 1500) => {
    vi.useFakeTimers();
    const runs: string[] = [];
    return { runs, call: coalesceByKey<string>((k) => runs.push(k), wait, maxWait) };
  };

  it("waits for things to go quiet before running", () => {
    const { runs, call } = setup();
    call("items");
    vi.advanceTimersByTime(399);
    expect(runs).toEqual([]);
    vi.advanceTimersByTime(2);
    expect(runs).toEqual(["items"]);
  });
  it("40 events in quick succession run once", () => {
    const { runs, call } = setup();
    for (let i = 0; i < 40; i++) { call("items"); vi.advanceTimersByTime(20); } // 0.8 s of events
    vi.advanceTimersByTime(500);
    expect(runs).toEqual(["items"]);
  });
  it("each new event pushes the run back", () => {
    const { runs, call } = setup(400, 10_000);
    call("items");
    vi.advanceTimersByTime(300);
    call("items");
    vi.advanceTimersByTime(300);
    expect(runs).toEqual([]);
    vi.advanceTimersByTime(101);
    expect(runs).toEqual(["items"]);
  });
  it("a non-stop stream still refreshes, at most maxWait after the first event", () => {
    const { runs, call } = setup(400, 1500);
    for (let t = 0; t < 4000; t += 100) { call("items"); vi.advanceTimersByTime(100); }
    expect(runs.length).toBeGreaterThanOrEqual(2);
    // first refresh no later than 1.5 s after the first event
    const { runs: r2, call: c2 } = setup(400, 1500);
    c2("x");
    for (let t = 0; t < 1400; t += 100) { vi.advanceTimersByTime(100); c2("x"); }
    vi.advanceTimersByTime(101);
    expect(r2).toEqual(["x"]);
  });
  it("different keys are separate", () => {
    const { runs, call } = setup();
    call("items"); call("recipes"); call("items");
    vi.advanceTimersByTime(500);
    expect(runs.sort()).toEqual(["items", "recipes"]);
  });
  it("can be used again after running", () => {
    const { runs, call } = setup();
    call("a"); vi.advanceTimersByTime(500);
    call("a"); vi.advanceTimersByTime(500);
    expect(runs).toEqual(["a", "a"]);
  });
  it("cancel() drops everything still waiting", () => {
    const { runs, call } = setup();
    call("a"); call("b");
    call.cancel();
    vi.advanceTimersByTime(5000);
    expect(runs).toEqual([]);
  });
  it("works with any kind of key", () => {
    vi.useFakeTimers();
    const seen: number[] = [];
    const call = coalesceByKey<number>((k) => seen.push(k), 10, 100);
    call(1); call(2); call(1);
    vi.advanceTimersByTime(50);
    expect(seen.sort()).toEqual([1, 2]);
  });
});
