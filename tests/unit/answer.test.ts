import { beforeEach, describe, expect, it, vi } from "vitest";
import { amountText, answerFor, cleanQuestion, isQuestion } from "@/lib/answer";
import type { ListEntry } from "@/lib/types";
import { makeId, makeItem } from "../helpers/factories";

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date(2026, 11, 8, 12));
});
const onList = (name: string, checked = false): ListEntry => ({ id: makeId(), added_by: null, item_id: null, name, quantity: 1, note: null, checked, auto_key: null, created_at: "x" });

describe("cleanQuestion", () => {
  it.each([
    ["do I have any eggs?", "eggs"], ["Do we still have milk", "milk"], ["have I got rice?", "rice"], ["is there bread", "bread"], ["are there any apples", "apples"],
    ["any milk left", "milk"], ["got butter at home", "butter"], ["do I have eggs in the fridge?", "eggs"], ["enough flour", "flour"], ["MILK!!!", "milk"], ["  rice  ", "rice"],
  ])("%j -> %j", (q, want) => expect(cleanQuestion(q)).toBe(want));
});

describe("isQuestion", () => {
  it.each(["do I have eggs", "does anyone", "have we got milk", "has it", "is there rice", "are there any", "any milk", "got eggs", "rice?", "milk ?  "])("%s", (q) => expect(isQuestion(q)).toBe(true));
  it.each(["add milk", "milk", "I need eggs", "doughnuts"])("%s is not one", (q) => expect(isQuestion(q)).toBe(false));
});

describe("amountText", () => {
  it("staples are described by level, saying when it's a guess", () => {
    const rice = makeItem({ name: "Rice", category: "Pantry Staples", unit: "1kg", level: 0.5 });
    expect(amountText(rice)).toBe("half");
    expect(amountText(makeItem({ category: "Pantry Staples", unit: "1kg", purchase_date: "2026-12-04", usage_days: 8 }))).toBe("about half");
    expect(amountText(makeItem({ category: "Pantry Staples", unit: "1kg", level: 1 }))).toBe("full");
  });
  it("weighed items show the weight, others the count and pack size", () => {
    expect(amountText(makeItem({ quantity: 0.72, unit: "kg" }))).toBe("0.72 kg");
    expect(amountText(makeItem({ quantity: 250, unit: "G" }))).toBe("250 G");
    expect(amountText(makeItem({ quantity: 2, unit: "500 g" }))).toBe("2 × 500 g");
    expect(amountText(makeItem({ quantity: 3, unit: null }))).toBe("3");
    expect(amountText(makeItem({ quantity: 3, unit: "  " }))).toBe("3");
  });
});

describe("answerFor", () => {
  it("says yes, with how much and where", () => {
    const a = answerFor([makeItem({ name: "Eggs", quantity: 6, location: "fridge" })], "do I have eggs?")!;
    expect(a).toMatchObject({ tone: "yes", title: "Yes, you have it", query: "eggs", onList: false });
    expect(a.text).toMatch(/^6 Eggs \(fridge\)$/i);
  });
  it("describes a staple by level", () => {
    const a = answerFor([makeItem({ name: "Rice", category: "Pantry Staples", unit: "1kg", level: 0.25, location: "pantry" })], "any rice")!;
    expect(a.text).toMatch(/^Rice: low \(pantry\)$/i);
  });
  it("lists up to three matches and counts the rest", () => {
    const many = ["Milk A", "Milk B", "Milk C", "Milk D", "Milk E"].map((name) => makeItem({ name }));
    const a = answerFor(many, "milk")!;
    expect(a.text.split(" · ")).toHaveLength(3);
    expect(a.text).toMatch(/\+2 more$/);
    expect(a.item).toBe(many[0]);
  });
  it("matches a longer name that contains what was asked", () => expect(answerFor([makeItem({ name: "Full Cream Milk" })], "milk")!.tone).toBe("yes"));
  it("says 'probably not' when it's likely finished, with the reason and the last price", () => {
    const old = makeItem({ name: "Spinach", category: "Produce", purchase_date: "2026-12-01", usage_days: 5, last_price: 3.5, last_store: "Coles" });
    const a = answerFor([old], "spinach")!;
    expect(a).toMatchObject({ tone: "maybe", title: "Probably not", addName: "Spinach", item: old });
    expect(a.text).toMatch(/^Spinach: bought 7 days ago/);
    expect(a.text).toMatch(/Last paid .*3\.50 at Coles\.$/);
  });
  it("says you've run out when it's finished", () => {
    const gone = makeItem({ name: "Butter", quantity: 0, last_price: 4 });
    const a = answerFor([gone], "butter")!;
    expect(a).toMatchObject({ tone: "no", title: "You've run out", addName: "Butter" });
    expect(a.text).toMatch(/^Butter is finished\. Last paid .*4\.00\.$/);
  });
  it("says it's not at home, and offers the name to add", () => {
    expect(answerFor([makeItem({ name: "Milk" })], "do I have saffron threads?")).toMatchObject({ tone: "no", title: "Not at home", addName: "Saffron Threads", text: "No “saffron threads” in your kitchen." });
  });
  it("prefers what you have over something finished of the same name", () => {
    const a = answerFor([makeItem({ name: "Milk", quantity: 0 }), makeItem({ name: "Milk", location: "freezer", quantity: 2 })], "milk")!;
    expect(a.tone).toBe("yes");
  });
  it("tells you if it's already on the shopping list (ignoring ticked-off entries)", () => {
    const gone = makeItem({ name: "Butter", quantity: 0 });
    expect(answerFor([gone], "butter", [onList("Butter")])!.onList).toBe(true);
    expect(answerFor([gone], "butter", [onList("butter", true)])!.onList).toBe(false);
    expect(answerFor([gone], "butter", [onList("Salted Butter")])!.onList).toBe(true);
    expect(answerFor([gone], "butter", [])!.onList).toBe(false);
    expect(answerFor([], "saffron", [onList("Saffron")])!.onList).toBe(true);
  });
  it("gives no answer for an empty or one-letter question", () => {
    expect(answerFor([], "")).toBeNull();
    expect(answerFor([], "do I have ?")).toBeNull();
    expect(answerFor([makeItem({ name: "Milk" })], "m")).toBeNull();
  });
  it.each([["tea", "Steak"], ["oil", "Toilet Paper"], ["pea", "Peanut Butter"], ["egg", "Eggplant"], ["rice", "Licorice"]])("'%s' is not found in '%s'", (q, owned) => {
    const a = answerFor([makeItem({ name: owned })], `do I have ${q}?`)!;
    expect(a.tone).toBe("no");
    expect(a.title).toBe("Not at home");
  });
});
