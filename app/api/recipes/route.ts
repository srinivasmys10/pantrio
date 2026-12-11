import { randomUUID } from "node:crypto";
import { NextResponse } from "next/server";
import { GoogleGenAI, Type, type Schema } from "@google/genai";
import { createClient } from "@supabase/supabase-js";
import { providerBusy, takeAiQuota } from "@/lib/ai-limits";
import { userFromToken } from "@/lib/server-auth";
import { RECIPE_TAGS, pickIngredients } from "@/lib/recipes-core";
import { levelLabel } from "@/lib/stock";
import type { Item, RecipeIngredient } from "@/lib/types";
import { formatQty, toISODate } from "@/lib/utils";

export const runtime = "nodejs";
export const maxDuration = 45;

const MODEL = process.env.GEMINI_RECIPE_MODEL ?? process.env.GEMINI_MODEL ?? "gemini-2.5-flash";
const DEFAULT_COUNT = 4;
/** What picking ingredients and writing the prompt use (not photos, barcodes, prices…). */
const KITCHEN_COLUMNS =
  "id,name,category,quantity,unit,location,low_threshold,purchase_date,created_at,confirmed_at,tracking,level,usage_days";
const MAX_EXTRAS = 3; // ingredients to buy per recipe (not counting basics and optional garnishes)

const responseSchema: Schema = {
  type: Type.OBJECT,
  properties: {
    recipes: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          title: { type: Type.STRING },
          emoji: { type: Type.STRING },
          summary: { type: Type.STRING },
          minutes: { type: Type.INTEGER },
          servings: { type: Type.INTEGER },
          tags: { type: Type.ARRAY, items: { type: Type.STRING, enum: [...RECIPE_TAGS] } },
          ingredients: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                name: { type: Type.STRING },
                amount: { type: Type.STRING, nullable: true },
                key: { type: Type.STRING, nullable: true, description: "Code of the matching kitchen item, e.g. F2, or null" },
                basic: { type: Type.BOOLEAN },
                optional: { type: Type.BOOLEAN },
              },
              required: ["name", "key", "basic", "optional"],
            },
          },
          steps: { type: Type.ARRAY, items: { type: Type.STRING } },
        },
        required: ["title", "emoji", "summary", "minutes", "servings", "ingredients", "steps"],
      },
    },
  },
  required: ["recipes"],
};

type Body = { quick?: boolean; vegetarian?: boolean; noExtras?: boolean; count?: number; today?: string; locale?: string };

