import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { makeItem, makeRecipe } from "../helpers/factories";

const getSession = vi.fn();
vi.mock("@/lib/supabase", () => ({ supabase: { auth: { getSession: (...a: unknown[]) => getSession(...a) }, from: vi.fn(), rpc: vi.fn(), channel: vi.fn() } }));

import { setOnline } from "../setup";
import { describe as describeAction, looksLikeCommand, matchItem, parseLocal, parsePlan, planCommand, resolveDay, splitQuantity, type Action } from "@/lib/commands";

const TODAY = "2026-12-08"; // a Tuesday
const milk = makeItem({ name: "Milk" }), eggs = makeItem({ name: "Eggs" }), bread = makeItem({ name: "Bread" });
const rice = makeItem({ name: "Rice", category: "Pantry Staples", unit: "1kg", location: "pantry" });
const items = [milk, eggs, bread, rice];
const local = (text: string, list = items, ctx?: Parameters<typeof parseLocal>[2]) => parseLocal(text, list, ctx);

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date(2026, 11, 8, 12));
});

describe("resolveDay", () => {
  it.each([
    ["today", "2026-12-08"], ["tonight", "2026-12-08"], ["tomorrow", "2026-12-09"], ["tomorrow night", "2026-12-09"],
    ["tuesday", "2026-12-08"], ["thursday", "2026-12-10"], ["thursday night", "2026-12-10"], ["monday", "2026-12-14"],
    ["sunday", "2026-12-13"], ["sat", "2026-12-12"], ["thurs", "2026-12-10"], ["weds", "2026-12-09"], ["tues", "2026-12-08"],
    ["this friday", "2026-12-11"], ["next thursday", "2026-12-17"], ["next tuesday", "2026-12-15"], ["  FRIDAY ", "2026-12-11"],
  ])("%s -> %s", (phrase, want) => expect(resolveDay(phrase, TODAY)).toBe(want));
  it.each([[""], ["someday"], ["march"], ["xyz"], ["12"]])("%j is not a day", (phrase) => expect(resolveDay(phrase, TODAY)).toBeNull());
  it("works across the end of a month and year", () => {
    expect(resolveDay("friday", "2026-12-30")).toBe("2027-01-01");
    expect(resolveDay("tomorrow", "2026-12-31")).toBe("2027-01-01");
  });
  it("uses the real today by default", () => expect(resolveDay("tomorrow")).toBe("2026-12-09"));
});

describe("splitQuantity", () => {
  it.each([
    ["2 avocados", 2, "Avocados"], ["a dozen eggs", 12, "Eggs"], ["a couple of apples", 2, "Apples"], ["an apple", 1, "Apple"], ["one onion", 1, "Onion"],
    ["two eggs", 2, "Eggs"], ["ten loaves", 10, "Loaves"], ["3 x tins of beans", 3, "Tins Of Beans"], ["1.5 kg rice", 1.5, "Kg Rice"], ["some milk", 1, "Milk"],
    ["more eggs", 1, "Eggs"], ["milk", 1, "Milk"], ["  full cream   milk ", 1, "Full Cream   Milk"], ["couple limes", 2, "Limes"],
  ])("%j -> %s x %s", (input, quantity, name) => expect(splitQuantity(input)).toEqual({ quantity, name }));
});

