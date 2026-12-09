import { describe, expect, it, vi } from "vitest";

const getUser = vi.fn();
const createClient = vi.fn((..._args: unknown[]) => ({ auth: { getUser } }));
vi.mock("@supabase/supabase-js", () => ({ createClient: (...a: unknown[]) => createClient(...a) }));

import { kitchenCodes, signedIn, str, strings, toDraft, writingRules } from "@/lib/recipe-parse";

const codes = new Map([["K1", { id: "item-1", name: "Garlic Bulb" }], ["K2", { id: "item-2", name: "Rice" }]]);
const base = { title: "Garlic Rice", ingredients: [{ name: "Rice" }] };

describe("str (cleans text from the AI)", () => {
  it("trims, collapses whitespace and cuts to length", () => {
    expect(str("  Hello \n  world  ", 50)).toBe("Hello world");
    expect(str("abcdef", 3)).toBe("abc");
  });
  it.each([[""], ["   "], [null], [undefined], [42], [{}], [["x"]]])("gives null for %j", (v) => expect(str(v, 10)).toBeNull());
});

describe("strings", () => {
  it("keeps non-empty strings, cleans them, and limits how many", () => {
    expect(strings([" a ", "", 3, null, "b", "c", "d", "e", "f", "g"])).toEqual(["a", "b", "c", "d", "e"]);
    expect(strings(["a", "b", "c"], 2)).toEqual(["a", "b"]);
  });
  it("cuts each to 120 characters", () => expect(strings(["x".repeat(500)])[0]).toHaveLength(120));
  it("copes with not being a list", () => {
    for (const v of [null, undefined, "text", 5, {}]) expect(strings(v)).toEqual([]);
  });
});

describe("toDraft (the AI's answer -> a recipe the app can show)", () => {
  it("builds a draft from a complete answer", () => {
    const d = toDraft({
      title: "  Garlic   Rice ", emoji: "🍚", summary: "Simple.", minutes: 25.4, servings: 4.6, tags: ["quick", "vegan", "quick", "nonsense", "spicy", "one-pot"],
      ingredients: [{ name: "Garlic", key: "K1", amount: "2 cloves" }, { name: "Salt", basic: true, optional: true }, { name: "Rice", amount: " 1 cup " }],
      steps: ["Cook the rice.", "  Fry garlic.  ", "", 5],
    }, codes)!;
    expect(d).toMatchObject({ title: "Garlic Rice", emoji: "🍚", summary: "Simple.", minutes: 25, servings: 5, tags: ["quick", "vegan", "spicy"], steps: ["Cook the rice.", "Fry garlic."] });
    expect(d.ingredients).toEqual([
      { name: "Garlic", amount: "2 cloves", item_id: "item-1", item_name: "Garlic Bulb", basic: false, optional: false },
      { name: "Salt", amount: null, item_id: null, item_name: null, basic: true, optional: true },
      { name: "Rice", amount: "1 cup", item_id: null, item_name: null, basic: false, optional: false },
    ]);
  });
  it("says there's no recipe when the AI says so, or has no title or ingredients", () => {
    expect(toDraft({ ...base, is_recipe: false }, codes)).toBeNull();
    expect(toDraft({ ingredients: base.ingredients }, codes)).toBeNull();
    expect(toDraft({ title: "  ", ingredients: base.ingredients }, codes)).toBeNull();
    expect(toDraft({ title: "X", ingredients: [] }, codes)).toBeNull();
    expect(toDraft({ title: "X" }, codes)).toBeNull();
    expect(toDraft({ title: "X", ingredients: [{ name: "" }, { nope: 1 }, null] }, codes)).toBeNull();
  });
  it("links an ingredient to the person's item only for a real code (any case or punctuation)", () => {
    const ing = (key: unknown) => toDraft({ ...base, ingredients: [{ name: "Garlic", key }] }, codes)!.ingredients[0];
    expect(ing("k1").item_id).toBe("item-1");
    expect(ing(" K-1 ").item_id).toBe("item-1");
    expect(ing("K99").item_id).toBeNull();
    expect(ing(7).item_id).toBeNull();
    expect(ing(undefined).item_id).toBeNull();
  });
  it("something you have is never 'assumed'", () => {
    const [i] = toDraft({ ...base, ingredients: [{ name: "Salt", key: "K2", basic: true }] }, codes)!.ingredients;
    expect(i.basic).toBe(false);
  });
  it("only accepts true (not 'yes' or 1) for flags", () => {
    const [i] = toDraft({ ...base, ingredients: [{ name: "Salt", basic: "true", optional: 1 }] }, codes)!.ingredients;
    expect(i).toMatchObject({ basic: false, optional: false });
  });
  it("drops repeated ingredients, case-insensitively, and keeps the first", () => {
    const d = toDraft({ ...base, ingredients: [{ name: "Rice", amount: "1 cup" }, { name: "RICE", amount: "2 cups" }, { name: "Garlic" }] }, codes)!;
    expect(d.ingredients.map((i) => [i.name, i.amount])).toEqual([["Rice", "1 cup"], ["Garlic", null]]);
  });
  it("limits sizes: 40 ingredients, 25 steps, 3 tags, 120-character title", () => {
    const d = toDraft({
      title: "T".repeat(300), ingredients: Array.from({ length: 60 }, (_, i) => ({ name: `Ing ${i}` })), steps: Array.from({ length: 40 }, (_, i) => `Step ${i}`),
      tags: ["quick", "vegetarian", "vegan", "spicy"],
    }, codes)!;
    expect(d.title).toHaveLength(120);
    expect(d.ingredients).toHaveLength(40);
    expect(d.steps).toHaveLength(25);
    expect(d.tags).toHaveLength(3);
  });
  it.each([[0], [-5], ["20"], [NaN], [Infinity], [null]])("minutes %j is dropped, and %j servings too", (v) => {
    const d = toDraft({ ...base, minutes: v, servings: v }, codes)!;
    expect(d.minutes).toBeNull();
    expect(d.servings).toBeNull();
  });
  it("clamps minutes to 600 and servings to 20", () => {
    const d = toDraft({ ...base, minutes: 5000, servings: 500 }, codes)!;
    expect([d.minutes, d.servings]).toEqual([600, 20]);
  });
  it("only keeps an emoji that is one", () => {
    expect(toDraft({ ...base, emoji: "🍚" }, codes)!.emoji).toBe("🍚");
    expect(toDraft({ ...base, emoji: "rice" }, codes)!.emoji).toBeNull();
    expect(toDraft({ ...base, emoji: "" }, codes)!.emoji).toBeNull();
  });
  it("cleans a long or messy summary", () => {
    expect(toDraft({ ...base, summary: "s".repeat(500) }, codes)!.summary).toHaveLength(300);
    expect(toDraft({ ...base, summary: "  " }, codes)!.summary).toBeNull();
  });
  it("can't be tricked into extra fields by the model's output", () => {
    const d = toDraft({ ...base, household_id: "evil", saved: true, id: "x", created_by: "y" }, codes)!;
    expect(Object.keys(d).sort()).toEqual(["emoji", "ingredients", "minutes", "servings", "steps", "summary", "tags", "title"]);
  });
  it("copes with the wrong types everywhere", () => {
    const d = toDraft({ title: "OK", ingredients: "nope", steps: "nope", tags: "nope" }, codes);
    expect(d).toBeNull(); // no usable ingredients
    expect(toDraft({ ...base, steps: 5, tags: {} }, codes)).toMatchObject({ steps: [], tags: [] });
  });
});

