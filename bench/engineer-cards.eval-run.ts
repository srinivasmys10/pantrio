/**
 * Prompt check for engineer's cards: `npm run eval:cards`.
 * Sends each recipe to the AI exactly as the app does (same prompt, schema and checks), then scores the cards
 * and draws them as text, so a change to lib/engineer-card-ai.ts can be judged on real output instead of guessed.
 *
 *   GEMINI_API_KEY      read from the environment or .env.local (calls are NOT counted in anyone's daily allowance)
 *   CARD_RECIPES=file   your own recipes as JSON (see README → Engineer's card) instead of bench/card-recipes.ts
 *   CARD_ONLY=text      only recipes whose title contains this
 *
 * Writes bench/out/engineer-cards-v<prompt version>.md (bench/out is git-ignored).
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "vitest";
import { cardFromAi, cardQuality, layoutCard, recipeFingerprint, type CardLayout, type CardQuality, type EngineerCard } from "../lib/engineer-card";
import { CARD_PROMPT_VERSION, cardPrompt, cardSchema, type CardRecipe } from "../lib/engineer-card-ai";
import { generateJson } from "../lib/gemini";
import { SAMPLE_RECIPES } from "./card-recipes";

const ROOT = join(__dirname, "..");

// .env.local, without a dependency: only fills in what isn't set already.
const envFile = join(ROOT, ".env.local");
if (existsSync(envFile)) {
  for (const line of readFileSync(envFile, "utf8").split(/\r?\n/)) {
    const m = /^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/.exec(line);
    if (m && !line.trim().startsWith("#") && process.env[m[1]] === undefined) process.env[m[1]] = m[2].replace(/^(['"])(.*)\1$/, "$2");
  }
}
const apiKey = process.env.GEMINI_API_KEY;
const model = process.env.GEMINI_RECIPE_MODEL ?? process.env.GEMINI_MODEL ?? "gemini-2.5-flash";

/** Your own recipes: an array of recipes, or the single-row result of the README's export query. */
function loadRecipes(): (CardRecipe & { why?: string })[] {
  const file = process.env.CARD_RECIPES;
  let list: (CardRecipe & { why?: string })[] = SAMPLE_RECIPES;
  if (file) {
    let raw: unknown = JSON.parse(readFileSync(file, "utf8"));
    if (Array.isArray(raw) && raw.length === 1 && raw[0] && typeof raw[0] === "object" && !("title" in raw[0])) raw = Object.values(raw[0])[0];
    if (!Array.isArray(raw)) throw new Error(`${file} should hold a JSON array of recipes`);
    list = raw.map((r: Record<string, unknown>) => ({
      title: String(r.title ?? "Untitled"),
      servings: typeof r.servings === "number" ? r.servings : null,
      ingredients: (Array.isArray(r.ingredients) ? r.ingredients : []).map((x: Record<string, unknown>) => ({
        name: String(x?.name ?? ""),
        amount: typeof x?.amount === "string" ? x.amount : null,
        optional: x?.optional === true,
      })),
      steps: (Array.isArray(r.steps) ? r.steps : []).filter((s): s is string => typeof s === "string" && !!s.trim()),
    }));
  }
  const only = process.env.CARD_ONLY?.toLowerCase();
  return list.filter((r) => r.ingredients.length && r.steps.length && (!only || r.title.toLowerCase().includes(only)));
}

/** The card as a text grid: what you'd see in the app, one row per ingredient. */
function grid(layout: CardLayout, card: EngineerCard, recipe: CardRecipe) {
  const cells = layout.rows.map(() => Array<string>(layout.columns).fill(""));
  layout.rows.forEach((row, r) =>
    row.forEach((c) => {
      const label = c.kind === "ing" ? `${recipe.ingredients[c.ing].amount ? `${recipe.ingredients[c.ing].amount} ` : ""}${recipe.ingredients[c.ing].name}` : c.action;
      for (let i = r; i < r + c.rowSpan; i++) for (let j = c.col; j < c.col + c.colSpan; j++) cells[i][j] = i === r && j === c.col ? label : j === c.col ? "" : "·";
    }),
  );
  const width = Array.from({ length: layout.columns }, (_, j) => Math.max(3, ...cells.map((row) => row[j].length)));
  const lines = card.before.map((b) => `[first: ${b}]`);
  lines.push(...cells.map((row) => `| ${row.map((v, j) => v.padEnd(width[j])).join(" | ")} |`));
  return lines.join("\n");
}