describe("matchItem", () => {
  it("finds an item from how someone would say it", () => {
    expect(matchItem("the milk", [makeItem({ name: "Lite Milk" })])?.name).toBe("Lite Milk");
    expect(matchItem("my eggs", items)).toBe(eggs);
    expect(matchItem("all of the bread", items)).toBe(bread);
    expect(matchItem("some rice", items)).toBe(rice);
  });
  it("prefers an exact name over a partial one", () => {
    const plain = makeItem({ name: "Milk" }), oat = makeItem({ name: "Oat Milk" });
    expect(matchItem("milk", [oat, plain])).toBe(plain);
  });
  it("prefers the one you actually have", () => {
    const gone = makeItem({ name: "Milk", quantity: 0 }), have = makeItem({ name: "Milk", location: "freezer" });
    expect(matchItem("milk", [gone, have])).toBe(have);
    expect(matchItem("milk", [have, gone])).toBe(have);
  });
  it("falls back to one that's finished if that's all there is", () => {
    const gone = makeItem({ name: "Milk", quantity: 0 });
    expect(matchItem("milk", [gone])).toBe(gone);
  });
  it("is null when nothing matches or the phrase is empty", () => {
    expect(matchItem("saffron", items)).toBeNull();
    expect(matchItem("", items)).toBeNull();
    expect(matchItem("the", items)).toBeNull();
    expect(matchItem("milk", [])).toBeNull();
  });
  it.each([["oil", "Toilet Paper"], ["tea", "Steak"], ["pea", "Peanut Butter"], ["egg", "Eggplant"], ["corn", "Popcorn"], ["ham", "Hamburger Buns"]])(
    "doesn't mistake '%s' for '%s'", (phrase, owned) => expect(matchItem(phrase, [makeItem({ name: owned })])).toBeNull());
});

describe("looksLikeCommand", () => {
  it.each(["add milk", "I need eggs", "do I have rice", "ran out of milk", "tomorrow pasta", "plan curry thursday", "any milk left", "rice?", "is there bread"])("%s", (t) => expect(looksLikeCommand(t)).toBe(true));
  it.each(["milk", "hello world", "banana bread recipe", ""])("%j is not one", (t) => expect(looksLikeCommand(t)).toBe(false));
});

describe("parseLocal: shopping and stock", () => {
  const only = (text: string, list = items) => { const p = local(text, list); return p.actions; };

  it("adds to the shopping list, linking to a kitchen item when there is one", () => {
    expect(only("add milk to the shopping list")).toEqual([{ type: "add_list", name: "Milk", quantity: 1, itemId: milk.id }]);
    expect(only("put eggs on my list")).toEqual([{ type: "add_list", name: "Eggs", quantity: 1, itemId: eggs.id }]);
    expect(only("please add bread to our shopping list")[0]).toMatchObject({ type: "add_list", itemId: bread.id });
  });
  it("'need', 'buy', 'get' and 'add' all mean the shopping list", () => {
    for (const text of ["I need milk", "we need to buy milk", "buy milk", "get milk", "grab milk", "pick up milk", "add milk"])
      expect(only(text), text).toEqual([{ type: "add_list", name: "Milk", quantity: 1, itemId: milk.id }]);
  });
  it("understands quantities and lists of things", () => {
    expect(only("buy 2 avocados")).toEqual([{ type: "add_list", name: "Avocados", quantity: 2, itemId: null }]);
    expect(only("I need milk, eggs and bread").map((a) => (a as { name: string }).name)).toEqual(["Milk", "Eggs", "Bread"]);
    expect(only("add 3 apples plus a dozen limes").map((a) => (a as { quantity: number }).quantity)).toEqual([3, 12]);
  });
  it("adds to the kitchen when you say where it went", () => {
    expect(only("bought a dozen eggs")).toEqual([{ type: "add_kitchen", name: "Eggs", quantity: 12, itemId: eggs.id }]);
    expect(only("I bought milk")[0]).toMatchObject({ type: "add_kitchen", itemId: milk.id });
    expect(only("I got milk to the fridge")[0]).toMatchObject({ type: "add_kitchen" });
    expect(only("we picked up 2 breads")[0]).toMatchObject({ type: "add_kitchen", quantity: 2 });
  });
  it.each([
    "I ran out of milk", "finished the milk", "used up milk", "we are out of milk", "out of milk", "threw out the milk", "no more milk", "just finished off milk", "we have finished the milk", "used the last of the milk",
  ])("finished: %s", (text) => expect(only(text), text).toEqual([{ type: "finished", itemId: milk.id }]));
  it("finished takes several things", () => expect(only("ran out of milk and eggs").map((a) => a.type)).toEqual(["finished", "finished"]));
  it.each(["I used the milk", "ate some bread", "drank the milk", "opened a milk", "cooked with the rice"])("used: %s", (text) => expect(only(text)[0]).toMatchObject({ type: "used" }));
  it.each(["I still have rice", "we still got rice", "haven't finished the rice"])("still have: %s", (text) => expect(only(text)).toEqual([{ type: "have", itemId: rice.id }]));
  it("reports what it couldn't match instead of guessing", () => {
    const p = local("ran out of saffron");
    expect(p.actions).toEqual([]);
    expect(p.notUnderstood).toEqual(["saffron"]);
    expect(local("ate an apple").notUnderstood).toEqual(["apple"]);
  });
  it("does the parts it understands and reports the rest", () => {
    const p = local("ran out of milk and saffron");
    expect(p.actions).toEqual([{ type: "finished", itemId: milk.id }]);
    expect(p.notUnderstood).toEqual(["saffron"]);
  });
  it("splits several instructions", () => {
    expect(only("used the milk and add eggs to the list").map((a) => a.type)).toEqual(["used", "add_list"]);
    expect(only("ran out of milk, then add bread to the list").map((a) => a.type)).toEqual(["finished", "add_list"]);
    expect(only("finished the milk; buy eggs").map((a) => a.type)).toEqual(["finished", "add_list"]);
    expect(only("used the milk. I need eggs.").map((a) => a.type)).toEqual(["used", "add_list"]);
  });
  it("keeps the original text", () => expect(local("  buy milk! ").text).toBe("  buy milk! "));
  it("a question becomes a check", () => {
    expect(only("do I have eggs?")).toEqual([{ type: "ask", query: "eggs" }]);
    expect(only("any milk left")).toEqual([{ type: "ask", query: "milk" }]);
    expect(only("have we got rice")).toEqual([{ type: "ask", query: "rice" }]);
  });
  it("just an item name asks about it, but a long unknown phrase doesn't", () => {
    expect(only("rice")).toEqual([{ type: "ask", query: "rice" }]);
    expect(local("rice rice rice rice").notUnderstood).toEqual(["rice rice rice rice"]);
    expect(local("blah blah").notUnderstood).toEqual(["blah blah"]);
    expect(local("").actions).toEqual([]);
  });
  it("never picks the wrong item because of letters inside another word", () => {
    const list = [makeItem({ name: "Toilet Paper" }), makeItem({ name: "Peanut Butter" }), makeItem({ name: "Steak" })];
    for (const text of ["ran out of oil", "finished the pea", "used the tea", "I still have egg"]) {
      const p = local(text, list);
      expect(p.actions.filter((a) => a.type !== "add_list" && a.type !== "ask"), text).toEqual([]);
      expect(p.notUnderstood.length, text).toBeGreaterThan(0);
    }
  });
});

