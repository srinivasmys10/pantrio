# 🧺 PantryPal: grocery inventory

Know what groceries you have at home, even from the store aisle.
You can scan a receipt, add items by hand, and check "Do I have eggs?" in a second, on your laptop or phone.

**Stack:** Next.js 15 (React 19, TypeScript) · Tailwind CSS v4 · Framer Motion · Lucide icons · TanStack Query · Supabase (Postgres, Auth, Storage, Realtime) · Gemini 2.5 Flash (receipt reading) · installable PWA

---

## Upgrading from an earlier download (do this first)

1. **Replace your old folder** with this zip (keep your `.env.local`). Then run `npm install`.
2. In Supabase **SQL Editor**, run the whole **`supabase/schema.sql`** (safe to re-run). It adds households, the shared shopping list and spending fields.
3. Then run **`supabase/one-time-fixes.sql`** once. It fixes receipt dates read as month-first (e.g. 5 Dec saved as 12 May) and removes estimated use-by dates.
4. **Clear the old cached app.** In Chrome, open DevTools → Application → Storage → **Clear site data**, then reload. Or press Cmd/Ctrl + Shift + R.
   An earlier production build (`npm start`) installs an offline copy that could keep showing the old app on localhost. This version stops that from happening again.

## Quick start: test locally

1. Unzip, then `cd pantrypal`
2. Create a free Supabase project and run **all of** `supabase/schema.sql` in its SQL Editor (safe to re-run).
3. Supabase → Authentication → Providers → Email → turn off **Confirm email** (easiest for local testing).
4. `cp .env.example .env.local` and fill in `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`, `GEMINI_API_KEY` (and `NEXT_PUBLIC_CURRENCY` if not AUD).
5. `npm install` then `npm run dev` → open http://localhost:3000 and create an account.
6. To test offline mode: `npm run build && npm start` (the service worker only runs in production builds).
7. To test household sharing: open a second browser (or a private window), create a second account, and join with the invite code from **Household**.

Requires Node.js 18.18 or newer (20+ recommended).

## What's included (MVP + receipt scanning + offline mode + receipt queue + price history + household sharing)

| Feature | Where |
|---|---|
| Email/password sign-in, data private to your household (Row Level Security) | `components/login-screen.tsx`, `supabase/schema.sql` |
| **Household sharing:** invite by code or link, one shared inventory, shopping list and price history, live sync between everyone | `app/household/page.tsx`, `app/join/page.tsx`, `lib/household.ts` |
| Inventory grouped by Fridge / Freezer / Pantry / Other | `app/page.tsx` |
| **"Do I have…?" search** with a clear Yes / No / Ran out answer | `app/page.tsx` → `Answer` |
| Filter chips, stats tiles, **+/− buttons that update instantly** (optimistic) | `components/item-card.tsx`, `lib/inventory.ts` |
| Add / edit / delete in a bottom sheet (phone) or dialog (laptop) | `components/item-dialog.tsx` |
| **Receipt scan:** camera or upload → compress on device → AI → **review screen** → add | `app/scan/page.tsx`, `app/api/scan/route.ts` |
| Auto top-up: items you already have are merged, not duplicated | `useAddItems` in `lib/inventory.ts` |
| Learns your store's abbreviations ("BNLS CHKN" → your name for it) | `item_aliases` table |
| Use-by dates only when you enter them (never guessed from receipts) | `components/item-dialog.tsx` |
| Receipt dates read safely: 05/12 is 5 Dec in Australia, and implausible dates are rejected | `lib/receipt-date.ts` |
| Live sync between devices | Supabase Realtime in `components/providers.tsx` |
| **Offline mode:** opens with no signal; add, edit, +/− and delete all work offline | `public/sw.js`, `lib/offline.ts` |
| Changes queue on the device and sync in order when you're back online | `lib/offline.ts` (outbox) |
| Offline +/− from two devices add up instead of overwriting each other | `apply_quantity_delta` in `schema.sql` |
| Sync status pill (Offline · N to sync / Syncing… ), hidden when all is synced | `components/sync-status.tsx` |
| **Store & price (optional)** on every item, filled in automatically from receipts | `components/item-dialog.tsx`, `app/scan/page.tsx` |
| **Purchase history** per item: last paid, lowest (and where), average, % change, price trend | `components/price-history.tsx`, `lib/purchases.ts` |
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
4. **Login:** if your login token expires while you're offline, you keep working from local data and the token refreshes automatically once you're back online.
5. **Sign-out safety:** if there are unsynced changes or saved receipts, you're warned before signing out. Sign-out only affects the current device.
6. **Receipt queue:**
   - A photo taken offline, or one whose scan fails because the signal drops or the AI is busy, is compressed and saved in IndexedDB. Up to 20 can be waiting.
   - When there's a connection (app start, back online, or returning to the app), photos are scanned one at a time, oldest first. Only one open tab does the scanning.
   - Each result becomes **Ready to review**: a toast with a Review button, a banner on the Inventory screen, and a list on the Scan screen. Nothing is added to your inventory until you confirm it.
   - Retries: connection problems wait for the connection and don't count as failures. A busy AI is retried with backoff, up to 6 times. An unreadable photo is tried twice, then marked *Couldn't read*, so you can retry or delete it.
   - The purchase date comes from the receipt, or from the day you took the photo if the receipt has no date. Use-by dates are calculated from that date.
   - **Limitation:** web apps can't run in the background on iPhone, so queued photos are scanned the next time you open PantryPal with signal. On Android/Chrome it's the same, the app just needs to be open.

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

