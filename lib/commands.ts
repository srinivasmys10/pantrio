"use client";

/**
 * Understands what you type or say: "used the last of the milk and add avocados to the list".
 * Common phrasings are handled on the device (instant, works offline). Anything else goes to
 * the AI, which only picks from your real kitchen items. Nothing happens until you confirm.
 */

import { fetchWithTimeout } from "./retry";
import { accessToken } from "./token";
import { isInStock, stockOf } from "./stock";
import type { Item, Meal, PlanKind, Recipe } from "./types";
import { addDays, matchesQuery, nameKey, sameProduct, titleCase, todayISO } from "./utils";
import { cleanQuestion, isQuestion } from "./answer";
import { DEFAULT_MEALS, dayParts, dishEmoji, mealsLabel } from "./meal-plan";

export type Action =
  | { type: "finished"; itemId: string }
  | { type: "used"; itemId: string }
  | { type: "have"; itemId: string }
  | { type: "add_list"; name: string; quantity: number; itemId: string | null }
  | { type: "add_kitchen"; name: string; quantity: number; itemId: string | null }
  | { type: "ask"; query: string }
  | { type: "plan"; day: string; meals: Meal[]; title: string; recipeId: string | null; kind: PlanKind; emoji: string | null };

/** What the weekly-menu rules need: your recipes (to link "butter chicken" to the saved one) and today. */
export type CommandContext = { recipes?: Recipe[]; today?: string };

/** notice: why the smart (AI) part didn't run, e.g. today's limit is used up. */
export type Plan = { text: string; actions: Action[]; notUnderstood: string[]; notice?: string };

class CommandLimitError extends Error {}

/* ---------------------------------------------------------------- matching */

/** The kitchen item a phrase is about ("the milk" → "Lite Milk"), preferring ones you have. */
export function matchItem(phrase: string, items: Item[]): Item | null {
  const p = phrase.replace(/^(?:the|my|our|some|a|an|all|of)\s+/gi, "").trim();
  if (!p) return null;
  const key = nameKey(p);
  const exact = items.filter((i) => nameKey(i.name) === key);
  const loose = exact.length ? exact : items.filter((i) => sameProduct(i.name, p));
  if (!loose.length) return null;
  return loose.find((i) => isInStock(stockOf(i))) ?? loose[0];
}

const NUMBERS: Record<string, number> = { a: 1, an: 1, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, couple: 2, dozen: 12, "a couple of": 2, "a dozen": 12 };

/** "2 avocados" → { 2, "Avocados" } · "a dozen eggs" → { 12, "Eggs" } */
export function splitQuantity(s: string) {
  const t = s.trim().replace(/^(?:some|more|any)\s+/i, "");
  const m = t.match(/^(\d+(?:\.\d+)?|a couple of|a dozen|an?|one|two|three|four|five|six|seven|eight|nine|ten|couple|dozen)\s+(?:x\s+)?(.+)$/i);
  if (m) {
    const n = Number(m[1]);
    return { quantity: Number.isFinite(n) ? n : (NUMBERS[m[1].toLowerCase()] ?? 1), name: titleCase(m[2].trim()) };
  }
  return { quantity: 1, name: titleCase(t) };
}

const listOf = (s: string) =>
  s
    .split(/\s*(?:,|&|\band\b|\bplus\b)\s*/i)
    .map((x) => x.trim())
    .filter(Boolean);

/* ---------------------------------------------------------------- on-device rules */

