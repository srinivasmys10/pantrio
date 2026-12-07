-- =====================================================================
-- Pantrio 04 · Weekly menu
-- Run in Supabase -> SQL Editor. Safe to re-run · Needs 01.
-- Every file here is also part of supabase/schema.sql: on a new database just run that.
--
--  * meal_plan: one row per dish on a day, shared by the household (access rules + live updates).
--  * Joining a household with "Bring my items" brings the menu along.
--  * Recipe ideas on the menu (and your own recipes) are never removed by the 8-week clean-up.
-- =====================================================================

create table if not exists public.meal_plan (
  id            uuid primary key default gen_random_uuid(),
  household_id  uuid not null default public.my_household_id() references public.households on delete cascade,
  day           date not null,                                           -- a calendar day, no time: the same for everyone
  meals         text[] not null default '{lunch,dinner}'                 -- not chosen = one dish for lunch and dinner
                check (cardinality(meals) between 1 and 3 and meals <@ array['breakfast', 'lunch', 'dinner']),
  kind          text not null default 'recipe' check (kind in ('recipe', 'custom', 'leftovers', 'eating_out')),
  recipe_id     uuid references public.recipes on delete set null,      -- the dish stays if the recipe is deleted
  title         text not null check (char_length(title) between 1 and 120),  -- copied, so the plan reads right without the recipe
  emoji         text,
  note          text check (char_length(note) <= 200),
  position      int not null default 0,                                  -- order within the day
  cook_id       uuid references auth.users on delete set null,           -- who's cooking (later)
  cooked_at     timestamptz,                                             -- when someone said "I cooked this" (later)
  added_by      uuid default auth.uid() references auth.users on delete set null,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);
create index if not exists meal_plan_household_day_idx on public.meal_plan (household_id, day);
create index if not exists meal_plan_recipe_idx on public.meal_plan (recipe_id) where recipe_id is not null;

drop trigger if exists meal_plan_touch on public.meal_plan;
create trigger meal_plan_touch before update on public.meal_plan
  for each row execute function public.touch_updated_at();

-- A dish can only link to a recipe from its own household (otherwise it's kept as a plain dish)
create or replace function public.meal_plan_check_recipe() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.recipe_id is not null
     and not exists (select 1 from recipes r where r.id = new.recipe_id and r.household_id = new.household_id) then
    new.recipe_id := null;
  end if;
  return new;
end $$;

drop trigger if exists meal_plan_check_recipe on public.meal_plan;
create trigger meal_plan_check_recipe before insert or update of recipe_id, household_id on public.meal_plan
  for each row execute function public.meal_plan_check_recipe();

alter table public.meal_plan enable row level security;
drop policy if exists "household meal plan" on public.meal_plan;
create policy "household meal plan" on public.meal_plan for all to authenticated
  using (household_id = (select public.my_household_id()))
  with check (household_id = (select public.my_household_id()));

do $$
begin
  alter publication supabase_realtime add table public.meal_plan;
exception when duplicate_object then null;
end $$;

-- Your own recipes (dictated, typed or from a photo), as opposed to suggested ideas
alter table public.recipes add column if not exists source text not null default 'ai';
alter table public.recipes drop constraint if exists recipes_source_check;
alter table public.recipes add constraint recipes_source_check check (source in ('ai', 'dictated', 'photo'));

-- Internal: move one household's data into another, combining items with the same name and storage spot
create or replace function public.move_household_data(p_from uuid, p_to uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  create temp table if not exists _pp_merge (old_id uuid primary key, target_id uuid not null) on commit drop;
  truncate _pp_merge;   -- not `delete from _pp_merge;`: Supabase's pg_safeupdate rejects DELETE without WHERE

  insert into _pp_merge (old_id, target_id)
  select distinct on (o.id) o.id, t.id
  from items o
  join items t
    on t.household_id = p_to
   and t.location = o.location
   and lower(btrim(t.name)) = lower(btrim(o.name))
  where o.household_id = p_from
  order by o.id, t.created_at;

  update items t
     set quantity    = t.quantity + s.qty,
         expiry_date = least(t.expiry_date, s.expiry)       -- earliest use-by wins (least() ignores nulls)
    from (select m.target_id, sum(o.quantity) as qty, min(o.expiry_date) as expiry
            from _pp_merge m join items o on o.id = m.old_id
           group by m.target_id) s
   where t.id = s.target_id;

  update purchases p set item_id = m.target_id from _pp_merge m where p.item_id = m.old_id;
  update shopping_list s set item_id = m.target_id from _pp_merge m where s.item_id = m.old_id;
  delete from items where id in (select old_id from _pp_merge);

  update items     set household_id = p_to where household_id = p_from;
  update receipts  set household_id = p_to where household_id = p_from;
  update purchases set household_id = p_to where household_id = p_from;
  update shopping_list set household_id = p_to where household_id = p_from;
  update recipes set household_id = p_to where household_id = p_from;
  update meal_plan set household_id = p_to where household_id = p_from;   -- after recipes, so dishes keep their links

  insert into item_aliases (household_id, raw_text, user_id, name, category, location, updated_at)
  select p_to, raw_text, user_id, name, category, location, updated_at
    from item_aliases where household_id = p_from
  on conflict (household_id, raw_text) do nothing;
  delete from item_aliases where household_id = p_from;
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

revoke all on function public.meal_plan_check_recipe()        from public, anon, authenticated;
revoke all on function public.move_household_data(uuid, uuid) from public, anon, authenticated;
