// UI + accessibility audit in a real browser against the built app with mocked Supabase data.
//
//   BASE_URL=http://localhost:3111 node bench/ui-audit.mjs
//
// Needs playwright-core + axe-core (installed with --no-save) and a local Chrome.
// Visits every screen at a phone (390x844) and laptop (1280x800) viewport, runs axe-core,
// checks for sideways overflow / console errors, and exercises dialogs, tabs and keyboard focus.
import { createRequire } from "node:module";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";

const require = createRequire(import.meta.url);
const { chromium } = require("playwright-core");
const axeSource = readFileSync(require.resolve("axe-core/axe.min.js"), "utf8");
const CHROME = process.env.CHROME_PATH ?? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const BASE = process.env.BASE_URL ?? "http://localhost:3111";
const SUPA = "https://bqsicglxueqsjkeimeal.supabase.co";
const OUT = "/tmp/pantrio-audit";
mkdirSync(OUT, { recursive: true });

/* ---------------------------------------------------------------- mock data */
const UID = "11111111-1111-4111-8111-111111111111";
const ALEX = "33333333-3333-4333-8333-333333333333";
const HH = "22222222-2222-4222-8222-222222222222";
const pad = (n) => String(n).padStart(2, "0");
const iso = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const todayDate = new Date();
const today = iso(todayDate);
const addDays = (s, n) => {
  const [y, m, d] = s.split("-").map(Number);
  return iso(new Date(y, m - 1, d + n));
};
const now = new Date().toISOString();

// Monday of the current week
const dow = (todayDate.getDay() + 6) % 7;
const weekStart = addDays(today, -dow);

const session = {
  access_token: "x.eyJleHAiOjk5OTk5OTk5OTl9.x",
  refresh_token: "r",
  token_type: "bearer",
  expires_in: 31536000,
  expires_at: 4102444800,
  user: {
    id: UID,
    email: "sam@example.com",
    aud: "authenticated",
    role: "authenticated",
    app_metadata: {},
    user_metadata: {},
    created_at: "2026-01-01T00:00:00Z",
  },
};
const household = {
  id: HH,
  name: "Number 12",
  invite_code: "ABCDE12345",
  my_role: "owner",
  members: [
    { user_id: UID, role: "owner", display_name: "Sam", email: "sam@example.com", joined_at: "2026-01-01T00:00:00Z" },
    { user_id: ALEX, role: "member", display_name: "Alex", email: "alex@example.com", joined_at: "2026-02-01T00:00:00Z" },
  ],
};

