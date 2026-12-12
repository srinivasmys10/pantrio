# 🧺 Pantrio: grocery inventory

Know what groceries you have at home, even from the store aisle.
You can scan a receipt, add items by hand, and check "Do I have eggs?" in a second, on your laptop or phone.

**Stack:** Next.js 15 (React 19, TypeScript) · Tailwind CSS v4 · Framer Motion · Lucide icons · TanStack Query · Supabase (Postgres, Auth, Storage, Realtime) · Gemini 2.5 Flash (receipt reading) · installable PWA

---

## Upgrading from an earlier download (do this first)

> **New (13 Dec 2026): engineer's cards.** Run **`supabase/migrations/10_engineer_cards.sql`** (or `supabase/schema.sql` again). Without it the card still shows, but isn't kept.

> **New (7 Dec 2026): household fixes, receipt photo clean-up, daily AI limits, this week's menu, dictated and photographed recipes, and security fixes.**
> Run **`supabase/schema.sql`** again (safe to re-run), or the files in **`supabase/migrations/`** in order (see the README there).
> Add `SUPABASE_SERVICE_ROLE_KEY` to `.env.local` and your hosting settings (see `.env.example`).

> **New in this version: the redesign.** Today home, visual kitchen and gestures. Run `npm install` (new barcode scanner package) and **run `supabase/schema.sql` again** (adds product photos).

> **The app was renamed from PantryPal to Pantrio.** The zip now unzips to a `pantrio/` folder. Copy your `.env.local` across from the old folder.
> Anything saved on your devices under the old name (unsynced changes, offline receipt photos, settings) is moved over automatically the first time Pantrio opens. Your Supabase data is not affected.

1. **Replace your old folder** with this zip (keep your `.env.local`). Then run `npm install`.
2. In Supabase **SQL Editor**, run the whole **`supabase/schema.sql`** (safe to re-run). It adds households, the shared shopping list, spending fields and usage learning. It also learns from the purchase history you already have.
3. Then run **`supabase/one-time-fixes.sql`** once. It fixes receipt dates read as month-first (e.g. 5 Dec saved as 12 May) and removes estimated use-by dates.
4. **Clear the old cached app.** In Chrome, open DevTools → Application → Storage → **Clear site data**, then reload. Or press Cmd/Ctrl + Shift + R.
   An earlier production build (`npm start`) installs an offline copy that could keep showing the old app on localhost. This version stops that from happening again.

## Quick start: test locally

1. Unzip, then `cd pantrio`
2. Create a free Supabase project and run **all of** `supabase/schema.sql` in its SQL Editor (safe to re-run).
3. Supabase → Authentication → Providers → Email → turn off **Confirm email** (easiest for local testing).
4. `cp .env.example .env.local` and fill in `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`, `GEMINI_API_KEY` (and `NEXT_PUBLIC_CURRENCY` if not AUD).
5. `npm install` then `npm run dev` → open http://localhost:3000 and create an account.
6. To test offline mode: `npm run build && npm start` (the service worker only runs in production builds).
7. To test household sharing: open a second browser (or a private window), create a second account, and join with the invite code from **Household**.

**Daily AI limits.** Each person gets 30 receipt scans, 15 recipe requests, 20 recipes added by voice or photo, 30 engineer's cards and 100 smart commands a day (reset at midnight Sydney time); a call only counts if the AI actually ran. Change them with the `AI_DAILY_*` settings in `.env.example`, and set `AI_DAILY_LIMIT_ALL_USERS` to cap everyone together. Receipts scanned over the limit are kept and scanned automatically after the reset.

## Measuring speed (`npm run bench`)

`bench/` holds the profiling tools used to tune the app, so the next change can be measured instead of guessed:

- `npm run bench`: times the hot code (kitchen search, +/- taps, replaying offline changes, "Do I have…?") for 300, 1,000 and 3,000 items.
- `node bench/browser-profile.mjs`, `cpu-profile.mjs`, `trace.mjs`: open a production build (`npm run build && npm start`, with `NEXT_PUBLIC_SUPABASE_URL=http://localhost:54321`) in a throttled phone-sized Chromium against a fake Supabase, and report time to first tile, freezes, and where the main thread goes. `BASE_URL`, `CPU` (throttle, default 4) and `SIZES` can be set.


## Before you go live (security checklist)

The full test checklist (every feature, plus security checks) is in **`TESTING.md`**.


- **Turn email confirmation back on** (Supabase → Authentication → Providers → Email → Confirm email). The quick start turns it off for local testing only.
- **Optional: `SUPABASE_JWT_SECRET`** (Supabase -> Project settings -> JWT, the legacy JWT secret). With it, the API routes check sign-in tokens themselves instead of asking Supabase Auth on every AI request. Server-side only, like the service role key.
- **Keep `SUPABASE_SERVICE_ROLE_KEY` server-side.** Never prefix it with `NEXT_PUBLIC_`. It's only used by `lib/ai-limits.ts` and `app/api/storage-cleanup`.
- **Set `CRON_SECRET`** on Vercel so the daily photo clean-up can run.
- **`AI_DAILY_LIMIT_ALL_USERS`** caps your Gemini bill across everyone (anyone can sign up). It now defaults to 2,000 calls a day; set a number to change it, or `off` to remove it. See `SECURITY.md` for the full review.
- In Supabase → Authentication, consider **leaked-password protection** and a **minimum password length** of 8+.
- Every table has Row Level Security: people only ever see their own household's data. Household changes go through checked database functions, and the AI routes only accept signed-in users.

