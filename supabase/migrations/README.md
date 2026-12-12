# Database updates

`supabase/schema.sql` is the whole database: run it on a new project, or again on an existing one
(it's safe to re-run and upgrades older databases). It includes everything in this folder.

These files are the same changes split up, for a database you set up before 7 Dec 2026 and don't
want to re-run the whole schema on. Run them in Supabase -> SQL Editor, **in order**. Each one is safe
to run again.

| File | What it changes | Needs |
|---|---|---|
| `01_household_fixes.sql` | Fixes "DELETE requires a WHERE clause" when joining; owner hand-over and clean-up when members leave | – |
| `02_receipt_photos.sql` | Receipt photo access by household, photo clean-up when receipts are deleted, upload limits | – |
| `03_ai_limits.sql` | Daily AI limits per person | – |
| `04_meal_plan.sql` | This week's menu | 01 |
| `05_own_recipes.sql` | Dictated and photographed recipes | 03, 04 |
| `06_security_hardening.sql` | Security fixes from the 7 Dec review | 02 |
| `07_rotate_invite_on_remove.sql` | Removing a member also changes the invite code, so they can't rejoin with the old one | 01 |
| `08_performance.sql` | Missing indexes (receipts with many lines and deleting items were reading whole tables) and a nightly clean-up of `applied_ops` | – |
| `09_realtime_deletes.sql` | Live updates for deletes go only to the household they happened in. Run it before deploying the matching app version | 01 |
| `10_engineer_cards.sql` | Engineer's cards on recipes ("Cooking for Engineers" tables) and their daily AI counter | 03 |

Already ran some of the earlier versions (`household-fixes.sql`, `receipt-photos-fix.sql`, `ai-limits.sql`,
`meal-plan.sql`, `recipe-dictation.sql`, `recipe-photos.sql`)? Run all of them here anyway, in order: they're
the final versions and include everything those did. `fix-join-household.sql` and `recipe-dictation.sql`
aren't here because 01 and 05 contain them.

After `02` (or `06`), the last line shows how many receipt photos are queued for deletion. They're removed
by `/api/storage-cleanup` (daily on Vercel, and after someone joins a household). Check the number looks
right first: deleted photos can't be recovered.