let itemNo = 0;
const itemId = (n) => `10000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const item = (o) => {
  itemNo++;
  const bought = addDays(today, -(o.daysAgo ?? 2));
  return {
    id: itemId(itemNo),
    user_id: UID,
    household_id: HH,
    name: o.name,
    category: o.category,
    quantity: o.qty ?? 1,
    unit: o.unit ?? null,
    location: o.location,
    low_threshold: o.low ?? 0,
    purchase_date: o.bought ?? bought,
    expiry_date: o.expiry ? addDays(today, o.expiry) : null,
    barcode: null,
    image_url: null,
    receipt_id: null,
    last_store: o.store ?? "Coles",
    last_price: o.price ?? 3.5,
    tracking: o.tracking ?? null,
    level: o.level ?? null,
    confirmed_at: o.confirmed ? bought : null,
    usage_days: o.usage ?? null,
    usage_samples: o.usage ? 4 : 0,
    list_dismissed_at: null,
    created_at: `${bought}T09:00:00.000Z`,
    updated_at: `${today}T09:00:00.000Z`,
  };
};

const items = [
  item({ name: "Milk", category: "Dairy & Eggs", location: "fridge", qty: 1, unit: "1L", price: 2.8, daysAgo: 2, usage: 5, expiry: 2 }),
  item({ name: "Eggs", category: "Dairy & Eggs", location: "fridge", qty: 8, unit: "12 pack", price: 7.5, daysAgo: 4, usage: 10, expiry: 9 }),
  item({ name: "Chicken Breast", category: "Meat & Seafood", location: "fridge", qty: 1, unit: "500g", price: 9.5, daysAgo: 1, usage: 4, expiry: 2 }),
  item({ name: "Cheese", category: "Dairy & Eggs", location: "fridge", qty: 1, unit: "250g", price: 6.0, daysAgo: 6, usage: 14, expiry: 8 }),
  item({ name: "Yoghurt", category: "Dairy & Eggs", location: "fridge", qty: 2, unit: "1kg", price: 5.5, daysAgo: 5, usage: 9, expiry: 6 }),
  item({ name: "Butter", category: "Dairy & Eggs", location: "fridge", qty: 1, unit: "250g", price: 4.2, daysAgo: 12, usage: 21 }),
  item({ name: "Spinach", category: "Produce", location: "fridge", qty: 1, unit: "bag", price: 3.8, daysAgo: 5, usage: 3, expiry: 0 }),
  item({ name: "Tomatoes", category: "Produce", location: "fridge", qty: 5, unit: null, price: 4.1, daysAgo: 2, usage: 6 }),
  item({ name: "Onions", category: "Produce", location: "pantry", qty: 6, unit: null, price: 2.2, daysAgo: 8, usage: 18 }),
  item({ name: "Apples", category: "Produce", location: "fridge", qty: 6, unit: null, price: 4.5, daysAgo: 3, usage: 8, expiry: 10 }),
  item({ name: "Bananas", category: "Produce", location: "pantry", qty: 1, unit: "bunch", price: 3.2, daysAgo: 6, usage: 4 }),
  item({ name: "Bread", category: "Bakery", location: "pantry", qty: 1, unit: "loaf", price: 4.8, daysAgo: 8, usage: 5 }),
  item({ name: "Rice", category: "Pantry Staples", location: "pantry", qty: 1, unit: "1kg", price: 3.9, daysAgo: 3, tracking: "staple", level: 0.5, usage: 30 }),
  item({ name: "Pasta", category: "Pantry Staples", location: "pantry", qty: 2, unit: "500g", price: 2.4, daysAgo: 5, tracking: "staple", level: 1, usage: 25 }),
  item({ name: "Olive Oil", category: "Pantry Staples", location: "pantry", qty: 1, unit: "500ml", price: 12.0, daysAgo: 20, tracking: "staple", level: 0.25, usage: 60 }),
  item({ name: "Flour", category: "Pantry Staples", location: "pantry", qty: 1, unit: "1kg", price: 2.6, daysAgo: 15, tracking: "staple", level: 0.5, usage: 45 }),
  item({ name: "Sugar", category: "Pantry Staples", location: "pantry", qty: 1, unit: "1kg", price: 2.2, daysAgo: 30, tracking: "staple", level: 1, usage: 60 }),
  item({ name: "Lentils", category: "Pantry Staples", location: "pantry", qty: 1, unit: "500g", price: 3.1, daysAgo: 10, tracking: "staple", level: 1, usage: 40 }),
  item({ name: "Beans", category: "Pantry Staples", location: "pantry", qty: 3, unit: "400g", price: 1.9, daysAgo: 12 }),
  item({ name: "Tuna", category: "Pantry Staples", location: "pantry", qty: 0, unit: "425g", price: 2.8, daysAgo: 15 }),
  item({ name: "Frozen Peas", category: "Frozen", location: "freezer", qty: 1, unit: "1kg", price: 4.0, daysAgo: 10 }),
  item({ name: "Ice Cream", category: "Frozen", location: "freezer", qty: 1, unit: "1L", price: 9.0, daysAgo: 9, usage: 21 }),
  item({ name: "Coffee", category: "Beverages", location: "pantry", qty: 1, unit: "500g", price: 16.0, daysAgo: 7, tracking: "staple", level: 1, usage: 30 }),
  item({ name: "Tea", category: "Beverages", location: "pantry", qty: 2, unit: "box", price: 4.5, daysAgo: 14 }),
  item({ name: "Cereal", category: "Pantry Staples", location: "pantry", qty: 0, unit: "box", price: 6.0, daysAgo: 16 }),
  item({ name: "Paper Towels", category: "Household", location: "other", qty: 4, unit: "rolls", price: 8.0, daysAgo: 5 }),
];
const byName = Object.fromEntries(items.map((i) => [i.name.toLowerCase(), i]));

const recipes = [
  {
    id: "20000000-0000-4000-8000-000000000001",
    created_by: UID,
    batch_id: "b1",
    title: "Creamy Tomato Pasta",
    summary: "A quick weeknight pasta with pantry tomatoes and cheese.",
    emoji: "🍝",
    minutes: 25,
    servings: 4,
    ingredients: [
      { name: "Pasta", amount: "500g", item_id: byName.pasta.id, item_name: "Pasta", basic: false, optional: false },
      { name: "Tomatoes", amount: "5", item_id: byName.tomatoes.id, item_name: "Tomatoes", basic: false, optional: false },
      { name: "Cheese", amount: "100g", item_id: byName.cheese.id, item_name: "Cheese", basic: false, optional: false },
      { name: "Olive Oil", amount: "2 tbsp", item_id: byName["olive oil"].id, item_name: "Olive Oil", basic: false, optional: false },
      { name: "Basil", amount: "handful", item_id: null, item_name: null, basic: false, optional: true },
    ],
    steps: ["Boil the pasta until al dente.", "Simmer the tomatoes with olive oil and garlic.", "Stir in the cheese and pasta.", "Finish with basil and pepper."],
    tags: ["vegetarian", "quick"],
    based_on: ["Tomatoes"],
    saved: true,
    saved_by: UID,
    saved_at: now,
    cooked_count: 2,
    last_cooked_at: addDays(today, -7),
    source: "ai",
    created_at: addDays(today, -5) + "T08:00:00.000Z",
  },
  {
    id: "20000000-0000-4000-8000-000000000002",
    created_by: UID,
    batch_id: "b2",
    title: "Chicken Fried Rice",
    summary: "Uses leftover rice, chicken and frozen peas.",
    emoji: "🍚",
    minutes: 20,
    servings: 2,
    ingredients: [
      { name: "Rice", amount: "1 cup", item_id: byName.rice.id, item_name: "Rice", basic: false, optional: false },
      { name: "Chicken Breast", amount: "1", item_id: byName["chicken breast"].id, item_name: "Chicken Breast", basic: false, optional: false },
      { name: "Eggs", amount: "2", item_id: byName.eggs.id, item_name: "Eggs", basic: false, optional: false },
      { name: "Frozen Peas", amount: "1 cup", item_id: byName["frozen peas"].id, item_name: "Frozen Peas", basic: false, optional: false },
      { name: "Onions", amount: "1", item_id: byName.onions.id, item_name: "Onions", basic: false, optional: false },
    ],
    steps: ["Cook the chicken and set aside.", "Scramble the eggs, add rice and peas.", "Return the chicken and season with soy sauce."],
    tags: ["quick"],
    based_on: ["Chicken Breast"],
    saved: true,
    saved_by: UID,
    saved_at: addDays(today, -2) + "T08:00:00.000Z",
    cooked_count: 1,
    last_cooked_at: addDays(today, -2),
    source: "ai",
    created_at: addDays(today, -3) + "T08:00:00.000Z",
  },
  {
    id: "20000000-0000-4000-8000-000000000003",
    created_by: UID,
    batch_id: "b3",
    title: "Cheesy Egg Toast",
    summary: "Breakfast in ten minutes.",
    emoji: "🍳",
    minutes: 10,
    servings: 1,
    ingredients: [
      { name: "Bread", amount: "2 slices", item_id: byName.bread.id, item_name: "Bread", basic: false, optional: false },
      { name: "Eggs", amount: "2", item_id: byName.eggs.id, item_name: "Eggs", basic: false, optional: false },
      { name: "Cheese", amount: "50g", item_id: byName.cheese.id, item_name: "Cheese", basic: false, optional: false },
    ],
    steps: ["Toast the bread.", "Fry the eggs.", "Top the toast with cheese and eggs."],
    tags: ["vegetarian", "quick"],
    based_on: [],
    saved: false,
    saved_by: null,
    saved_at: null,
    cooked_count: 0,
    last_cooked_at: null,
    source: "ai",
    created_at: now,
  },
  {
    id: "20000000-0000-4000-8000-000000000004",
    created_by: UID,
    batch_id: "b4",
    title: "Lentil Soup",
    summary: "Warm and filling from the pantry.",
    emoji: "🥣",
    minutes: 40,
    servings: 4,
    ingredients: [
      { name: "Lentils", amount: "1 cup", item_id: byName.lentils.id, item_name: "Lentils", basic: false, optional: false },
      { name: "Onions", amount: "2", item_id: byName.onions.id, item_name: "Onions", basic: false, optional: false },
      { name: "Tomatoes", amount: "3", item_id: byName.tomatoes.id, item_name: "Tomatoes", basic: false, optional: false },
      { name: "Carrots", amount: "2", item_id: null, item_name: null, basic: false, optional: false },
    ],
    steps: ["Soften the onions and carrots.", "Add lentils, tomatoes and water.", "Simmer until the lentils are tender."],
    tags: ["vegetarian"],
    based_on: ["Onions"],
    saved: false,
    saved_by: null,
    saved_at: null,
    cooked_count: 0,
    last_cooked_at: null,
    source: "ai",
    created_at: now,
  },
];

const plan = [
  ["recipe", recipes[0], "dinner"],
  ["recipe", recipes[1], "lunch"],
  ["custom", null, "dinner", "Sheet-pan veggies", "🥦"],
  ["leftovers", null, "dinner", "Leftovers", "🥡"],
  ["recipe", recipes[3], "dinner"],
  ["eating_out", null, "dinner", "Eating out", "🍴"],
].map(([kind, r, meal, title, emoji], i) => ({
  id: `30000000-0000-4000-8000-${String(i + 1).padStart(12, "0")}`,
  household_id: HH,
  day: addDays(weekStart, i),
  meals: [meal],
  kind,
  recipe_id: r?.id ?? null,
  title: r?.title ?? title,
  emoji: r?.emoji ?? emoji,
  note: i === 2 ? "Use up the spinach" : null,
  position: 0,
  cook_id: i === 1 ? ALEX : null,
  cooked_at: null,
  added_by: UID,
  created_at: now,
  updated_at: now,
}));

const list = [
  { id: "40000000-0000-4000-8000-000000000001", added_by: UID, item_id: byName.milk.id, name: "Milk", quantity: 2, note: null, checked: false, auto_key: null, created_at: "2026-12-16T08:00:00.000Z" },
  { id: "40000000-0000-4000-8000-000000000002", added_by: UID, item_id: byName.eggs.id, name: "Eggs", quantity: 1, note: null, checked: false, auto_key: null, created_at: "2026-12-16T08:01:00.000Z" },
  { id: "40000000-0000-4000-8000-000000000003", added_by: UID, item_id: byName.bread.id, name: "Bread", quantity: 1, note: "Sourdough if they have it", checked: false, auto_key: "bread", created_at: "2026-12-17T08:00:00.000Z" },
  { id: "40000000-0000-4000-8000-000000000004", added_by: ALEX, item_id: byName.bananas.id, name: "Bananas", quantity: 1, note: null, checked: true, auto_key: null, created_at: "2026-12-17T08:02:00.000Z" },
];

const purchases = [];
let pn = 0;
for (let m = 0; m < 12; m++) {
  const base = new Date(todayDate.getFullYear(), todayDate.getMonth() - m, 1);
  const trips = 3;
  for (let t = 0; t < trips; t++) {
    const day = m === 0 ? Math.min(1 + t * 5, todayDate.getDate()) : 2 + t * 9;
    const date = iso(new Date(base.getFullYear(), base.getMonth(), day));
    const store = ["Coles", "Woolworths", "Market"][t];
    const receipt = `receipt-${m}-${t}`;
    const picks = [items[(m + t) % items.length], items[(m + t + 5) % items.length], items[(m + t + 11) % items.length]];
    for (const it of picks) {
      pn++;
      const qty = 1 + ((pn + t) % 2);
      const price = Number(it.last_price ?? 3.5) + ((pn % 3) - 1) * 0.4;
      purchases.push({
        id: `50000000-0000-4000-8000-${String(pn).padStart(12, "0")}`,
        household_id: HH,
        user_id: pn % 4 === 0 ? ALEX : UID,
        item_id: it.id,
        item_name: it.name,
        category: it.category,
        store,
        quantity: qty,
        unit: it.unit,
        unit_price: Math.round(price * 100) / 100,
        total_price: Math.round(price * qty * 100) / 100,
        purchased_on: date,
        receipt_id: receipt,
        created_at: `${date}T10:00:00.000Z`,
      });
    }
  }
}
// one unpriced line for the spending footnote
purchases.push({
  id: "50000000-0000-4000-8000-999999999999",
  household_id: HH,
  user_id: UID,
  item_id: null,
  item_name: "Market veggies",
  category: "Produce",
  store: "Market",
  quantity: 1,
  unit: null,
  unit_price: null,
  total_price: null,
  purchased_on: addDays(today, -2),
  receipt_id: "receipt-market",
  created_at: `${today}T10:00:00.000Z`,
});

/* ---------------------------------------------------------------- routing */
const CORS = {
  "access-control-allow-origin": "*",
  "access-control-allow-headers": "*",
  "access-control-allow-methods": "GET,POST,PATCH,DELETE,OPTIONS",
  "access-control-expose-headers": "Content-Range, X-Total-Count",
  "content-type": "application/json",
};
const json = (route, body, status = 200) =>
  route.fulfill({ status, headers: CORS, body: JSON.stringify(body) });

function filterPurchases(params) {
  let rows = purchases.slice();
  const itemEq = params.get("item_id");
  if (itemEq?.startsWith("eq.")) rows = rows.filter((p) => p.item_id === itemEq.slice(3));
  const since = params.get("purchased_on");
  if (since?.startsWith("gte.")) rows = rows.filter((p) => p.purchased_on >= since.slice(4));
  rows.sort((a, b) => b.purchased_on.localeCompare(a.purchased_on) || a.id.localeCompare(b.id));
  return rows;
}
function filterPlan(params) {
  let rows = plan.slice();
  const day = params.getAll("day");
  for (const d of day) {
    if (d.startsWith("gte.")) rows = rows.filter((p) => p.day >= d.slice(4));
    if (d.startsWith("lte.")) rows = rows.filter((p) => p.day <= d.slice(4));
  }
  return rows.sort((a, b) => a.day.localeCompare(b.day) || a.position - b.position);
}

async function mockRoutes(ctx) {
  const handler = async (route) => {
    const req = route.request();
    const url = new URL(req.url());
    if (req.method() === "OPTIONS") return route.fulfill({ status: 204, headers: CORS });
    const p = url.pathname;
    if (!url.href.startsWith(SUPA) && !url.href.startsWith("http://localhost:54321")) return route.continue();
    if (p.startsWith("/auth/v1")) {
      if (p.endsWith("/user")) return json(route, session.user);
      if (p.endsWith("/token")) return json(route, session);
      if (p.endsWith("/logout")) return json(route, {});
      return json(route, session.user);
    }
    if (p.startsWith("/rest/v1/rpc/")) {
      const fn = p.slice("/rest/v1/rpc/".length);
      if (fn === "my_household" || fn === "ensure_household") return json(route, household);
      return json(route, null);
    }
    if (p.startsWith("/rest/v1/")) {
      if (req.method() !== "GET" && req.method() !== "HEAD") {
        // Writes: echo the body back as the inserted row(s) so Supabase .select() calls work.
        let body = {};
        try {
          body = req.postDataJSON() ?? {};
        } catch {}
        if (Array.isArray(body)) return json(route, body, 201);
        return json(route, { ...(Array.isArray(body) ? {} : body), id: body.id ?? crypto.randomUUID() }, 201);
      }
      const table = p.slice("/rest/v1/".length);
      switch (table) {
        case "items":
          return json(route, items);
        case "shopping_list":
          return json(route, list);
        case "recipes":
          return json(route, recipes);
        case "meal_plan":
          return json(route, filterPlan(url.searchParams));
        case "purchases":
          return json(route, filterPurchases(url.searchParams));
        case "item_aliases":
        case "receipts":
          return json(route, []);
        default:
          return json(route, []);
      }
    }
    return json(route, []);
  };
  await ctx.route(`${SUPA}/**`, handler);
  await ctx.route("http://localhost:54321/**", handler);
  // Don't let realtime websockets reach the real project.
  try {
    await ctx.routeWebSocket(/supabase\.co.*realtime/, (ws) => ws.close());
  } catch {}
}

/* ---------------------------------------------------------------- helpers */
const TAGS = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa", "best-practice"];