Requires Node.js 18.18 or newer (20+ recommended).

## What's included (MVP + receipt scanning + offline mode + receipt queue + price history + household sharing)

| Feature | Where |
|---|---|
| Email/password sign-in, data private to your household (Row Level Security) | `components/login-screen.tsx`, `supabase/schema.sql` |
| **Household sharing:** invite by code or link, one shared inventory, shopping list and price history, live sync between everyone. Managed in **Settings → Household** | `components/household-settings.tsx`, `app/join/page.tsx`, `lib/household.ts` |
| Inventory grouped by Fridge / Freezer / Pantry / Other | `app/page.tsx` |
| **"Do I have…?" search** with a clear Yes / No / Ran out answer | `app/page.tsx` → `Answer` |
| Filter chips, stats tiles, **+/− buttons that update instantly** (optimistic) | `components/item-card.tsx`, `lib/inventory.ts` |
| Add / edit / delete in a bottom sheet (phone) or dialog (laptop) | `components/item-dialog.tsx` |
| **Receipt scan:** camera or upload → compress on device → AI → **review screen** → add | `app/scan/page.tsx`, `app/api/scan/route.ts` |
| Auto top-up: items you already have are merged, not duplicated | `useAddItems` in `lib/inventory.ts` |
| Learns your store's abbreviations ("BNLS CHKN" → your name for it) | `item_aliases` table |
| **Rename any line on the review screen** (tap the name, ✎): suggestions from your kitchen, a rename to something you have tops it up, **Back to** undoes it, and you choose whether to remember it. Text printed on several lines of one receipt (a generic "FRUIT & VEG") isn't remembered unless you tick it | `app/scan/page.tsx`, `lib/scan.ts` |
| Use-by dates only when you enter them (never guessed from receipts) | `components/item-dialog.tsx` |
| Receipt dates read safely: 05/12 is 5 Dec in Australia, and implausible dates are rejected | `lib/receipt-date.ts` |
| **Settings:** your household (members, invites, joining and leaving), Light, Dark or Auto mode and five colour themes (Spruce, Ocean, Sage, Plum, Graphite) that work in both modes, the week start and how to pick weeks on the menu (arrows or a calendar), all saved per device with no flash on load; account and sign out. Add new settings with `SettingsSection` / `SettingRow` | `app/settings/page.tsx`, `components/settings.tsx`, `components/household-settings.tsx`, `components/week-calendar.tsx`, `lib/theme.ts`, `app/palettes.css`, `lib/palettes.ts` |
| Live sync between devices | Supabase Realtime in `components/providers.tsx` |
| **Offline mode:** opens with no signal; add, edit, +/− and delete all work offline | `public/sw.js`, `lib/offline.ts` |
| Changes queue on the device and sync in order when you're back online | `lib/offline.ts` (outbox) |
| Offline +/− from two devices add up instead of overwriting each other | `apply_quantity_delta` in `schema.sql` |
| Sync status pill (Offline · N to sync / Syncing… ), hidden when all is synced | `components/sync-status.tsx` |
| **Store & price (optional)** on every item, filled in automatically from receipts | `components/item-dialog.tsx`, `app/scan/page.tsx` |
| **Purchase history** per item: last paid, lowest (and where), average, % change, price trend | `components/price-history.tsx`, `lib/purchases.ts` |
| **No deleting needed:** fresh items are replaced when you rebuy, staples track Full / Half / Low, usage is learned from your history, and "probably finished" items go on the list | `lib/stock.ts`, `components/auto-shopping-list.tsx` |
| **Recipe ideas:** AI recipes built around fresh food you bought recently and staples you still have; shows what's at home vs. to buy; adds missing ingredients to the list; saved forever or auto-deleted after 8 weeks | `app/recipes/page.tsx`, `app/api/recipes/route.ts`, `lib/recipes*.ts` |
| **Engineer's card:** any recipe as one [Cooking for Engineers](https://www.cookingforengineers.com/)-style table. Ingredients run down the left and each box to their right is what you do to the rows it spans (whisk, stir-fry 2 min, bake 190°C 12 min), so you can follow the whole recipe at a glance. Things you still need to buy are highlighted. Made by the AI when you tap **Make engineer's card**, saved with the recipe for the household (also offline), and flagged with **Update card** if the recipe is edited later | `components/engineer-card.tsx`, `lib/engineer-card.ts`, `app/api/recipes/card/route.ts` |
| **I cooked this:** confirm what's left of each ingredient (estimated from the recipe amounts), update the kitchen in one tap, with Undo | `components/cook-panel.tsx`, `lib/cooking.ts` |
| **Quick check:** swipe through the few items Pantrio isn't sure about | `app/check-in/page.tsx` |
| **Recipes from a photo:** photograph a cookbook page, handwritten card or magazine cutting (or pick a screenshot) and the AI copies it into a recipe. Up to 4 pages per recipe; you check it before it's saved. Photos aren't stored | `components/photo-recipe.tsx`, `app/api/recipes/photo/route.ts`, `lib/recipe-parse.ts` |
| **Dictate your own recipes:** say a recipe out loud (or type it in your own words) and the AI writes it up with ingredients, amounts and steps. You check and fix it before it's saved, and it's never auto-deleted. **Edit** any recipe (name, icon, time, servings, tags, ingredients, steps); changes are shared with the household and renamed dishes update on the weekly menu. Keeps listening through pauses; what you said is kept on the device until you save | `components/dictate-recipe.tsx`, `app/api/recipes/dictate/route.ts`, `lib/speech.ts` |
| **This week's menu:** plan what you're cooking each day (a saved recipe, an idea or anything you type), shared live with the household and available offline. Breakfast, lunch or dinner, or one dish for lunch and dinner when you don't choose. **Shop for the week** adds what's missing to the list ("For Thu dinner"), **I cooked this** from the menu updates the kitchen, **Copy last week**, plus leftovers and eating out. **Smart extras:** use-it-up hints for food that goes off this week, a defrost reminder the night before, who's cooking, **Fill empty days** with AI ideas, "plan pasta Thursday dinner" in the command bar, and sharing the week as text. Today shows what's on the menu | `components/meal-plan.tsx`, `lib/meal-plan.ts`, `meal_plan` table |
| **Shared shopping list:** add anything, tick off in the store, "running low" suggestions, cleared automatically by receipt scans | `app/shopping/page.tsx`, `lib/shopping.ts` |
| **Spending & prices dashboard:** totals, trips, monthly chart, by store / category / person, price history for every item | `app/spending/page.tsx`, `lib/spending.ts` |
| **Offline receipt queue:** snap receipts with no signal; they're scanned automatically when you're back online, then wait for your review | `lib/receipt-queue.ts`, `components/receipt-queue-list.tsx` |
| Installable app icon (Add to Home Screen) | `app/manifest.ts`, `public/` |
| Light and dark mode (follows your device) | `app/globals.css` |

