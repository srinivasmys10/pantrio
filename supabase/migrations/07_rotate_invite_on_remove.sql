-- =====================================================================
-- Pantrio 07 · Removing a member now changes the invite code
-- Run in Supabase -> SQL Editor. Safe to re-run · Needs 01.
-- Every file here is also part of supabase/schema.sql: on a new database just run that.
--
--  * Before: the owner removed someone, but the invite code stayed the same, so the removed
--    person (or anyone they had shared the code or link with) could rejoin straight away.
--  * Now: remove_member() also makes a new invite code, in the same step, and returns it.
--    Codes the owner already handed out stop working, so they need to share the new one.
--  * The return type changes (void -> text), so the old function is dropped first.
-- =====================================================================

-- Removing someone also changes the invite code. They (and anyone they shared the code or link with)
-- already know the old one, and it would let them straight back in. Returns the new code.
drop function if exists public.remove_member(uuid);   -- the return type changed from void
create or replace function public.remove_member(p_user_id uuid) returns text
language plpgsql security definer set search_path = public as $$
declare
  v_hid  uuid := public.my_household_id();
  v_code text;
begin
  if not exists (select 1 from household_members where user_id = auth.uid() and role = 'owner') then
    raise exception 'Only the household owner can remove members.';
  end if;
  if p_user_id = auth.uid() then raise exception 'Use "Leave household" to remove yourself.'; end if;
  delete from household_members where user_id = p_user_id and household_id = v_hid;
  if not found then raise exception 'That person isn''t in your household.'; end if;
  update households set invite_code = public.new_invite_code() where id = v_hid
  returning invite_code into v_code;
  return v_code;
end $$;

revoke all on function public.remove_member(uuid) from public, anon;
grant execute on function public.remove_member(uuid) to authenticated;
