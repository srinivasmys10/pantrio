/**
 * "Cooking for Engineers" recipe cards: the whole recipe as one table. Ingredients run down the left,
 * and each action is a box to their right that spans exactly the ingredients (or earlier results) it combines.
 * Read it left to right: boxes further right happen later, and the last column is the finished dish.
 *
 *   | 200 g noodles  | soak 5 min       |                     |        |
 *   | 2 tbsp soy     |                  |                     |        |
 *   | 1 tbsp honey   | whisk            | toss 2 min          | serve  |
 *   | 1 tsp sesame   |                  |                     |        |
 *   ...
 *
 * Shared by the server (app/api/recipes/card checks what the AI made) and the app (components/engineer-card.tsx
 * draws it). Pure functions only: no browser or server APIs.
 */

import type { RecipeIngredient } from "./types";

/** An input of an action: one of the recipe's ingredients (by position) or the result of an earlier action. */
export type CardRef = { ing: number } | { op: number };

/** One action ("whisk", "stir-fry 2 min") and what goes into it. */
export type CardOp = { action: string; inputs: CardRef[] };

export type EngineerCard = {
  v: 1;
  /** recipeFingerprint() of the recipe it was made from: if the recipe is edited, the card is out of date. */
  fingerprint: string;
  /** Done first, using no ingredient ("preheat oven to 190°C"). Drawn as a row across the top. */
  before: string[];
  /** In the order they're done. Every action except the last ones is an input of a later action. */
  ops: CardOp[];
  /** Short tips that don't fit in a box. */
  notes: string[];
  made_at: string;
};

export const MAX_OPS = 30;
const MAX_ACTION = 60;
const MAX_EXTRA = 4;
const MAX_EXTRA_CHARS = 140;

/* ---------------------------------------------------------------- fingerprint */

/**
 * A short code for the parts of a recipe the card is drawn from (ingredient names and amounts, and the steps).
 * Changes whenever one of them does, so a card made before an edit can be spotted.
 */
export function recipeFingerprint(recipe: { ingredients: Pick<RecipeIngredient, "name" | "amount">[]; steps: string[] }): string {
  const text = JSON.stringify([recipe.ingredients.map((i) => [i.name, i.amount ?? null]), recipe.steps]);
  // FNV-1a, 32 bit: not for security, only to notice changes.
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return `${recipe.ingredients.length}-${recipe.steps.length}-${(h >>> 0).toString(36)}`;
}

/** The card still matches the recipe as it is now. */
export const cardIsCurrent = (card: EngineerCard, recipe: Parameters<typeof recipeFingerprint>[0]) => card.fingerprint === recipeFingerprint(recipe);

/* ---------------------------------------------------------------- checking a card */

const text = (v: unknown, max: number) => (typeof v === "string" && v.trim() ? v.replace(/\s+/g, " ").trim().slice(0, max) : null);
const texts = (v: unknown) =>
  (Array.isArray(v) ? v : [])
    .map((u) => text(u, MAX_EXTRA_CHARS))
    .filter((u): u is string => !!u)
    .slice(0, MAX_EXTRA);

/**
 * A stored card made safe to draw, or null if there's nothing usable. Never trusts its input: any household member
 * can write to a recipe, so this runs on every card before it's shown.
 *  - an ingredient is used once (later uses are dropped), and only ingredients the recipe has
 *  - an action can only use earlier actions, each at most once, so the card is always a tree
 *  - actions left with nothing going into them are dropped (and so is every reference to them)
 */
export function readCard(value: unknown, ingredientCount: number): EngineerCard | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const v = value as Record<string, unknown>;
  const rawOps = (Array.isArray(v.ops) ? v.ops : []).slice(0, MAX_OPS);

  const usedIng = new Set<number>();
  const usedOp = new Set<number>();
  const newIndex = new Map<number, number>(); // position in rawOps -> position in ops
  const ops: CardOp[] = [];

  rawOps.forEach((raw, oldIndex) => {
    const r = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
    const action = text(r.action, MAX_ACTION);
    if (!action) return;
    const inputs: CardRef[] = [];
    for (const ref of (Array.isArray(r.inputs) ? r.inputs : []).slice(0, 40)) {
      const x = (ref && typeof ref === "object" ? ref : {}) as Record<string, unknown>;
      if (Number.isInteger(x.ing)) {
        const i = x.ing as number;
        if (i >= 0 && i < ingredientCount && !usedIng.has(i)) {
          usedIng.add(i);
          inputs.push({ ing: i });
        }
      } else if (Number.isInteger(x.op)) {
        const o = newIndex.get(x.op as number); // only earlier actions are in the map: no loops
        if (o !== undefined && !usedOp.has(o)) {
          usedOp.add(o);
          inputs.push({ op: o });
        }
      }
    }
    if (!inputs.length) return;
    newIndex.set(oldIndex, ops.length);
    ops.push({ action, inputs });
  });

  if (!ops.length) return null;
  return {
    v: 1,
    fingerprint: typeof v.fingerprint === "string" ? v.fingerprint.slice(0, 40) : "",
    before: texts(v.before),
    ops,
    notes: texts(v.notes),
    made_at: typeof v.made_at === "string" ? v.made_at.slice(0, 40) : "",
  };
}

