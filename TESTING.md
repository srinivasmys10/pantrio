# Pantrio test checklist

Covers everything changed on 7 Dec 2026, plus a quick pass over the older features. Tick each box as you go (`- [x]`). Each check says **what to do → what should happen**.

**Run `npm test` first.** It checks about 1,400 things automatically (the database rules, sync, the service worker, the receipt queue, all the API routes and most of the app logic) in under a minute. This checklist is for what a computer can't judge: how it looks and feels on a real phone, the camera, voice, and real accounts.

**Release blockers** (the first section) must all pass before going live. The rest can be worked through over a few sessions.

---

## Before you start

**Accounts.** Make three test accounts. Use real inboxes once email confirmation is back on.

| Account | Role |
|---|---|
| **A** | Owner of household "A's kitchen" |
| **B** | Joins A's household |
| **C** | Stays in their own household (for "can't see other households" checks) |

**Devices.** A laptop with Chrome, plus a phone with Safari (iPhone) or Chrome (Android). Use a second browser or a private window to be signed in as two people at once.

**Test database.** Use a Supabase project you don't mind breaking, not your real one. Some checks below delete data on purpose.

**Useful tools**
- Chrome DevTools → **Network → Offline** to test offline.
- DevTools → **Toggle device toolbar** (phone icon) to test phone widths.
- Supabase → **SQL Editor** and **Table Editor** to check data.
- To reset someone's AI allowance: `delete from ai_usage where user_id = '<their id>';`

---

## 0. Setup and build

- [ ] `npm install` finishes without errors.
- [ ] `npm run typecheck` reports **0 errors**.
- [ ] `npm run build` finishes without errors.
- [ ] `.env.local` has `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY` and `GEMINI_API_KEY`.
- [ ] Hosting settings (e.g. Vercel) have the same, plus `CRON_SECRET`.
- [ ] `SUPABASE_SERVICE_ROLE_KEY` does **not** start with `NEXT_PUBLIC_`.
- [ ] Database update: run `supabase/schema.sql`, **or** the six files in `supabase/migrations/` in order → each runs without errors.
- [ ] Run the same SQL a **second** time → still no errors (it's meant to be re-runnable).
- [ ] The last result of `02_receipt_photos.sql` / `06_security_hardening.sql` shows `photos_to_delete` → the number looks reasonable. On a database that existed before, it should be the photos whose receipts were deleted.
- [ ] Open the app after a hard refresh (Cmd/Ctrl + Shift + R) → it loads, and DevTools → Application → Cache Storage shows `pp-pages-v18` (older versions are gone).

---

## 1. Release blockers

- [ ] **Join error fixed:** B joins A's household with **Bring my items** selected → joins straight away, with no "DELETE requires a WHERE clause" error.
- [ ] **Households stay separate:** signed in as C, none of A's items, shopping list, recipes or menu appear anywhere (see §14 for an API check).
- [ ] **Live sharing works:** A adds a shopping-list item → it appears on B's screen within a few seconds without a reload.
- [ ] **AI limits are on:** with `AI_DAILY_SCANS=1`, scan two receipts → the second is saved for later with "You've reached today's scan limit".
- [ ] **AI routes need a service key:** remove `SUPABASE_SERVICE_ROLE_KEY` and restart → Recipes → **New ideas** fails with "Server is missing SUPABASE_SERVICE_ROLE_KEY". (A receipt scan just says "The scanner is busy" and saves the photo for later.) Put the key back afterwards.
- [ ] **Weekly menu works for both people:** A plans a dish for today → B sees it under Recipes → This week, and on Today.
- [ ] **Dictated recipe saves:** dictate a short recipe → **Write it up** → **Save recipe** → it appears under Recipes → Saved.
- [ ] **Photo recipe saves:** photograph a cookbook page → **Read recipe** → **Save recipe** → it appears under Saved.
- [ ] **Security headers present:** see §14. The `curl` command shows all six headers.
- [ ] **Email confirmation is on** in Supabase → Authentication → Providers → Email.
- [ ] **No secret keys in the browser:** see §14. The search over the build output finds nothing.

---

## 1b. Changes the server refuses (offline sync)

- [ ] **Matching is by whole words:** shopping list has *Tea*, *Oil*, *Peas*, *Eggs*. Scan a receipt (or tap **I bought this**) for *Steak*, *Toilet Paper*, *Peanut Butter*, *Eggplant* → none of those four list entries disappear. Buying *Full Cream Milk* still removes a list entry called *Milk*.
- [ ] **Search still finds as you type:** Kitchen search `tom` finds *Tomatoes*; `tea` does **not** find *Steak*.
- [ ] **Refused changes are kept:** in DevTools → Network, block `*/rest/v1/items*` writes with a 400 (or make one row violate a rule), then add an item with a purchase while offline and go back online → one toast "N changes couldn't be saved" with a **Review** button. **Settings** shows the card at the top listing them.
- [ ] **Retry:** unblock the request, press **Retry** → the card disappears and the item appears everywhere; it isn't added twice.
- [ ] **Discard:** repeat, press **Discard** → confirm → the card disappears and nothing is added.
- [ ] **Sign out** with parked changes, sign back in as the same user → the card is gone (sign-out clears them).
- [ ] **Live-sync bursts:** B saves a 30-line receipt while A watches Kitchen → the list updates after the burst settles (about half a second), and DevTools → Network shows only a couple of `items` requests, not one per line.
- [ ] **First load:** signed out, DevTools → Network → JS shows noticeably less than before; open the **+** sheet and the ⌘K bar → they open instantly (loaded while idle). With DevTools → Network → "Save-Data" on, they still open (loaded on first use).

## 2. Household

### Joining
- [ ] A opens **Settings → Household** → copies the invite code. B opens **Settings → Household → Join another household** → enters the code → sees "A invited you to join".
- [ ] **Bring my items** (B has items) → B's items appear in A's kitchen. Items with the same name and storage spot are combined (quantities added together).
- [ ] After that join, B's shopping-list entries for combined items still show their item. Ticking one off still works.
- [ ] **Start fresh** (with a new account D that has items) → D joins, and D's old items are gone (not added to A's kitchen).
- [ ] B tries to join a household they're already in → "You're already in A's kitchen".
- [ ] An invalid code → "We couldn't find that invite".
- [ ] Opening an invite link while signed out → sign up → the invite is waiting after sign-up.

