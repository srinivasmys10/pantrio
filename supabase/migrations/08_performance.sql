-- 08 · Performance: indexes the database was missing, and a nightly clean-up of applied_ops.
-- Safe to run again. Needs: nothing.
--
-- Why: every purchase row runs refresh_item_usage(), which looks up purchases by item_id. The only
-- index starting with item_id was dropped when households arrived, so each lookup read the WHOLE
-- purchases table (all households: the function bypasses row security). A 40-line receipt did that
-- 40 times. Deleting an item or receipt also scanned the tables that point at it ("on delete set null").

create index if not exists purchases_item_date_idx on public.purchases (item_id, purchased_on desc) where item_id is not null;
create index if not exists purchases_receipt_idx  on public.purchases (receipt_id) where receipt_id is not null;
create index if not exists shopping_list_item_idx on public.shopping_list (item_id) where item_id is not null;
create index if not exists items_receipt_idx      on public.items (receipt_id) where receipt_id is not null;
create index if not exists applied_ops_applied_idx on public.applied_ops (applied_at);

-- applied_ops remembers every quantity change ever sent, so a retry is never counted twice. It only
-- needs to remember long enough for a phone that was offline to catch up: 90 days is plenty.
do $$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.unschedule(jobid) from cron.job where jobname = 'pantrio-applied-ops';
    perform cron.schedule('pantrio-applied-ops', '27 3 * * *',
      $job$delete from public.applied_ops where applied_at < now() - interval '90 days'$job$);
  end if;
exception when others then
  raise notice 'Could not schedule the applied_ops clean-up (%). Run it by hand now and then: delete from public.applied_ops where applied_at < now() - interval ''90 days'';', sqlerrm;
end $$;
