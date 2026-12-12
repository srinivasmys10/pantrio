import { describe, expect, it } from "vitest";
import { cardAsText, cardFromAi, cardIsCurrent, cardQuality, layoutCard, readCard, recipeFingerprint, type CardLayout, type EngineerCard } from "@/lib/engineer-card";

const ing = (n: number, optional: number[] = []) => Array.from({ length: n }, (_, i) => ({ optional: optional.includes(i) }));

/** Every cell of the table is covered exactly once, so the browser draws it as intended. */
function covers(layout: CardLayout) {
  const grid = layout.rows.map(() => Array<number>(layout.columns).fill(0));
  layout.rows.forEach((row, r) =>
    row.forEach((c) => {
      for (let i = r; i < r + c.rowSpan; i++) for (let j = c.col; j < c.col + c.colSpan; j++) grid[i][j]++;
    }),
  );
  return grid.every((g) => g.every((v) => v === 1));
}

// The peanut butter cookie dough from cookingforengineers.com, as the AI would answer it.
const cookies = {
  before: ["preheat oven to 190°C"],
  notes: ["Chill at least 1 hour"],
  ops: [
    { id: "S1", action: "mix", inputs: ["I1", "I2"] },
    { id: "S2", action: "mix", inputs: ["S1", "I3", "I4"] },
    { id: "S3", action: "mix", inputs: ["S2", "I5"] },
    { id: "S4", action: "sift", inputs: ["I6", "I7", "I8"] },
    { id: "S5", action: "slowly add while stirring", inputs: ["S3", "S4"] },
    { id: "S6", action: "refrigerate 1 hour", inputs: ["S5"] },
  ],
};

describe("cardFromAi: what the AI answered -> a card", () => {
  it("turns codes into positions", () => {
    const card = cardFromAi(cookies, ing(8), "fp")!;
    expect(card.ops[0]).toEqual({ action: "mix", inputs: [{ ing: 0 }, { ing: 1 }] });
    expect(card.ops[4]).toEqual({ action: "slowly add while stirring", inputs: [{ op: 2 }, { op: 3 }] });
    expect(card).toMatchObject({ v: 1, fingerprint: "fp", before: ["preheat oven to 190°C"], notes: ["Chill at least 1 hour"] });
  });
  it("uses each ingredient and each action once, and drops unknown, later or made-up references", () => {
    const card = cardFromAi(
      { ops: [{ id: "S1", action: "mince", inputs: ["I1", "I1", "I9", "S2", "X1", 3] }, { id: "S2", action: "fry", inputs: ["S1", "S1", "I2"] }] },
      ing(2),
      "fp",
    )!;
    expect(card.ops).toEqual([
      { action: "mince", inputs: [{ ing: 0 }] },
      { action: "fry", inputs: [{ op: 0 }, { ing: 1 }] },
    ]);
  });
  it("drops actions with nothing going into them, and keeps later references right", () => {
    const card = cardFromAi({ ops: [{ id: "S1", action: "relax", inputs: [] }, { id: "S2", action: "chop", inputs: ["I1"] }, { id: "S3", action: "fry", inputs: ["S2", "S1"] }] }, ing(1), "fp")!;
    expect(card.ops).toEqual([{ action: "chop", inputs: [{ ing: 0 }] }, { action: "fry", inputs: [{ op: 0 }] }]);
  });
  it("reads ids written slightly differently (s01, 2)", () => {
    const card = cardFromAi({ ops: [{ id: "s01", action: "chop", inputs: ["i1"] }, { id: "2", action: "fry", inputs: ["S1", " I2 "] }] }, ing(2), "fp")!;
    expect(card.ops[1].inputs).toEqual([{ op: 0 }, { ing: 1 }]);
  });
  it("refuses a card that places fewer than half of the ingredients (optional ones don't count)", () => {
    expect(cardFromAi({ ops: [{ id: "S1", action: "mix", inputs: ["I1"] }] }, ing(3), "fp")).toBeNull();
    expect(cardFromAi({ ops: [{ id: "S1", action: "mix", inputs: ["I1", "I2"] }] }, ing(3), "fp")).not.toBeNull();
    expect(cardFromAi({ ops: [{ id: "S1", action: "mix", inputs: ["I1"] }] }, ing(3, [1, 2]), "fp")).not.toBeNull();
  });
  it("refuses an answer with no usable actions", () => {
    for (const raw of [null, "text", {}, { ops: "x" }, { ops: [{ action: "", inputs: ["I1"] }] }]) expect(cardFromAi(raw, ing(2), "fp")).toBeNull();
  });
  it("keeps the text short and tidy", () => {
    const card = cardFromAi({ ops: [{ id: "S1", action: `  mix   ${"x".repeat(100)}`, inputs: ["I1"] }], before: ["a", "", 5, "b", "c", "d", "e"] }, ing(1), "fp")!;
    expect(card.ops[0].action).toHaveLength(60);
    expect(card.ops[0].action.startsWith("mix x")).toBe(true);
    expect(card.before).toEqual(["a", "b", "c", "d"]);
  });
});