describe("parseLocal: the weekly menu", () => {
  const ctx = { today: TODAY, recipes: [makeRecipe({ title: "Butter Chicken", saved: true, emoji: "🍛" }), makeRecipe({ title: "Lentil Soup", saved: false, emoji: "🍲" })] };
  const plan = (text: string, c = ctx) => parseLocal(text, items, c).actions[0] as Extract<Action, { type: "plan" }>;

  it.each([
    ["plan pasta for thursday dinner", "2026-12-10", ["dinner"], "Pasta"],
    ["plan pasta thursday dinner", "2026-12-10", ["dinner"], "Pasta"],
    ["add tacos to friday", "2026-12-11", ["lunch", "dinner"], "Tacos"],
    ["cook curry on sat for lunch", "2026-12-12", ["lunch"], "Curry"],
    ["plan pasta for dinner on thursday", "2026-12-10", ["dinner"], "Pasta"],
    ["make curry tomorrow night", "2026-12-09", ["dinner"], "Curry"],
    ["we're having tacos on friday", "2026-12-11", ["lunch", "dinner"], "Tacos"],
    ["thursday dinner: pasta", "2026-12-10", ["dinner"], "Pasta"],
    ["friday is pizza", "2026-12-11", ["lunch", "dinner"], "Pizza"],
    ["tonight we're having tacos", "2026-12-08", ["dinner"], "Tacos"],
    ["plan stew for friday lunch and dinner", "2026-12-11", ["lunch", "dinner"], "Stew"],
    ["schedule stew for monday breakfast", "2026-12-14", ["breakfast"], "Stew"],
    ["plan stew for supper on friday", "2026-12-11", ["dinner"], "Stew"],
    ["plan stew for next thursday", "2026-12-17", ["lunch", "dinner"], "Stew"],
  ])("%s", (text, day, meals, title) => expect(plan(text)).toMatchObject({ type: "plan", day, meals, title, kind: "custom", recipeId: null }));

  it("a typed-in dish gets an emoji", () => expect(typeof plan("plan pasta thursday").emoji).toBe("string"));
  it("links to a saved recipe by name, using its emoji", () => {
    const p = plan("thursday dinner: butter chicken");
    expect(p).toMatchObject({ kind: "recipe", title: "Butter Chicken", emoji: "🍛", recipeId: ctx.recipes[0].id });
  });
  it("also links to a suggested idea, but prefers a saved recipe", () => {
    expect(plan("plan lentil soup for friday")).toMatchObject({ kind: "recipe", title: "Lentil Soup" });
    const both = { ...ctx, recipes: [makeRecipe({ title: "Chicken Pie", saved: false }), makeRecipe({ title: "Chicken Pie", saved: true })] };
    expect(plan("plan chicken pie for friday", both).recipeId).toBe(both.recipes[1].id);
  });
  it("finds a recipe from part of its name", () => expect(plan("plan butter for friday")).toMatchObject({ kind: "recipe", title: "Butter Chicken" }));
  it("leftovers, with or without what they're of", () => {
    expect(plan("friday is leftovers")).toMatchObject({ kind: "leftovers", title: "Leftovers", emoji: "🥡", recipeId: null });
    expect(plan("friday is leftovers of curry")).toMatchObject({ kind: "leftovers", title: "Curry" });
    expect(plan("plan chicken leftovers for friday")).toMatchObject({ kind: "leftovers", title: "Chicken" });
  });
  it("eating out and takeaway", () => {
    expect(plan("eating out saturday")).toMatchObject({ kind: "eating_out", title: "Eating out", day: "2026-12-12", emoji: "🍴" });
    expect(plan("we're eating out on friday for lunch")).toMatchObject({ kind: "eating_out", meals: ["lunch"] });
    expect(plan("friday is takeaway")).toMatchObject({ kind: "eating_out", title: "Takeaway" });
  });
  it("'pizza night' means pizza, for dinner", () => expect(plan("plan pizza night friday")).toMatchObject({ title: "Pizza", meals: ["dinner"] }));
  it("is left to the list/kitchen rules when it's really about stock", () => {
    expect(parsePlan("add eggs to the list on friday", ctx)).toBeNull();
    expect(parsePlan("put the chicken in the freezer on monday", ctx)).toBeNull();
    expect(parseLocal("add eggs to the shopping list", items, ctx).actions[0]).toMatchObject({ type: "add_list" });
  });
  it("a question isn't a plan", () => expect(parseLocal("do I have pasta for friday?", items, ctx).actions.every((a) => a.type !== "plan")).toBe(true));
  it("needs a day to be a plan", () => expect(parsePlan("plan pasta", ctx)).toBeNull());
  it("is ignored without the menu context", () => {
    const p = parseLocal("plan pasta for thursday", items);
    expect(p.actions).toEqual([]);
    expect(p.notUnderstood).toEqual(["plan pasta for thursday"]);
  });
  it("mixes with other instructions", () => {
    const p = parseLocal("used the milk and plan pasta for thursday dinner", items, ctx);
    expect(p.actions.map((a) => a.type)).toEqual(["used", "plan"]);
  });
});