### Leaving and removing
- [ ] B taps **Leave** → B gets a new, empty kitchen. A's items stay with A.
- [ ] A (owner) leaves while B is still a member → B becomes the owner (crown in Settings → Household).
- [ ] A removes B in Settings → Household → B's screen moves to a new, empty kitchen.
- [ ] **Removed people can't come back:** after A removes B, the invite code in Settings → Household is different from before. B opens the OLD link or code → "We couldn't find that invite". The new code works for a new person.
- [ ] **Owner deletes their account** (Supabase → Authentication → Users → delete A) → B is now owner and can rename the household and reset the code.
- [ ] **Last member deletes their account** → that household no longer appears in `households` (Table Editor).

### Live updates stay inside the household
- [ ] C has their kitchen open with DevTools → Network visible. A adds and deletes several items → C's Network tab shows no reload of `items` or `shopping_list` for A's changes.

---

## 3. Receipt photos

- [ ] Scan a receipt and save → Supabase → Storage → `receipts` shows a new file named `<receipt id>.jpg` (no folder).
- [ ] A user in a **different** household can't open that photo (Storage policies). Optional: check with the Storage API using C's token.
- [ ] D joins A's household with **Start fresh** → D's old receipt photos are listed in `storage_trash`, and within a minute they're gone from Storage.
- [ ] B joins with **Bring my items** → B's receipt photos stay in Storage.
- [ ] Clean-up with the secret: `curl -H "Authorization: Bearer $CRON_SECRET" https://<your-app>/api/storage-cleanup` → `{"removed": N}`.
- [ ] Clean-up with no token → **401**. With a wrong token → **401**.
- [ ] On Vercel: Settings → Cron Jobs shows `/api/storage-cleanup` once a day.

---