async function runAxe(page, label, results) {
  const hasAxe = await page.evaluate(() => !!window.axe);
  if (!hasAxe) await page.addScriptTag({ content: axeSource });
  const maxNodes = Number(process.env.MAX_NODES || 50);
  const res = await page.evaluate(
    async ({ tags, maxNodes }) => {
      const r = await window.axe.run(document, {
        runOnly: { type: "tag", values: tags },
        resultTypes: ["violations"],
      });
      return {
        violations: r.violations.map((v) => ({
          id: v.id,
          impact: v.impact,
          help: v.help,
          tags: v.tags.filter((t) => t.startsWith("wcag") || t === "best-practice"),
          nodes: v.nodes.slice(0, maxNodes).map((n) => {
            let extra = {};
            if (v.id === "label-content-name-mismatch" || v.id === "color-contrast") {
              try {
                const el = n.target.length === 1 ? document.querySelector(n.target[0]) : null;
                if (el) extra = { html: el.outerHTML.slice(0, 300), inner: (el.innerText || "").replace(/\s+/g, " ").slice(0, 120), aria: el.getAttribute("aria-label") };
              } catch {}
            }
            return { target: n.target.join(" "), summary: n.failureSummary, ...extra };
          }),
          count: v.nodes.length,
        })),
      };
    },
    { tags: TAGS, maxNodes },
  );
  if (res.violations.length) {
    results.push({ check: "axe", label, violations: res.violations });
    console.log(`  AXE ${label}: ${res.violations.length} violation types`);
  }
}

