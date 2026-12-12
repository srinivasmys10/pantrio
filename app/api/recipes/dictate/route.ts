import { NextResponse } from "next/server";
import { askAi } from "@/lib/ai-call";
import { RECIPE_MODEL, kitchenCodes, ownRecipeSchema, strings, toDraft, writingRules } from "@/lib/recipe-parse";
import { readJson, safeLocale } from "@/lib/request-guard";
import { guarded, signedIn } from "@/lib/server-auth";

export const runtime = "nodejs";
export const maxDuration = 30;

/**
 * A recipe you dictated (or typed in your own words) → the app's recipe format.
 * Returns a draft for you to check; nothing is saved here. The app saves it once you're happy.
 */

const MIN_CHARS = 15;
const MAX_CHARS = 8000; // about 15 minutes of talking

type Body = { text?: unknown; locale?: unknown };

export const POST = guarded(async (req: Request) => {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) return NextResponse.json({ error: "Server is missing GEMINI_API_KEY" }, { status: 500 });

  const auth = await signedIn(req);
  if (auth.error) return auth.error;

  const parsedBody = await readJson(req, 256_000);
  if (parsedBody.error) return parsedBody.error;
  const body = parsedBody.body as Body;
  const text = typeof body.text === "string" ? body.text.replace(/\s+/g, " ").trim() : "";
  const locale = safeLocale(body.locale);
  if (text.length < MIN_CHARS) {
    return NextResponse.json({ error: "Say a bit more: the dish, what goes in it and how you make it." }, { status: 400 });
  }
  if (text.length > MAX_CHARS) {
    return NextResponse.json({ error: "That's very long. Try one recipe at a time." }, { status: 413 });
  }

  const kitchen = await kitchenCodes(auth.sb);

  // Checked last (inside askAi), so bad requests don't use up the allowance.
  const ai = await askAi({
    userId: auth.user.id,
    kind: "dictate",
    label: "recipe dictation",
    apiKey,
    request: {
      model: RECIPE_MODEL,
      contents: [{ role: "user", parts: [{ text: buildPrompt(text, locale, kitchen.lines) }] }],
      config: { responseSchema: ownRecipeSchema, temperature: 0.2 },
    },
    timing: { budgetMs: 25_000, attemptMs: 14_000 }, // the route may run for 30 s
    messages: { busy: "The recipe helper is busy. Try again in a minute.", failed: "Couldn't read that recipe. Try again." },
  });
  if (ai.response) return ai.response;
  const parsed = ai.data as Record<string, unknown>;

  const unclear = strings(parsed.unclear);
  const recipe = toDraft(parsed, kitchen.codes);
  if (!recipe) {
    return NextResponse.json(
      {
        error:
          parsed.is_recipe === false
            ? "That didn't sound like a recipe. Say the dish, the ingredients and the steps."
            : "Couldn't find any ingredients in that. Say what goes in it, then how you make it.",
        unclear,
      },
      { status: 422 },
    );
  }
  return NextResponse.json({ recipe, unclear });
});

function buildPrompt(text: string, locale: string, kitchen: string[]) {
  return `Someone dictated one of their own recipes out loud. Turn it into a tidy written recipe.
The text comes from speech recognition, so it can be messy.

WHAT THEY SAID:
"""
${text.replace(/"""/g, "''")}
"""

HOW TO READ IT
- Fix obvious mishearings using the cooking context ("flower" → flour, "thyme"/"time", "a teaspoon of tumeric" → turmeric, "two to" → 2).
- Ignore filler and chat ("um", "okay so", "my mum always said…") unless it's a real tip; keep real tips as part of the step they belong to.
- When they correct themselves, use the correction ("two, no, three eggs" → 3 eggs; "actually skip the butter" → no butter).
- Only include what they said. Never add ingredients, amounts or steps they didn't mention.
  The one exception: if a step uses something not in their ingredient list ("fry it in oil"), add it to the ingredients with amount null.
- If something can't be understood, leave it out and quote it in "unclear".
- If it isn't a recipe at all, set is_recipe to false.
- Leave "others" empty.

${writingRules(locale, kitchen)}`;
}