describe("readCard: a stored card is never trusted", () => {
  it("returns null for anything that isn't a card", () => {
    for (const v of [null, undefined, 3, "x", [], {}, { ops: [] }]) expect(readCard(v, 3)).toBeNull();
  });
  it("drops ingredients the recipe doesn't have (e.g. one was removed in an edit)", () => {
    expect(readCard({ ops: [{ action: "mix", inputs: [{ ing: 0 }, { ing: 5 }, { ing: -1 }, { ing: 1.5 }] }] }, 2)!.ops[0].inputs).toEqual([{ ing: 0 }]);
  });
  it("can't be made into a loop", () => {
    const card = readCard({ ops: [{ action: "a", inputs: [{ ing: 0 }, { op: 1 }, { op: 0 }] }, { action: "b", inputs: [{ op: 1 }, { op: 0 }, { ing: 1 }] }] }, 2)!;
    expect(card.ops).toEqual([{ action: "a", inputs: [{ ing: 0 }] }, { action: "b", inputs: [{ op: 0 }, { ing: 1 }] }]);
  });
  it("caps the number of actions", () => {
    const ops = Array.from({ length: 50 }, (_, i) => ({ action: "x", inputs: [{ ing: i }] }));
    expect(readCard({ ops }, 50)!.ops).toHaveLength(30);
  });
});

describe("layoutCard: drawing it as a table", () => {
  it("lays out the cookie dough like Cooking for Engineers does", () => {
    const card = cardFromAi(cookies, ing(8), "fp")!;
    const layout = layoutCard(card, 8);
    expect(covers(layout)).toBe(true);
    expect(layout.columns).toBe(6); // ingredients + mix, mix, mix, slowly add, refrigerate
    expect(layout.unused).toEqual([]);
    // Ingredients in the order they go in
    expect(layout.rows.map((r) => (r[0].kind === "ing" ? r[0].ing : -1))).toEqual([0, 1, 2, 3, 4, 5, 6, 7]);
    // The first row starts every box of the dough's main line
    expect(layout.rows[0].map((c) => (c.kind === "op" ? `${c.action}:${c.rowSpan}` : "ing"))).toEqual([
      "ing", "mix:2", "mix:4", "mix:5", "slowly add while stirring:8", "refrigerate 1 hour:8",
    ]);
    // Sugar is added at the second mix, so its box stretches across the first mix's column
    expect(layout.rows[2][0]).toMatchObject({ kind: "ing", colSpan: 2 });
    // Sifted flour stretches from the sift to "slowly add"
    const sift = layout.rows[5].find((c) => c.kind === "op")!;
    expect(sift).toMatchObject({ action: "sift", col: 1, colSpan: 3, rowSpan: 3 });
    // Only the finished dish is marked as last
    expect(layout.rows.flat().filter((c) => c.kind === "op" && c.last).map((c) => c.kind === "op" && c.action)).toEqual(["refrigerate 1 hour"]);
  });
  it("covers every cell for awkward shapes too: single steps, several finished parts", () => {
    const shapes = [
      { ops: [{ action: "serve", inputs: [{ ing: 0 }] }] },
      { ops: [{ action: "mix", inputs: [{ ing: 0 }, { ing: 1 }] }, { action: "chop", inputs: [{ ing: 2 }] }, { action: "fry", inputs: [{ op: 1 }, { ing: 3 }] }] },
      { ops: [{ action: "a", inputs: [{ ing: 0 }] }, { action: "b", inputs: [{ op: 0 }] }, { action: "c", inputs: [{ op: 1 }] }, { action: "d", inputs: [{ ing: 1 }, { op: 2 }] }] },
    ];
    for (const s of shapes) {
      const layout = layoutCard(readCard(s, 4)!, 4);
      expect(covers(layout)).toBe(true);
      for (const row of layout.rows) expect(row.at(-1)!.col + row.at(-1)!.colSpan).toBeLessThanOrEqual(layout.columns);
    }
  });
  it("lists ingredients that aren't on the card", () => {
    expect(layoutCard(readCard({ ops: [{ action: "mix", inputs: [{ ing: 1 }] }] }, 3)!, 3).unused).toEqual([0, 2]);
  });
});

