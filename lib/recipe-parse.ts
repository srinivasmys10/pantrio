// Server only: shared by the API routes that turn your own recipes into the app's format
// (app/api/recipes/dictate: what you said; app/api/recipes/photo: a cookbook page or recipe card).
// Never import this from a client component.

import { NextResponse } from "next/server";
import { Type, type Schema } from "@google/genai";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { RECIPE_TAGS } from "./recipes-core";
import { userFromToken } from "./server-auth";
import type { DictatedDraft, Item, RecipeIngredient } from "./types";

export const RECIPE_MODEL = process.env.GEMINI_RECIPE_MODEL ?? process.env.GEMINI_MODEL ?? "gemini-2.5-flash";
const MAX_KITCHEN = 200;

/** What the AI must return. `others` is only used for photos (other recipes on the same page). */
export const ownRecipeSchema: Schema = {
  type: Type.OBJECT,
  properties: {
    is_recipe: { type: Type.BOOLEAN, description: "False if there is no recipe here at all" },
    title: { type: Type.STRING },
    emoji: { type: Type.STRING },
    summary: { type: Type.STRING, nullable: true },
    minutes: { type: Type.INTEGER, nullable: true },
    servings: { type: Type.INTEGER, nullable: true },
    tags: { type: Type.ARRAY, items: { type: Type.STRING, enum: [...RECIPE_TAGS] } },
    ingredients: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          name: { type: Type.STRING },
          amount: { type: Type.STRING, nullable: true },
          key: { type: Type.STRING, nullable: true, description: "Code of the matching kitchen item, e.g. K4, or null" },
          basic: { type: Type.BOOLEAN },
          optional: { type: Type.BOOLEAN },
        },
        required: ["name", "basic", "optional"],
      },
    },
    steps: { type: Type.ARRAY, items: { type: Type.STRING } },
    unclear: { type: Type.ARRAY, items: { type: Type.STRING }, description: "Bits you couldn't make out, quoted" },
    others: { type: Type.ARRAY, items: { type: Type.STRING }, description: "Titles of other recipes you could see but didn't read" },
  },
  required: ["is_recipe", "title", "emoji", "ingredients", "steps"],
};

/** The signed-in user's kitchen as short codes ("K4: Garlic Bulb"), so ingredients link to what they have. */
export async function kitchenCodes(sb: SupabaseClient) {
  const { data } = await sb.from("items").select("id,name,unit").order("name").limit(MAX_KITCHEN);
  const codes = new Map<string, Pick<Item, "id" | "name">>();
  const lines = ((data ?? []) as Pick<Item, "id" | "name" | "unit">[]).map((item, i) => {
    const code = `K${i + 1}`;
    codes.set(code, item);
    return `${code}: ${item.name}${item.unit ? ` (${item.unit})` : ""}`;
  });
  return { codes, lines };
}

/** How to write the recipe down: the same for dictated and photographed recipes. */
export function writingRules(locale: string, kitchen: string[]) {
  return `HOW TO WRITE IT
- Write in the language of the recipe (their device language is ${locale}). Keep its spelling conventions.
- title: the recipe's own name if it has one, otherwise a short clear name in Title Case.
- emoji: one emoji for the dish.
- summary: one short sentence describing the dish, based only on the recipe, or null.
- ingredients: one per line, in the order they're used.
  name: the plain ingredient name in sentence case, without the amount ("Plain flour", "Chicken thighs", "Garlic").
  amount: the recipe's amount, compact, digits not words, its units, no conversions ("2 cups", "500 g", "1 tbsp", "½ tsp", "3", "1 can (400 g)", "a pinch", "to taste"). null if none is given.
  If the same ingredient is used twice, list it once with the amounts joined ("1 tbsp + 2 tsp").
  basic: true only for water, salt, black pepper and plain cooking oil.
  optional: true for "if you like", "optional", "to serve", "to garnish" or similar.
  key: the code of the item from THEIR KITCHEN that is clearly the same ingredient ("garlic" can be "Garlic Bulb"; "chicken stock" is not "Chicken Thighs"), or null.
- steps: the method in order, one action per step, short imperative sentences ("Fry the onion for 5 minutes until soft."). Keep the times, temperatures and tips. Split long paragraphs into separate steps. Don't number them.
- minutes: total time if it's given, or the sum of the times mentioned; otherwise your best estimate from the steps. At least 1.
- servings: how many it serves or makes if given (for "serves 4–6" use 4), otherwise null.
- tags: only ones from the list that clearly apply (vegetarian = no meat or fish; vegan = no animal products; quick = 30 minutes or less).

THEIR KITCHEN (code: name):
${kitchen.join("\n") || "(empty)"}`;
}