const R = {
  addList: /^(?:please\s+)?(?:add|put|pop)\s+(.+?)\s+(?:to|on(?:to)?)\s+(?:the\s+|my\s+|our\s+)?(?:shopping\s+)?list$/i,
  need: /^(?:(?:i|we)\s+)?(?:need(?:\s+to\s+buy)?|buy|get|grab|pick\s+up|remind me to buy)\s+(.+)$/i,
  addPlain: /^(?:please\s+)?add\s+(.+)$/i,
  addKitchen: /^(?:(?:i|we)\s+)?(?:bought|got|picked\s+up|add)\s+(.+?)(?:\s+(?:to|in|into)\s+(?:the\s+|my\s+)?(?:kitchen|fridge|freezer|pantry|cupboard))$/i,
  bought: /^(?:(?:i|we)\s+)?(?:just\s+)?(?:bought|picked\s+up)\s+(.+)$/i,
  finished: /^(?:(?:i|we)(?:\s+|(?='ve\s)))?(?:have\s+|'ve\s+)?(?:just\s+)?(?:used\s+up|finished(?:\s+off)?|ran\s+out\s+of|run\s+out\s+of|are\s+out\s+of|am\s+out\s+of|out\s+of|used\s+the\s+last\s+of|threw\s+out|binned|no\s+more)\s+(.+)$/i,
  used: /^(?:(?:i|we)\s+)?(?:just\s+)?(?:used|ate|drank|cooked\s+with|opened)\s+(?:a\s+|an\s+|one\s+|some\s+|half\s+(?:of\s+)?|the\s+)?(.+)$/i,
  have: /^(?:(?:i|we)\s+)?(?:still\s+(?:have|got)|have\s+still\s+got|haven'?t\s+finished)\s+(.+)$/i,
};

// "got milk to the fridge" says where something went, so it isn't the question "got milk?"
const PUT_AWAY = /\s+(?:to|into)\s+(?:the\s+|my\s+)?(?:kitchen|fridge|freezer|pantry|cupboard)$/i;

const VERB_START =
  /^(?:(?:i|we)(?:'ve)?\s+|let'?s\s+)?(?:add|put|pop|need|buy|get|grab|pick|bought|got|used|ate|drank|finished|ran|run|out\s+of|threw|binned|still|no\s+more|do|have|is|are|any|plan|schedule|cook|cooking|make|making|eat|eating|having|tonight|tomorrow|today|(?:mon|tue|wed|thu|fri|sat|sun)[a-z]*)\b/i;

/* ---------------------------------------------------------------- weekly menu: "plan pasta thursday dinner" */

const WEEKDAYS = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"];
const DAY = "(today|tonight|tomorrow(?:\\s+night)?|(?:next\\s+|this\\s+)?(?:mon|tue|tues|wed|weds|thu|thur|thurs|fri|sat|sun)(?:day|nesday|sday|urday)?(?:\\s+night)?)";
const MEAL = "(breakfast|lunch|dinner|tea|supper|lunch\\s+(?:and|&)\\s+dinner)";
const VERBS = "(?:let'?s\\s+)?(?:(?:we'?re\\s+|we\\s+are\\s+|i'?m\\s+)?(?:plan|planning|schedule|put|add|cook|cooking|make|making|have|having|eat|eating))";

const P = {
  // "plan pasta for thursday dinner", "add butter chicken to friday", "cook curry on sat for lunch"
  dishThenDay: new RegExp(`^${VERBS}\\s+(.+?)\\s+(?:for|on|to)\\s+(?:the\\s+)?${DAY}(?:'?s)?(?:\\s+(?:for\\s+)?${MEAL})?$`, "i"),
  // "plan pasta for dinner on thursday"
  dishMealDay: new RegExp(`^${VERBS}\\s+(.+?)\\s+for\\s+${MEAL}\\s+(?:on\\s+)?${DAY}$`, "i"),
  // "plan pasta thursday dinner", "make curry tomorrow night" (not "have": "have rice today" isn't a plan)
  bare: new RegExp(`^(?:let'?s\\s+)?(?:plan|planning|schedule|cook|cooking|make|making)\\s+(.+?)\\s+${DAY}(?:\\s+${MEAL})?$`, "i"),
  // "thursday dinner: pasta", "friday is pizza", "tonight we're having tacos"
  dayFirst: new RegExp(`^(?:on\\s+)?${DAY}(?:'?s)?(?:\\s+${MEAL})?\\s*(?::|-|=|\\s+is\\s+|\\s+(?:we'?re|we\\s+are)\\s+having\\s+|\\s+having\\s+)\\s*(.+)$`, "i"),
  // "eating out friday", "we're eating out on saturday for lunch"
  eatOut: new RegExp(`^(?:we'?re\\s+|we\\s+are\\s+|i'?m\\s+)?(?:eating|eat|dining)\\s+out\\s+(?:on\\s+)?${DAY}(?:\\s+(?:for\\s+)?${MEAL})?$`, "i"),
};

/** "thursday" → the coming Thursday (today if it's Thursday). "next thursday" → a week after that. */
export function resolveDay(phrase: string, today = todayISO()): string | null {
  const p = phrase.toLowerCase().replace(/\s+night$/, "").trim();
  if (p === "today" || p === "tonight") return today;
  if (p === "tomorrow") return addDays(today, 1);
  const m = p.match(/^(next\s+|this\s+)?([a-z]{3})/);
  const idx = m ? WEEKDAYS.indexOf(m[2]) : -1;
  if (idx < 0) return null;
  const [y, mo, d] = today.split("-").map(Number);
  const ahead = (idx - new Date(y, mo - 1, d).getDay() + 7) % 7;
  return addDays(today, ahead + (m![1]?.startsWith("next") ? 7 : 0));
}

function resolveMeals(meal: string | undefined, day: string): Meal[] {
  const m = meal?.toLowerCase().replace(/\s+/g, " ");
  if (m === "breakfast") return ["breakfast"];
  if (m === "lunch") return ["lunch"];
  if (m === "dinner" || m === "tea" || m === "supper") return ["dinner"];
  if (m?.startsWith("lunch")) return ["lunch", "dinner"];
  return /night$/i.test(day.trim()) ? ["dinner"] : [...DEFAULT_MEALS];
}

/** The dish part: a saved recipe or idea if one matches, leftovers, eating out, or a dish typed in. */
function resolveDish(raw: string, recipes: Recipe[]) {
  const dish = raw.replace(/^(?:a|an|some|the|our|my)\s+/i, "").replace(/[.!]+$/, "").trim();
  const left = dish.match(/^left\s?overs?(?:\s+(?:of|from)\s+(?:the\s+)?(.+))?$/i) ?? dish.match(/^(?:the\s+)?(.+?)\s+left\s?overs?$/i);
  if (left) return { kind: "leftovers" as const, title: left[1] ? titleCase(left[1]) : "Leftovers", recipeId: null, emoji: "🥡" };
  if (/^(?:eating\s+out|eat\s+out|out|dinner\s+out|lunch\s+out|takeaway|take-?away|takeout|take\s+out|restaurant)$/i.test(dish))
    return { kind: "eating_out" as const, title: /take/i.test(dish) ? "Takeaway" : "Eating out", recipeId: null, emoji: "🍴" };
  if (!dish) return null;
  const key = nameKey(dish);
  const saved = recipes.filter((r) => r.saved);
  const ideas = recipes.filter((r) => !r.saved);
  const hit =
    saved.find((r) => nameKey(r.title) === key) ??
    ideas.find((r) => nameKey(r.title) === key) ??
    saved.find((r) => matchesQuery(r.title, dish)) ??
    ideas.find((r) => matchesQuery(r.title, dish));
  if (hit) return { kind: "recipe" as const, title: hit.title, recipeId: hit.id, emoji: hit.emoji };
  const title = dish.charAt(0).toUpperCase() + dish.slice(1);
  return { kind: "custom" as const, title, recipeId: null, emoji: dishEmoji(title) };
}

/** One instruction about the weekly menu, or null if it isn't one. */
export function parsePlan(seg: string, ctx: CommandContext): Extract<Action, { type: "plan" }> | null {
  const today = ctx.today ?? todayISO();
  const s = seg.trim();
  let dish: string | undefined, dayText: string | undefined, meal: string | undefined;
  let m: RegExpMatchArray | null;
  if ((m = s.match(P.eatOut))) [dish, dayText, meal] = ["eating out", m[1], m[2]];
  else if ((m = s.match(P.dishMealDay))) [dish, meal, dayText] = [m[1], m[2], m[3]];
  else if ((m = s.match(P.dishThenDay))) [dish, dayText, meal] = [m[1], m[2], m[3]];
  else if ((m = s.match(P.bare))) [dish, dayText, meal] = [m[1], m[2], m[3]];
  else if ((m = s.match(P.dayFirst))) [dayText, meal, dish] = [m[1], m[2], m[3]];
  if (!dish || !dayText) return null;

  // "add eggs to the list on friday", "put the chicken in the freezer on monday": not dishes
  if (/\b(?:list|kitchen|fridge|freezer|pantry|cupboard)\b/i.test(dish)) return null;
  // "pizza night", "taco night" → pizza / tacos, for dinner
  const night = /\s+night$/i.test(dish) && !meal;
  dish = dish.replace(/\s+night$/i, "");
  const day = resolveDay(dayText, today);
  const d = resolveDish(dish, ctx.recipes ?? []);
  if (!day || !d) return null;
  return { type: "plan", day, meals: night ? ["dinner"] : resolveMeals(meal, dayText), ...d };
}

/** Splits "used the milk and add eggs to the list" into separate instructions. */
function segments(text: string) {
  const parts = text
    .replace(/[\u2018\u2019]/g, "'") // phone keyboards type I’ve with a curly apostrophe
    .replace(/[.!]+$/g, "")
    .split(/\s*(?:[;.]|,\s*(?:and\s+)?then\b|\band\s+then\b|\bthen\b)\s*/i)
    .flatMap((p) => p.split(/,\s*(?=(?:i\s+|we\s+)?(?:add|put|need|buy|bought|used|finished|ran|out\s+of|still|plan|schedule)\b)/i))
    .flatMap((p) => p.split(/\s+and\s+(?=(?:i\s+|we\s+)?(?:add|put|need|buy|bought|used|finished|ran|out\s+of|still|threw|plan|schedule)\b)/i));
  return parts.map((p) => p.trim()).filter(Boolean);
}

export function looksLikeCommand(text: string) {
  return VERB_START.test(text.trim().replace(/[\u2018\u2019]/g, "'")) || isQuestion(text);
}

export function parseLocal(text: string, items: Item[], ctx?: CommandContext): Plan {
  const actions: Action[] = [];
  const notUnderstood: string[] = [];

  for (const seg of segments(text)) {
    let m: RegExpMatchArray | null;
    const items4 = (names: string, toAction: (name: string, qty: number) => Action | null) => {
      for (const part of listOf(names)) {
        const { quantity, name } = splitQuantity(part);
        const a = toAction(name, quantity);
        if (a) actions.push(a);
        else notUnderstood.push(part);
      }
    };

    const planned = ctx && !isQuestion(seg) ? parsePlan(seg, ctx) : null;
    if (planned) {
      actions.push(planned);
    } else if (isQuestion(seg) && !PUT_AWAY.test(seg)) {
      const q = cleanQuestion(seg);
      if (q) actions.push({ type: "ask", query: q });
      else notUnderstood.push(seg);
    } else if ((m = seg.match(R.addList)) || (m = seg.match(R.need))) {
      items4(m[1], (name, quantity) => ({ type: "add_list", name, quantity, itemId: matchItem(name, items)?.id ?? null }));
    } else if ((m = seg.match(R.addKitchen)) || (m = seg.match(R.bought))) {
      items4(m[1], (name, quantity) => ({ type: "add_kitchen", name, quantity, itemId: matchItem(name, items)?.id ?? null }));
    } else if ((m = seg.match(R.finished))) {
      items4(m[1], (name) => {
        const it = matchItem(name, items);
        return it ? { type: "finished", itemId: it.id } : null;
      });
    } else if ((m = seg.match(R.have))) {
      items4(m[1], (name) => {
        const it = matchItem(name, items);
        return it ? { type: "have", itemId: it.id } : null;
      });
    } else if ((m = seg.match(R.used))) {
      items4(m[1], (name) => {
        const it = matchItem(name, items);
        return it ? { type: "used", itemId: it.id } : null;
      });
    } else if ((m = seg.match(R.addPlain))) {
      // "add 2 avocados": shopping list is the common case
      items4(m[1], (name, quantity) => ({ type: "add_list", name, quantity, itemId: matchItem(name, items)?.id ?? null }));
    } else if (matchItem(seg, items) && seg.split(/\s+/).length <= 3) {
      actions.push({ type: "ask", query: seg }); // just an item name: "rice"
    } else {
      notUnderstood.push(seg);
    }
  }
  return { text, actions, notUnderstood };
}

/* ---------------------------------------------------------------- AI fallback */

async function parseWithAI(text: string, items: Item[]): Promise<Plan | null> {
  const token = await accessToken();
  if (!token) return null;
  const res = await fetchWithTimeout(
    "/api/command",
    {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
      body: JSON.stringify({ text, items: items.slice(0, 250).map((i) => ({ id: i.id, name: i.name, unit: i.unit })) }),
    },
    20_000, // a stalled AI call shouldn't leave the command bar spinning: planCommand falls back to the on-device reading
  );
  if (res.status === 429) {
    // Daily limit reached: use what the on-device rules understood, and say why the rest wasn't.
    const err = (await res.json().catch(() => null)) as { code?: string; error?: string } | null;
    if (err?.code === "daily_limit") throw new CommandLimitError(err.error ?? "Today's smart command limit is reached.");
  }
  if (!res.ok) return null;
  const json = (await res.json().catch(() => null)) as { actions?: Action[]; notUnderstood?: string[] } | null;
  if (!json?.actions) return null;
  return { text, actions: json.actions, notUnderstood: json.notUnderstood ?? [] };
}

/** Works out what to do. Uses the AI only when the on-device rules didn't understand everything. */
export async function planCommand(text: string, items: Item[], ctx?: CommandContext): Promise<Plan> {
  const local = parseLocal(text, items, ctx);
  if (!local.notUnderstood.length || typeof navigator === "undefined" || !navigator.onLine) return local;
  try {
    // Menu instructions are understood on the device only; the AI gets just the rest.
    const menu = local.actions.filter((a) => a.type === "plan");
    if (menu.length) {
      const ai = await parseWithAI(local.notUnderstood.join(". "), items);
      return ai ? { text, actions: [...menu, ...ai.actions], notUnderstood: ai.notUnderstood } : local;
    }
    const ai = await parseWithAI(text, items);
    if (ai && ai.actions.length >= local.actions.length) return ai;
  } catch (err) {
    /* fall back to what was understood */
    if (err instanceof CommandLimitError) return { ...local, notice: err.message };
  }
  return local;
}

/* ---------------------------------------------------------------- describing */

export function describe(a: Action, byId: Map<string, Item>): string {
  const n = "itemId" in a && a.itemId ? (byId.get(a.itemId)?.name ?? "item") : "";
  const qty = (q: number) => (q > 1 ? ` ×${q}` : "");
  switch (a.type) {
    case "finished":
      return `Mark ${n} finished`;
    case "used": {
      const it = byId.get(a.itemId);
      return it && stockOf(it).tracking === "staple" ? `Lower ${n} by a level` : `Use one ${n}`;
    }
    case "have":
      return `Confirm you still have ${n}`;
    case "add_list":
      return `Add ${a.name}${qty(a.quantity)} to your shopping list`;
    case "add_kitchen":
      return a.itemId ? `Add ${a.quantity > 1 ? `${a.quantity} ` : ""}${byId.get(a.itemId)?.name ?? a.name} to your kitchen` : `Add ${a.name}${qty(a.quantity)} to your kitchen`;
    case "ask":
      return `Check: ${a.query}`;
    case "plan": {
      const p = dayParts(a.day);
      const what = a.kind === "leftovers" && a.title !== "Leftovers" ? `leftovers of ${a.title}` : a.title;
      return `Plan ${what} for ${p.weekday} ${p.date} · ${mealsLabel(a.meals).toLowerCase()}`;
    }
  }
}