async function checkLayout(page, label, results) {
  const data = await page.evaluate(() => {
    const vw = window.innerWidth;
    const doc = document.documentElement;
    const bad = [];
    for (const el of document.querySelectorAll("body *")) {
      const r = el.getBoundingClientRect();
      if (r.width === 0 || r.height === 0) continue;
      const cs = getComputedStyle(el);
      if (cs.visibility === "hidden" || cs.display === "none") continue;
      if (r.right <= vw + 1 && r.left >= -1) continue;
      // Ignore things clipped by an ancestor that scrolls/clips horizontally.
      let clipped = false;
      let p = el.parentElement;
      while (p && p !== document.body) {
        const pcs = getComputedStyle(p);
        if (/(auto|scroll|hidden|clip)/.test(pcs.overflowX)) {
          clipped = true;
          break;
        }
        p = p.parentElement;
      }
      if (clipped) continue;
      bad.push({
        tag: el.tagName.toLowerCase(),
        cls: String(el.className ?? "").slice(0, 90),
        text: (el.textContent ?? "").trim().replace(/\s+/g, " ").slice(0, 50),
        left: Math.round(r.left),
        right: Math.round(r.right),
      });
    }
    return { scrollWidth: doc.scrollWidth, bodyScrollWidth: document.body.scrollWidth, innerWidth: vw, bad: bad.slice(0, 8) };
  });
  if (data.scrollWidth > data.innerWidth + 1 || data.bad.length) {
    results.push({ check: "layout", label, ...data });
    console.log(`  LAYOUT ${label}: scroll ${data.scrollWidth}/${data.innerWidth}, offenders ${data.bad.length}`);
  }
}

