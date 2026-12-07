-- =====================================================================
-- Pantrio 06 · Security fixes from the 7 Dec review
-- Run in Supabase -> SQL Editor. Safe to re-run · Needs 02.
-- Every file here is also part of supabase/schema.sql: on a new database just run that.
--
--  * Deleting a receipt can no longer queue another household's photo for deletion
--    (image_path is editable, so it's no longer trusted as a path to delete).
--  * Photo access rules answer yes/no only, so they can't reveal which household a receipt is in.
--  * Receipt photos bucket: images only, 8 MB max.
--  * Links between rows (purchase -> item, shopping list -> item, item/purchase -> receipt) must
--    stay inside one household; unknown links are dropped.
-- 02_receipt_photos.sql already includes the photo changes, so running both is fine.
-- =====================================================================

insert into storage.buckets (id, name, public)
values ('receipts', 'receipts', false)
on conflict (id) do nothing;

-- Photos only, at most 8 MB each (the app uploads compressed JPEGs of about 1 MB)
update storage.buckets
   set file_size_limit = 8388608,
       allowed_mime_types = array['image/jpeg', 'image/png', 'image/webp', 'image/heic', 'image/heif']
 where id = 'receipts';

-- The receipt a photo belongs to, from its file name.
-- Works for "<receipt_id>.jpg" and for "<user_id>/<receipt_id>.jpg" (photos from earlier versions).
create or replace function public.receipt_file_id(p_name text) returns uuid
language sql immutable set search_path = public as $$
  select substring(p_name from '([0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12})\.jpg$')::uuid
$$;

-- Internal (clean-up only): which household a photo belongs to, or null if its receipt is gone.
create or replace function public.receipt_file_household(p_name text) returns uuid
language sql stable security definer set search_path = public as $$
  select r.household_id from public.receipts r where r.id = public.receipt_file_id(p_name)
$$;

-- For the access rules: is this photo's receipt in your household? Access follows the receipt,
-- so a photo moves with its receipt when someone joins and brings their items.
-- Answers yes or no only, so it can't be used to find out which household a receipt is in.
create or replace function public.can_access_receipt_file(p_name text) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.receipts r
     where r.id = public.receipt_file_id(p_name)
       and r.household_id = public.my_household_id()
  )
$$;

drop policy if exists "own receipt files" on storage.objects;
drop policy if exists "household receipt files" on storage.objects;
drop policy if exists "household receipt uploads" on storage.objects;
drop policy if exists "household receipt deletes" on storage.objects;

-- Everyone in the household can see and delete its receipt photos
create policy "household receipt files" on storage.objects for select to authenticated
  using (bucket_id = 'receipts' and public.can_access_receipt_file(name));
create policy "household receipt deletes" on storage.objects for delete to authenticated
  using (bucket_id = 'receipts' and public.can_access_receipt_file(name));
-- New photos: named after a receipt in your household, nothing else
create policy "household receipt uploads" on storage.objects for insert to authenticated
  with check (bucket_id = 'receipts'
              and name ~ '^[0-9a-f-]{36}\.jpg$'
              and public.can_access_receipt_file(name));

-- Photos waiting to be deleted. Files can only be removed through the Storage API, so the database
-- lists them here and /api/storage-cleanup removes them. The app itself can't read this table.
create table if not exists public.storage_trash (
  path        text primary key,
  trashed_at  timestamptz not null default now()
);
alter table public.storage_trash enable row level security;

-- A deleted receipt (by hand, "Start fresh", or its household being deleted) takes its photo with it.
-- Only that receipt's own photo: image_path can be edited from the app, so it's never trusted
-- as a path to delete (otherwise it could point at another household's photo).
create or replace function public.receipts_trash_photo() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  insert into storage_trash (path) values (old.id::text || '.jpg') on conflict (path) do nothing;
  if old.image_path is not null and public.receipt_file_id(old.image_path) = old.id
     and old.image_path ~ '^([0-9a-f-]{36}/)?[0-9a-f-]{36}\.jpg$' then
    insert into storage_trash (path) values (old.image_path) on conflict (path) do nothing;
  end if;
  return null;
end $$;

drop trigger if exists receipts_trash_photo on public.receipts;
create trigger receipts_trash_photo after delete on public.receipts
  for each row execute function public.receipts_trash_photo();

-- Photos whose receipt was deleted before this existed
insert into public.storage_trash (path)
select o.name from storage.objects o
 where o.bucket_id = 'receipts' and public.receipt_file_household(o.name) is null
on conflict (path) do nothing;

-- Links between rows stay inside one household. Someone could otherwise point their purchase or
-- shopping-list entry at another household's item or receipt (if they knew its id), and the usage
-- learning would then change that household's item. Unknown links are dropped (set to null).
-- Only checked for changes made through the app (API role 'authenticated'); the internal functions
-- that move data between households run as the database owner and skip it.
-- Runs as the caller, so the lookups only see the caller's own household anyway.
create or replace function public.keep_links_in_household() returns trigger
language plpgsql set search_path = public as $$
begin
  if current_user not in ('authenticated', 'anon') then
    return new;
  end if;

  if tg_table_name in ('purchases', 'shopping_list') then
    if new.item_id is not null
       and not exists (select 1 from items i where i.id = new.item_id and i.household_id = new.household_id) then
      new.item_id := null;
    end if;
  end if;

  if tg_table_name in ('purchases', 'items') then
    if new.receipt_id is not null
       and not exists (select 1 from receipts r where r.id = new.receipt_id and r.household_id = new.household_id) then
      new.receipt_id := null;
    end if;
  end if;

  return new;
end $$;

drop trigger if exists keep_links_in_household on public.purchases;
create trigger keep_links_in_household before insert or update of item_id, receipt_id, household_id on public.purchases
  for each row execute function public.keep_links_in_household();
drop trigger if exists keep_links_in_household on public.shopping_list;
create trigger keep_links_in_household before insert or update of item_id, household_id on public.shopping_list
  for each row execute function public.keep_links_in_household();
drop trigger if exists keep_links_in_household on public.items;
create trigger keep_links_in_household before insert or update of receipt_id, household_id on public.items
  for each row execute function public.keep_links_in_household();

revoke all on function public.receipts_trash_photo()          from public, anon, authenticated;
revoke all on function public.receipt_file_household(text)    from public, anon, authenticated;   -- clean-up only
revoke all on function public.can_access_receipt_file(text)   from public, anon;
revoke all on function public.receipt_file_id(text)           from public, anon;
grant execute on function public.can_access_receipt_file(text) to authenticated;   -- used by the storage policies
grant execute on function public.receipt_file_id(text)         to authenticated;
revoke all on function public.keep_links_in_household()     from public, anon, authenticated;

-- How many photos are queued for deletion (removed by /api/storage-cleanup)
select count(*) as photos_to_delete from public.storage_trash;