describe("kitchenCodes", () => {
  const client = (data: unknown) => {
    const chain: Record<string, unknown> = {};
    chain.select = vi.fn(() => chain);
    chain.order = vi.fn(() => chain);
    chain.limit = vi.fn(() => Promise.resolve({ data }));
    return { from: vi.fn(() => chain), chain } as never;
  };
  it("numbers the person's items so the AI can refer to them", async () => {
    const r = await kitchenCodes(client([{ id: "a", name: "Garlic Bulb", unit: null }, { id: "b", name: "Rice", unit: "1kg" }]));
    expect(r.lines).toEqual(["K1: Garlic Bulb", "K2: Rice (1kg)"]);
    expect(r.codes.get("K2")).toEqual({ id: "b", name: "Rice", unit: "1kg" });
  });
  it("copes with an empty kitchen or a failed query", async () => {
    expect((await kitchenCodes(client([]))).lines).toEqual([]);
    expect((await kitchenCodes(client(null))).lines).toEqual([]);
  });
});

describe("writingRules", () => {
  it("tells the AI the device language and lists the kitchen", () => {
    const text = writingRules("fr-FR", ["K1: Ail"]);
    expect(text).toContain("fr-FR");
    expect(text).toContain("K1: Ail");
  });
  it("says so when the kitchen is empty", () => expect(writingRules("en", [])).toContain("(empty)"));
});

describe("signedIn", () => {
  const req = (auth?: string) => new Request("http://x/api", { headers: auth ? { authorization: auth } : {} });
  it("asks to sign in again with no token", async () => {
    const r = await signedIn(req());
    expect((r as { error: Response }).error.status).toBe(401);
  });
  it("asks to sign in again when the token isn't valid", async () => {
    getUser.mockResolvedValueOnce({ data: { user: null } });
    const r = await signedIn(req("Bearer bad"));
    expect((r as { error: Response }).error.status).toBe(401);
  });
  it("gives back a client that acts as the person, using their own token", async () => {
    getUser.mockResolvedValueOnce({ data: { user: { id: "u1" } } });
    const r = await signedIn(req("bearer tok123"));
    expect((r as { user: { id: string } }).user.id).toBe("u1");
    expect(getUser).toHaveBeenLastCalledWith("tok123");
    const opts = createClient.mock.calls.at(-1)![2] as { global: { headers: { Authorization: string } }; auth: { persistSession: boolean } };
    expect(opts.global.headers.Authorization).toBe("Bearer tok123");
    expect(opts.auth.persistSession).toBe(false);
  });
});