## 3b. Renaming lines on the review screen
- [ ] Scan a receipt. Each name shows a ✎ and a border on hover; tap it and type a new name. The emoji follows the new name.
- [ ] While typing, names from your kitchen are suggested. Pick one you have in another spot (e.g. Bananas in the pantry): when you leave the field, its place and category switch to match and the row shows *will top up* / *Replaces the one at home*.
- [ ] Under a renamed line: **Back to “…”** restores the suggested name (Escape does too), and *Next time, read “RAW” as “New name”* is ticked.
- [ ] Add the items, then scan the same receipt again: the renamed line comes up with your name.
- [ ] Untick *Next time…*, add, rescan: the line shows the AI's name again.
- [ ] A receipt where the store prints the same text on two lines (e.g. two "FRUIT & VEG"): both lines say *On 2 lines of this receipt…* and *Next time…* starts unticked. Name them Bananas and Apples, add, rescan: neither name was learned.
- [ ] Clear a ticked line's name and tap **Add**: *One ticked item has no name*, and the empty field gets focus. Unticking it lets you add the rest.
- [ ] A receipt saved offline by the previous version still opens for review and adds normally.

## 4. Daily AI limits

Set low limits in `.env.local` for testing, then restart:
`AI_DAILY_SCANS=1`, `AI_DAILY_RECIPES=1`, `AI_DAILY_COMMANDS=1`, `AI_DAILY_DICTATIONS=1`

- [ ] **Scans:** the first scan works. The second → "You've reached today's scan limit. It'll be scanned automatically tomorrow." The photo is saved in the receipt queue.
- [ ] That queued receipt stays **waiting** (not "failed"), and nothing keeps retrying in the background (Network tab is quiet).
- [ ] Tapping retry on the queued receipt → checks again straight away and shows the limit again.
- [ ] Delete your `ai_usage` row → retry → the receipt scans.
- [ ] **Recipes:** the first **New ideas** works. The second → "You've used today's 1 recipe requests. More tomorrow."
- [ ] **Commands:** type something only the AI understands twice (e.g. "we polished off the brie") → the second time shows a small amber note explaining the limit. Simple phrases ("add eggs to the list") still work.
- [ ] **Dictation and photos share one allowance:** dictate one recipe, then try a photo recipe → the photo is refused with the "recipes added by voice or photo" limit.
- [ ] **Everyone together:** set `AI_DAILY_LIMIT_ALL_USERS=1` and use AI once as A → B's next AI call → "Pantrio's AI helper has reached its limit for today".
- [ ] Put the limits back to normal (or remove the lines) when done.

---

## 5. Appearance and Settings

### Today on a laptop
- [ ] On a laptop-width window, the search box, **On the menu today** and **I'm at the shop** are as wide as the "You're all caught up" card: no narrow column. **On the menu today** and **I'm at the shop** sit side by side, the same height.
- [ ] On a phone, the order is unchanged: search, On the menu today, Needs you today, then I'm at the shop.

### Finding Settings
- [ ] **Laptop:** the sidebar's last item is **Settings** (there's no separate Household item) → opens `/settings`. With 2+ members, their avatars show next to Settings.
- [ ] **Phone:** the header has a gear button → opens Settings. There's no household button in the corner any more.
- [ ] Settings opens with **Household** first: members, invite code, your name, join another household, leave.
- [ ] Old address `/household` → lands on Settings, at the Household section.
- [ ] Join page → **Back** → Settings → Household. Command bar → "Household" → the same.
- [ ] Phone header at **320 px, 375 px and 430 px** wide, offline (so the sync pill shows) → nothing overlaps or wraps. Below 380 px only the logo icon shows, without the word "Pantrio".
- [ ] The sign-in screen has a sun/moon button in the top-right that switches light/dark.

### Mode (Light · Dark · Auto)
- [ ] Choose **Dark** → the whole app goes dark at once, including pop-up messages (toasts).
- [ ] Reload while in Dark → **no white flash**. Try with DevTools → Network → "Slow 4G" too.
- [ ] Choose **Auto**, then change your computer's or phone's appearance setting → the app follows straight away.
- [ ] Two tabs open, switch mode in one → the other follows.
- [ ] On a phone with Pantrio on the home screen → the status bar colour matches the mode.

### Colour themes
- [ ] **Settings → Colour theme** shows 5 cards: Spruce, Ocean, Sage, Plum, Graphite. Each card shows light and dark.
- [ ] Pick each theme in **light** mode and look at Today, Kitchen, Shopping and Recipes → buttons, badges and highlighted menu items are readable.
- [ ] Repeat in **dark** mode.
- [ ] Reload → the chosen theme loads without flashing the teal one first.
- [ ] Other tab follows the theme change.
- [ ] Receipt scanner → the moving scan line glows in the theme's colour.