describe("'got', and contractions like I've", () => {
  it("'got X to the fridge' says where it went, so it adds to the kitchen", () => {
    expect(local("got milk to the fridge").actions).toEqual([{ type: "add_kitchen", name: "Milk", quantity: 1, itemId: milk.id }]);
    expect(local("got eggs into the freezer").actions[0]).toMatchObject({ type: "add_kitchen" });
    expect(local("got 2 breads to the pantry").actions[0]).toMatchObject({ type: "add_kitchen", quantity: 2 });
  });
  it("but 'got X?' is still a question, including 'in the fridge'", () => {
    for (const text of ["got milk", "got milk?", "got any eggs", "got milk in the fridge", "got milk in the fridge?"]) expect(local(text).actions, text).toEqual([expect.objectContaining({ type: "ask" })]);
  });
  it.each(["I've finished the milk", "we've run out of milk", "I've run out of milk", "I've just finished off the milk", "I\u2019ve finished the milk", "We\u2019ve run out of milk"])(
    "%s is understood on the device", (text) => expect(local(text).actions).toEqual([{ type: "finished", itemId: milk.id }]));
  it("a curly apostrophe works for the other contractions too", () => {
    expect(local("let\u2019s plan pasta for thursday dinner", items, { today: TODAY, recipes: [] }).actions[0]).toMatchObject({ type: "plan", title: "Pasta" });
  });
  it("looksLikeCommand recognises them", () => {
    for (const text of ["I've finished the milk", "we\u2019ve run out of milk"]) expect(looksLikeCommand(text), text).toBe(true);
  });
  it("doesn't turn ordinary words into commands", () => {
    expect(looksLikeCommand("ivory soap")).toBe(false);
    expect(local("I've got nothing to say").notUnderstood.length).toBeGreaterThan(0);
  });
});

