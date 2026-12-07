-- =====================================================================
-- Pantrio 01 · Household fixes
-- Run in Supabase -> SQL Editor. Safe to re-run.
-- Every file here is also part of supabase/schema.sql: on a new database just run that.
--
--  * Fixes "DELETE requires a WHERE clause" when joining a household (move_household_data).
--  * Combining items on join keeps shopping-list links.
--  * When someone stops being a member (left, joined elsewhere, removed, account deleted):
--    an empty household is deleted, and a household that lost its owner gets a new one.
--  * One-off repair: ownerless households get an owner; households nobody belongs to are deleted
--    (with their data, which nobody could reach).
-- =====================================================================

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
  if to_regclass('public.meal_plan') is not null then   -- the weekly menu (04_meal_plan.sql)
    update meal_plan set household_id = p_to where household_id = p_from;   -- after recipes, so dishes keep their links
  end if;

  insert into item_aliases (household_id, raw_text, user_id, name, category, location, updated_at)
  select p_to, raw_text, user_id, name, category, location, updated_at
    from item_aliases where household_id = p_from
  on conflict (household_id, raw_text) do nothing;
  delete from item_aliases where household_id = p_from;
end $$;

-- Internal: if a household lost its owner, the longest-standing member takes over
create or replace function public.promote_next_owner(p_household uuid) returns void
language sql security definer set search_path = public as $$
  update household_members set role = 'owner'
   where user_id = (select user_id from household_members
                     where household_id = p_household order by joined_at limit 1)
     and not exists (select 1 from household_members
                      where household_id = p_household and role = 'owner');
$$;

-- Whenever someone stops being a member (left, joined elsewhere, was removed, or deleted their account):
-- an empty household is deleted, and a household that lost its owner gets a new one.
create or replace function public.household_members_after_delete() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if not exists (select 1 from household_members where household_id = old.household_id) then
    delete from households where id = old.household_id;       -- nobody left
  elsif old.role = 'owner' then
    perform public.promote_next_owner(old.household_id);      -- hand over ownership
  end if;
  return null;
end $$;

drop trigger if exists household_members_cleanup on public.household_members;
create trigger household_members_cleanup after delete on public.household_members
  for each row execute function public.household_members_after_delete();

-- Repair households affected before the trigger existed
do $$
declare r record;
begin
  for r in select h.id from public.households h
            where exists     (select 1 from public.household_members m where m.household_id = h.id)
              and not exists (select 1 from public.household_members m where m.household_id = h.id and m.role = 'owner')
  loop
    perform public.promote_next_owner(r.id);
  end loop;

  -- Households nobody belongs to can't be reached by anyone, nor can their data
  delete from public.households h
   where not exists (select 1 from public.household_members m where m.household_id = h.id);
end $$;

revoke all on function public.move_household_data(uuid, uuid)  from public, anon, authenticated;
revoke all on function public.promote_next_owner(uuid)         from public, anon, authenticated;
revoke all on function public.household_members_after_delete() from public, anon, authenticated;
