# Engineer's card: better instructions (13 Dec 2026)

- **Prompt v2** (`lib/engineer-card-ai.ts`, moved out of the route so it can be tested): a worked example (tomato spaghetti) showing the exact answer format; base-first input order, so each box starts on the row of the thing it's added to; divided ingredients ("2 tbsp, divided") go in where first used, with a note for the rest; everything ends in one action (a curry and its rice are joined); prep shared only by things added together; consecutive actions on the same thing merged into one box; labels at most 5 words.
- **Checks** (`lib/engineer-card.ts`): a last box that adds nothing ("serve", "enjoy", "plate up") is dropped, saving a column on phones. A garnish added at that point keeps it.
- **Prompt check** `npm run eval:cards` (`bench/engineer-cards.eval-run.ts`, `bench/card-recipes.ts`, `vitest.eval.config.mts`): runs the real prompt on 6 tricky recipes or your own export, scores them with `cardQuality()` and writes the cards to `bench/out/`. Never part of `npm test`.
- Cards made with v1 stay as they are; **Remake** makes a v2 one. No database changes.
- Tests: `tests/unit/engineer-card-ai.test.ts`, more in `tests/unit/engineer-card.test.ts`; `security-static` now treats `lib/engineer-card-ai.ts` as server-only.

# Renaming receipt lines (13 Dec 2026)

The review screen after a scan (`app/scan/page.tsx`) makes each line's name clearly editable: a field with ✎, suggestions from your kitchen, **Back to “…”** / Escape to undo, and a per-line *Next time, read “RAW” as “…”* choice.
- `lib/scan.ts`: rows now carry `suggested` (the name before you edited) and `remember`. `remember` starts off when the same receipt text is on several lines (a generic name), so one receipt can't teach a wrong name for all of them. Helpers `isRenamed`, `isGeneric`, `matchKitchen`, `aliasesToSave`.
- Renaming to an item already in your kitchen takes its spelling, category and place, so the purchase tops it up instead of adding a near-duplicate.
- Adding is blocked, with focus on the field, if a ticked line has no name (before, it was silently dropped).
- Receipts saved by the previous version still work (missing fields mean "remember", as before). No database changes.
- Tests: `tests/unit/scan.test.ts`. Checklist: `TESTING.md` section 3b.

# Engineer's card (13 Dec 2026)