---

## Setup (about 10 minutes, all free tiers)

### 1. Supabase (database, login, photo storage)
1. Create a free project at [supabase.com](https://supabase.com).
2. Go to **SQL Editor → New query**, paste all of [`supabase/schema.sql`](supabase/schema.sql), and click **Run**. The file is safe to re-run, so if you set it up before offline mode was added, run it again.
3. Go to **Authentication → URL Configuration** and set **Site URL** to `http://localhost:3000` for now. Change it to your Vercel URL after you deploy.
4. *(Optional, personal use)* Go to **Authentication → Providers → Email** and turn off **Confirm email** so you can sign in straight away.
5. Go to **Project Settings → API** and copy the **Project URL** and the **anon / publishable key**.

### 2. Gemini API key (receipt reading)
Create a key at [Google AI Studio](https://aistudio.google.com/apikey). The free tier is plenty for personal use. Check the current limits there.

### 3. Run locally
```bash
cp .env.example .env.local     # then paste your keys
npm install
npm run dev                    # http://localhost:3000
```

### 4. Use it on your phone: deploy to Vercel (free)
1. Push this folder to a GitHub repo.
2. On [vercel.com](https://vercel.com) choose **Add New → Project**, import the repo, and add the same 3 environment variables.
3. Deploy, then set Supabase's **Site URL** to the Vercel URL.
4. On your phone, open the URL:
   - **iPhone (Safari):** Share → **Add to Home Screen**
   - **Android (Chrome):** ⋮ → **Install app**

> Camera capture works on HTTPS (Vercel) and on `localhost`. To test on your phone over Wi-Fi before deploying, run `npx next dev --experimental-https -H 0.0.0.0`.

---

## Offline mode

**What works offline:** opening the app, browsing and searching your inventory, the shopping list, adding items by hand, editing, +/− and deleting.
**What needs internet:** signing in for the first time, and the AI step of receipt scanning. You can still *take* receipt photos offline: they're saved on the device and scanned as soon as you're back online.

**How it works**
1. **App shell:** a service worker (`public/sw.js`) caches the pages, scripts, styles and icons. Pages are network-first with a 3-second timeout, so weak signal in a store doesn't leave you staring at a blank screen.
2. **Data:** the last inventory the server confirmed is stored on the device. Every change goes into an **outbox**, is shown on screen immediately, and is sent to Supabase in order when there's a connection. If you close the app, the outbox is still there next time.
3. **No lost updates:** quantity changes are sent as differences (+1, −2). If your phone (offline) uses 2 eggs and your laptop adds 12, you end up with the right number. Each change has a unique id, so a retry after a dropped connection is never applied twice.
3a. **Changes the server refuses are kept, not thrown away:** a connection problem just waits and retries. But if the server *rejects* a change (a rule it won't allow, or an item that no longer exists), that change is moved to **Settings → "couldn't be saved"** with a Retry and a Discard button. If a new item is refused, the edits and purchases queued for that same item move with it, and you get one notice instead of one per change. Retrying uses the same ids, so it can never be applied twice.
4. **Login:** if your login token expires while you're offline, you keep working from local data and the token refreshes automatically once you're back online.
5. **Sign-out safety:** if there are unsynced changes or saved receipts, you're warned before signing out. Sign-out only affects the current device.
6. **Receipt queue:**
   - A photo taken offline, or one whose scan fails because the signal drops or the AI is busy, is compressed and saved in IndexedDB. Up to 20 can be waiting.
   - When there's a connection (app start, back online, or returning to the app), photos are scanned one at a time, oldest first. Only one open tab does the scanning.
   - Each result becomes **Ready to review**: a toast with a Review button, a banner on the Inventory screen, and a list on the Scan screen. Nothing is added to your inventory until you confirm it.
   - Retries: connection problems wait for the connection and don't count as failures. A busy AI is retried with backoff, up to 6 times. An unreadable photo is tried twice, then marked *Couldn't read*, so you can retry or delete it.
   - The purchase date comes from the receipt, or from the day you took the photo if the receipt has no date. Use-by dates are calculated from that date.
   - **Limitation:** web apps can't run in the background on iPhone, so queued photos are scanned the next time you open Pantrio with signal. On Android/Chrome it's the same, the app just needs to be open.

**Test it**
The service worker only runs in production builds, so it never caches files while you're developing.
```bash
npm run build && npm start      # http://localhost:3000
```
1. Open the app once and sign in.
2. Chrome DevTools → **Application → Service workers**: check that `sw.js` is *activated*.
3. **Network** tab → set throttling to **Offline** and reload. The app still opens.
4. Tap + on a few items and add one. The pill shows *Offline · 3 to sync*.
5. Set the network back to **No throttling**. The pill shows *Syncing…* and then disappears. Check the `items` table in Supabase.
6. **Receipt queue:** go Offline again, open **Scan** and upload a receipt photo. You'll see *Receipt saved* and a "Waiting for signal" entry under **Saved receipts**. Go back online. Within a few seconds the entry changes to *Scanning…* and then *Ready to review*, and a toast appears. Tap **Review**, check the items and add them.

On a phone: open the deployed app once, add it to your home screen, turn on flight mode and open it.

## The redesign

**Look:** spruce teal and mango on cool grey-green neutrals. Headings are Bricolage Grotesque and text is Nunito Sans. The whole palette lives in `app/globals.css`, which remaps Tailwind's `emerald`, `amber`, `orange`, `sky` and `zinc` colours, so changing colours again means editing one file.

**Navigation:**
- **Phone:** **Today · Kitchen · + · List · Recipes** along the bottom. Search (⌘K), Spending and Household are in the header. Sign out is on the Household screen.
- **Laptop:** a sidebar with every screen and the ⌘K command bar.

### 1. Today (`app/page.tsx`)
- **Cards:** one short stack instead of banners and stat tiles, showing at most 3 cards you can answer in place:
  - **Quick check:** *Still have Lite Milk?* with Finished / Still have it, or Full / Half / Low for staples.
  - **Receipts ready:** saved receipts that have been read and are waiting for review.
  - **Tonight:** the recent recipe idea that needs the least shopping, with **Add N** to your list. Without ideas yet, it links to Recipes.
  - **Use soon:** things close to their use-by date.
- **Card layout:** swipe sideways on a phone; on a laptop the cards sit side by side. When nothing needs you, it says so.
- **I'm at the shop** opens **store mode** (`/store`), a full-screen view with no navigation:
  - a big "Do I have…?" search with instant answers
  - the list grouped by aisle, with big tick boxes
  - the screen stays on (where the browser supports it)
  - "Forgot something?" to add items, and **Done shopping** to scan the receipt or restock without one.
- **Your kitchen** cards link to each shelf.

### 2. Visual kitchen (`app/kitchen/page.tsx`)
- **Freshness rings:** every item has a picture with a ring that empties as it's used up. Full teal means plenty, a short mango ring means running low, and dashed grey means probably finished. The ring uses the same predictions as before: staple levels, or time since purchase compared with your usual usage. See `freshness()` in `lib/stock.ts`.
- **Pictures:** a product photo when the item was added by barcode, otherwise a food icon picked from the name (`lib/food.ts`). Names wrap onto two lines instead of being cut off.
- **Shelf tabs:** All · Fridge · Freezer · Pantry, plus *Running low* and *Expiring* filters, and a **Tiles / List** toggle that's remembered.
- **Search:** "Do I have…?" still answers right in the Kitchen screen.

### 3. Gestures and capture
- **Swipe in the Kitchen list:**
  - **Right** = used one. Weighed items are halved, and staples drop a level.
  - **Left** = add to list.
  - **Press and hold** (or right-click) on a tile or row = quick actions.
  - Keyboard: ← / → on a focused row.
- **Undo everywhere:** every quick action shows **Undo** and gives a short vibration on Android (`lib/quick-actions.ts`).
- **+ opens the camera,** with modes (`components/capture.tsx`):
  - **Receipt:** take or upload a photo, which goes to the usual review screen.
  - **Barcode:** live camera scanning with `@zxing/browser`, or type the number. Unknown products are looked up in **Open Food Facts** (free, no key) for name, size, category and photo. A product you already have offers **Bought another** or **It's finished**.
  - **Voice:** uses the browser's speech recognition (Chrome, Edge, Safari). Say *"used the last of the milk and add avocados to the list"*.
  - **Type:** the same as Voice, typed.
  - Voice and Type show **"Pantrio will…"** first and only act when you tap **Do it**. Common phrasings are understood on the device (`lib/commands.ts`). Anything else goes to Gemini through `/api/command`, which can only choose from your real items.
- **Command bar:** ⌘K / Ctrl+K anywhere, or the search bar on Today (`components/command-bar.tsx`). Ask *do I have rice?*, give an instruction, open an item, or jump to any screen.

### Testing the camera and voice on your phone
Camera, barcode and voice need **HTTPS** (or `localhost`):
```bash
npx next dev --experimental-https -H 0.0.0.0
```
Then open `https://<your-laptop-IP>:3000` on the phone, on the same Wi-Fi, and accept the certificate warning. Vibration only works on Android; iPhones ignore it.

## Keeping the kitchen accurate (without deleting)

Pantrio works out most of what you've used up and only asks when it isn't sure.

**1. Each item has a "when you buy it again" setting** (in the item sheet; picked automatically from the category and size):

| Setting | Examples | Buying again… | What you see |
|---|---|---|---|
| 🥛 **Fresh** | milk, bread, fruit, meat | **replaces** the old one (it's been used up) | count |
| 🍚 **Staple** | rice, oil, flour, pasta (≥ 500 g / any kg or L) | refills to **Full** | **Full · Half · Low · Out** meter |
| 📦 **Packs** | cans, toilet paper, snacks | **adds up** | count |

**2. It learns how fast you use things:**
- After 3 purchases on different days, the database works out the typical gap between purchases (median of the last 9) and saves it as `usage_days`.
- **Fresh and packs:** about 10% after that gap, the item becomes **Probably finished** (shown faded with a badge).
- **Staples:** the level drops over time, e.g. *Full 5 weeks ago · a pack usually lasts ~8 weeks* shows as *~Half*.
- With less history, nothing is predicted. The item sheet shows what Pantrio has learned so far.

**3. Probably finished, or marked out, goes on the shopping list automatically:**
- These entries are tagged **Auto** on the list.
- When someone confirms the item is back (receipt scan, "Still have it", or + from 0), the entry is taken off again.
- If you remove an Auto entry yourself, Pantrio won't add that item again until you next buy it. It stays under *Running low at home*.

**4. Quick check (swipe):**
- When something might be finished, a banner on the Inventory screen offers a quick check.
- Swipe **left = finished**, **right = still have**, or use the buttons. On a laptop: ← / → / ↓ skip / Backspace undo.
- For staples you tap the level.
- It also asks about things nobody has touched in a long time (3 weeks for fresh items, 2 months for others).
- Maximum 12 cards. "Later" hides the banner for about a day.

**5. "Do I have…?"** gives an honest *Probably not: bought 6 days ago, usually lasts ~5 days*, with one-tap **Still have it** / **Add to list**.

## Recipe ideas

The **Recipes** tab (a chef's hat; on phones it's in the bottom bar, and scanning has moved into the **+** button):
- **What it's based on:**
  - Fresh food bought in the last 10 days. If there isn't any, whatever fresh food is still at home.
  - Staples with something left (Full / Half / Low).
  - Other things in your kitchen.
  - Finished or "probably finished" items are never used. The screen shows exactly which items the ideas are built from.
- **Dynamic:** when new fresh food arrives (a receipt scan, or an item added by hand), opening Recipes gets new ideas automatically. This happens at most twice a day per device, to save AI quota. **New ideas** gets more at any time. Options: *30 min or less*, *Vegetarian*, *Nothing to buy*.
- **Ingredients are checked against your real kitchen, live:**
  - ✓ **At home**, and where it is.
  - **!** **To buy**, highlighted. This includes things that were at home when the idea was suggested but are finished now.
  - **Basics** (water, salt, pepper, oil) are assumed, with an optional **+**.
  - The server matches every ingredient to your actual items. The AI can't claim you have something you don't.
- **Shopping list:** **Add N missing items to shopping list**, or **+ List** per ingredient. Entries show *For Thai chicken curry*, and nothing is added twice.
- **Stored in the database** (`recipes` table, shared with your household, live-synced, also viewable offline).
  - **Save** (bookmark) keeps a recipe forever.
  - Unsaved ideas are **deleted 8 weeks after they were suggested**. A nightly `pg_cron` job does this (set up by `schema.sql` when pg_cron is available), and the app also cleans up whenever new ideas are requested. Expired ideas are never shown.
- **I cooked this** (on every recipe):
  - Pantrio estimates what's left of each kitchen ingredient by comparing the recipe amount with what you had. For example, *300 g* of *0.72 kg* zucchini leaves 0.42 kg, and *3 eggs* from a 12-pack leaves some. *1 cup* from 2 L of milk counts as some left.
  - Each row is **Used up · Some left · Didn't use**, with a stepper for how much is left, or Full / Half / Low for staples. Optional garnishes default to *Didn't use*.
  - **Update kitchen** applies everything at once:
    - Used-up items go on the shopping list automatically.
    - "Some left" also counts as a check, so they won't be asked about in the quick check soon.
    - The recipe gets **Cooked N×**, and is saved if you leave "Save this recipe" ticked.
  - **Undo** puts everything back. It works offline (synced later) and uses the same idempotent sync as the rest of the app.
- An Inventory banner, *What can I cook?*, appears when you've bought fresh food. ✕ hides it until the next fresh food arrives.
- **Engineer's card** (on every recipe, between the ingredients and the method):
  - Tap **Make engineer's card** and the AI rewrites the recipe as a [Cooking for Engineers](https://www.cookingforengineers.com/) table: ingredients down the left, then a box for each action spanning exactly the ingredients (or earlier results) it combines. Read it left to right; the last column is the finished dish.
  - Things to do first ("preheat oven to 190°C") are a row across the top, and short tips go underneath. Ingredients you still need are tinted like *To buy*.
  - The server checks the AI's answer before saving it: every ingredient used once, every box only uses earlier boxes, and at least half the ingredients must be placed. Anything left out is listed under the card.
  - It's stored on the recipe (`recipes.engineer_card`), so the household sees it live and it works offline. Editing the ingredients or steps marks it out of date, with **Update card**.
  - **Copy as text** puts it on the clipboard as numbered lines ("5. stir-fry 2 min: step 3 + step 4"), which survive being pasted into a message. **Print** prints just the card on a white page (even in dark mode), ready to stick on the fridge.
  - Uses its own daily allowance (30 a day, `AI_DAILY_CARDS`).
  - **Tuning the instructions** (`lib/engineer-card-ai.ts`): run `npm run eval:cards`. It sends recipes to the AI exactly as the app does (not counted in anyone's allowance), scores each card (ingredients placed, one finished dish, width, long labels) and draws them all in `bench/out/engineer-cards-v<version>.md`. It uses the six tricky recipes in `bench/card-recipes.ts`, or your own:
    1. In Supabase → SQL Editor run `select json_agg(json_build_object('title', title, 'servings', servings, 'ingredients', ingredients, 'steps', steps)) from recipes where jsonb_array_length(steps) > 0;`
    2. Copy the result into `bench/out/my-recipes.json`, then run `CARD_RECIPES=bench/out/my-recipes.json npm run eval:cards` (`CARD_ONLY=curry` for one recipe).
    3. Change the prompt, bump `CARD_PROMPT_VERSION`, run again and compare the two reports.

## Shopping list

- **Add anything:** type in the box (it suggests items from your kitchen). You can also tap **Add to list** on an item, or from the "Do I have…?" answer when you've run out or don't have it.
- **In the store:** tap an item to tick it off. Ticked items move to **In your trolley**.
- **Removing:**
  - Tap the 🗑 on any row, or **swipe left** on a phone.
  - **Clear list** removes everything.
  - Every removal has **Undo**.
- **Done shopping:**
  - **Scan receipt** (recommended) restocks your kitchen, records prices, and removes what you bought from the list. "Milk" on the list matches "Full Cream Milk" on the receipt.
  - **Restock without receipt** adds the ticked items to your kitchen without prices.
  - **Clear** just empties the trolley.
- **Running low at home:** items that are out, or at or below their "remind me" level, are suggested with **Add** / **Add all**. Set the level on any item: *Remind me when I have this many or fewer*.
- **Shared and offline:** everyone in the household sees the same list live, and ticking items off works with no signal.

## Spending & prices

The **Spending** tab uses your purchase history (scanned receipts and prices entered by hand):
- **Period:** this month, last month, 3 months or 12 months, compared with the period before.
- **Totals:** total spent, number of shopping trips, average trip, top store.
- **Monthly chart:** the last 12 months, with the selected period highlighted. Hover or tap a bar for its total.
- **Breakdowns:** by store and by category, plus by person if your household is shared.
- **Price history:** every item with a price, biggest recent price changes first, searchable. Tap an item to open its full history.
- **Shopping trips:** each receipt with its total. Tap one to see the lines.
- Purchases without a price are left out of the totals, and the dashboard tells you how many.

## Dates & use-by

- Receipts don't print use-by dates, so **Pantrio no longer guesses them**. Set **Use by** on an item yourself if you want "Expiring soon" reminders.
- **Purchase date:**
  - The AI copies the date exactly as printed, and the app reads it the local way (05/12/2026 = 5 Dec in Australia).
  - If the reading is in the future or implausibly old, it's thrown away and the day you took the photo is used instead.
  - To override the reading order, set `RECEIPT_DATE_ORDER=DMY` or `MDY` in `.env.local`.

## Store & price history

- **Optional fields:** when adding an item you can enter **Bought at** (with suggestions from stores you've used) and **Price each**. Both can be left blank.
- **From receipts:** the AI reads the store name (cleaned up, e.g. "WOOLWORTHS METRO 1234" → "Woolworths") and each line's price. You can edit both on the review screen. The *Add* button shows the total of the selected items.
- **What gets saved:**
  - Each item keeps `last_store` and `last_price`, so the card, the "Do I have…?" answer and the shopping list can show "Last paid $3.10 at Coles".
  - Every receipt line and every manual add goes into the `purchases` table with the date, store, quantity, price each (per pack, or per kg for weighed items) and line total.
  - An older receipt scanned late is added to history but doesn't overwrite "last bought".
- **Seeing it:** open any item and choose the **Price history** tab, or browse every item on the **Spending** tab. The item's history shows Last paid (with ↑/↓ % vs. the previous purchase), Lowest and where, Average, a small price trend line, and the list of purchases.
- **Search by store:** typing "aldi" in search finds items you last bought there.
- **Offline:** history entries are queued like any other change and appear in the list right away. History you've opened before is cached for offline viewing.
- **Deleting an item** keeps its purchase rows in the database (`item_id` is cleared), so your spending data isn't lost.

## Household sharing

Everyone in a household shares **one inventory, shopping list, purchase history and receipt-name corrections**, synced live. Each person still has their own login.

**How it works**
- **Your own kitchen to start:** every new account gets a household automatically ("Srini's kitchen"), so nothing changes if you never share.
- **Invite:** on **Household**, tap **Share invite** to send a link (`/join?code=…`), or read out the 10-character code (no look-alike characters such as 0/O or 1/I/L).
  - The person opens the link, signs up or signs in, and sees who invited them before anything changes.
  - The invite survives sign-up and email confirmation as long as it's on the same device.
- **Joining when you already have items:** if you were alone in your kitchen you can choose:
  - **Bring my items:** items with the same name and storage spot are combined, and your purchase history and receipts come with them.
  - **Start fresh:** your old items are deleted.
  - If others were in your old household, you just leave it and the items stay with them.
- **Roles:**
  - The **owner** can rename the household, remove members and **reset the invite code** (old links stop working).
  - If the owner leaves, the longest-standing member becomes owner.
  - A household can have up to 10 members.
- **Leaving:** you get a new, empty kitchen and the items stay with the others.
- **Who did what:** purchase history shows who bought each item ("Coles · Priya"). Items, purchases and receipts record who added them.
- **Offline:** inventory changes work offline as before and sync for everyone. Joining, leaving and inviting need internet.
- **Security:**
  - Every table is protected by Row Level Security based on your household. Household changes only go through checked database functions.
  - Receipt photos stay private to the person who scanned them.

**Upgrading an existing database:** run the whole `supabase/schema.sql` again. Your existing items, receipts, history and aliases move into your own household automatically, and nothing is lost.

## Automated tests

```bash
npm install        # once: also installs the test tools
npm test           # everything: about 1,400 checks, around 40 seconds, no accounts or internet needed
npm run test:unit  # just the app code (about 5 seconds)
npm run test:sql   # just the database
npm run test:watch # re-runs as you edit
```

- **The database tests run your real `supabase/schema.sql`** (and every file in `supabase/migrations/`) in an in-memory Postgres, with stand-ins for Supabase's sign-in and storage (`tests/sql/shim.sql`). They check that one household can never see or change another's data, that joining, leaving and removing people behaves, that the daily AI allowance can't be dodged, and that the schema and every migration are safe to run again.
- **The app tests** cover the logic that's easy to break and hard to notice: sync and the offline outbox, the service worker, the receipt queue and its IndexedDB upgrade, stock estimates, receipt dates, spending periods, recipe matching, the voice and typed commands, the weekly menu, and every API route (with the AI provider and the database faked).
- **Found a bug you can't fix right now?** Write it as `it.fails("what should happen", ...)`. It passes while the bug exists and starts failing the day someone fixes it, which is the cue to change `it.fails` to `it`. There are none outstanding at the moment.
- Add a test with every fix. If you change `supabase/schema.sql`, `tests/sql/` tells you straight away whether a policy or function still does what it should.

## Troubleshooting

| Problem | Fix |
|---|---|
| No Household / Spending tabs, or old screens | You're seeing an old cached copy or an old download. See *Upgrading* above: replace the folder, then clear site data. |
| "…needs a database update" on a screen | Run `supabase/schema.sql` again in the SQL Editor and check it ends with "Success". |
| Expiry or purchase dates ~6 months off | Run `supabase/one-time-fixes.sql` once. |
| Recipes says "needs a database update" | Run `supabase/schema.sql` again. |
| Want to check the 8-week cleanup is scheduled | In the SQL editor: `select * from cron.job where jobname = 'pantrio-purge-recipes';`. If pg_cron isn't available, enable it under Database → Extensions and re-run `schema.sql`; the app cleans up anyway. |
| Shopping list is empty | It only shows what you add. Items you run out of appear under "Running low at home". |

## Project structure
```
app/
  page.tsx            Today: cards, store-mode entry, shelves
  scan/page.tsx       Receipt capture → reading animation → review → add
  shopping/page.tsx   Low and out-of-stock list
  household/page.tsx  Members, invite code, rename, leave
  join/page.tsx       Accept an invite (preview → bring items or start fresh → join)
  spending/page.tsx   Spending & prices dashboard
  kitchen/page.tsx    Visual kitchen: rings, shelf tabs, tiles/list, swipes
  store/page.tsx      Store mode (full screen)
  api/command/route.ts  Server-only: turns a sentence into actions on your real items
  check-in/page.tsx   Quick check: swipe cards
  recipes/page.tsx    Recipe ideas & saved recipes
  api/recipes/route.ts  Server-only: builds the prompt from your kitchen, calls Gemini, validates, stores
  api/recipes/card/route.ts  Server-only: turns one recipe into an engineer's card and saves it on the recipe
  api/scan/route.ts   Server-only: verifies the user, calls Gemini, validates the output
  layout.tsx, manifest.ts, globals.css, icon.png, apple-icon.png
components/           Price history, app shell (sidebar / bottom tabs), item card, item sheet, login, UI primitives
lib/
  inventory.ts        Data hooks: read (cache + server), write (add/update/adjust/remove), aliases
  offline.ts          Outbox, replay of pending changes, background sync, online status
  receipt-queue.ts    Saved receipt photos (IndexedDB), background scanning, retries
  scan.ts             Calls the scan API, classifies errors, builds review rows
  idb.ts              Tiny IndexedDB helper
  purchases.ts        Purchase history query (+ pending offline entries) and price stats
  household.ts        Household data, invites, join/leave/remove actions
  shopping.ts         Shared shopping list (offline-first) and actions
  stock.ts            Fresh / staple / packs, levels, "probably finished" predictions, quick-check rules
  recipes-core.ts     Picks the ingredients ideas are based on (shared by server and app)
  recipes.ts          Recipes data, save/delete, cooked count, live "at home / to buy" matching
  engineer-card.ts    Engineer's cards: checks the AI's answer and lays the recipe out as a table (shared by server and app)
  engineer-card-ai.ts Server-only: the engineer's card prompt and schema (used by the route and `npm run eval:cards`)
  cooking.ts          "I cooked this": reads recipe amounts (g, ml, cups, cans…) and estimates what's left
  rename-migration.ts One-time move of on-device data saved under the old name (PantryPal)
  spending.ts         Periods, purchase totals and the 24-month purchase query
  receipt-date.ts     Safe reading of receipt dates (DD/MM vs MM/DD, plausibility)
  food.ts             Food type from a name: icon, likely category, store aisle
  quick-actions.ts    One-tap actions (used one, finished, add to list…) with haptics + Undo
  answer.ts           "Do I have…?" answers, shared by Kitchen, store mode and ⌘K
  commands.ts         Understands typed/spoken instructions (on device, AI fallback)
  barcode.ts          Open Food Facts product lookup
  types.ts, utils.ts  Types, search stemming, expiry and emoji helpers
  supabase.ts, auth.tsx, image.ts
supabase/schema.sql   Tables, households, shopping list, indexes, RLS, realtime, storage, functions (safe to re-run)
supabase/one-time-fixes.sql  Run once: fixes month-first receipt dates, removes estimated use-by dates
```

### Tests

```
tests/
  setup.ts          browser stand-ins (localStorage, navigator, window) shared by the app tests
  helpers/          fakes: the sync server, the database client, the AI provider, the service worker sandbox
  unit/             app code: one file per area
  sql/              the real schema in an in-memory Postgres: RLS, functions, storage, migrations
```

## Why it's fast
- **Local first:** the inventory renders from data stored on the device straight away, then refreshes quietly. Every change is saved locally first and synced in the background, so nothing waits on the network.
- **Optimistic updates:** tapping + or − updates the screen before the server replies, and rolls back if the save fails.
- **Search runs on the device:** no network round-trip per keystroke. It handles plurals too ("tomatoes" finds "Tomato").
- **Photos are compressed on the phone** (about 3 MP JPEG) before upload, and Gemini "thinking" is turned off. A scan usually takes a few seconds.
- The API key stays on the server and the scan endpoint only accepts signed-in users.

## Roadmap
- [x] Offline mode (service worker + change outbox with background sync)
- [x] Queue receipt photos taken offline and scan them automatically when back online
- [ ] Optional "auto-add" for trusted stores (skip the review step)
- [x] Spending dashboard
- [x] Shared shopping list
- [x] Automatic "probably finished" + quick check
- [x] Recipe ideas from fresh food & staples
- [x] "I cooked this": update the kitchen from a recipe in one tap
- [x] Redesign: Today home, visual kitchen with freshness rings, swipes, camera-first +, voice, ⌘K
- [ ] Push notification for the quick check ("Still have milk?" from the lock screen)
- [ ] Voice shortcut: "Hey Siri, we're out of milk"
- [ ] Barcode scanning (`@zxing/browser`) to add an item in one tap
- [ ] Expiry reminders (Supabase cron + web push)
- [x] Household sharing (invite codes, shared inventory, roles)
- [ ] Native iOS/Android app with **Expo + NativeWind**, reusing `lib/types.ts`, `lib/utils.ts` and the same Supabase backend (move to a Turborepo monorepo)

## Swapping the AI provider
All AI logic is in `app/api/scan/route.ts`. To use OpenAI, Claude, or AWS Textract instead, replace the `generateContent` call. Keep `sanitize()`, which validates whatever the model returns.