### Week start
- [ ] **Settings → Meal plan → Week starts on → Sunday** → This week's menu now runs Sunday–Saturday.
- [ ] Switch back to **Monday**.

### Account
- [ ] **Sign out** with unsynced changes (go offline, change something) → warns first.

---

## 6. Weekly menu: basics (Phase 1)

### Viewing
- [ ] **Recipes → This week** → opens on the current week (e.g. "This week · 7–13 Dec"). Today is highlighted.
- [ ] **›** and **‹** move a week at a time. The label says "Next week", "Last week", "In 2 weeks", etc.
- [ ] On another week, a **This week** button appears → it jumps back.
- [ ] Reopen Recipes later → it opens on the last tab you used on that device.
- [ ] `/recipes?tab=week` (e.g. from the Today card) → opens the menu.

### Adding
- [ ] **Add dish** on a day → the sheet opens with that day and **Lunch** + **Dinner** already selected. It says "One dish for lunch and dinner".
- [ ] **Saved** tab → pick a recipe → **Add …** → the dish shows "Lunch & dinner".
- [ ] **Ideas** tab → pick an idea → added.
- [ ] **New dish** → type "Spaghetti bolognese" → added with a 🍝 icon.
- [ ] Choose only **Breakfast** → the dish shows "Breakfast".
- [ ] Add two dishes to the same dinner → both show, in the order added.
- [ ] Search in Saved/Ideas → filters as you type. "Nothing matches" → **Add "…" as a new dish** fills in New dish.
- [ ] Pick a day in the next week using the date field → the dish appears there.
- [ ] A dish linked to a recipe shows "Have everything" or "N to buy".

### Calendar (Settings → Meal plan → Pick weeks with → Calendar)
- [ ] With **Arrows** (default) → the menu looks as before: ‹ week ›.
- [ ] Switch to **Calendar** → on laptops a month calendar replaces the arrows, on the left, always open. The chosen week's row is highlighted and today is ringed.
- [ ] **Phone:** the calendar is folded into a button showing the week (e.g. "This week · 7–13 Dec · Change ▾"). Tap it → the calendar opens below it and the button says "Close". Pick a week → that week opens and the calendar folds away again. Tap **Close** → it folds away without changing the week.
- [ ] Tap any row (any day in it) → that week opens.
- [ ] ‹ › in the calendar change the month only. The chosen week doesn't change until you tap a row.
- [ ] Days with something planned show a small dot, including dishes added just now (and while offline, for the chosen week).
- [ ] **This week** button → jumps back, and the calendar shows this month again.
- [ ] Week starts on **Sunday** → the calendar's columns start on Sunday too.
- [ ] The setting stays after a reload, and a second open tab follows it.

### Changing
- [ ] Tap a dish → change the meal, day and note → **Save changes** → updated.
- [ ] Move a dish to **next week** → it disappears from this week and appears next week.
- [ ] **Remove** → gone. **Undo** in the message → back.
- [ ] A typed-in dish can be renamed. A recipe dish can't (its name follows the recipe).

### Sharing and offline
- [ ] A adds, moves and removes dishes → B sees each change within a few seconds.
- [ ] B goes **offline**, adds a dish and moves another → both show immediately. Reload while offline → still there.
- [ ] B comes back online → A sees B's changes.
- [ ] With only one person in the household → the menu says "Plan together: invite your household" → the link opens Settings → Household.
- [ ] **Phone:** plan a dish with a very long name and a note (e.g. "Slow-cooked lamb shoulder with rosemary, garlic and roasted root vegetables") → the name and the details line end in "…", and nothing runs off the screen. Tap it → the full name shows in the dish sheet.

### Today screen
- [ ] **On the menu today** card shows today's dishes, or "Nothing planned yet".
- [ ] With **dinner** planned today → Today no longer suggests a recipe for tonight.

### Database behaviour (SQL Editor, test database)
- [ ] An unsaved idea that's on the menu survives the 8-week clean-up:
  `update recipes set created_at = now() - interval '60 days' where id = '<planned idea id>'; select purge_old_recipes();` → that recipe still exists.
- [ ] B joins A's household with **Bring my items** → B's planned dishes appear on A's menu.
- [ ] The recipe page of a planned idea says "unless saved or on your menu".

---

## 7. Weekly menu: shopping and cooking (Phase 2)