async function checkFocusTrap(page, label, results) {
  const escaped = await page.evaluate(async () => {
    const dlg = document.querySelector('[role="dialog"]');
    return {
      hasDialog: !!dlg,
      dialogs: document.querySelectorAll('[role="dialog"]').length,
      modal: dlg?.getAttribute("aria-modal"),
      activeInsideStart: dlg?.contains(document.activeElement) ?? false,
    };
  });
  const out = [];
  const detail = [];
  for (let i = 0; i < 14; i++) {
    await page.keyboard.press("Tab");
    const info = await page.evaluate(() => {
      const dlg = document.querySelector('[role="dialog"]');
      const ae = document.activeElement;
      return {
        inside: dlg ? dlg.contains(ae) : false,
        at: ae ? `${ae.tagName.toLowerCase()}${ae.id ? "#" + ae.id : ""}.${String(ae.className || "").slice(0, 40)} label=${ae.getAttribute?.("aria-label") || ""} text=${(ae.innerText || "").replace(/\s+/g, " ").slice(0, 30)}` : "none",
      };
    });
    if (!info.inside) { out.push(i); detail.push(`${i}:${info.at}`); }
  }
  if (!escaped.hasDialog || escaped.modal !== "true" || !escaped.activeInsideStart || out.length) {
    results.push({ check: "focus-trap", label, ...escaped, escapedAfterTab: out, detail });
    console.log(`  FOCUS ${label}: start=${escaped.activeInsideStart} dialogs=${escaped.dialogs} escaped=${out.length} ${detail.join(" | ")}`);
  }
}