type Outcome = { recipe: CardRecipe & { why?: string }; ms: number; card?: EngineerCard; quality?: CardQuality; error?: string };

const verdict = (q?: CardQuality) =>
  !q ? "refused" : q.placedRequired < q.required ? "missing ingredients" : q.ends > 1 ? "not joined up" : q.longLabels ? "long labels" : q.columns > 8 ? "wide" : "ok";

test.skipIf(!apiKey)("engineer's cards: prompt check", async () => {
  const recipes = loadRecipes();
  const results: Outcome[] = [];
  for (const recipe of recipes) {
    const start = Date.now();
    try {
      const raw = await generateJson(
        { model, contents: [{ role: "user", parts: [{ text: cardPrompt(recipe, "en-AU") }] }], config: { responseSchema: cardSchema, temperature: 0.1 } },
        { apiKey: apiKey!, budgetMs: 25_000, attemptMs: 14_000 }, // the same limits as the route
      );
      const card = cardFromAi(raw, recipe.ingredients, recipeFingerprint(recipe));
      results.push({ recipe, ms: Date.now() - start, card: card ?? undefined, quality: card ? cardQuality(card, recipe.ingredients) : undefined });
    } catch (err) {
      results.push({ recipe, ms: Date.now() - start, error: err instanceof Error ? err.message : String(err) });
    }
  }

  const ok = results.filter((r) => verdict(r.quality) === "ok").length;
  const placed = results.reduce((n, r) => n + (r.quality?.placedRequired ?? 0), 0);
  const required = results.reduce((n, r) => n + (r.quality?.required ?? r.recipe.ingredients.filter((x) => !x.optional).length), 0);
  const summary = [
    `Prompt v${CARD_PROMPT_VERSION} · ${model} · ${results.length} recipes`,
    `Good cards: ${ok}/${results.length} · ingredients placed: ${placed}/${required} · refused or failed: ${results.filter((r) => !r.card).length}`,
  ];

  const table = results.map((r) => ({
    recipe: r.recipe.title,
    verdict: r.error ? `error: ${r.error.slice(0, 40)}` : verdict(r.quality),
    placed: r.quality ? `${r.quality.placedRequired}/${r.quality.required}` : "-",
    ends: r.quality?.ends ?? "-",
    columns: r.quality?.columns ?? "-",
    boxes: r.quality?.ops ?? "-",
    "long labels": r.quality?.longLabels ?? "-",
    seconds: (r.ms / 1000).toFixed(1),
  }));

  const report = [
    `# Engineer's cards: prompt check`,
    "",
    ...summary.map((s) => `${s}  `),
    "",
    ...results.flatMap((r) => [
      `## ${r.recipe.title} · ${r.error ? "error" : verdict(r.quality)}`,
      ...(r.recipe.why ? [`_${r.recipe.why}_`, ""] : []),
      r.error
        ? `Error: ${r.error}`
        : !r.card
          ? "Refused: no usable card (fewer than half the ingredients placed, or no actions)."
          : [
              "```",
              grid(layoutCard(r.card, r.recipe.ingredients.length), r.card, r.recipe),
              "```",
              r.quality!.unplaced.length ? `Not on the card: ${r.quality!.unplaced.map((i) => r.recipe.ingredients[i].name).join(", ")}` : "",
              r.card.notes.length ? `Notes: ${r.card.notes.join(" · ")}` : "",
            ]
              .filter(Boolean)
              .join("\n"),
      "",
    ]),
  ].join("\n");

  const out = join(ROOT, "bench", "out");
  mkdirSync(out, { recursive: true });
  const file = join(out, `engineer-cards-v${CARD_PROMPT_VERSION}.md`);
  writeFileSync(file, report);

  console.log(`\n${summary.join("\n")}`);
  console.table(table);
  console.log(`Cards drawn in ${file}\n`);
});
