"use client";

/**
 * Understands what you type or say: "used the last of the milk and add avocados to the list".
 * Common phrasings are handled on the device (instant, works offline). Anything else goes to
 * the AI, which only picks from your real kitchen items. Nothing happens until you confirm.
 */

import { supabase } from "./supabase";
import { isInStock, stockOf } from "./stock";
import type { Item } from "./types";
import { matchesQuery, nameKey, titleCase } from "./utils";
import { cleanQuestion, isQuestion } from "./answer";

export type Action =
  | { type: "finished"; itemId: string }
  | { type: "used"; itemId: string }
  | { type: "have"; itemId: string }
  | { type: "add_list"; name: string; quantity: number; itemId: string | null }
  | { type: "add_kitchen"; name: string; quantity: number; itemId: string | null }
  | { type: "ask"; query: string };

export type Plan = { text: string; actions: Action[]; notUnderstood: string[] };

/* ---------------------------------------------------------------- matching */

/** The kitchen item a phrase is about ("the milk" → "Lite Milk"), preferring ones you have. */
export function matchItem(phrase: string, items: Item[]): Item | null {
  const p = phrase.replace(/^(?:the|my|our|some|a|an|all|of)\s+/gi, "").trim();
  if (!p) return null;
  const key = nameKey(p);
  const exact = items.filter((i) => nameKey(i.name) === key);
  const loose = exact.length ? exact : items.filter((i) => matchesQuery(i.name, p) || matchesQuery(p, i.name));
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
  finished: /^(?:(?:i|we)\s+)?(?:have\s+|'ve\s+)?(?:just\s+)?(?:used\s+up|finished(?:\s+off)?|ran\s+out\s+of|run\s+out\s+of|are\s+out\s+of|am\s+out\s+of|out\s+of|used\s+the\s+last\s+of|threw\s+out|binned|no\s+more)\s+(.+)$/i,
  used: /^(?:(?:i|we)\s+)?(?:just\s+)?(?:used|ate|drank|cooked\s+with|opened)\s+(?:a\s+|an\s+|one\s+|some\s+|half\s+(?:of\s+)?|the\s+)?(.+)$/i,
  have: /^(?:(?:i|we)\s+)?(?:still\s+(?:have|got)|have\s+still\s+got|haven'?t\s+finished)\s+(.+)$/i,
};

const VERB_START = /^(?:i\s+|we\s+)?(?:add|put|pop|need|buy|get|grab|pick|bought|got|used|ate|drank|finished|ran|run|out\s+of|threw|binned|still|no\s+more|do|have|is|are|any)\b/i;

/** Splits "used the milk and add eggs to the list" into separate instructions. */
function segments(text: string) {
  const parts = text
    .replace(/[.!]+$/g, "")
    .split(/\s*(?:[;.]|,\s*(?:and\s+)?then\b|\band\s+then\b|\bthen\b)\s*/i)
    .flatMap((p) => p.split(/,\s*(?=(?:i\s+|we\s+)?(?:add|put|need|buy|bought|used|finished|ran|out\s+of|still)\b)/i))
    .flatMap((p) => p.split(/\s+and\s+(?=(?:i\s+|we\s+)?(?:add|put|need|buy|bought|used|finished|ran|out\s+of|still|threw)\b)/i));
  return parts.map((p) => p.trim()).filter(Boolean);
}

export function looksLikeCommand(text: string) {
  return VERB_START.test(text.trim()) || isQuestion(text);
}

export function parseLocal(text: string, items: Item[]): Plan {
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

    if (isQuestion(seg)) {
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
  const { data } = await supabase.auth.getSession();
  const token = data.session?.access_token;
  if (!token) return null;
  const res = await fetch("/api/command", {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
    body: JSON.stringify({ text, items: items.slice(0, 250).map((i) => ({ id: i.id, name: i.name, unit: i.unit })) }),
  });
  if (!res.ok) return null;
  const json = (await res.json().catch(() => null)) as { actions?: Action[]; notUnderstood?: string[] } | null;
  if (!json?.actions) return null;
  return { text, actions: json.actions, notUnderstood: json.notUnderstood ?? [] };
}

/** Works out what to do. Uses the AI only when the on-device rules didn't understand everything. */
export async function planCommand(text: string, items: Item[]): Promise<Plan> {
  const local = parseLocal(text, items);
  if (!local.notUnderstood.length || typeof navigator === "undefined" || !navigator.onLine) return local;
  try {
    const ai = await parseWithAI(text, items);
    if (ai && ai.actions.length >= local.actions.length) return ai;
  } catch {
    /* fall back to what was understood */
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
  }
}