/* Never trust model output blindly: clamp, validate and default everything. Limits match the database. */
export const str = (v: unknown, max: number) => (typeof v === "string" && v.trim() ? v.trim().replace(/\s+/g, " ").slice(0, max) : null);
const int = (v: unknown, min: number, max: number) =>
  typeof v === "number" && Number.isFinite(v) && v >= min ? Math.min(max, Math.round(v)) : null;
const EMOJI = /\p{Extended_Pictographic}/u;
const TAGS = new Set<string>(RECIPE_TAGS);

export const strings = (v: unknown, max = 5) =>
  (Array.isArray(v) ? v : [])
    .map((u) => str(u, 120))
    .filter((u): u is string => !!u)
    .slice(0, max);

/** The AI's answer → a draft in the app's recipe format, or null if there's no usable recipe. */
export function toDraft(r: Record<string, unknown>, codes: Map<string, Pick<Item, "id" | "name">>): DictatedDraft | null {
  if (r.is_recipe === false) return null;
  const title = str(r.title, 120);
  if (!title) return null;

  const ingredients: RecipeIngredient[] = [];
  const seen = new Set<string>();
  for (const raw of (Array.isArray(r.ingredients) ? r.ingredients : []).slice(0, 40) as Record<string, unknown>[]) {
    const name = str(raw?.name, 80);
    if (!name || seen.has(name.toLowerCase())) continue;
    seen.add(name.toLowerCase());
    const key = typeof raw.key === "string" ? raw.key.toUpperCase().replace(/[^A-Z0-9]/g, "") : "";
    const item = key ? codes.get(key) : undefined;
    ingredients.push({
      name,
      amount: str(raw.amount, 40),
      item_id: item?.id ?? null,
      item_name: item?.name ?? null,
      basic: !item && raw.basic === true, // something you have isn't "assumed"
      optional: raw.optional === true,
    });
  }
  if (!ingredients.length) return null;

  const steps = (Array.isArray(r.steps) ? r.steps : [])
    .map((s) => str(s, 600))
    .filter((s): s is string => !!s)
    .slice(0, 25);
  const emoji = str(r.emoji, 8);

  return {
    title,
    emoji: emoji && EMOJI.test(emoji) ? emoji : null,
    summary: str(r.summary, 300),
    minutes: int(r.minutes, 1, 600),
    servings: int(r.servings, 1, 20),
    tags: [...new Set((Array.isArray(r.tags) ? r.tags : []).filter((t): t is string => typeof t === "string" && TAGS.has(t)))].slice(0, 3),
    ingredients,
    steps,
  };
}

/** Signed-in users only. Returns a database client that acts as them (Row Level Security applies). */
export async function signedIn(req: Request) {
  const token = req.headers.get("authorization")?.replace(/^Bearer\s+/i, "");
  if (!token) return { error: NextResponse.json({ error: "Please sign in again" }, { status: 401 }) } as const;
  const sb = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!, {
    auth: { persistSession: false, autoRefreshToken: false },
    global: { headers: { Authorization: `Bearer ${token}` } },
  });
  const user = await userFromToken(token, sb);
  if (!user) return { error: NextResponse.json({ error: "Please sign in again" }, { status: 401 }) } as const;
  return { sb, user } as const;
}