describe("describe (the confirmation text)", () => {
  const byId = new Map([milk, eggs, rice].map((i) => [i.id, i]));
  it.each([
    [{ type: "finished", itemId: milk.id }, "Mark Milk finished"],
    [{ type: "used", itemId: milk.id }, "Use one Milk"],
    [{ type: "used", itemId: rice.id }, "Lower Rice by a level"],
    [{ type: "have", itemId: eggs.id }, "Confirm you still have Eggs"],
    [{ type: "add_list", name: "Avocados", quantity: 2, itemId: null }, "Add Avocados ×2 to your shopping list"],
    [{ type: "add_list", name: "Milk", quantity: 1, itemId: milk.id }, "Add Milk to your shopping list"],
    [{ type: "add_kitchen", name: "eggs", quantity: 12, itemId: eggs.id }, "Add 12 Eggs to your kitchen"],
    [{ type: "add_kitchen", name: "Avocados", quantity: 2, itemId: null }, "Add Avocados ×2 to your kitchen"],
    [{ type: "ask", query: "rice" }, "Check: rice"],
    [{ type: "finished", itemId: "gone" }, "Mark item finished"],
  ] as [Action, string][])("%j", (action, text) => expect(describeAction(action, byId)).toBe(text));
  it("describes a menu change with the day and meals", () => {
    const text = describeAction({ type: "plan", day: "2026-12-10", meals: ["dinner"], title: "Pasta", recipeId: null, kind: "custom", emoji: null }, byId);
    expect(text).toMatch(/^Plan Pasta for .+ 10 · dinner$/);
    expect(describeAction({ type: "plan", day: "2026-12-10", meals: ["lunch", "dinner"], title: "Curry", recipeId: null, kind: "leftovers", emoji: null }, byId)).toMatch(/^Plan leftovers of Curry for .+ · lunch & dinner$/);
  });
});

