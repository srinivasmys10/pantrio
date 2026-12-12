import { NextResponse } from "next/server";
import { askAi } from "@/lib/ai-call";
import { cardFromAi, recipeFingerprint } from "@/lib/engineer-card";
import { cardPrompt, cardSchema } from "@/lib/engineer-card-ai";
import { RECIPE_MODEL } from "@/lib/recipe-parse";
import { readJson, safeLocale } from "@/lib/request-guard";
import { guarded, signedIn } from "@/lib/server-auth";
import type { Recipe } from "@/lib/types";

export const runtime = "nodejs";
export const maxDuration = 30;

/**
 * One of the household's recipes -> a "Cooking for Engineers" card (lib/engineer-card.ts): which ingredients
 * are combined, in what order, and what is done to them. Saved on the recipe, so everyone in the household
 * sees it (and it works offline) without asking the AI again.
 */

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type Row = Pick<Recipe, "id" | "title" | "servings" | "ingredients" | "steps">;

export const POST = guarded(async (req: Request) => {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) return NextResponse.json({ error: "Server is missing GEMINI_API_KEY" }, { status: 500 });

  const auth = await signedIn(req);
  if (auth.error) return auth.error;

  const parsedBody = await readJson(req, 4_000);
  if (parsedBody.error) return parsedBody.error;
  const id = parsedBody.body.recipeId;
  const locale = safeLocale(parsedBody.body.locale);
  if (typeof id !== "string" || !UUID.test(id)) return NextResponse.json({ error: "Which recipe?" }, { status: 400 });

  // Read as the signed-in person, so only their household's recipes can be turned into cards.
  const { data, error } = await auth.sb.from("recipes").select("id,title,servings,ingredients,steps").eq("id", id).limit(1);
  if (error) return NextResponse.json({ error: "Couldn't open that recipe. Try again." }, { status: 502 });
  const recipe = (data as Row[] | null)?.[0];
  if (!recipe) return NextResponse.json({ error: "This recipe isn't in your household any more." }, { status: 404 });

  const ingredients = Array.isArray(recipe.ingredients) ? recipe.ingredients.slice(0, 40) : [];
  const steps = (Array.isArray(recipe.steps) ? recipe.steps : []).filter((s): s is string => typeof s === "string" && !!s.trim()).slice(0, 25);
  if (!ingredients.length) return NextResponse.json({ error: "Add the ingredients first, then make the card." }, { status: 422 });
  if (!steps.length) return NextResponse.json({ error: "Add the steps first, then make the card." }, { status: 422 });

  // Checked last (inside askAi), so bad requests don't use up the allowance.
  const ai = await askAi({
    userId: auth.user.id,
    kind: "card",
    label: "engineer's card",
    apiKey,
    request: {
      model: RECIPE_MODEL,
      contents: [{ role: "user", parts: [{ text: cardPrompt({ title: recipe.title, servings: recipe.servings, ingredients, steps }, locale) }] }],
      config: { responseSchema: cardSchema, temperature: 0.1 },
    },
    timing: { budgetMs: 25_000, attemptMs: 14_000 }, // the route may run for 30 s
    messages: { busy: "The recipe helper is busy. Try again in a minute.", failed: "Couldn't make the card. Try again." },
  });
  if (ai.response) return ai.response;

  // The fingerprint is of the recipe as stored, which is what the app compares it with.
  const card = cardFromAi(ai.data, ingredients, recipeFingerprint({ ingredients: recipe.ingredients ?? [], steps: recipe.steps ?? [] }));
  if (!card) return NextResponse.json({ error: "Couldn't turn this recipe into a card. Try again." }, { status: 422 });

  const saved = await auth.sb.from("recipes").update({ engineer_card: card }).eq("id", recipe.id);
  if (saved.error) {
    console.error("saving engineer's card failed", saved.error);
    // Still show it: the card is fine, it just can't be kept for the household until the database is updated.
    const needsUpdate = /engineer_card/.test(saved.error.message ?? "");
    return NextResponse.json({
      card,
      saved: false,
      warning: needsUpdate
        ? "To keep cards for your household, run the latest supabase/schema.sql in Supabase (safe to re-run)."
        : "The card couldn't be saved, so it will be gone when you close the recipe.",
    });
  }
  return NextResponse.json({ card, saved: true });
});
