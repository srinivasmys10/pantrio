import { NextResponse } from "next/server";
import { GoogleGenAI, Type, type Schema } from "@google/genai";
import { createClient } from "@supabase/supabase-js";
import { providerBusy, takeAiQuota } from "@/lib/ai-limits";
import { userFromToken } from "@/lib/server-auth";

export const runtime = "nodejs";
export const maxDuration = 20;

const MODEL = process.env.GEMINI_MODEL ?? "gemini-2.5-flash";
const TYPES = ["finished", "used", "have", "add_list", "add_kitchen", "ask"] as const;

const responseSchema: Schema = {
  type: Type.OBJECT,
  properties: {
    actions: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          type: { type: Type.STRING, enum: [...TYPES] },
          key: { type: Type.STRING, nullable: true, description: "Code of the kitchen item, e.g. K3, or null" },
          name: { type: Type.STRING, description: "Product name in Title Case, or the question for 'ask'" },
          quantity: { type: Type.NUMBER, nullable: true },
        },
        required: ["type", "name"],
      },
    },
    not_understood: { type: Type.ARRAY, items: { type: Type.STRING } },
  },
  required: ["actions"],
};

type Body = { text?: unknown; items?: { id?: unknown; name?: unknown; unit?: unknown }[] };

export async function POST(req: Request) {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) return NextResponse.json({ error: "Server is missing GEMINI_API_KEY" }, { status: 500 });

  const token = req.headers.get("authorization")?.replace(/^Bearer\s+/i, "");
  if (!token) return NextResponse.json({ error: "Please sign in again" }, { status: 401 });
  const sb = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!, { auth: { persistSession: false } });
  const user = await userFromToken(token, sb);
  if (!user) return NextResponse.json({ error: "Please sign in again" }, { status: 401 });

  const body = ((await req.json().catch(() => ({}))) ?? {}) as Body;
  const text = typeof body.text === "string" ? body.text.trim().slice(0, 500) : "";
  if (!text) return NextResponse.json({ error: "Nothing to do" }, { status: 400 });

  const items = (Array.isArray(body.items) ? body.items : [])
    .filter((i) => typeof i?.id === "string" && typeof i?.name === "string")
    .slice(0, 250)
    .map((i) => ({ id: i.id as string, name: (i.name as string).slice(0, 120), unit: typeof i.unit === "string" ? i.unit.slice(0, 20) : null }));
  const codes = new Map(items.map((i, n) => [`K${n + 1}`, i]));

  const prompt = `You turn what someone says about their groceries into actions for their kitchen inventory app.

KITCHEN ITEMS (code: name):
${items.map((i, n) => `K${n + 1}: ${i.name}${i.unit ? ` (${i.unit})` : ""}`).join("\n") || "(empty)"}

WHAT THEY SAID: "${text.replace(/"/g, "'")}"

Action types:
- finished: they used up / ran out of / threw out a kitchen item. Needs key.
- used: they used one (or some) of a kitchen item but some is left. Needs key.
- have: they say they still have a kitchen item. Needs key.
- add_list: put something on the shopping list. key if it matches a kitchen item, else null. quantity if said.
- add_kitchen: they bought or have something new at home. key if it matches a kitchen item, else null. quantity if said.
- ask: a question like "do I have rice"; name = what they ask about.
Rules:
- One action per product. "eggs and milk" is two actions.
- Only use a key when that kitchen item really is the product ("the milk" can be "Lite Milk"; "chicken" is not "Chicken Stock").
- name: the product in Title Case without quantities ("2 avocados" → name "Avocados", quantity 2).
- Put anything you can't turn into an action in not_understood. Never invent actions.`;

  // Daily allowance per person (lib/ai-limits.ts)
  const quota = await takeAiQuota(user.id, "command");
  if (!quota.ok) return quota.response;

  try {
    const ai = new GoogleGenAI({ apiKey });
    const res = await ai.models.generateContent({
      model: MODEL,
      contents: [{ role: "user", parts: [{ text: prompt }] }],
      config: {
        responseMimeType: "application/json",
        responseSchema,
        temperature: 0,
        ...(MODEL.includes("2.5-flash") ? { thinkingConfig: { thinkingBudget: 0 } } : {}),
      },
    });
    const parsed = JSON.parse(res.text ?? "{}") as { actions?: Record<string, unknown>[]; not_understood?: unknown[] };
    const actions = [];
    const notUnderstood = (Array.isArray(parsed.not_understood) ? parsed.not_understood : []).filter((s): s is string => typeof s === "string").slice(0, 10);
    for (const a of (Array.isArray(parsed.actions) ? parsed.actions : []).slice(0, 20)) {
      const type = String(a.type) as (typeof TYPES)[number];
      if (!TYPES.includes(type)) continue;
      const name = typeof a.name === "string" ? a.name.trim().slice(0, 80) : "";
      const item = typeof a.key === "string" ? codes.get(a.key.toUpperCase().replace(/[^A-Z0-9]/g, "")) : undefined;
      const quantity = typeof a.quantity === "number" && a.quantity > 0 && a.quantity < 1000 ? Math.round(a.quantity * 100) / 100 : 1;
      if (type === "ask") {
        if (name) actions.push({ type, query: name });
      } else if (type === "add_list" || type === "add_kitchen") {
        if (name || item) actions.push({ type, name: item?.name ?? name, quantity, itemId: item?.id ?? null });
      } else if (item) {
        actions.push({ type, itemId: item.id });
      } else if (name) {
        notUnderstood.push(name);
      }
    }
    return NextResponse.json({ actions, notUnderstood });
  } catch (err) {
    console.error("command parse failed", err);
    if (providerBusy(err)) await quota.giveBack();
    return NextResponse.json({ error: "Couldn't understand that. Try again." }, { status: 502 });
  }
}
