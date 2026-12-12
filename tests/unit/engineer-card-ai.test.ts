import { describe, expect, it } from "vitest";
import { cardFromAi } from "@/lib/engineer-card";
import { CARD_PROMPT_VERSION, cardPrompt } from "@/lib/engineer-card-ai";
import { SAMPLE_RECIPES } from "../../bench/card-recipes";

const recipe = {
  title: "Egg Fried Rice",
  servings: 2,
  ingredients: [
    { name: "Vegetable oil", amount: "2 tbsp, divided", optional: false },
    { name: "Eggs", amount: "2", optional: false },
    { name: "Spring onion", amount: null, optional: true },
  ],
  steps: ["Scramble the eggs in half the oil.", "Fry the rice in the rest."],
};

describe("cardPrompt: what the AI is asked", () => {
  const text = cardPrompt(recipe, "en-AU");
  it("lists the ingredients as codes with amounts, marks optional ones, and numbers the steps", () => {
    expect(text).toContain("RECIPE: Egg Fried Rice (serves 2)");
    expect(text).toContain("I1: 2 tbsp, divided Vegetable oil");
    expect(text).toContain("I3: Spring onion (optional)");
    expect(text).toContain("2. Fry the rice in the rest.");
  });
  it("puts the real recipe after the worked example, so the example's codes can't be mistaken for it", () => {
    expect(text.indexOf("EXAMPLE ANSWER")).toBeGreaterThan(0);
    expect(text.indexOf("NOW THIS RECIPE")).toBeGreaterThan(text.indexOf("EXAMPLE ANSWER"));
    expect(text.indexOf("RECIPE: Egg Fried Rice")).toBeGreaterThan(text.indexOf("NOW THIS RECIPE"));
  });
  it("covers the cases that went wrong: base first, divided ingredients, one finish, no empty serve box", () => {
    expect(text).toMatch(/put the base first/);
    expect(text).toMatch(/used in two places/);
    expect(text).toMatch(/ONE last action/);
    expect(text).toMatch(/bare "serve"/);
  });
  it("passes on the language, and has a version for eval reports", () => {
    expect(cardPrompt(recipe, "de-DE")).toContain("de-DE");
    expect(CARD_PROMPT_VERSION).toBeGreaterThanOrEqual(2);
  });
  it("the worked example is itself a valid card, so it never teaches a broken shape", () => {
    const answer = JSON.parse(text.slice(text.indexOf("EXAMPLE ANSWER:") + 15, text.indexOf("NOW THIS RECIPE")).trim());
    const card = cardFromAi(answer, Array.from({ length: 7 }, (_, i) => ({ optional: i === 6 })), "fp")!;
    expect(card.ops).toHaveLength(7);
    const used = new Set(card.ops.flatMap((o) => o.inputs.flatMap((x) => ("ing" in x ? [x.ing] : []))));
    expect(used.size).toBe(7);
  });
});

describe("bench/card-recipes.ts: the prompt check's recipes", () => {
  it.each(SAMPLE_RECIPES.map((r) => [r.title, r]))("%s has ingredients, steps and a reason to be there", (_t, r) => {
    expect(r.ingredients.length).toBeGreaterThan(2);
    expect(r.steps.length).toBeGreaterThan(2);
    expect(r.why.length).toBeGreaterThan(10);
  });
});
