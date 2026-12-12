# Pantrio security review

Scope: the whole repository (Next.js app, 6 API routes, Supabase schema/RLS, service worker). Method: read the server code and SQL, ran `npm audit`, then verified the fixes with unit tests and a real production build loaded in Chromium.

**Overall:** the codebase was already carefully built (Row Level Security on every table, pinned `search_path` and explicit grants on every SQL function, token checks before any AI call, validated AI output, constant-time secret comparison). The findings below are the gaps that were left. Nothing critical was found.

## Threats, by severity

| # | Severity | Threat | Status |
|---|---|---|---|
| 1 | **High** (advisory) | `next` bundled a vulnerable `postcss` (4 advisories: XSS via `</style>`, arbitrary `.map` file read). Needs attacker-controlled CSS at build time, so practical risk is low, but it is the one `npm audit` finding. | **Fixed.** `overrides` pins `postcss ^8.5.35`; `npm audit` now reports 0 vulnerabilities. |
| 2 | **Medium** | **AI bill drain.** Sign-up is open and the all-users cap defaulted to *unlimited*, so many accounts × per-user limits had no ceiling. | **Fixed.** Default overall cap 2,000 AI calls/day. Change with `AI_DAILY_LIMIT_ALL_USERS`; `off` removes it deliberately. A typo keeps the default. |
| 3 | **Medium** | **No real Content-Security-Policy.** Only framing/`base-uri`/`form-action` were restricted, so an injected script could send data anywhere. | **Fixed (partially, by design).** Production CSP limits connections, images, fonts, workers and objects to Pantrio, your Supabase project and Open Food Facts; blocks `eval`. Verified on all 10 pages with zero violations, and a test confirmed outbound `fetch`, tracking-pixel images and `eval` are blocked. **Limit:** `script-src` still needs `'unsafe-inline'` (Next's own inline scripts, static pages), so injected *inline* script is not stopped. |
| 4 | **Low–Med** | **Files trusted by declared type.** Any file labelled `image/jpeg` was forwarded to the AI and counted against the person's allowance. | **Fixed.** Files are identified from their own first bytes (JPEG/PNG/WebP/HEIC/HEIF); the *real* type is sent to the AI; non-photos get 415 before any allowance is used. |
| 5 | **Low–Med** | **Unbounded JSON bodies** parsed before any check. | **Fixed.** 413 above 16 KB (recipes), 100 KB (command), 256 KB (dictation), checked before parsing. |
| 6 | **Low** | **Prompt injection via item names, recipe titles and locale.** A household member's item name containing a newline could start a fake "Rules:" section in another member's prompt. Impact is small (AI output is validated; members can already write recipes directly via RLS), but it is cheap to close. | **Fixed.** All user text entering prompts is flattened to one line; `locale` must be a real language tag, else `en-AU`. |
| 7 | **Low** | **Auth outage looked like "signed out".** Supabase Auth failing returned 401, prompting a needless re-login. | **Fixed** in the reliability pass (503 "try again"). |
| 8 | **Low** | **Server secrets could drift into browser code** in a future edit. | **Guarded.** `tests/unit/security-static.test.ts` fails if a secret name or server-only module appears outside API routes/server libs, if an API route lacks an auth check, or if raw HTML/`eval` is introduced. |
| 9 | Info | `COOP` header missing. | **Added** `Cross-Origin-Opener-Policy: same-origin`. |

## Checked and already fine

- **RLS / SQL:** every table has RLS; all `security definer` functions pin `search_path`; internal functions are revoked from `public/anon/authenticated`; AI quota functions are `service_role` only; storage access follows the receipt's household.
- **Auth:** local JWT check verifies HMAC with a timing-safe compare, expiry, `role` and `aud`; unknown algorithms are delegated to Supabase, never trusted.
- **Cron/clean-up route:** `CRON_SECRET` compared in constant time; only removes files already queued for deletion; errors don't leak table names.
- **XSS:** no `innerHTML` from data; product photo URLs must be `https:` and load with `referrerPolicy="no-referrer"`.
- **Transport/headers:** HSTS, `nosniff`, `X-Frame-Options: DENY`, strict referrer policy, camera/mic limited to self.

## Accepted risks (not changed)

- **Invite codes** are 10 characters from 31 symbols (~49 bits) and `preview_invite` isn't rate-limited. Guessing is infeasible at network speed; a per-user attempt limit would need a new table, so it was left.
- **Sessions live in `localStorage`** (Supabase default), so any XSS could read them; this is why the CSP matters.
- **`SUPABASE_JWT_SECRET` (optional)** makes tokens valid until expiry (≈1 h) even after sign-out elsewhere. This trade-off is documented in `lib/server-auth.ts`.
- **`purge_old_recipes()`** is callable by any signed-in user but only deletes already-expired, unsaved AI ideas, so it is harmless.
- **JWT `iss` isn't checked** locally. Adding it risks locking everyone out when the configured URL and the token issuer differ (e.g. `localhost` vs `127.0.0.1`), and secrets are per-project, so it adds little.

## Actions for you (can't be done in code)

1. Turn **email confirmation back on** in Supabase and set a **minimum password length of 8+** / leaked-password protection.
2. Set `CRON_SECRET` and `SUPABASE_SERVICE_ROLE_KEY` in hosting settings only (never `NEXT_PUBLIC_`). See `.env.example`.
3. Decide your own `AI_DAILY_LIMIT_ALL_USERS` to match your budget.
4. Re-run `npm audit` periodically; the `postcss` override can be dropped once `next` ships a fixed copy.