### Shop for the week
- [ ] Plan two recipes that both need an ingredient you don't have → **Shop for the week** shows it **once**, with both meals ("For Thu dinner, Sat lunch & dinner").
- [ ] Untick one item → **Add N to shopping list** → only the ticked items are added. Each entry's note says which meals it's for.
- [ ] Open it again → those items now appear under "Already on your list".
- [ ] Dishes on **past days**, dishes **already cooked**, **leftovers** and **eating out** aren't included.
- [ ] A typed-in dish (no recipe) is named under "No recipe, so add what you need yourself".
- [ ] A week with only typed-in dishes → the button doesn't appear.

### Cooking from the menu
- [ ] Tap a planned recipe dish → **I cooked this** → the "What's left?" screen → **Update kitchen** → kitchen quantities change, and the dish gets a green tick and "Cooked".
- [ ] **Undo** in the message → the kitchen goes back, and the tick goes away.
- [ ] Tap a dish → **Open recipe** → **I cooked this** → the dish on the menu gets ticked too. **Undo** removes the tick.
- [ ] Typed-in dish → **Mark as cooked** → ticked. **Not cooked yet** → unticked.
- [ ] A cooked dish shows a tick on the Today card.

### Copy last week
- [ ] With dishes last week, **Copy last week** → confirm → they appear on the same weekdays this week.
- [ ] **Copy last week** again → nothing is added twice (the button disappears once everything is copied).
- [ ] **Undo** in the message → the copied dishes are removed.

### Leftovers and eating out
- [ ] Add dish → **Other** → **Leftovers** → pick Monday's dish → the note fills in "From Mon" → added as "Leftovers" of that dish.
- [ ] **Other** → **Eating out** → "Thai place" → added with 🍴.

---

## 8. Weekly menu: smart extras (Phase 3)

### Use these up
- [ ] Give a fridge item a **use-by date** within this week, and don't plan anything with it → an amber card says "Use these up this week" and lists it, e.g. "Spinach · by Wed".
- [ ] Plan a recipe that uses it → it disappears from the card.
- [ ] Tap an item on the card → Add dish opens on that day, saying "Using up …". Recipes that use it are at the top, with a "Uses …" badge.
- [ ] Freezer items never appear on this card.

### Defrost reminder
- [ ] Plan **tomorrow** a recipe that uses an item stored in the **Freezer** → the menu shows "Take out of the freezer tonight: … for tomorrow's …".
- [ ] The Today card shows the same reminder in blue.
- [ ] On a **Sunday**, plan Monday (next week) → the reminder still appears.

### Who's cooking (needs 2+ members)
- [ ] Add dish → **Who's cooking** → pick B → B's avatar with a chef's hat shows on the dish.
- [ ] Today card → "B's cooking" (or "you're cooking" when signed in as B).
- [ ] Change it to **Not decided** → the avatar goes away.
- [ ] Alone in a household → the "Who's cooking" choice doesn't appear.

### Fill empty days (AI)
- [ ] **Fill N empty days** → pick 2 days → **Suggest 2 dishes** → each day gets a recipe idea. The ideas also appear on the Ideas tab.
- [ ] That used **one** recipe request (check `ai_usage`, kind `recipes`, calls +1).
- [ ] **Undo** → the planned dishes are removed (the ideas stay on the Ideas tab).
- [ ] Offline → the **Fill … empty days** button is disabled.

### Command bar (⌘K / Ctrl+K)
Each of these should show a preview ("Pantrio will …") with the right day and meal, then **Do it** → planned, with Undo. Assuming today is Monday 7 Dec:

| Type this | Expected |
|---|---|
| `plan pasta thursday dinner` | Thu 10 · dinner |
| `make butter chicken tomorrow night` | Tue 8 · dinner (links to your saved recipe if you have one) |
| `friday is pizza night` | Fri 11 · dinner · Pizza |
| `tonight we're having tacos` | Mon 7 · dinner |
| `eating out saturday for lunch` | Sat 12 · lunch · Eating out |
| `plan leftovers for tuesday lunch` | Tue 8 · lunch · Leftovers |
| `plan dal for wednesday lunch and dinner` | Wed 9 · lunch & dinner |
| `plan curry next monday` | Mon 14 · lunch & dinner |

- [ ] All 8 rows above give the expected result.
- [ ] These are **not** planned on the menu: `add eggs to the list`, `add eggs to the list on friday`, `put the chicken in the freezer on monday`, `have rice today`, `bought milk`.
- [ ] **Undo** after a planned command → the dish is removed.
- [ ] Command bar → "This week's menu" → opens the menu.