export async function POST(req: Request) {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) return NextResponse.json({ error: "Server is missing GEMINI_API_KEY" }, { status: 500 });

  // Signed-in users only. Every database call below runs as that user, so Row Level Security applies.
  const token = req.headers.get("authorization")?.replace(/^Bearer\s+/i, "");
  if (!token) return NextResponse.json({ error: "Please sign in again" }, { status: 401 });
  const sb = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!, {
    auth: { persistSession: false, autoRefreshToken: false },
    global: { headers: { Authorization: `Bearer ${token}` } },
  });
  const user = await userFromToken(token, sb);
  if (!user) return NextResponse.json({ error: "Please sign in again" }, { status: 401 });

  const body = ((await req.json().catch(() => ({}))) ?? {}) as Body;
  const today = typeof body.today === "string" && /^\d{4}-\d{2}-\d{2}$/.test(body.today) ? body.today : toISODate(new Date());
  const count = Math.min(6, Math.max(1, Math.round(Number(body.count) || DEFAULT_COUNT)));
  const prefs = { quick: !!body.quick, vegetarian: !!body.vegetarian, noExtras: !!body.noExtras };
  const locale = typeof body.locale === "string" ? body.locale.slice(0, 35) : "en-AU";

  const since = new Date(Date.now() - 21 * 86_400_000).toISOString();
  const [itemsRes, recentRes] = await Promise.all([
    sb.from("items").select(KITCHEN_COLUMNS),
    sb.from("recipes").select("title").gte("created_at", since).order("created_at", { ascending: false }).limit(40),
    // Housekeeping: unsaved ideas older than 8 weeks (also scheduled daily in the database, if pg_cron is
    // on). Alongside the reads instead of before them; it only touches ideas far older than the 21 days
    // read above, and a failure here never stops new ideas.
    sb.rpc("purge_old_recipes").then(() => undefined, () => undefined),
  ]);
  if (itemsRes.error) return NextResponse.json({ error: "Couldn't read your kitchen. Try again." }, { status: 500 });
  if (recentRes.error) return NextResponse.json({ error: setupMessage(recentRes.error) }, { status: 500 });

  const pick = pickIngredients(itemsRes.data as unknown as Item[], today);
  if (!pick.fresh.length && !pick.staples.length && pick.other.length < 3) {
    return NextResponse.json(
      { error: "Add some food to your kitchen first. Scan a receipt and ideas will follow." },
      { status: 400 },
    );
  }

  // Short codes instead of ids: fewer tokens, and the model can't invent a valid one.
  const codes = new Map<string, Item>();
  const code = (prefix: string, i: number, item: Item) => {
    const c = `${prefix}${i + 1}`;
    codes.set(c, item);
    return `[${c}]`;
  };
  const size = (i: Item) => (i.unit ? ` (${i.unit})` : "");
  const freshLines = pick.fresh.map(({ item, daysAgo }, i) => {
    const qty = Number(item.quantity);
    const when = daysAgo === 0 ? "today" : daysAgo === 1 ? "yesterday" : `${daysAgo} days ago`;
    return `${code("F", i, item)} ${item.name}${size(item)}${qty > 1 ? `, ${formatQty(qty)}×` : ""}, bought ${when}`;
  });
  const stapleLines = pick.staples.map(({ item, level, estimated }, i) =>
    `${code("S", i, item)} ${item.name}${size(item)}: ${estimated ? "about " : ""}${levelLabel(level).toLowerCase()} left`,
  );
  const otherLines = pick.other.map((item, i) => {
    const qty = Number(item.quantity);
    return `${code("P", i, item)} ${item.name}${size(item)}${qty > 1 ? ` ×${formatQty(qty)}` : ""}`;
  });
  const recentTitles = [...new Set((recentRes.data ?? []).map((r: { title: string }) => r.title))].slice(0, 30);

  const prompt = buildPrompt({ count, prefs, locale, freshLines, stapleLines, otherLines, recentTitles, freshIsRecent: pick.freshIsRecent });

  // Daily allowance per person (lib/ai-limits.ts)
  const quota = await takeAiQuota(user.id, "recipes");
  if (!quota.ok) return quota.response;

  let parsed: unknown;
  try {
    const ai = new GoogleGenAI({ apiKey });
    const res = await ai.models.generateContent({
      model: MODEL,
      contents: [{ role: "user", parts: [{ text: prompt }] }],
      config: {
        responseMimeType: "application/json",
        responseSchema,
        temperature: 0.8, // some variety between batches
        ...(MODEL.includes("2.5-flash") ? { thinkingConfig: { thinkingBudget: 0 } } : {}),
      },
    });
    parsed = JSON.parse(res.text ?? "{}");
  } catch (err) {
    console.error("recipe generation failed", err);
    const busy = providerBusy(err);
    if (busy) await quota.giveBack(); // nothing was generated, so it doesn't count
    return NextResponse.json(
      { error: busy ? "The recipe helper is busy. Try again in a minute." : "Couldn't come up with recipes. Try again." },
      { status: busy ? 503 : 502 },
    );
  }

  const recipes = sanitize(parsed, codes, prefs.noExtras);
  if (!recipes.length) return NextResponse.json({ error: "Couldn't come up with recipes. Try again." }, { status: 502 });

  const batch_id = randomUUID();
  const based_on = (pick.fresh.length ? pick.fresh.map((f) => f.item.name) : pick.staples.map((s) => s.item.name)).slice(0, 12);
  const { data: saved, error } = await sb
    .from("recipes")
    .insert(recipes.map((r) => ({ ...r, batch_id, based_on })))
    .select("*");
  if (error) return NextResponse.json({ error: setupMessage(error) }, { status: 500 });

  return NextResponse.json({ recipes: saved });
}

function setupMessage(error: { code?: string; message?: string }) {
  return error.code === "42P01" || /recipes/.test(error.message ?? "")
    ? "Recipe ideas need a database update: run supabase/schema.sql in Supabase, then try again."
    : "Couldn't save the recipe ideas. Try again.";
}