describe("recipeFingerprint: spotting an out-of-date card", () => {
  const recipe = { ingredients: [{ name: "Garlic", amount: "2 cloves" }], steps: ["Fry the garlic."] };
  it("stays the same for the same recipe", () => expect(recipeFingerprint(recipe)).toBe(recipeFingerprint(structuredClone(recipe))));
  it("changes when an amount, a name or a step changes", () => {
    const fp = recipeFingerprint(recipe);
    expect(recipeFingerprint({ ...recipe, ingredients: [{ name: "Garlic", amount: "3 cloves" }] })).not.toBe(fp);
    expect(recipeFingerprint({ ...recipe, ingredients: [{ name: "Ginger", amount: "2 cloves" }] })).not.toBe(fp);
    expect(recipeFingerprint({ ...recipe, steps: ["Fry the garlic until golden."] })).not.toBe(fp);
  });
  it("cardIsCurrent compares a card with the recipe as it is now", () => {
    const card = { fingerprint: recipeFingerprint(recipe) } as EngineerCard;
    expect(cardIsCurrent(card, recipe)).toBe(true);
    expect(cardIsCurrent(card, { ...recipe, steps: [] })).toBe(false);
  });
});

describe("cardAsText: copying the card into a message", () => {
  const recipe = {
    title: "Garlic Noodles",
    emoji: "🍜",
    minutes: 15,
    servings: 2,
    ingredients: [
      { name: "Noodles", amount: "200 g", optional: false },
      { name: "Garlic", amount: "3 cloves", optional: false },
      { name: "Soy sauce", amount: "2 tbsp", optional: false },
      { name: "Chilli flakes", amount: null, optional: true },
      { name: "Lime", amount: "1", optional: false },
    ],
  };
  const card = readCard(
    {
      before: ["boil a pot of water"],
      notes: ["Don't let the garlic brown."],
      ops: [
        { action: "cook 3 min", inputs: [{ ing: 0 }] },
        { action: "fry 1 min", inputs: [{ ing: 1 }] },
        { action: "toss", inputs: [{ op: 0 }, { op: 1 }, { ing: 2 }, { ing: 3 }] },
      ],
    },
    5,
  )!;

  it("writes each box as a numbered line saying what goes in, earlier boxes as 'step N'", () => {
    expect(cardAsText(card, recipe)).toBe(
      [
        "🍜 Garlic Noodles · engineer's card",
        "15 min · serves 2",
        "",
        "First: boil a pot of water",
        "",
        "1. cook 3 min: 200 g Noodles",
        "2. fry 1 min: 3 cloves Garlic",
        "3. toss: step 1 + step 2 + 2 tbsp Soy sauce + Chilli flakes (optional)",
        "",
        "Also: 1 Lime",
        "",
        "Tips:",
        "- Don't let the garlic brown.",
      ].join("\n"),
    );
  });
  it("leaves out the parts a card doesn't have", () => {
    const plain = readCard({ ops: [{ action: "serve", inputs: [{ ing: 0 }] }] }, 1)!;
    expect(cardAsText(plain, { title: "Toast", ingredients: [{ name: "Bread", amount: null, optional: false }] })).toBe("Toast · engineer's card\n\n1. serve: Bread");
  });
});

describe("refinements to what the AI makes", () => {
  const ops = (last: { action: string; inputs: string[] }) => ({
    ops: [{ id: "S1", action: "chop", inputs: ["I1"] }, { id: "S2", action: "fry 2 min", inputs: ["S1", "I2"] }, { id: "S3", ...last }],
  });
  it.each(["serve", "Serve hot", "plate up", "enjoy!", "serve immediately"])("drops a last '%s' box that adds nothing", (action) => {
    const card = cardFromAi(ops({ action, inputs: ["S2"] }), ing(2), "fp")!;
    expect(card.ops.map((o) => o.action)).toEqual(["chop", "fry 2 min"]);
  });
  it("keeps it when something goes in at that point, or it says more than 'serve'", () => {
    expect(cardFromAi(ops({ action: "serve", inputs: ["S2", "I3"] }), ing(3), "fp")!.ops).toHaveLength(3);
    expect(cardFromAi(ops({ action: "serve over rice", inputs: ["S2"] }), ing(2), "fp")!.ops).toHaveLength(3);
  });
  it("never drops the only box", () => {
    expect(cardFromAi({ ops: [{ id: "S1", action: "serve", inputs: ["I1"] }] }, ing(1), "fp")!.ops).toHaveLength(1);
  });

  it("cardQuality: placed ingredients, finished parts, width and long labels", () => {
    const card = readCard(
      {
        ops: [
          { action: "chop", inputs: [{ ing: 0 }] },
          { action: "fry until soft and golden all over", inputs: [{ op: 0 }, { ing: 1 }] },
          { action: "whisk", inputs: [{ ing: 2 }] }, // never joined to the rest
        ],
      },
      5,
    )!;
    expect(cardQuality(card, ing(5, [4]))).toEqual({ required: 4, placedRequired: 3, unplaced: [3, 4], ends: 2, columns: 3, ops: 3, longLabels: 1 });
  });
});
