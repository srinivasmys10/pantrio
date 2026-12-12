-- =====================================================================
-- Pantrio 10 · Engineer's cards ("Cooking for Engineers" recipe cards)
-- Run in Supabase -> SQL Editor. Safe to re-run · Needs 03.
-- Every file here is also part of supabase/schema.sql: on a new database just run that.
--
--  * recipes.engineer_card: the recipe as one table (lib/engineer-card.ts), shared with the household.
--  * ai_usage: allows the new 'card' daily AI counter.
-- =====================================================================

alter table public.recipes add column if not exists engineer_card jsonb;
alter table public.recipes drop constraint if exists recipes_engineer_card_check;
alter table public.recipes add constraint recipes_engineer_card_check
  check (engineer_card is null or (jsonb_typeof(engineer_card) = 'object' and octet_length(engineer_card::text) <= 20000));

do $$
begin
  if to_regclass('public.ai_usage') is not null then
    alter table public.ai_usage drop constraint if exists ai_usage_kind_check;
    alter table public.ai_usage add constraint ai_usage_kind_check check (kind in ('scan', 'recipes', 'command', 'dictate', 'card'));
  end if;
end $$;