function buildPrompt(p: {
  count: number;
  prefs: { quick: boolean; vegetarian: boolean; noExtras: boolean };
  locale: string;
  freshLines: string[];
  stapleLines: string[];
  otherLines: string[];
  recentTitles: string[];
  freshIsRecent: boolean;
}) {
  const section = (title: string, lines: string[]) => (lines.length ? `${title}\n${lines.join("\n")}\n` : "");
  const rules = [
    p.freshLines.length
      ? "Build every recipe around the FRESH FOOD first, because it spoils. Each recipe must use at least one fresh item, ideally two or more. Across the recipes use as many different fresh items as possible, and prefer the ones bought longest ago."
      : "There is no fresh food, so build the recipes around the staples and other items.",
    "Use the STAPLES and OTHER items wherever they fit.",
    "For every ingredient set \"key\" to the code in square brackets of the kitchen item it is (e.g. \"F2\"), or null if it isn't listed. Only use a code if that item really is the ingredient (\"Lite Milk\" can be milk; \"Chicken Breast\" is not chicken thighs). Never invent codes.",
    p.prefs.noExtras
      ? "Use ONLY listed items plus basics. No other ingredients at all."
      : `Unlisted ingredients are allowed but keep them to at most ${MAX_EXTRAS} per recipe (not counting basics and optional garnishes), and only common supermarket items.`,
    "basic = true only for water, salt, black pepper and plain cooking oil when they aren't listed. Everything else is basic = false.",
    "optional = true for garnishes and nice-to-have extras; false for anything the dish needs.",
    "amount: a practical amount for the servings, e.g. \"300 g\", \"1 cup\", \"2 tbsp\", \"1 medium\". Use metric units.",
    "steps: 4 to 8 short, clear steps. Include times and oven temperatures in °C.",
    "minutes: realistic total time. servings: 2 to 4.",
    "summary: one appetising sentence.",
    "emoji: a single food emoji for the dish.",
    "tags: up to 3 that are true for the recipe.",
    `Use ingredient names common in the user's locale (${p.locale}).`,
    "Everyday home cooking; no hard-to-find equipment.",
  ];
  if (p.prefs.quick) rules.push("Every recipe must take 30 minutes or less in total.");
  if (p.prefs.vegetarian) rules.push("Every recipe must be vegetarian: no meat, poultry, fish or seafood. Ignore those items in the lists.");
  if (p.recentTitles.length) rules.push(`Suggest different dishes from these recent ideas: ${p.recentTitles.join("; ")}.`);

  return `You help a household cook with the food they already have. Suggest ${p.count} varied lunch or dinner recipes.

${section(p.freshIsRecent ? "FRESH FOOD BOUGHT RECENTLY:" : "FRESH FOOD STILL AT HOME:", p.freshLines)}${section("STAPLES WITH SOME LEFT:", p.stapleLines)}${section("OTHER THINGS IN THE KITCHEN:", p.otherLines)}
Rules:
${rules.map((r) => `- ${r}`).join("\n")}`;
}

/* Never trust model output blindly: validate, clamp and match everything to the real kitchen. */
const str = (v: unknown, max: number) => (typeof v === "string" && v.trim() ? v.trim().replace(/\s+/g, " ").slice(0, max) : null);
const int = (v: unknown, min: number, max: number) =>
  typeof v === "number" && Number.isFinite(v) ? Math.min(max, Math.max(min, Math.round(v))) : null;
const EMOJI = /\p{Extended_Pictographic}/u;
const TAGS = new Set<string>(RECIPE_TAGS);

type Row = {
  title: string;
  summary: string | null;
  emoji: string | null;
  minutes: number | null;
  servings: number | null;
  tags: string[];
  ingredients: RecipeIngredient[];
  steps: string[];
};

function sanitize(input: unknown, codes: Map<string, Item>, noExtras: boolean): Row[] {
  const list = Array.isArray((input as { recipes?: unknown })?.recipes) ? ((input as { recipes: unknown[] }).recipes as Record<string, unknown>[]) : [];
  const rows: Row[] = [];
  const seen = new Set<string>();

  for (const r of list.slice(0, 8)) {
    const title = str(r?.title, 120);
    if (!title || seen.has(title.toLowerCase())) continue;

    const ingredients: RecipeIngredient[] = [];
    for (const raw of (Array.isArray(r.ingredients) ? r.ingredients : []).slice(0, 25) as Record<string, unknown>[]) {
      const name = str(raw?.name, 80);
      if (!name) continue;
      const key = typeof raw.key === "string" ? raw.key.toUpperCase().replace(/[^A-Z0-9]/g, "") : "";
      const item = key ? codes.get(key) : undefined;
      ingredients.push({
        name,
        amount: str(raw.amount, 40),
        item_id: item?.id ?? null,
        item_name: item?.name ?? null,
        basic: !item && raw.basic === true,
        optional: raw.optional === true,
      });
    }
    if (!ingredients.some((i) => i.item_id)) continue; // must use something from the kitchen

    const extras = ingredients.filter((i) => !i.item_id && !i.basic && !i.optional).length;
    if (noExtras && extras > 0) continue;

    const steps = (Array.isArray(r.steps) ? r.steps : []).map((s) => str(s, 400)).filter((s): s is string => !!s).slice(0, 15);
    if (steps.length < 2) continue;

    const emoji = str(r.emoji, 8);
    seen.add(title.toLowerCase());
    rows.push({
      title,
      summary: str(r.summary, 300),
      emoji: emoji && EMOJI.test(emoji) ? emoji : null,
      minutes: int(r.minutes, 1, 600),
      servings: int(r.servings, 1, 20),
      tags: [...new Set((Array.isArray(r.tags) ? r.tags : []).filter((t): t is string => typeof t === "string" && TAGS.has(t)))].slice(0, 3),
      ingredients,
      steps,
    });
  }

  // Fewest things to buy first
  const toBuy = (row: Row) => row.ingredients.filter((i) => !i.item_id && !i.basic && !i.optional).length;
  return rows.sort((a, b) => toBuy(a) - toBuy(b));
}
