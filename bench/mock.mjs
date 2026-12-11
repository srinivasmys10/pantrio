// Shared fake household + mocked Supabase for the browser profilers.
export const UID = "11111111-1111-4111-8111-111111111111";
export const HH = "22222222-2222-4222-8222-222222222222";
const BASEW = ["Milk", "Eggs", "Chicken Breast", "Rice", "Pasta", "Tomatoes", "Onions", "Cheese", "Yoghurt", "Butter", "Bread", "Apples", "Bananas", "Flour", "Sugar", "Olive Oil", "Beans", "Tuna", "Frozen Peas", "Ice Cream", "Coffee", "Tea", "Cereal", "Lentils", "Spinach"];
const MOD = ["Organic", "Full Cream", "Free Range", "Lite", "Greek", "Wholemeal", "Smoked", "Fresh", "Frozen", "Family Pack", "Bulk", "Natural"];
const CATS = ["Produce", "Dairy & Eggs", "Meat & Seafood", "Pantry Staples", "Bakery", "Beverages", "Frozen"];
const LOCS = ["fridge", "freezer", "pantry", "other"];
export function makeItems(n) {
  let seed = 7;
  const rnd = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32);
  const pick = (a) => a[Math.floor(rnd() * a.length)];
  return Array.from({ length: n }, (_, i) => ({
    id: `00000000-0000-4000-8000-${String(i + 1).padStart(12, "0")}`, user_id: UID, household_id: HH,
    name: `${pick(MOD)} ${pick(BASEW)} ${i}`, category: pick(CATS), quantity: 1 + Math.floor(rnd() * 4), unit: null,
    location: pick(LOCS), low_threshold: 0, purchase_date: "2026-12-0" + (1 + Math.floor(rnd() * 8)), expiry_date: null, barcode: null,
    image_url: null, receipt_id: null, last_store: "Coles", last_price: 3.5, tracking: null, level: null, confirmed_at: null,
    usage_days: rnd() > 0.5 ? 5 + Math.floor(rnd() * 15) : null, usage_samples: 0, list_dismissed_at: null,
    created_at: "2026-12-01T00:00:00.000Z", updated_at: "2026-12-01T00:00:00.000Z",
  }));
}
export const household = { id: HH, name: "Home", invite_code: "ABCDE12345", my_role: "owner", members: [{ user_id: UID, role: "owner", display_name: "Sam", email: "sam@example.com", joined_at: "2026-01-01T00:00:00Z" }] };
export const session = {
  access_token: "x.eyJleHAiOjk5OTk5OTk5OTl9.x", refresh_token: "r", token_type: "bearer", expires_in: 31536000, expires_at: 4102444800,
  user: { id: UID, email: "sam@example.com", aud: "authenticated", role: "authenticated", app_metadata: {}, user_metadata: {}, created_at: "2026-01-01T00:00:00Z" },
};
export const TILE = `[role="img"][aria-label$="plenty left"],[role="img"][aria-label$="running low"],[role="img"][aria-label$="probably finished"]`;

/** Signs in and (optionally) pre-fills the on-device cache, like a returning visit. */
export async function seed(ctx, { items, warm }) {
  await ctx.addInitScript(({ session, uid, warm, items, household }) => {
    if (sessionStorage.getItem("seeded")) return;
    sessionStorage.setItem("seeded", "1");
    localStorage.setItem("sb-localhost-auth-token", JSON.stringify(session));
    localStorage.setItem("pantrio:last-user", JSON.stringify({ id: uid, email: "sam@example.com" }));
    localStorage.setItem(`pantrio:household:${uid}`, JSON.stringify(household));
    if (warm) localStorage.setItem(`pantrio:items:${uid}`, JSON.stringify(items));
  }, { session, uid: UID, warm, items, household });
}
export async function mockSupabase(ctx, { items, latency = 80 }) {
  await ctx.route("http://localhost:54321/**", async (route) => {
    const u = new URL(route.request().url());
    if (latency) await new Promise((r) => setTimeout(r, latency));
    const json = (b) => route.fulfill({ status: 200, contentType: "application/json", headers: { "access-control-allow-origin": "*" }, body: JSON.stringify(b) });
    if (route.request().method() === "OPTIONS") return route.fulfill({ status: 204, headers: { "access-control-allow-origin": "*", "access-control-allow-headers": "*", "access-control-allow-methods": "*" } });
    if (u.pathname.endsWith("/rest/v1/items")) return json(items);
    if (u.pathname.endsWith("/rpc/my_household")) return json(household);
    if (u.pathname.startsWith("/auth/v1")) return json(session.user);
    return json([]);
  });
}