## Shopping list

- **Add anything:** type in the box (it suggests items from your kitchen). You can also tap **Add to list** on an item, or from the "Do I have…?" answer when you've run out or don't have it.
- **In the store:** tap an item to tick it off. Ticked items move to **In your trolley**.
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

- Receipts don't print use-by dates, so **PantryPal no longer guesses them**. Set **Use by** on an item yourself if you want "Expiring soon" reminders.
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

## Troubleshooting

| Problem | Fix |
|---|---|
| No Household / Spending tabs, or old screens | You're seeing an old cached copy or an old download. See *Upgrading* above: replace the folder, then clear site data. |
| "…needs a database update" on a screen | Run `supabase/schema.sql` again in the SQL Editor and check it ends with "Success". |
| Expiry or purchase dates ~6 months off | Run `supabase/one-time-fixes.sql` once. |
| Shopping list is empty | It only shows what you add. Items you run out of appear under "Running low at home". |

## Project structure
```
app/
  page.tsx            Inventory (search, filters, grouped list)
  scan/page.tsx       Receipt capture → reading animation → review → add
  shopping/page.tsx   Low and out-of-stock list
  household/page.tsx  Members, invite code, rename, leave
  join/page.tsx       Accept an invite (preview → bring items or start fresh → join)
  spending/page.tsx   Spending & prices dashboard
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
  spending.ts         Periods, purchase totals and the 24-month purchase query
  receipt-date.ts     Safe reading of receipt dates (DD/MM vs MM/DD, plausibility)
  types.ts, utils.ts  Types, search stemming, expiry and emoji helpers
  supabase.ts, auth.tsx, image.ts
supabase/schema.sql   Tables, households, shopping list, indexes, RLS, realtime, storage, functions (safe to re-run)
supabase/one-time-fixes.sql  Run once: fixes month-first receipt dates, removes estimated use-by dates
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
- [ ] Barcode scanning (`@zxing/browser`) to add an item in one tap
- [ ] Expiry reminders (Supabase cron + web push)
- [x] Household sharing (invite codes, shared inventory, roles)
- [ ] Native iOS/Android app with **Expo + NativeWind**, reusing `lib/types.ts`, `lib/utils.ts` and the same Supabase backend (move to a Turborepo monorepo)

## Swapping the AI provider
All AI logic is in `app/api/scan/route.ts`. To use OpenAI, Claude, or AWS Textract instead, replace the `generateContent` call. Keep `sanitize()`, which validates whatever the model returns.