### Share the week
- [ ] Share button (on a week with dishes) → the share sheet opens with the week as text, or, in browsers that can't share, "Menu copied". Paste it → one line per day, including who's cooking.

---

## 9. Dictate a recipe

Use **Chrome** (laptop or Android) or **Safari** (iPhone/Mac).

- [ ] **Recipes → Dictate** → tap the mic → "Listening · 0:00 · tap to stop", and the timer counts up.
- [ ] Talk for over a minute with pauses → it keeps listening, and the text keeps growing.
- [ ] Tap stop → **Write it up** → "Check your recipe" with name, icon, time, serves, tags, ingredients and steps.
- [ ] Say a correction: "two, no, three cloves of garlic" → the ingredient says **3**.
- [ ] Mention an ingredient you have at home → after saving, the recipe shows it as at home.
- [ ] Mumble a word on purpose → it's listed under "Couldn't make out".
- [ ] Say something that isn't a recipe ("what's the weather like this weekend") → "That didn't sound like a recipe".
- [ ] On the check screen, change an amount, add an ingredient, remove a step → **Save recipe** → saved with those changes.
- [ ] **What I said** → back to the text, unchanged.
- [ ] Close the sheet halfway through, then reopen it → your text is still there. After saving → it's cleared.
- [ ] Firefox (no live listening) → the box says to use the keyboard microphone or type → typing a recipe works.
- [ ] Saved dictated recipe → 🎙️ "Your recipe" badge, no unsave button, "kept until you delete it".
- [ ] It works with **I cooked this**, **Shop for the week** and the menu, like any recipe.
- [ ] From the menu: Add dish → **New dish** → **Dictate the whole recipe** → after saving, it's added to that day ("Added to Thu").
- [ ] From **+ → Voice** → "Saving a whole recipe? Dictate a recipe" → opens dictation.
- [ ] From the command bar → "Dictate a recipe".
- [ ] Offline → **Write it up** says "Needs internet".

---

## 10. Recipe from a photo

- [ ] **Recipes → From a photo** → **Take a photo** (phone) → a page preview appears.
- [ ] **Read recipe** → "Check your recipe". Compare the amounts with the book: they should match exactly.
- [ ] A **two-page** recipe: add page 1, **Next page**, page 2 → **Read recipe** → the steps continue across both pages.
- [ ] A **handwritten** card → readable result. Anything illegible is listed under "Couldn't make out".
- [ ] A page with **two recipes** → the check screen names the other one ("Also on the page: …").
- [ ] Type "the lemon cake, not the scones" in the note field → it reads the lemon cake.
- [ ] A photo with no recipe (e.g. your desk) → "Couldn't find a recipe in that photo".
- [ ] Remove a page with **×** → it's gone, and you can add another.
- [ ] With 4 pages, the **Next page** tile disappears. With 2 pages, choose 3 photos at once → "Only the first 2 photos added".
- [ ] **Laptop:** drag a photo onto the sheet → added. Paste a screenshot (Cmd/Ctrl+V) → added.
- [ ] **Photos** button on the check screen → back to the pages.
- [ ] Saved photo recipe → 📷 "Your recipe" badge, never auto-deleted.
- [ ] From the menu: Add dish → **New dish** → **Recipe from a photo** → saved and added to that day.
- [ ] From **+ → Receipt** → "Photographing a recipe? Save it as a recipe" → opens photo recipes.
- [ ] Photos aren't kept: nothing new appears in Supabase Storage after saving.

---

## 11. Edit a recipe

