import { NextResponse } from "next/server";
import { GoogleGenAI } from "@google/genai";
import { providerBusy, takeAiQuota } from "@/lib/ai-limits";
import { RECIPE_MODEL, kitchenCodes, ownRecipeSchema, signedIn, strings, toDraft, writingRules } from "@/lib/recipe-parse";

export const runtime = "nodejs";
export const maxDuration = 30;

/**
 * A recipe you dictated (or typed in your own words) → the app's recipe format.
 * Returns a draft for you to check; nothing is saved here. The app saves it once you're happy.
 */

const MIN_CHARS = 15;
const MAX_CHARS = 8000; // about 15 minutes of talking

type Body = { text?: unknown; locale?: unknown };

export async function POST(req: Request) {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) return NextResponse.json({ error: "Server is missing GEMINI_API_KEY" }, { status: 500 });

  const auth = await signedIn(req);
  if ("error" in auth) return auth.error;

  const body = ((await req.json().catch(() => ({}))) ?? {}) as Body;
  const text = typeof body.text === "string" ? body.text.replace(/\s+/g, " ").trim() : "";
  const locale = typeof body.locale === "string" ? body.locale.slice(0, 35) : "en-AU";
  if (text.length < MIN_CHARS) {
    return NextResponse.json({ error: "Say a bit more: the dish, what goes in it and how you make it." }, { status: 400 });
  }
  if (text.length > MAX_CHARS) {
    return NextResponse.json({ error: "That's very long. Try one recipe at a time." }, { status: 413 });
  }

  const kitchen = await kitchenCodes(auth.sb);

  // Daily allowance per person (lib/ai-limits.ts). Checked last, so bad requests don't use it up.
  const quota = await takeAiQuota(auth.user.id, "dictate");
  if (!quota.ok) return quota.response;

  let parsed: Record<string, unknown>;
  try {
    const ai = new GoogleGenAI({ apiKey });
    const res = await ai.models.generateContent({
      model: RECIPE_MODEL,
      contents: [{ role: "user", parts: [{ text: buildPrompt(text, locale, kitchen.lines) }] }],
      config: {
        responseMimeType: "application/json",
        responseSchema: ownRecipeSchema,
        temperature: 0.2,
        ...(RECIPE_MODEL.includes("2.5-flash") ? { thinkingConfig: { thinkingBudget: 0 } } : {}),
      },
    });
    parsed = JSON.parse(res.text ?? "{}") as Record<string, unknown>;
  } catch (err) {
    console.error("recipe dictation failed", err);
    const busy = providerBusy(err);
    if (busy) await quota.giveBack(); // nothing was read, so it doesn't count
    return NextResponse.json(
      { error: busy ? "The recipe helper is busy. Try again in a minute." : "Couldn't read that recipe. Try again." },
      { status: busy ? 503 : 502 },
    );
  }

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
}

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
