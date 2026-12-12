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