Every recipe sheet has a new **Engineer's card** section between Ingredients and Method: the recipe as one
[Cooking for Engineers](https://www.cookingforengineers.com/)-style table (ingredients down the left, each action a box spanning the rows it combines, finished dish in the last column).

| Part | File |
|---|---|
| Card format, checking the AI's answer, table layout (pure, shared by server and app) | `lib/engineer-card.ts` |
| AI route: reads the recipe as the signed-in person, asks Gemini, checks, saves on the recipe | `app/api/recipes/card/route.ts` |
| Section + table in the recipe sheet | `components/engineer-card.tsx`, `components/recipes.tsx` |
| `makeCard()` action | `lib/recipes.ts` |
| `recipes.engineer_card jsonb` (object, max 20 KB) and the `card` AI counter | `supabase/schema.sql`, `supabase/migrations/10_engineer_cards.sql` |
| New daily allowance `card` (30/day, `AI_DAILY_CARDS`) | `lib/ai-limits.ts`, `.env.example` |
| Tests | `tests/unit/engineer-card.test.ts`, `tests/unit/api-recipe-card.test.ts`, `tests/sql/engineer-card.test.ts`, plus the new kind in `ai-limits` / `functions` tests |

**Copy as text / Print** (below the card): `cardAsText()` in `lib/engineer-card.ts` writes it as numbered lines for messages;
`PrintCard` in `components/engineer-card.tsx` draws a light-only copy at the top level of the page, and `app/globals.css` hides everything else on paper while `html.printing-card` is set.

Notes:
- The stored card is never trusted: `readCard()` re-checks it before drawing (any household member can write to a recipe). Loops, reused ingredients and unknown references are dropped.
- Out-of-date detection uses a fingerprint of the ingredients and steps, so editing (by anyone, on any device) shows **Update card** without touching the edit code path.
- Migrations `03` and `05` now also allow the `card` counter, so re-running them after `10` can't fail on existing rows.
- On a database without migration 10, the card is still made and shown, with a warning that it isn't kept.

# What changed (3 passes over Pantrio)

Baseline: 1,604 tests, typecheck clean, `npm audit` 2 vulnerabilities. Now: **1,821 tests**, typecheck clean (also under `--noUnusedLocals`), `npm audit` **0**, production build OK, all 10 pages load with the new CSP and zero violations.

## 1. Reliability
The app already had solid offline sync and a receipt queue, so the work went into the gaps:
- **AI calls** (`lib/gemini.ts`): per-attempt timeout, 3 tries with backoff inside a time budget below each route's `maxDuration`. Before, a hung call burned the person's daily allowance and was then killed by the platform. Timeouts and dropped connections count as "busy" (503 + allowance refunded).
- **Supabase Auth blips** no longer sign people out: they return 503 "try again" instead of 401 "sign in again" (`lib/server-auth.ts`).
- **Allowance**: a failing quota RPC returns a clean 503; give-back is retried once. Taking an allowance is deliberately *not* retried (it could double-count).
- **Every API route** is wrapped so an unexpected crash returns JSON, not an empty 500.
- **Client**: barcode lookup (timeout + one retry), recipe / dictation / photo / command calls (timeouts and plain-language errors instead of "Failed to fetch"), photo clean-up (timeout), storage clean-up route (retries its safe-to-repeat calls).
- Added the `.env.example` the README refers to but the zip lacked.
- **+217 tests** for retry/timeouts, outages, refunds, and every new failure path.

## 2. Security  (full threat list: `SECURITY.md`)
Fixed, by severity: vulnerable `postcss` inside `next` (High advisory) · no default overall AI spend cap (Medium) · no real CSP (Medium) · file type trusted from the client (Low-Med) · unbounded JSON bodies (Low-Med) · prompt text injection via item names/locale (Low) · plus a static test that fails if a secret, an unauthenticated API route, raw HTML or `eval` is ever introduced.
**Behavior change to know about:** `AI_DAILY_LIMIT_ALL_USERS` now defaults to 2,000 calls/day (set `off` to remove).
**Not fixed, by design:** the CSP still needs `'unsafe-inline'` for scripts (Next's inline scripts on static pages), so it contains data theft but doesn't stop injected inline script. See `SECURITY.md` for accepted risks and the Supabase settings only you can change.

## 3. Simplicity
| | Original | Now |
|---|---|---|
| Runtime dependencies | 13 | **11** (`@google/genai`, `clsx` removed) |
| Production packages installed | 88 | **49** |
| All packages (incl. dev) | 208 | **167** |
| App source lines | 18,698 | 18,836 |

The Gemini SDK is replaced by a ~60-line `fetch` call (same requests, and it now times out on the whole answer). Removed dead code (an orphaned `ItemCard` file, 4 unused components/hooks, unused imports), and folded the 5-times-repeated "take allowance → call AI → refund if busy → answer" block into `lib/ai-call.ts`.

**Honest note on "10x":** the dependency tree shrank ~45%, but line count did *not* fall: passes 1 and 2 add real code (retries, CSP, guards), and Task 3 removed ~210 lines net of that. A literal 10x reduction isn't possible without deleting features: most of the 18.8k lines are UI for features the README lists (meal plan alone is 1,500 lines). Biggest remaining optional cuts: `bench/` profiling tools (~435 lines), and splitting `components/meal-plan.tsx`.

## Verified how
Unit + SQL tests (1,821); production build with real Chromium loading all pages under the CSP (plus a negative control proving it blocks exfiltration `fetch`, tracking images and `eval`); the built server answering real HTTP requests (401 with no token, 503 when Supabase Auth is unreachable). **Not verified:** a live Gemini call and a live Supabase project (no keys here), and the build needed a local Google-Fonts stand-in because this sandbox blocks that host; your own build is unaffected.
