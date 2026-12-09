import { isInStock, levelLabel, stockOf, type Stock } from "./stock";
import { LOCATION_LABEL, type Item, type ListEntry } from "./types";
import { containsWords, formatMoney, formatQty, nameKey, titleCase } from "./utils";

/** "do I have any eggs?" → "eggs" */
export function cleanQuestion(q: string) {
  return q
    .toLowerCase()
    .replace(/[?!.]+/g, " ")
    .replace(/^\s*(?:do\s+(?:i|we)\s+(?:still\s+)?have|have\s+(?:i|we)\s+got|is\s+there|are\s+there|got|any)\s+/, "")
    .replace(/^(?:any|some|enough)\s+/, "")
    .replace(/\s+(?:left|at home|in the (?:fridge|freezer|pantry|cupboard))\s*$/, "")
    .trim();
}

export const isQuestion = (q: string) => /^\s*(?:do|does|have|has|is|are|any|got)\b/i.test(q) || /\?\s*$/.test(q);

/** "2 × 500 g", "0.72 kg", "about half" */
export function amountText(item: Item, s: Stock = stockOf(item)) {
  if (s.tracking === "staple") return `${s.estimated ? "about " : ""}${levelLabel(s.level ?? 0).toLowerCase()}`;
  const qty = Number(item.quantity) || 0;
  const unit = item.unit?.trim();
  if (unit && /^(kg|g)$/i.test(unit)) return `${formatQty(qty)} ${unit}`;
  return unit ? `${formatQty(qty)} × ${unit}` : formatQty(qty);
}

const lastPaid = (i: Item) =>
  i.last_price != null ? ` Last paid ${formatMoney(i.last_price)}${i.last_store ? ` at ${i.last_store}` : ""}.` : "";

export type Answer = {
  tone: "yes" | "maybe" | "no";
  title: string;
  text: string;
  item?: Item; // the item it's about (for "Still have it" / opening it)
  addName?: string; // what to put on the list
  onList: boolean;
  query: string;
};

export function answerFor(items: Item[], raw: string, list: ListEntry[] = []): Answer | null {
  const q = cleanQuestion(raw);
  if (q.length < 2) return null;
  const listed = (n: string) => list.some((e) => !e.checked && (nameKey(e.name) === nameKey(n) || containsWords(e.name, n)));
  const matches = items.filter((i) => containsWords(i.name, q)).map((item) => ({ item, s: stockOf(item) }));
  const have = matches.filter((m) => isInStock(m.s));

  if (have.length) {
    const text = have
      .slice(0, 3)
      .map(({ item, s }) =>
        s.tracking === "staple"
          ? `${item.name}: ${amountText(item, s)} (${LOCATION_LABEL[item.location].toLowerCase()})`
          : `${amountText(item, s)} ${item.name} (${LOCATION_LABEL[item.location].toLowerCase()})`,
      )
      .join(" · ");
    return { tone: "yes", title: "Yes, you have it", text: text + (have.length > 3 ? ` +${have.length - 3} more` : ""), item: have[0].item, onList: listed(have[0].item.name), query: q };
  }
  const prob = matches.find((m) => m.s.status === "probably");
  if (prob) {
    const why = prob.s.reason ? prob.s.reason.charAt(0).toLowerCase() + prob.s.reason.slice(1) : "it's probably finished";
    return { tone: "maybe", title: "Probably not", text: `${prob.item.name}: ${why}.${lastPaid(prob.item)}`, item: prob.item, addName: prob.item.name, onList: listed(prob.item.name), query: q };
  }
  if (matches.length) {
    const it = matches[0].item;
    return { tone: "no", title: "You've run out", text: `${it.name} is finished.${lastPaid(it)}`, item: it, addName: it.name, onList: listed(it.name), query: q };
  }
  const nm = titleCase(q);
  return { tone: "no", title: "Not at home", text: `No “${q}” in your kitchen.`, addName: nm, onList: listed(nm), query: q };
}