/**
 * What the AI answered (ingredients as I1, I2…, actions as S1, S2…) -> a checked card, or null if it isn't
 * good enough to show: no actions, or fewer than half of the recipe's ingredients placed.
 */
export function cardFromAi(raw: unknown, ingredients: Pick<RecipeIngredient, "optional">[], fingerprint: string, now = new Date()): EngineerCard | null {
  const r = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const ids = new Map<string, number>(); // "S3" -> its position in the list
  const ops = (Array.isArray(r.ops) ? r.ops : []).slice(0, MAX_OPS).map((o, index) => {
    const op = (o && typeof o === "object" ? o : {}) as Record<string, unknown>;
    const idMatch = typeof op.id === "string" ? /^\s*S?\s*(\d{1,3})\s*$/i.exec(op.id) : null;
    const id = `S${idMatch ? Number(idMatch[1]) : index + 1}`;
    const inputs = (Array.isArray(op.inputs) ? op.inputs : []).flatMap((code): CardRef[] => {
      const m = typeof code === "string" ? /^\s*([IS])\s*(\d{1,3})\s*$/i.exec(code) : null;
      if (!m) return [];
      if (m[1].toUpperCase() === "I") return [{ ing: Number(m[2]) - 1 }];
      const earlier = ids.get(`S${Number(m[2])}`);
      return earlier === undefined ? [] : [{ op: earlier }]; // a later or unknown action: dropped
    });
    if (!ids.has(id)) ids.set(id, index);
    return { action: op.action, inputs };
  });

  const read = readCard({ fingerprint, before: r.before, notes: r.notes, ops, made_at: now.toISOString() }, ingredients.length);
  if (!read) return null;
  const card = dropBareFinish(read);
  const placed = new Set(card.ops.flatMap((o) => o.inputs.flatMap((x) => ("ing" in x ? [x.ing] : []))));
  const needed = ingredients.map((ing, i) => ({ ing, i })).filter((x) => !x.ing.optional);
  const placedNeeded = needed.filter((x) => placed.has(x.i)).length;
  if (needed.length && placedNeeded * 2 < needed.length) return null;
  return card;
}

const BARE_FINISH = /^(serve|serve (it )?(hot|warm|cold|immediately|right away)|plate( up)?|enjoy|done|finish)[.!]?$/i;

/**
 * Drops a last box that adds nothing ("serve" with only the dish going in): it costs a whole column on a phone
 * and says nothing the last real action doesn't. Kept when something goes in at that point (a garnish).
 */
function dropBareFinish(card: EngineerCard): EngineerCard {
  const last = card.ops.length - 1;
  const op = card.ops[last];
  if (last < 1 || !BARE_FINISH.test(op.action) || op.inputs.length !== 1 || !("op" in op.inputs[0])) return card;
  if (card.ops.some((o, i) => i !== last && o.inputs.some((x) => "op" in x && x.op === last))) return card; // can't happen; be safe
  return { ...card, ops: card.ops.slice(0, last) };
}

/* ---------------------------------------------------------------- how good is it */

export type CardQuality = {
  /** Ingredients that aren't optional, and how many of them are on the card. */
  required: number;
  placedRequired: number;
  /** Positions of ingredients (optional ones too) that aren't on the card. */
  unplaced: number[];
  /** Finished parts: 1 is right; more means the AI didn't join them up. */
  ends: number;
  columns: number;
  ops: number;
  /** Boxes with more than 5 words: hard to read in a narrow column. */
  longLabels: number;
};

/** Measures a card, for the prompt check (`npm run eval:cards`). Higher placed, 1 end, fewer columns and long labels = better. */
export function cardQuality(card: EngineerCard, ingredients: Pick<RecipeIngredient, "optional">[]): CardQuality {
  const layout = layoutCard(card, ingredients.length);
  const unplaced = new Set(layout.unused);
  const required = ingredients.map((ing, i) => ({ ing, i })).filter((x) => !x.ing.optional);
  const consumed = new Set(card.ops.flatMap((o) => o.inputs.flatMap((x) => ("op" in x ? [x.op] : []))));
  return {
    required: required.length,
    placedRequired: required.filter((x) => !unplaced.has(x.i)).length,
    unplaced: layout.unused,
    ends: card.ops.filter((_, i) => !consumed.has(i)).length,
    columns: layout.columns,
    ops: card.ops.length,
    longLabels: card.ops.filter((o) => o.action.split(/\s+/).length > 5).length,
  };
}

/* ---------------------------------------------------------------- drawing it */