describe("planCommand (the on-device rules first, the AI only for what's left)", () => {
  const fetchMock = vi.fn();
  beforeEach(() => {
    fetchMock.mockReset();
    getSession.mockReset();
    getSession.mockResolvedValue({ data: { session: { access_token: "tok" } } });
    vi.stubGlobal("fetch", fetchMock);
  });
  afterEach(() => void vi.stubGlobal("fetch", undefined));
  const aiReply = (body: unknown, status = 200) => fetchMock.mockResolvedValue(new Response(JSON.stringify(body), { status }));

  it("doesn't call the AI when everything was understood", async () => {
    const p = await planCommand("ran out of milk", items);
    expect(p.actions).toEqual([{ type: "finished", itemId: milk.id }]);
    expect(fetchMock).not.toHaveBeenCalled();
  });
  it("doesn't call the AI while offline", async () => {
    setOnline(false);
    const p = await planCommand("the fizzy stuff is all gone now", items);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(p.notUnderstood).toHaveLength(1);
  });
  it("doesn't call the AI when signed out", async () => {
    getSession.mockResolvedValue({ data: { session: null } });
    const p = await planCommand("the fizzy stuff is all gone now", items);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(p.notUnderstood).toEqual(["the fizzy stuff is all gone now"]);
  });
  it("asks the AI for what it didn't understand, sending the person's own token and a trimmed item list", async () => {
    const many = Array.from({ length: 300 }, (_, i) => makeItem({ name: `Item ${i}`, unit: "x" }));
    aiReply({ actions: [{ type: "finished", itemId: many[0].id }], notUnderstood: [] });
    const p = await planCommand("the very last of that fizzy stuff is gone", many);
    expect(p.actions).toEqual([{ type: "finished", itemId: many[0].id }]);
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe("/api/command");
    expect(init.headers.Authorization).toBe("Bearer tok");
    const sent = JSON.parse(init.body);
    expect(sent.text).toBe("the very last of that fizzy stuff is gone");
    expect(sent.items).toHaveLength(250);
    expect(Object.keys(sent.items[0]).sort()).toEqual(["id", "name", "unit"]);
  });
  it("keeps what the rules understood if the AI understood less", async () => {
    aiReply({ actions: [], notUnderstood: ["everything"] });
    const p = await planCommand("ran out of milk and a mystery", items);
    expect(p.actions).toEqual([{ type: "finished", itemId: milk.id }]);
  });
  it.each([[500], [401], [503]])("falls back to the rules when the AI answers %i", async (status) => {
    aiReply({ error: "x" }, status);
    const p = await planCommand("ran out of milk and saffron", items);
    expect(p.actions).toEqual([{ type: "finished", itemId: milk.id }]);
    expect(p.notice).toBeUndefined();
  });
  it("falls back when the request fails or the answer isn't usable", async () => {
    fetchMock.mockRejectedValue(new TypeError("offline"));
    expect((await planCommand("ran out of milk and saffron", items)).actions).toHaveLength(1);
    fetchMock.mockResolvedValue(new Response("not json", { status: 200 }));
    expect((await planCommand("ran out of milk and saffron", items)).actions).toHaveLength(1);
    aiReply({ nothing: true });
    expect((await planCommand("ran out of milk and saffron", items)).actions).toHaveLength(1);
  });
  it("doesn't leave the command bar spinning if the AI stalls: after 20 s it uses what the rules understood", async () => {
    vi.useFakeTimers();
    fetchMock.mockImplementation((_u: unknown, init: RequestInit) => new Promise((_r, rej) => init.signal!.addEventListener("abort", () => rej(new DOMException("x", "AbortError")))));
    const pending = planCommand("ran out of milk and saffron", items);
    await vi.advanceTimersByTimeAsync(19_999);
    let done = false;
    void pending.then(() => (done = true));
    await vi.advanceTimersByTimeAsync(0);
    expect(done).toBe(false);
    await vi.advanceTimersByTimeAsync(2);
    expect((await pending).actions).toEqual([{ type: "finished", itemId: milk.id }]);
    vi.useRealTimers();
  });
  it("says so when today's smart-command limit is used up, and still does what it can", async () => {
    aiReply({ code: "daily_limit", error: "You've used today's smart commands." }, 429);
    const p = await planCommand("ran out of milk and saffron", items);
    expect(p.actions).toEqual([{ type: "finished", itemId: milk.id }]);
    expect(p.notice).toBe("You've used today's smart commands.");
  });
  it("a 429 for any other reason isn't treated as the daily limit", async () => {
    aiReply({ code: "busy" }, 429);
    const p = await planCommand("ran out of milk and saffron", items);
    expect(p.notice).toBeUndefined();
  });
  it("menu instructions are never sent to the AI; only the rest is", async () => {
    aiReply({ actions: [{ type: "finished", itemId: milk.id }], notUnderstood: [] });
    const p = await planCommand("plan pasta for thursday dinner and ran out of the fizzy thing", items, { today: TODAY, recipes: [] });
    const sent = JSON.parse(fetchMock.mock.calls[0][1].body);
    expect(sent.text).not.toMatch(/pasta/i);
    expect(p.actions.map((a) => a.type)).toEqual(["plan", "finished"]);
  });
});
