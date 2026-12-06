import { NextResponse } from "next/server";
import { GoogleGenAI, Type, type Schema } from "@google/genai";
import { createClient } from "@supabase/supabase-js";
import { CATEGORIES, LOCATIONS, type ScanResult, type StorageLocation } from "@/lib/types";

export const runtime = "nodejs";
export const maxDuration = 30;

const MODEL = process.env.GEMINI_MODEL ?? "gemini-2.5-flash";
const MAX_BYTES = 6 * 1024 * 1024;

const responseSchema: Schema = {
  type: Type.OBJECT,
  properties: {
    store: { type: Type.STRING, nullable: true },
    date: { type: Type.STRING, nullable: true, description: "Purchase date as YYYY-MM-DD" },
    total: { type: Type.NUMBER, nullable: true },
    items: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          raw_text: { type: Type.STRING },
          name: { type: Type.STRING },
          quantity: { type: Type.NUMBER },
          unit: { type: Type.STRING, nullable: true },
          price: { type: Type.NUMBER, nullable: true },
          category: { type: Type.STRING, enum: [...CATEGORIES] },
          location: { type: Type.STRING, enum: [...LOCATIONS] },
          shelf_life_days: { type: Type.INTEGER, nullable: true },
        },
        required: ["raw_text", "name", "quantity", "category", "location"],
      },
    },
  },
  required: ["items"],
};

const PROMPT = `You are an expert at reading grocery receipts from any supermarket.
Extract every purchased product line from this receipt image.

Rules:
- Skip anything that is not a product: subtotal, total, GST/VAT/tax, discounts, savings, rounding, loyalty points, bag fees, payment, card and change lines.
- raw_text: the product line exactly as printed, abbreviations included.
- name: a short, clear, generic product name in Title Case that a person would search for.
  Examples: "BNLS CHKN BRST 500G" -> "Chicken Breast"; "FULL CRM MILK 2L" -> "Full Cream Milk"; "BANANAS CAVENDISH" -> "Bananas".
  Drop store-brand prefixes, but keep meaningful variety words (e.g. "Greek Yoghurt", "Brown Rice").
- quantity: the number of packs bought (look for "2 @ $3.50", "QTY 2", "2 x"). For items sold by weight, use the weight in kilograms as quantity (e.g. 0.75) and set unit to "kg".
- unit: the pack size if printed (e.g. "2 L", "500 g", "12 pk"), "kg" for weighed items, otherwise null.
- If the same product appears on several lines, merge them into one item and add up the quantities.
- price: the total amount paid for that whole line (all packs, or the whole weight) after any line discount, or null.
- category: the best fit from the allowed list.
- location: where it is normally stored at home: "fridge", "freezer", "pantry" (also room-temperature fruit and veg, cleaning and personal care), or "other".
- shelf_life_days: typical number of days it stays good once stored in that location (e.g. milk 7, bananas 5, frozen peas 180), or null for long-life items such as canned goods, rice, pasta, cleaning products.
- store: the store's brand name in Title Case without branch numbers or addresses (e.g. "WOOLWORTHS METRO 1234 SYDNEY" -> "Woolworths"), or null. date: the purchase date as YYYY-MM-DD if visible. total: the final amount paid.
If the image is not a receipt, return an empty items array.`;

export async function POST(req: Request) {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) return NextResponse.json({ error: "Server is missing GEMINI_API_KEY" }, { status: 500 });

  // Only signed-in users can use your AI quota.
  const token = req.headers.get("authorization")?.replace(/^Bearer\s+/i, "");
  if (!token) return NextResponse.json({ error: "Please sign in again" }, { status: 401 });
  const sb = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!, {
    auth: { persistSession: false },
  });
  const { data: auth } = await sb.auth.getUser(token);
  if (!auth?.user) return NextResponse.json({ error: "Please sign in again" }, { status: 401 });

  const form = await req.formData().catch(() => null);
  const file = form?.get("image");
  if (!(file instanceof Blob)) return NextResponse.json({ error: "No image received" }, { status: 400 });
  if (file.size > MAX_BYTES) return NextResponse.json({ error: "Image is too large (max 6 MB)" }, { status: 413 });

  const data = Buffer.from(await file.arrayBuffer()).toString("base64");

  try {
    const ai = new GoogleGenAI({ apiKey });
    const res = await ai.models.generateContent({
      model: MODEL,
      contents: [
        {
          role: "user",
          parts: [{ inlineData: { mimeType: file.type || "image/jpeg", data } }, { text: PROMPT }],
        },
      ],
      config: {
        responseMimeType: "application/json",
        responseSchema,
        temperature: 0.1,
        // Receipts don't need deep reasoning; turning thinking off makes 2.5 Flash much faster.
        ...(MODEL.includes("2.5-flash") ? { thinkingConfig: { thinkingBudget: 0 } } : {}),
      },
    });
    const parsed: unknown = JSON.parse(res.text ?? "{}");
    return NextResponse.json(sanitize(parsed));
  } catch (err) {
    console.error("scan failed", err);
    const status = (err as { status?: number } | null)?.status;
    if (status === 429 || status === 500 || status === 503 || status === 504) {
      // AI provider overloaded or rate-limited: the app will queue the photo and retry later.
      return NextResponse.json({ error: "The scanner is busy. Trying again shortly." }, { status: 503 });
    }
    return NextResponse.json(
      { error: "Couldn't read this receipt. Try again with a flatter, well-lit photo." },
      { status: 502 },
    );
  }
}

/* Never trust model output blindly: clamp, validate and default everything. */
const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : null);
const str = (v: unknown, max: number) => (typeof v === "string" && v.trim() ? v.trim().slice(0, max) : null);

function sanitize(input: unknown): ScanResult {
  const p = (input ?? {}) as Record<string, unknown>;
  const cats = new Set<string>(CATEGORIES);
  const locs = new Set<string>(LOCATIONS);
  const rawItems = Array.isArray(p.items) ? (p.items as Record<string, unknown>[]) : [];
  const date = str(p.date, 10);

  return {
    store: str(p.store, 80),
    date: date && /^\d{4}-\d{2}-\d{2}$/.test(date) ? date : null,
    total: num(p.total),
    items: rawItems
      .filter((i) => str(i?.name, 120))
      .slice(0, 150)
      .map((i) => {
        const shelf = num(i.shelf_life_days);
        return {
          raw_text: str(i.raw_text, 120) ?? str(i.name, 120)!,
          name: str(i.name, 120)!,
          quantity: Math.max(0.01, Math.round((num(i.quantity) ?? 1) * 100) / 100),
          unit: str(i.unit, 20),
          price: num(i.price),
          category: cats.has(String(i.category)) ? String(i.category) : "Other",
          location: (locs.has(String(i.location)) ? String(i.location) : "pantry") as StorageLocation,
          shelf_life_days: shelf !== null && shelf > 0 && shelf < 3650 ? Math.round(shelf) : null,
        };
      }),
  };
}