const records = [];
async function audit(page, label, vp, results, shot = true) {
  await page.waitForTimeout(350);
  await page.waitForLoadState("networkidle").catch(() => {});
  // Toasts animate in/out with opacity; wait until any toast is either fully shown or gone
  // so a mid-fade frame isn't mistaken for a steady-state contrast problem.
  await page
    .waitForFunction(
      () =>
        [...document.querySelectorAll("[data-sonner-toast]")].every((t) => {
          const op = parseFloat(getComputedStyle(t).opacity);
          return t.getAttribute("data-removed") !== "true" && op === 1;
        }),
      null,
      { timeout: 1500 },
    )
    .catch(() => {});
  await runAxe(page, `${vp}:${label}`, results);
  await checkLayout(page, `${vp}:${label}`, results);
  if (shot) await page.screenshot({ path: `${OUT}/${vp}-${label.replace(/[^a-z0-9-]/gi, "_")}.png`, fullPage: false }).catch(() => {});
}

/* ---------------------------------------------------------------- run */
const browser = await chromium.launch({ executablePath: CHROME, headless: true });
const viewports = [
  { name: "mobile", width: 390, height: 844 },
  { name: "laptop", width: 1280, height: 800 },
].filter((v) => !process.env.VIEWPORT || process.env.VIEWPORT.split(",").includes(v.name));
const THEME = process.env.THEME === "dark" ? "dark" : "light";
const PALETTE = process.env.PALETTE || "";
const SIGNED_OUT = process.env.AUTH === "none";
const allResults = [];
const consoleProblems = [];

