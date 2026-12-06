# 🧺 PantryPal: grocery inventory

Know what groceries you have at home, even from the store aisle.
You can scan a receipt, add items by hand, and check "Do I have eggs?" in a second, on your laptop or phone.

**Stack:** Next.js 15 (React 19, TypeScript) · Tailwind CSS v4 · Framer Motion · Lucide icons · TanStack Query · Supabase (Postgres, Auth, Storage, Realtime) · Gemini 2.5 Flash (receipt reading) · installable PWA

---

## Quick start: test locally

1. Unzip, then `cd pantrypal`
2. Create a free Supabase project and run **all of** `supabase/schema.sql` in its SQL Editor (safe to re-run).
3. Supabase → Authentication → Providers → Email → turn off **Confirm email** (easiest for local testing).
4. `cp .env.example .env.local` and fill in `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`, `GEMINI_API_KEY` (and `NEXT_PUBLIC_CURRENCY` if not AUD).
5. `npm install` then `npm run dev` → open http://localhost:3000 and create an account.
6. To test offline mode: `npm run build && npm start` (the service worker only runs in production builds).

Requires Node.js 18.18 or newer (20+ recommended).

## What's included (MVP + receipt scanning + offline mode + receipt queue + price history)

| Feature | Where |
|---|---|
| Email/password sign-in, data private per user (Row Level Security) | `components/login-screen.tsx`, `supabase/schema.sql` |
| Inventory grouped by Fridge / Freezer / Pantry / Other | `app/page.tsx` |
| **"Do I have…?" search** with a clear Yes / No / Ran out answer | `app/page.tsx` → `Answer` |
| Filter chips, stats tiles, **+/− buttons that update instantly** (optimistic) | `components/item-card.tsx`, `lib/inventory.ts` |
| Add / edit / delete in a bottom sheet (phone) or dialog (laptop) | `components/item-dialog.tsx` |
| **Receipt scan:** camera or upload → compress on device → AI → **review screen** → add | `app/scan/page.tsx`, `app/api/scan/route.ts` |
| Auto top-up: items you already have are merged, not duplicated | `useAddItems` in `lib/inventory.ts` |
| Learns your store's abbreviations ("BNLS CHKN" → your name for it) | `item_aliases` table |
| Estimated use-by dates from typical shelf life | scan prompt → `shelf_life_days` |
| Shopping list from low and out-of-stock items, with Share / Copy | `app/shopping/page.tsx` |
| Live sync between devices | Supabase Realtime in `components/providers.tsx` |
| **Offline mode:** opens with no signal; add, edit, +/− and delete all work offline | `public/sw.js`, `lib/offline.ts` |
| Changes queue on the device and sync in order when you're back online | `lib/offline.ts` (outbox) |
| Offline +/− from two devices add up instead of overwriting each other | `apply_quantity_delta` in `schema.sql` |
| Sync status pill (Offline · N to sync / Syncing… ), hidden when all is synced | `components/sync-status.tsx` |
| **Store & price (optional)** on every item, filled in automatically from receipts | `components/item-dialog.tsx`, `app/scan/page.tsx` |
| **Purchase history** per item: last paid, lowest (and where), average, % change, price trend | `components/price-history.tsx`, `lib/purchases.ts` |
| Shopping list shows last price & store, plus an estimated total | `app/shopping/page.tsx` |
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

## Store & price history

- **Optional fields:** when adding an item you can enter **Bought at** (with suggestions from stores you've used) and **Price each**. Both can be left blank.
- **From receipts:** the AI reads the store name (cleaned up, e.g. "WOOLWORTHS METRO 1234" → "Woolworths") and each line's price. You can edit both on the review screen. The *Add* button shows the total of the selected items.
- **What gets saved:**
  - Each item keeps `last_store` and `last_price`, so the card, the "Do I have…?" answer and the shopping list can show "Last paid $3.10 at Coles".
  - Every receipt line and every manual add goes into the `purchases` table with the date, store, quantity, price each (per pack, or per kg for weighed items) and line total.
  - An older receipt scanned late is added to history but doesn't overwrite "last bought".
- **Seeing it:** open any item to see **Purchase history**: Last paid (with ↑/↓ % vs. the previous purchase), Lowest and where, Average, a small price trend line, and the list of purchases.
- **Search by store:** typing "aldi" in search finds items you last bought there.
- **Offline:** history entries are queued like any other change and appear in the list right away. History you've opened before is cached for offline viewing.
- **Deleting an item** keeps its purchase rows in the database (`item_id` is cleared), so your spending data isn't lost.

## Project structure
```
app/
  page.tsx            Inventory (search, filters, grouped list)
  scan/page.tsx       Receipt capture → reading animation → review → add
  shopping/page.tsx   Low and out-of-stock list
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
  types.ts, utils.ts  Types, search stemming, expiry and emoji helpers
  supabase.ts, auth.tsx, image.ts
supabase/schema.sql   Tables, indexes, RLS policies, realtime, storage bucket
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
- [ ] Spending dashboard: totals per store / month / category from the `purchases` table
- [ ] Barcode scanning (`@zxing/browser`) to add an item in one tap
- [ ] Expiry reminders (Supabase cron + web push)
- [ ] Household sharing (a `households` table and shared RLS)
- [ ] Native iOS/Android app with **Expo + NativeWind**, reusing `lib/types.ts`, `lib/utils.ts` and the same Supabase backend (move to a Turborepo monorepo)

## Swapping the AI provider
All AI logic is in `app/api/scan/route.ts`. To use OpenAI, Claude, or AWS Textract instead, replace the `generateContent` call. Keep `sanitize()`, which validates whatever the model returns.