export type CardCell =
  | { kind: "ing"; ing: number; col: number; colSpan: number; rowSpan: 1 }
  | { kind: "op"; op: number; action: string; col: number; colSpan: number; rowSpan: number; last: boolean };

export type CardLayout = {
  /** Columns in the table: the ingredients plus one per level of actions. */
  columns: number;
  /** One entry per table row (one per ingredient placed); each lists the cells that start in that row, left to right. */
  rows: CardCell[][];
  /** Ingredients of the recipe that aren't on the card. */
  unused: number[];
};

/**
 * Lays a card out as an HTML table with row and column spans.
 *  - An ingredient is in column 0; an action is one column right of the furthest-right thing going into it.
 *  - Each box stretches right until the action that uses it, so every row reads straight across.
 *  - The actions that make the finished dish (usually just the last one) all end in the last column.
 *  - Rows are the ingredients, in the order you meet them following each action's inputs.
 */
export function layoutCard(card: EngineerCard, ingredientCount: number): CardLayout {
  const consumed = new Set<number>();
  for (const op of card.ops) for (const x of op.inputs) if ("op" in x) consumed.add(x.op);

  const colOf: number[] = [];
  card.ops.forEach((op, i) => {
    // Inputs are always earlier actions (readCard makes sure), so their columns are already known.
    colOf[i] = 1 + Math.max(0, ...op.inputs.map((x) => ("op" in x ? colOf[x.op] : 0)));
  });
  const roots = card.ops.map((_, i) => i).filter((i) => !consumed.has(i));
  const lastCol = Math.max(...roots.map((i) => colOf[i]));

  const rows: CardCell[][] = [];
  const placed = new Set<number>();

  /** Adds a box and everything under it. Returns the row its first ingredient is in. */
  function place(ref: CardRef, endCol: number): number {
    if ("ing" in ref) {
      placed.add(ref.ing);
      rows.push([{ kind: "ing", ing: ref.ing, col: 0, colSpan: endCol, rowSpan: 1 }]);
      return rows.length - 1;
    }
    const op = card.ops[ref.op];
    const col = colOf[ref.op];
    let first = -1;
    for (const x of op.inputs) {
      const row = place(x, col);
      if (first < 0) first = row;
    }
    const cell: CardCell = {
      kind: "op",
      op: ref.op,
      action: op.action,
      col,
      colSpan: endCol - col,
      rowSpan: rows.length - first,
      last: endCol === lastCol + 1,
    };
    rows[first].push(cell);
    return first;
  }

  for (const r of roots) place({ op: r }, lastCol + 1);
  for (const row of rows) row.sort((a, b) => a.col - b.col);

  const unused: number[] = [];
  for (let i = 0; i < ingredientCount; i++) if (!placed.has(i)) unused.push(i);
  return { columns: lastCol + 1, rows, unused };
}

/* ---------------------------------------------------------------- as text */

type TextRecipe = { title: string; emoji?: string | null; minutes?: number | null; servings?: number | null; ingredients: Pick<RecipeIngredient, "name" | "amount" | "optional">[] };

const ingText = (i: Pick<RecipeIngredient, "name" | "amount" | "optional">) =>
  `${i.amount ? `${i.amount} ` : ""}${i.name}${i.optional ? " (optional)" : ""}`;

/**
 * The card as plain text, for pasting into a message or a note. A table doesn't survive being pasted
 * (proportional fonts, wrapping), so each box becomes a numbered line saying what goes into it:
 *
 *   3. mince: 1 thumb Ginger + 3 cloves Garlic
 *   5. stir-fry 2 min: step 3 + step 4
 */
export function cardAsText(card: EngineerCard, recipe: TextRecipe): string {
  const lines: string[] = [];
  lines.push(`${recipe.emoji ? `${recipe.emoji} ` : ""}${recipe.title} · engineer's card`);
  const meta = [recipe.minutes ? `${recipe.minutes} min` : null, recipe.servings ? `serves ${recipe.servings}` : null].filter(Boolean);
  if (meta.length) lines.push(meta.join(" · "));
  lines.push("");
  for (const b of card.before) lines.push(`First: ${b}`);
  if (card.before.length) lines.push("");
  card.ops.forEach((op, i) => {
    const inputs = op.inputs.map((x) => ("ing" in x ? ingText(recipe.ingredients[x.ing] ?? { name: "?", amount: null, optional: false }) : `step ${x.op + 1}`));
    lines.push(`${i + 1}. ${op.action}: ${inputs.join(" + ")}`);
  });
  const unused = layoutCard(card, recipe.ingredients.length).unused;
  if (unused.length) lines.push("", `Also: ${unused.map((i) => ingText(recipe.ingredients[i])).join(", ")}`);
  if (card.notes.length) lines.push("", "Tips:", ...card.notes.map((n) => `- ${n}`));
  return lines.join("\n");
}
