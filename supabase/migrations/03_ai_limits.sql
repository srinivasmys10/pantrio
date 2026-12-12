-- =====================================================================
-- Pantrio 03 · Daily AI limits
-- Run in Supabase -> SQL Editor. Safe to re-run.
-- Every file here is also part of supabase/schema.sql: on a new database just run that.
--
--  * ai_usage: how many AI calls each person made per day (scan, recipes, command, dictate, card).
--  * ai_quota_take / ai_quota_give_back: used by the server only (service role key).
-- =====================================================================

-- Only the server (service role key) reads or changes this. The app can't see it.
create table if not exists public.ai_usage (
  user_id  uuid not null references auth.users on delete cascade,
  day      date not null,
  kind     text not null check (kind in ('scan', 'recipes', 'command', 'dictate', 'card')),
  calls    int  not null default 0,
  primary key (user_id, day, kind)
);
create index if not exists ai_usage_day_idx on public.ai_usage (day);
-- Databases created before recipe dictation: allow its counter too
alter table public.ai_usage drop constraint if exists ai_usage_kind_check;
alter table public.ai_usage add constraint ai_usage_kind_check check (kind in ('scan', 'recipes', 'command', 'dictate', 'card'));
alter table public.ai_usage enable row level security;   -- no policies on purpose

-- Takes one call from today's allowance. Returns {ok, reason, used, limit, resets_at}.
-- p_global_limit (optional) caps everyone together, so lots of new accounts can't run up the bill.
-- That cap isn't locked across people, so a burst of simultaneous calls can go a few over it.
create or replace function public.ai_quota_take(
  p_user uuid, p_kind text, p_limit int, p_global_limit int default null, p_tz text default 'UTC'
) returns json
language plpgsql security definer set search_path = public as $$
declare
  v_day    date := (now() at time zone p_tz)::date;
  v_resets timestamptz := ((v_day + 1)::timestamp at time zone p_tz);   -- next midnight in p_tz
  v_used   int;
  v_total  int;
begin
  insert into ai_usage (user_id, day, kind) values (p_user, v_day, p_kind)
  on conflict (user_id, day, kind) do nothing;
  -- Locks this person's counter, so two calls at once can't both take the last one
  select calls into v_used from ai_usage where user_id = p_user and day = v_day and kind = p_kind for update;

  if v_used >= p_limit then
    return json_build_object('ok', false, 'reason', 'user', 'used', v_used, 'limit', p_limit, 'resets_at', v_resets);
  end if;

  if p_global_limit is not null then
    select coalesce(sum(calls), 0) into v_total from ai_usage where day = v_day;
    if v_total >= p_global_limit then
      return json_build_object('ok', false, 'reason', 'global', 'used', v_used, 'limit', p_limit, 'resets_at', v_resets);
    end if;
  end if;

  update ai_usage set calls = calls + 1 where user_id = p_user and day = v_day and kind = p_kind;
  delete from ai_usage where user_id = p_user and day < v_day - 90;   -- old counters
  return json_build_object('ok', true, 'used', v_used + 1, 'limit', p_limit, 'resets_at', v_resets);
end $$;

-- Gives a call back when the AI provider was busy (nothing was done, so it shouldn't count)
create or replace function public.ai_quota_give_back(p_user uuid, p_kind text, p_tz text default 'UTC') returns void
language sql security definer set search_path = public as $$
  update ai_usage set calls = greatest(0, calls - 1)
   where user_id = p_user and kind = p_kind and day = (now() at time zone p_tz)::date;
$$;

revoke all on function public.ai_quota_take(uuid, text, int, int, text) from public, anon, authenticated;
revoke all on function public.ai_quota_give_back(uuid, text, text)      from public, anon, authenticated;
grant execute on function public.ai_quota_take(uuid, text, int, int, text) to service_role;   -- server only
grant execute on function public.ai_quota_give_back(uuid, text, text)      to service_role;