for (const vp of viewports) {
  console.log(`\n=== ${vp.name} ${vp.width}x${vp.height} ${THEME} ===`);
  const ctx = await browser.newContext({
    viewport: { width: vp.width, height: vp.height },
    serviceWorkers: "block",
    deviceScaleFactor: 1,
  });
  await mockRoutes(ctx);
  await ctx.addInitScript(
    ({ session, uid, household, items, list, recipes, plan, today, weekStart, theme, palette, signedOut }) => {
      if (sessionStorage.getItem("audit-seeded")) return;
      sessionStorage.setItem("audit-seeded", "1");
      localStorage.setItem("pantrio:theme", theme);
      if (palette) localStorage.setItem("pantrio:palette", palette);
      if (signedOut) return;
      const authKey = "sb-bqsicglxueqsjkeimeal-auth-token";
      localStorage.setItem(authKey, JSON.stringify(session));
      localStorage.setItem("pantrio:last-user", JSON.stringify({ id: uid, email: "sam@example.com" }));
      localStorage.setItem(`pantrio:household:${uid}`, JSON.stringify(household));
      // Optional warm caches so first paint has content; API mocks return the same rows.
      localStorage.setItem("pantrio:kitchen-view", "tiles");
    },
    { session, uid: UID, household, items, list, recipes, plan, today, weekStart, theme: THEME, palette: PALETTE, signedOut: SIGNED_OUT },
  );
  const page = await ctx.newPage();
  const errors = [];
  page.on("console", (msg) => {
    if (msg.type() === "error") errors.push(`console.error: ${msg.text()}`);
  });
  page.on("pageerror", (err) => errors.push(`pageerror: ${err.message}`));
  page.on("requestfailed", (req) => {
    const url = req.url();
    if (url.startsWith("data:") || url.includes("realtime") || url.includes("_next/static")) return;
    errors.push(`requestfailed: ${req.method()} ${url} ${req.failure()?.errorText ?? ""}`);
  });
  page.on("response", (res) => {
    if (res.status() >= 400 && !res.url().includes("favicon")) errors.push(`http ${res.status()}: ${res.url()}`);
  });

  const results = [];
  const mark = (label) => console.log(`-- ${label}`);

  // 1. Screens
  const screens = SIGNED_OUT
    ? [["login", "/"]]
    : [
        ["today", "/"],
        ["kitchen", "/kitchen"],
        ["shopping", "/shopping"],
        ["spending", "/spending"],
        ["store", "/store"],
        ["recipes", "/recipes"],
        ["scan", "/scan"],
        ["check-in", "/check-in"],
        ["settings", "/settings"],
        ["join", "/join"],
      ];
  for (const [name, path] of screens) {
    mark(name);
    await page.goto(`${BASE}${path}`, { waitUntil: "domcontentloaded" });
    await page.locator("h1").first().waitFor({ timeout: 15000 }).catch(() => {});
    await page.waitForTimeout(600);
    await audit(page, name, vp.name, results);
  }

  if (SIGNED_OUT) {
    allResults.push({ vp: `${vp.name}-signedout`, results });
    if (errors.length) consoleProblems.push({ vp: `${vp.name}-signedout`, errors });
    console.log(`  console/page errors: ${errors.length}`);
    await ctx.close();
    continue;
  }

  // 2. Kitchen: item dialog, list view, quick actions
  mark("kitchen dialogs");
  await page.goto(`${BASE}/kitchen`, { waitUntil: "domcontentloaded" });
  await page.locator('button[aria-label*="Open details"]').first().waitFor({ timeout: 15000 });
  await page.locator('button[aria-label*="Open details"]').first().click();
  await page.locator('[role="dialog"]').waitFor();
  await page.waitForTimeout(500);
  await audit(page, "kitchen-item-dialog", vp.name, results);
  await checkFocusTrap(page, `${vp.name}:kitchen-item-dialog`, results);
  await page.keyboard.press("Escape");
  await page.locator('[role="dialog"]').waitFor({ state: "detached", timeout: 5000 }).catch(() => {});
  // list view
  const listBtn = page.locator('button[aria-label="List"]');
  if (await listBtn.count()) {
    await listBtn.first().click();
    await page.waitForTimeout(300);
    await audit(page, "kitchen-list", vp.name, results);
  }
  // quick actions sheet (long press simulated via keyboard context menu / pointer hold is hard; use row's quick button if any)
  // ItemTile opens quick sheet on pointer hold; trigger via pointerdown + wait 600ms
  const tile = page.locator('button[aria-label*="Open details"]').first();
  if (await tile.count()) {
    const box = await tile.boundingBox();
    if (box) {
      await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
      await page.mouse.down();
      await page.waitForTimeout(650);
      await page.mouse.up();
      const quick = page.locator('[role="dialog"]');
      if (await quick.count()) {
        await page.waitForTimeout(400);
        await audit(page, "kitchen-quick-actions", vp.name, results);
        await checkFocusTrap(page, `${vp.name}:kitchen-quick-actions`, results);
        await page.keyboard.press("Escape");
        await page.locator('[role="dialog"]').waitFor({ state: "detached", timeout: 5000 }).catch(() => {});
      }
    }
  }

  // 3. Recipes: week, saved tab, recipe sheet, ideas tab, keyboard tab nav
  mark("recipes tabs/dialog");
  await page.goto(`${BASE}/recipes`, { waitUntil: "domcontentloaded" });
  await page.locator('[role="tablist"][aria-label="Recipes"]').waitFor({ timeout: 15000 });
  await page.waitForTimeout(500);
  await audit(page, "recipes-week", vp.name, results);
  const savedTab = page.locator('[role="tab"]', { hasText: "Saved" }).first();
  await savedTab.click();
  await page.waitForTimeout(400);
  await audit(page, "recipes-saved", vp.name, results);
  // keyboard: ArrowLeft from Saved -> Ideas, then focus check
  await savedTab.focus();
  await page.keyboard.press("ArrowLeft");
  await page.waitForTimeout(350);
  const ideaSelected = await page.locator('[role="tab"]', { hasText: "Ideas" }).first().getAttribute("aria-selected");
  if (ideaSelected !== "true") {
    results.push({ check: "keyboard-tabs", label: `${vp.name}:recipes`, detail: `ArrowLeft did not select Ideas (${ideaSelected})` });
    console.log(`  KEYBOARD ${vp.name}:recipes: ArrowLeft failed`);
  }
  await audit(page, "recipes-ideas", vp.name, results);
  // open first recipe card in Saved
  await savedTab.click();
  await page.waitForTimeout(400);
  const card = page.locator("#recipes-panel button:has(h3)").first();
  if (await card.count()) {
    await card.click();
    await page.locator('[role="dialog"]').waitFor({ timeout: 5000 }).catch(() => {});
    if (await page.locator('[role="dialog"]').count()) {
      await page.waitForTimeout(500);
      await audit(page, "recipe-sheet", vp.name, results);
      await checkFocusTrap(page, `${vp.name}:recipe-sheet`, results);
      await page.keyboard.press("Escape");
      await page.waitForTimeout(400);
    }
  }

  // 4. Command bar (Ctrl/Cmd+K)
  mark("command bar");
  await page.goto(`${BASE}/`, { waitUntil: "domcontentloaded" });
  await page.locator("h1").first().waitFor({ timeout: 15000 });
  await page.keyboard.press("Control+k");
  await page.waitForTimeout(400);
  if (await page.locator('[role="dialog"][aria-label="Ask or do anything"]').count()) {
    await page.keyboard.type("milk");
    await page.waitForTimeout(500);
    await audit(page, "command-bar", vp.name, results);
    await checkFocusTrap(page, `${vp.name}:command-bar`, results);
    await page.keyboard.press("Escape");
    await page.waitForTimeout(400);
  } else {
    results.push({ check: "command-bar", label: vp.name, detail: "did not open with Control+k" });
  }

  // 5. Capture overlay (+)
  mark("capture overlay");
  const addBtn = page.locator('button[aria-label^="Add:"]:visible').first();
  await addBtn.click();
  await page.waitForTimeout(600);
  if (await page.locator('[role="dialog"][aria-label="Add to Pantrio"]').count()) {
    await audit(page, "capture-overlay", vp.name, results);
    await checkFocusTrap(page, `${vp.name}:capture-overlay`, results);
    // arrow-key tabs
    const typeTab = page.locator('[role="tab"]:visible', { hasText: /Type/i }).first();
    if (await typeTab.count()) {
      await typeTab.click();
      await page.waitForTimeout(350);
      await audit(page, "capture-type", vp.name, results);
    }
    await page.keyboard.press("Escape");
    await page.waitForTimeout(400);
  } else {
    results.push({ check: "capture-overlay", label: vp.name, detail: "did not open" });
  }

  // 6. Settings keyboard radio nav
  mark("settings radios");
  await page.goto(`${BASE}/settings`, { waitUntil: "domcontentloaded" });
  await page.locator('[role="radiogroup"][aria-label="Week starts on"]').waitFor({ timeout: 15000 });
  const checkedBefore = await page.locator('[role="radiogroup"][aria-label="Week starts on"] [role="radio"][aria-checked="true"]').first().textContent();
  await page.locator('[role="radiogroup"][aria-label="Week starts on"] [role="radio"][aria-checked="true"]').first().focus();
  await page.keyboard.press("ArrowRight");
  await page.waitForTimeout(200);
  const checkedAfter = await page.locator('[role="radiogroup"][aria-label="Week starts on"] [role="radio"][aria-checked="true"]').first().textContent();
  if (checkedBefore?.trim() === checkedAfter?.trim()) {
    results.push({ check: "keyboard-radio", label: `${vp.name}:settings`, detail: `ArrowRight kept ${checkedBefore}` });
    console.log(`  KEYBOARD ${vp.name}:settings radio failed`);
  } else console.log(`  settings week start: ${checkedBefore?.trim()} -> ${checkedAfter?.trim()}`);

  allResults.push({ vp: vp.name, results });
  if (errors.length) consoleProblems.push({ vp: vp.name, errors });
  console.log(`  console/page errors: ${errors.length}`);
  await ctx.close();
}

