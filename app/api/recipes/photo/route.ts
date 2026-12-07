import { NextResponse } from "next/server";
import { GoogleGenAI } from "@google/genai";
import { providerBusy, takeAiQuota } from "@/lib/ai-limits";
import { RECIPE_MODEL, kitchenCodes, ownRecipeSchema, signedIn, str, strings, toDraft, writingRules } from "@/lib/recipe-parse";

export const runtime = "nodejs";
export const maxDuration = 45;

/**
 * Photos of a recipe (a cookbook page, a handwritten card, a magazine cutting, a screenshot)
 * → the app's recipe format. Several photos are pages of the same recipe, in order.
 * Returns a draft for you to check; nothing is saved here, and the photos aren't stored.
 */

const MAX_PHOTOS = 4; // route files may only export handlers and config
const MAX_PHOTO_BYTES = 3 * 1024 * 1024; // the app shrinks photos to well under this
const MAX_TOTAL_BYTES = 4 * 1024 * 1024; // hosting platforms cap request bodies around 4.5 MB
const IMAGE_TYPES = new Set(["image/jpeg", "image/png", "image/webp", "image/heic", "image/heif"]);

export async function POST(req: Request) {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) return NextResponse.json({ error: "Server is missing GEMINI_API_KEY" }, { status: 500 });

  const auth = await signedIn(req);
  if ("error" in auth) return auth.error;

  const form = await req.formData().catch(() => null);
  const photos = (form?.getAll("image") ?? []).filter((f): f is File => f instanceof Blob);
  const locale = str(form?.get("locale"), 35) ?? "en-AU";
  const note = str(form?.get("note"), 200); // e.g. "the lemon cake, not the scones"

  if (!photos.length) return NextResponse.json({ error: "No photo received" }, { status: 400 });
  if (photos.length > MAX_PHOTOS) return NextResponse.json({ error: `Up to ${MAX_PHOTOS} photos per recipe.` }, { status: 400 });
  if (photos.some((p) => p.size > MAX_PHOTO_BYTES) || photos.reduce((n, p) => n + p.size, 0) > MAX_TOTAL_BYTES) {
    return NextResponse.json({ error: "The photos are too large. Try fewer pages, or one at a time." }, { status: 413 });
  }
  if (photos.some((p) => p.type && !IMAGE_TYPES.has(p.type))) {
    return NextResponse.json({ error: "That file isn't a photo. Use a JPEG, PNG or HEIC image." }, { status: 415 });
  }

  const images = await Promise.all(
    photos.map(async (p) => ({ inlineData: { mimeType: p.type || "image/jpeg", data: Buffer.from(await p.arrayBuffer()).toString("base64") } })),
  );
  const kitchen = await kitchenCodes(auth.sb);

  // Shares the daily allowance with dictation (lib/ai-limits.ts). Checked last, so bad requests don't use it up.
  const quota = await takeAiQuota(auth.user.id, "dictate");
  if (!quota.ok) return quota.response;

  let parsed: Record<string, unknown>;
  try {
    const ai = new GoogleGenAI({ apiKey });
    const res = await ai.models.generateContent({
      model: RECIPE_MODEL,
      contents: [{ role: "user", parts: [...images, { text: buildPrompt(photos.length, note, locale, kitchen.lines) }] }],
      config: {
        responseMimeType: "application/json",
        responseSchema: ownRecipeSchema,
        temperature: 0.1,
        ...(RECIPE_MODEL.includes("2.5-flash") ? { thinkingConfig: { thinkingBudget: 0 } } : {}),
      },
    });
    parsed = JSON.parse(res.text ?? "{}") as Record<string, unknown>;
  } catch (err) {
    console.error("recipe photo failed", err);
    const busy = providerBusy(err);
    if (busy) await quota.giveBack(); // nothing was read, so it doesn't count
    return NextResponse.json(
      { error: busy ? "The recipe helper is busy. Try again in a minute." : "Couldn't read that photo. Try a sharper, well-lit one." },
      { status: busy ? 503 : 502 },
    );
  }

  const unclear = strings(parsed.unclear);
  const others = strings(parsed.others, 6);
  const recipe = toDraft(parsed, kitchen.codes);
  if (!recipe) {
    return NextResponse.json(
      {
        error:
          parsed.is_recipe === false
            ? "Couldn't find a recipe in that photo. Fit the whole recipe in the frame, flat and well lit."
            : "Couldn't read the ingredients. Try a sharper photo, or add the ingredients page too.",
        unclear,
      },
      { status: 422 },
    );
  }
  return NextResponse.json({ recipe, unclear, others });
}

function buildPrompt(count: number, note: string | null, locale: string, kitchen: string[]) {
  return `${count === 1 ? "This photo shows a recipe" : `These ${count} photos are pages of ONE recipe, in order`}: a cookbook page, a handwritten card, a magazine cutting or a screenshot. Copy it into a tidy written recipe.
${note ? `\nThe person said: "${note.replace(/"/g, "'")}"\n` : ""}
HOW TO READ IT
- Read printed and handwritten text, including notes in the margins (keep real tips as part of the step they belong to).
- Copy the recipe; don't reinvent it. Keep its ingredients, amounts, units, times and temperatures exactly. Never add anything that isn't there.
  The one exception: if a step uses something not in the ingredient list ("fry it in oil"), add it to the ingredients with amount null.
- Ignore page numbers, headers, photos of the dish, ads and nutrition panels.
- Ingredient lists split into sections ("For the sauce") still go in one list; put the section in the step that uses it if it helps.
- If there's more than one recipe, read the one ${note ? "the person asked for" : "that takes up most of the page (or the first complete one)"}, and list the other titles in "others".
- If something is cut off, blurry or illegible, leave it out and quote what you could see in "unclear" (e.g. "amount of sugar cut off").
- If there's no recipe at all, set is_recipe to false.

${writingRules(locale, kitchen)}`;
}
