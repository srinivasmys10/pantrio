-- =====================================================================
-- Pantrio 05 · Your own recipes (dictated and from photos)
-- Run in Supabase -> SQL Editor. Safe to re-run · Needs 03 and 04.
-- Every file here is also part of supabase/schema.sql: on a new database just run that.
--
--  * recipes.source: 'ai' (suggested idea), 'dictated' or 'photo' (your own recipes, always kept).
--  * Dictation and photos share the 'dictate' daily AI counter.
-- =====================================================================

-- Your own recipes (dictated, typed or from a photo), as opposed to suggested ideas
alter table public.recipes add column if not exists source text not null default 'ai';
alter table public.recipes drop constraint if exists recipes_source_check;
alter table public.recipes add constraint recipes_source_check check (source in ('ai', 'dictated', 'photo'));

do $$
begin
  if to_regclass('public.ai_usage') is not null then
    alter table public.ai_usage drop constraint if exists ai_usage_kind_check;
    alter table public.ai_usage add constraint ai_usage_kind_check check (kind in ('scan', 'recipes', 'command', 'dictate', 'card'));
  end if;
end $$;

-- Deletes recipe ideas that weren't saved, 8 weeks after they were suggested, unless they're on the menu. Returns how many.
create or replace function public.purge_old_recipes() returns int
language sql security definer set search_path = public as $$
  with gone as (
    delete from recipes where not saved and created_at < now() - interval '56 days'
      and source = 'ai'                                                            -- your own recipes are never cleaned up
      and not exists (select 1 from meal_plan m where m.recipe_id = recipes.id)   -- planned dishes keep their recipe
    returning 1
  )
  select count(*)::int from gone
$$;