await browser.close();

/* ---------------------------------------------------------------- report */
const flat = allResults.flatMap((r) => r.results.map((x) => ({ vp: r.vp, ...x })));
console.log("\n================ SUMMARY ================");
const axeIssues = flat.filter((x) => x.check === "axe");
const layouts = flat.filter((x) => x.check === "layout");
const focus = flat.filter((x) => x.check === "focus-trap");
const other = flat.filter((x) => !["axe", "layout", "focus-trap"].includes(x.check));
console.log(`axe runs with violations: ${axeIssues.length}`);
for (const x of axeIssues) {
  const v = x.violations;
  console.log(`  ${x.label}`);
  for (const issue of v) console.log(`    [${issue.impact}] ${issue.id} (${issue.count}) ${issue.help} — e.g. ${issue.nodes[0]?.target}`);
}
console.log(`layout/overflow findings: ${layouts.length}`);
for (const x of layouts) console.log(`  ${x.label}: scroll=${x.scrollWidth}/${x.innerWidth} bad=${JSON.stringify(x.bad)}`);
console.log(`focus trap findings: ${focus.length}`);
for (const x of focus) console.log(`  ${x.label}`, JSON.stringify(x));
console.log(`other checks: ${other.length}`);
for (const x of other) console.log(`  ${x.label} ${x.check}`, JSON.stringify(x));
console.log(`console/page errors: ${consoleProblems.length}`);
for (const x of consoleProblems) {
  console.log(`  ${x.vp}:`);
  for (const e of [...new Set(x.errors)].slice(0, 20)) console.log(`    ${e}`);
}

const report = { generatedAt: new Date().toISOString(), viewports, axeIssues: axeIssues, layouts, focus, other, consoleProblems };
writeFileSync(`${OUT}/report.json`, JSON.stringify(report, null, 2));
const failed = axeIssues.length + layouts.length + focus.length + other.length + consoleProblems.length;
console.log(`\nReport saved to ${OUT}/report.json, screenshots in ${OUT}/`);
process.exit(failed ? 1 : 0);