- [ ] Open any recipe → **Edit** → all fields are editable.
- [ ] Without changing anything → the save button says "No changes yet" and is disabled.
- [ ] Change an amount and add a step → **Save changes** → "Recipe updated". The recipe shows the changes straight away.
- [ ] B sees the change on their device.
- [ ] Rename a recipe that's on this week's (and next week's) menu → both dishes show the new name and icon.
- [ ] Edit an **unsaved idea** → the intro says editing saves it → after saving, it's under **Saved**.
- [ ] Change something, then press **Escape** → asks "Discard your changes?". Say no → still editing. Say yes → the edit sheet closes, and the recipe stays open behind it.
- [ ] A recipe with no steps → "No steps yet. Add them" → opens Edit.
- [ ] Offline → the save button says "Needs internet".
- [ ] Other sheets still look and behave normally since they now open on top of the page: Add dish, dish details, Shop for the week, Fill empty days, I cooked this.

---

## 11b. Engineer's card
Run `supabase/migrations/10_engineer_cards.sql` (or `schema.sql`) first.
- [ ] Open any recipe with steps. Between **Ingredients** and **Method** there's an **Engineer's card** section with **Make engineer's card**.
- [ ] Tap it: within a few seconds a table appears. Ingredients are down the left in the order they go in; each box to the right spans the rows it combines, and the last column (tinted) is the finished dish.
- [ ] A baking recipe shows "preheat oven…" as a row across the top. Ingredients you don't have are tinted amber.
- [ ] On a phone the table scrolls sideways if it's wide; the sheet itself doesn't.
- [ ] Close and reopen the recipe: the card is still there without asking the AI again. Turn on flight mode and reopen: still there.
- [ ] Second household member: the card appears for them too, live.
- [ ] **Edit** the recipe and change an amount or a step: the card shows *The recipe was edited after this card was made* with **Update card**. Tap it and the warning goes.
- [ ] A recipe with no steps: the button reads *Add the steps first* and is disabled.
- [ ] Offline: tapping the button shows *You're offline. This needs internet.* and no allowance is used.
- [ ] Set `AI_DAILY_CARDS=1`: the second card of the day is refused with *You've used today's 1 engineer's cards. More tomorrow.*
- [ ] On a database without migration 10: the card still appears, with a warning that it isn't saved.
- [ ] A recipe ending in "serve": the card ends at the last real step, with no empty *serve* column (a garnish added at the end still gets its box).
- [ ] With `GEMINI_API_KEY` in `.env.local`: `npm run eval:cards` prints a table for 6 recipes and writes `bench/out/engineer-cards-v2.md`. Most should say *ok*; open the file and check the cards read sensibly.
- [ ] **Copy as text**: *Card copied*. Paste into a message: title, time, "First: …", numbered lines ("5. stir-fry 2 min: step 3 + step 4"), anything not on the card under *Also*, then *Tips*.
- [ ] **Print** (laptop): the preview shows only the title, time and the card. No sidebar, recipe sheet or toasts. Shaded boxes are kept; no amber "to buy" tint.
- [ ] Print in **dark mode**: still black on white.
- [ ] Cancel the print dialog: the recipe sheet is exactly as before, and Print works again.
- [ ] Phone (Safari / Chrome): **Print** opens the system print / save-as-PDF sheet with just the card.

## 12. Scrolling and speed

Do each of these on a **phone** and on a **laptop**. After each one, scroll the page straight away: it should scroll at once, every time.

- [ ] **+ → Form →** add an item → Save → the page scrolls.
- [ ] Kitchen → tap an item → quick actions → **Add to list** → the page scrolls.
- [ ] Recipe → **Add N missing items to shopping list** → close → the page scrolls.
- [ ] Recipes → **Dictate** → save a recipe → the page scrolls. Same with **From a photo**.
- [ ] **+ → Voice → "Saving a whole recipe? Dictate a recipe"** → save → the page scrolls.
- [ ] Menu → tap a dish → **Open recipe** → close → the page scrolls.
- [ ] Menu → Add dish → New dish → **Dictate the whole recipe** → save → the page scrolls.
- [ ] Recipe → **Edit** → save → close the recipe → the page scrolls.
- [ ] Command bar (⌘K) → run a command → **Do it** → the page scrolls.
- [ ] Open any sheet → the page behind doesn't scroll. Scroll to the bottom of the sheet → the page behind still doesn't move.
- [ ] Close a sheet and **immediately** tap a button behind it → the tap works (no need to wait for the sheet to finish fading).
- [ ] Laptop: open a sheet → the page doesn't jump sideways when the scrollbar disappears.
- [ ] Sheets open and close quickly (no slow slide). Buttons respond on the first tap on a phone.
- [ ] Phone: scroll a long kitchen list and the menu quickly → smooth, the bottom bar doesn't flicker.

## 13. Older features (quick check)

- [ ] **Receipt scan:** scan a receipt → review → add → items appear in the kitchen, and the shopping list is cleared of what you bought.
- [ ] **Barcode:** scan a product barcode → its photo and name appear → add.
- [ ] **Kitchen:** + / − and swipe actions work. Staples show Full / Half / Low.
- [ ] **Quick check** (`/check-in`) works.
- [ ] **Shopping list:** add, tick, remove, Undo.
- [ ] **I'm at the shop** mode opens full-screen, and "Do I have…?" answers.
- [ ] **Spending** dashboard loads with charts.
- [ ] **Recipe ideas:** **New ideas** → ideas appear. Save one → it's under Saved.
- [ ] **Offline:** go offline → the app still opens, and kitchen changes sync when back online.
- [ ] **Voice commands** (+ → Voice): "used the last of the milk and add avocados to the list" → preview → **Do it**.

---

## 14. Security checks

Do these against a deployed copy (or `npm run build && npm start`).

### Headers
```bash
curl -sI https://<your-app>/ | grep -iE "x-frame-options|content-security-policy|referrer-policy|permissions-policy|strict-transport-security|x-content-type-options"
```
- [ ] All six headers are listed.
- [ ] `X-Powered-By` is **not** in the response (`curl -sI https://<your-app>/ | grep -i powered` prints nothing).
- [ ] Camera (receipts, barcodes, recipe photos) and microphone (voice, dictation) still work in the app.

### No secret keys in the browser
```bash
npm run build
grep -rl "service_role\|SUPABASE_SERVICE_ROLE_KEY\|GEMINI_API_KEY" .next/static || echo "clean"
```
- [ ] Prints `clean`.

### Households can't see each other (API)
Get C's access token: sign in as C → DevTools → Application → Local Storage → the `sb-…-auth-token` key → copy `access_token`.
```bash
curl "https://<project>.supabase.co/rest/v1/items?select=id,name,household_id" \
  -H "apikey: <anon key>" -H "Authorization: Bearer <C's access token>"
```
- [ ] Only C's items come back, all with C's `household_id`.
- [ ] The same with `recipes`, `meal_plan`, `shopping_list`, `receipts` and `purchases` → only C's rows.
- [ ] `ai_usage` and `storage_trash` → an empty list (`[]`), even though they have rows.
- [ ] Calling an internal function as C fails, e.g.
  `curl -X POST ".../rest/v1/rpc/ai_quota_take" -H "apikey: …" -H "Authorization: Bearer <C's token>" -H "Content-Type: application/json" -d '{"p_user":"<C id>","p_kind":"scan","p_limit":999}'` → permission error.

### Photo clean-up can't touch other households (SQL Editor, test database)
```sql
-- pick one of your receipts, point its photo path at someone else's file, then delete it
update receipts set image_path = '00000000-0000-0000-0000-000000000000.jpg' where id = '<receipt id>';
delete from receipts where id = '<receipt id>';
select path from storage_trash order by trashed_at desc limit 2;
```
- [ ] Only `<receipt id>.jpg` is listed, **not** `00000000-….jpg`.

### Links stay inside the household (API)
- [ ] As C, insert a purchase pointing at one of **A's** item ids:
  `curl -X POST ".../rest/v1/purchases" -H "apikey: …" -H "Authorization: Bearer <C's token>" -H "Content-Type: application/json" -H "Prefer: return=representation" -d '{"item_id":"<A item id>","item_name":"Test","quantity":1}'`
  → the row is created with `item_id: null`, and A's item is unchanged.

### Sign-in settings
- [ ] Email confirmation is **on**.
- [ ] Supabase → Authentication → leaked-password protection is on, and the minimum password length is 8 or more.
- [ ] `AI_DAILY_LIMIT_ALL_USERS` is set in production.

---

## Sign-off

| Section | Tester | Date | Passed? | Notes |
|---|---|---|---|---|
| 0. Setup and build | | | | |
| 1. Release blockers | | | | |
| 2. Household | | | | |
| 3. Receipt photos | | | | |
| 4. Daily AI limits | | | | |
| 5. Appearance and Settings | | | | |
| 6. Weekly menu: basics | | | | |
| 7. Weekly menu: shopping and cooking | | | | |
| 8. Weekly menu: smart extras | | | | |
| 9. Dictate a recipe | | | | |
| 10. Recipe from a photo | | | | |
| 11. Edit a recipe | | | | |
| 12. Scrolling and speed | | | | |
| 13. Older features | | | | |
| 14. Security checks | | | | |
