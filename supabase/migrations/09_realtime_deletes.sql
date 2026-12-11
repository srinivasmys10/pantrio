-- 09 · Live deletes go only to the household they happened in (instead of to every signed-in device).
-- Safe to run again. Needs: 01. Run it BEFORE deploying the app version that listens on household:<id>.

-- Supabase can't filter DELETE events in postgres_changes (row security doesn't apply to them), so the
-- app used to receive every delete from every household. Instead, each delete statement now posts ONE
-- message per household to the private Realtime topic "household:<id>", which only that household's
-- members may listen to. The message carries the table and the deleted ids (no row contents);
-- ids is null for big deletes (and for members), meaning "reload".
create or replace function public.broadcast_deletes() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  r record;
begin
  if tg_table_name = 'household_members' then
    for r in select distinct household_id from gone where household_id is not null loop
      perform realtime.send(jsonb_build_object('table', tg_table_name, 'ids', null), 'deleted', 'household:' || r.household_id, true);
    end loop;
  else
    for r in select household_id, count(*) as n, jsonb_agg(id) as ids from gone where household_id is not null group by household_id loop
      perform realtime.send(
        jsonb_build_object('table', tg_table_name, 'ids', case when r.n <= 200 then r.ids end),
        'deleted', 'household:' || r.household_id, true);
    end loop;
  end if;
  return null;
exception when others then
  raise warning 'broadcast_deletes on %: %', tg_table_name, sqlerrm; -- a missed live update must never block a delete
  return null;
end $$;
revoke all on function public.broadcast_deletes() from public, anon, authenticated;

do $$
declare
  t text;
begin
  if to_regprocedure('realtime.send(jsonb,text,text,boolean)') is null or to_regclass('realtime.messages') is null then
    raise notice 'Realtime broadcast is not available here; deletes from other devices show up on the next refresh instead.';
    return;
  end if;

  -- One statement deleting 40 rows sends one message, not 40.
  foreach t in array array['items', 'recipes', 'shopping_list', 'meal_plan', 'household_members'] loop
    execute format('drop trigger if exists broadcast_deletes on public.%I', t);
    execute format('create trigger broadcast_deletes after delete on public.%I referencing old table as gone '
                   'for each statement execute function public.broadcast_deletes()', t);
  end loop;

  -- Only members can listen to their household's topic (checked when the app joins the channel).
  execute 'drop policy if exists "household broadcasts" on realtime.messages';
  execute $p$create policy "household broadcasts" on realtime.messages for select to authenticated
    using (realtime.messages.extension = 'broadcast'
           and (select realtime.topic()) = 'household:' || (select public.my_household_id())::text)$p$;
end $$;
