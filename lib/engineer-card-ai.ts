// Server only: what the AI is asked when it makes an engineer's card. Shared by app/api/recipes/card and the
// prompt check (`npm run eval:cards`), so what you measure is exactly what the app sends. Never import this
// from a client component.

import { MAX_OPS } from "./engineer-card";
import { Type, type Schema } from "./gemini";
import { oneLine } from "./request-guard";
import type { RecipeIngredient } from "./types";

/** Bump when the instructions change, so eval reports from before and after can be told apart. */
export const CARD_PROMPT_VERSION = 2;

export const cardSchema: Schema = {
  type: Type.OBJECT,
  properties: {
    before: { type: Type.ARRAY, items: { type: Type.STRING }, description: "Done first, using no ingredient" },
    ops: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          id: { type: Type.STRING, description: "S1, S2, … in order" },
          action: { type: Type.STRING },
          inputs: { type: Type.ARRAY, items: { type: Type.STRING }, description: "Earlier action ids (S1…) and ingredient codes (I1…), base first" },
        },
        required: ["id", "action", "inputs"],
      },
    },
    notes: { type: Type.ARRAY, items: { type: Type.STRING } },
  },
  required: ["before", "ops", "notes"],
};

export type CardRecipe = {
  title: string;
  servings?: number | null;
  ingredients: Pick<RecipeIngredient, "name" | "amount" | "optional">[];
  steps: string[];
};

// A different recipe, only to show the format. It shows: prep as its own box, the base listed first,
// something cooked separately and joined at the end, a garnish going in last, and no empty "serve" box.
const EXAMPLE = `EXAMPLE (a different recipe, only to show the format)
EXAMPLE RECIPE: Tomato spaghetti
I1: 2 tbsp butter
I2: 1 onion
I3: 2 cloves garlic
I4: 400 g canned tomatoes
I5: 1 tsp sugar
I6: 300 g spaghetti
I7: basil (optional)
1. Bring a large pot of salted water to the boil.
2. Melt the butter and fry the chopped onion for 5 minutes. Add the garlic and fry 1 minute more.
3. Add the tomatoes and sugar and simmer for 15 minutes.
4. Cook the spaghetti for 10 minutes, drain, toss with the sauce and top with basil.
EXAMPLE ANSWER:
{"before":["boil a large pot of salted water"],"ops":[
{"id":"S1","action":"melt","inputs":["I1"]},
{"id":"S2","action":"chop","inputs":["I2"]},
{"id":"S3","action":"fry 5 min","inputs":["S1","S2"]},
{"id":"S4","action":"fry 1 min","inputs":["S3","I3"]},
{"id":"S5","action":"simmer 15 min","inputs":["S4","I4","I5"]},
{"id":"S6","action":"boil 10 min, drain","inputs":["I6"]},
{"id":"S7","action":"toss, top with basil","inputs":["S5","S6","I7"]}
],"notes":[]}`;

/** The instructions for one recipe. Recipe text is squashed onto one line per part, so it can't start a fake section. */
export function cardPrompt(recipe: CardRecipe, locale: string) {
  const ing = recipe.ingredients.map((i, n) => {
    const amount = oneLine(i?.amount, 40);
    return `I${n + 1}: ${amount ? `${amount} ` : ""}${oneLine(i?.name, 80)}${i?.optional ? " (optional)" : ""}`;
  });
  const method = recipe.steps.map((s, n) => `${n + 1}. ${oneLine(s, 600)}`);

  return `Turn a recipe into a "Cooking for Engineers" recipe card: a tree that shows which ingredients are combined, in what order, and what is done to them, so the whole recipe can be understood at a glance. It's drawn as a table: ingredients down the left, each action a box to the right of the rows it combines, read left to right.

HOW TO BUILD IT
- ops: the actions, in the order you'd do them, at most ${MAX_OPS}. Each takes inputs (earlier actions S1… and/or ingredient codes I1…) and makes one thing.
  id: S1, S2, S3… in order. An action can only use actions that come before it.
  action: what is done, lower case, at most 5 words, with the time, heat, temperature or size that matters: "dice", "whisk", "stir-fry 2 min", "simmer 10 min", "bake 190°C 12 min", "rest 1 hour".
  inputs: put the base first (what's already in the pan or bowl, usually an earlier action), then what's added, in the order it goes in.
- Use every ingredient code exactly once, at the action where it goes in. Garnishes and things added "to serve" go in at the last action.
- If an ingredient is used in two places (an amount like "1 tbsp + 2 tsp", or "divided"), put it in where it's first used, and add a note saying where the rest goes.
- Use every action except the last exactly once, as an input of a later action. Everything ends in ONE last action that makes the finished dish. If two parts are served together (a curry and its rice), the last action joins them ("serve curry over rice").
- Don't end with a box that adds nothing (a bare "serve" or "enjoy"): the last real action is the end.
- Prep (chop, slice, soak, cook separately) is its own action. Ingredients prepared the same way and added at the same moment share one prep action ("dice" for onion and celery going in together). Ingredients added at different times get their own.
- Things combined before they're added (a sauce, a marinade, the dry ingredients) are their own action, which is then an input of the step that adds them.
- Keep it compact: actions done one after the other to the same thing with nothing added in between go in one box ("fry 5 min, stir often"). If something is added in between, they're separate boxes.
- before: things to do first that use no ingredient ("preheat oven to 190°C", "boil a large pot of water"). Often empty.
- notes: at most 3 short tips that don't fit in the boxes (resting time, how to tell it's done, where the rest of a divided ingredient goes). Often empty.
- Only use what the recipe says. Never add ingredients, steps, times or temperatures.
- Write in the recipe's language (their device language is ${locale}).

${EXAMPLE}

NOW THIS RECIPE
RECIPE: ${oneLine(recipe.title, 120)}${recipe.servings ? ` (serves ${recipe.servings})` : ""}

INGREDIENTS (code: amount name):
${ing.join("\n")}

METHOD:
${method.join("\n")}`;
}
