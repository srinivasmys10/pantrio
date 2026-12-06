-- =====================================================================
-- Pantrio database. Paste this WHOLE file into Supabase -> SQL Editor -> Run.
-- Safe to re-run, and it upgrades databases created by earlier versions
-- (existing data is moved into a personal household for each user).
-- =====================================================================

create extension if not exists pg_trgm;   -- fuzzy search ("tomatos" ~ "Tomatoes")

-- =====================================================================
-- 1. Households: everyone in a household shares one inventory
-- =====================================================================

-- 10-character invite codes without look-alike characters (no 0/O, 1/I/L)
create or replace function public.new_invite_code() returns text
language sql volatile set search_path = public as $$
  select string_agg(substr('ABCDEFGHJKMNPQRSTUVWXYZ23456789', (get_byte(b, i) % 31) + 1, 1), '' order by i)
  from (select decode(replace(gen_random_uuid()::text, '-', ''), 'hex') as b) s,
       unnest(array[0, 1, 2, 3, 4, 5, 7, 9, 10, 11]) as i   -- skip the fixed uuid version/variant bytes
$$;

create or replace function public.normalize_invite_code(p_code text) returns text
language sql immutable as $$
  select upper(regexp_replace(coalesce(p_code, ''), '[^A-Za-z0-9]', '', 'g'))
$$;

create table if not exists public.households (
  id           uuid primary key default gen_random_uuid(),
  name         text not null check (char_length(name) between 1 and 60),
  invite_code  text not null unique default public.new_invite_code(),
  created_by   uuid references auth.users on delete set null,
  created_at   timestamptz not null default now()
);

-- One household per person at a time
create table if not exists public.household_members (
  user_id       uuid primary key references auth.users on delete cascade,
  household_id  uuid not null references public.households on delete cascade,
  role          text not null default 'member' check (role in ('owner', 'member')),
  display_name  text,
  email         text,
  joined_at     timestamptz not null default now()
);
create index if not exists household_members_household_idx on public.household_members (household_id);

-- The caller's household. Used by every access rule below.
create or replace function public.my_household_id() returns uuid
language sql stable security definer set search_path = public as $$
  select household_id from public.household_members where user_id = auth.uid()
$$;

-- =====================================================================
-- 2. Data tables
-- =====================================================================
create table if not exists public.receipts (
  id            uuid primary key default gen_random_uuid(),
  household_id  uuid references public.households on delete cascade,
  user_id       uuid default auth.uid() references auth.users on delete set null,   -- who scanned it
  store         text,
  purchased_at  date,
  total         numeric(10,2),
  image_path    text,                -- path inside the private "receipts" storage bucket
  raw           jsonb,               -- what the AI returned, for debugging / re-processing
  created_at    timestamptz not null default now()
);

create table if not exists public.items (
  id             uuid primary key default gen_random_uuid(),
  household_id   uuid references public.households on delete cascade,
  user_id        uuid default auth.uid() references auth.users on delete set null,  -- who added it
  name           text not null check (char_length(name) between 1 and 120),
  category       text not null default 'Other',
  quantity       numeric(10,2) not null default 1 check (quantity >= 0),
  unit           text,
  location       text not null default 'pantry' check (location in ('fridge','freezer','pantry','other')),
  low_threshold  numeric(10,2) not null default 0,   -- "low" when quantity <= this (0 = only flag when out)
  purchase_date  date default current_date,
  expiry_date    date,
  barcode        text,
  receipt_id     uuid references public.receipts on delete set null,
  last_store     text,
  last_price     numeric(10,2) check (last_price >= 0),
  tracking       text check (tracking in ('perishable', 'staple', 'count')),  -- null = automatic from category & size
  level          numeric(3,2) check (level between 0 and 1),               -- staples: 1 Full, 0.5 Half, 0.25 Low, 0 Out
  confirmed_at   timestamptz,                                              -- last time someone confirmed what's left
  usage_days     numeric(6,1),                                             -- typical days between purchases (learned)
  usage_samples  int not null default 0,                                   -- how many gaps that's based on
  list_dismissed_at timestamptz,                                           -- removed from the list by hand
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now()
);

-- "BNLS CHKN BRST" -> "Chicken Breast", learned per household
create table if not exists public.item_aliases (
  household_id  uuid references public.households on delete cascade,
  user_id       uuid default auth.uid() references auth.users on delete set null,
  raw_text      text not null,
  name          text not null,
  category      text,
  location      text,
  updated_at    timestamptz not null default now()
);

-- Purchase history: one row per receipt line or manual add
create table if not exists public.purchases (
  id            uuid primary key default gen_random_uuid(),
  household_id  uuid references public.households on delete cascade,
  user_id       uuid default auth.uid() references auth.users on delete set null,   -- who bought it
  item_id       uuid references public.items on delete set null,   -- history survives deleting the item
  item_name     text not null,
  category      text,                                               -- copied from the item, for the spending dashboard
  store         text,
  quantity      numeric(10,2) not null default 1 check (quantity >= 0),
  unit          text,
  unit_price    numeric(10,2) check (unit_price >= 0),            -- per pack, or per kg
  total_price   numeric(10,2) check (total_price >= 0),           -- whole line
  purchased_on  date not null default current_date,
  receipt_id    uuid references public.receipts on delete set null,
  created_at    timestamptz not null default now()
);

-- Offline sync: ids of quantity changes already applied (so retries never count twice)
create table if not exists public.applied_ops (
  op_id      uuid primary key,
  user_id    uuid not null default auth.uid() references auth.users on delete cascade,
  applied_at timestamptz not null default now()
);

-- Shared shopping list
create table if not exists public.shopping_list (
  id            uuid primary key default gen_random_uuid(),
  household_id  uuid not null default public.my_household_id() references public.households on delete cascade,
  added_by      uuid default auth.uid() references auth.users on delete set null,
  item_id       uuid references public.items on delete set null,       -- linked inventory item, if any
  name          text not null check (char_length(name) between 1 and 120),
  quantity      numeric(10,2) not null default 1 check (quantity > 0),
  note          text,
  checked       boolean not null default false,                         -- ticked off / in the trolley
  auto_key      text,                                                   -- set when added automatically (item finished)
  created_at    timestamptz not null default now()
);

-- Recipe ideas. Unsaved ones are deleted 8 weeks after they were suggested (see purge_old_recipes).
create table if not exists public.recipes (
  id            uuid primary key default gen_random_uuid(),
  household_id  uuid not null default public.my_household_id() references public.households on delete cascade,
  created_by    uuid default auth.uid() references auth.users on delete set null,
  batch_id      uuid not null,                                  -- ideas suggested together
  title         text not null check (char_length(title) between 1 and 120),
  summary       text,
  emoji         text,
  minutes       int check (minutes between 1 and 600),
  servings      int check (servings between 1 and 20),
  ingredients   jsonb not null default '[]'::jsonb,             -- [{ name, amount, item_id, item_name, basic, optional }]
  steps         jsonb not null default '[]'::jsonb,             -- ["Heat the oil…", …]
  tags          text[] not null default '{}',
  based_on      text[] not null default '{}',                   -- fresh items the ideas were made for
  saved         boolean not null default false,                 -- saved = kept forever
  saved_by      uuid references auth.users on delete set null,
  saved_at      timestamptz,
  cooked_count  int not null default 0,                          -- times someone said "I cooked this"
  last_cooked_at timestamptz,
  created_at    timestamptz not null default now()
);

-- =====================================================================
-- 3. Upgrade tables created by earlier versions
-- =====================================================================
alter table public.items
  add column if not exists last_store text,
  add column if not exists last_price numeric(10,2) check (last_price >= 0);

alter table public.purchases add column if not exists category text;

alter table public.items
  add column if not exists tracking text check (tracking in ('perishable', 'staple', 'count')),
  add column if not exists level numeric(3,2) check (level between 0 and 1),
  add column if not exists confirmed_at timestamptz,
  add column if not exists usage_days numeric(6,1),
  add column if not exists usage_samples int not null default 0,
  add column if not exists list_dismissed_at timestamptz;

alter table public.shopping_list add column if not exists auto_key text;

-- Product photos from barcode scans
alter table public.items add column if not exists image_url text;
create index if not exists items_household_barcode_idx on public.items (household_id, barcode) where barcode is not null;

alter table public.recipes
  add column if not exists cooked_count int not null default 0,
  add column if not exists last_cooked_at timestamptz;

alter table public.item_aliases drop constraint if exists item_aliases_pkey;

alter table public.items        add column if not exists household_id uuid references public.households on delete cascade;
alter table public.receipts     add column if not exists household_id uuid references public.households on delete cascade;
alter table public.purchases    add column if not exists household_id uuid references public.households on delete cascade;
alter table public.item_aliases add column if not exists household_id uuid references public.households on delete cascade;

-- user_id now means "added by". Data stays in the household when that person deletes their account.
alter table public.items        alter column user_id drop not null;
alter table public.receipts     alter column user_id drop not null;
alter table public.purchases    alter column user_id drop not null;
alter table public.item_aliases alter column user_id drop not null;

alter table public.items        drop constraint if exists items_user_id_fkey;
alter table public.items        add  constraint items_user_id_fkey        foreign key (user_id) references auth.users on delete set null;
alter table public.receipts     drop constraint if exists receipts_user_id_fkey;
alter table public.receipts     add  constraint receipts_user_id_fkey     foreign key (user_id) references auth.users on delete set null;
alter table public.purchases    drop constraint if exists purchases_user_id_fkey;
alter table public.purchases    add  constraint purchases_user_id_fkey    foreign key (user_id) references auth.users on delete set null;
alter table public.item_aliases drop constraint if exists item_aliases_user_id_fkey;
alter table public.item_aliases add  constraint item_aliases_user_id_fkey foreign key (user_id) references auth.users on delete set null;

-- Move existing data into a personal household per user
do $$
declare
  r      record;
  v_hid  uuid;
  v_name text;
begin
  for r in
    select u.id, u.email, u.raw_user_meta_data as meta
    from auth.users u
    where not exists (select 1 from public.household_members m where m.user_id = u.id)
      and (   exists (select 1 from public.items        x where x.user_id = u.id and x.household_id is null)
           or exists (select 1 from public.receipts     x where x.user_id = u.id and x.household_id is null)
           or exists (select 1 from public.purchases    x where x.user_id = u.id and x.household_id is null)
           or exists (select 1 from public.item_aliases x where x.user_id = u.id and x.household_id is null))
  loop
    v_name := left(coalesce(nullif(btrim(r.meta ->> 'name'), ''), initcap(split_part(r.email, '@', 1)), 'My'), 40);
    insert into public.households (name, created_by) values (left(v_name || '''s kitchen', 60), r.id) returning id into v_hid;
    insert into public.household_members (user_id, household_id, role, display_name, email)
    values (r.id, v_hid, 'owner', v_name, r.email);
  end loop;

  update public.items        x set household_id = m.household_id from public.household_members m where x.household_id is null and m.user_id = x.user_id;
  update public.receipts     x set household_id = m.household_id from public.household_members m where x.household_id is null and m.user_id = x.user_id;
  update public.purchases    x set household_id = m.household_id from public.household_members m where x.household_id is null and m.user_id = x.user_id;
  update public.item_aliases x set household_id = m.household_id from public.household_members m where x.household_id is null and m.user_id = x.user_id;

  -- Rows whose author no longer exists can't belong to anyone
  delete from public.purchases    where household_id is null;
  delete from public.items        where household_id is null;
  delete from public.receipts     where household_id is null;
  delete from public.item_aliases where household_id is null;
end $$;

-- New rows go into the caller's household automatically
alter table public.items        alter column household_id set default public.my_household_id(), alter column household_id set not null;
alter table public.receipts     alter column household_id set default public.my_household_id(), alter column household_id set not null;
alter table public.purchases    alter column household_id set default public.my_household_id(), alter column household_id set not null;
alter table public.item_aliases alter column household_id set default public.my_household_id(), alter column household_id set not null;

alter table public.item_aliases add constraint item_aliases_pkey primary key (household_id, raw_text);

-- Fill in categories for purchase history recorded before the spending dashboard
update public.purchases p set category = i.category
  from public.items i
 where p.category is null and p.item_id = i.id;

-- =====================================================================
-- 4. Indexes
-- =====================================================================
drop index if exists public.items_user_idx;
drop index if exists public.items_expiry_idx;
drop index if exists public.purchases_item_idx;
drop index if exists public.purchases_store_idx;

create index if not exists items_household_idx       on public.items (household_id);
create index if not exists items_household_expiry_idx on public.items (household_id, expiry_date);
create index if not exists items_name_trgm_idx        on public.items using gin (name gin_trgm_ops);
create index if not exists receipts_household_idx     on public.receipts (household_id, created_at desc);
create index if not exists purchases_household_item_idx  on public.purchases (household_id, item_id, purchased_on desc);
create index if not exists purchases_household_store_idx on public.purchases (household_id, store, purchased_on desc);
create index if not exists purchases_household_date_idx  on public.purchases (household_id, purchased_on desc);
create index if not exists shopping_list_household_idx   on public.shopping_list (household_id, created_at);
-- Two devices adding the same "finished" item at once: the second is ignored
create index if not exists recipes_household_idx        on public.recipes (household_id, created_at desc);
create index if not exists recipes_unsaved_age_idx      on public.recipes (created_at) where not saved;
create unique index if not exists shopping_list_auto_key_idx on public.shopping_list (household_id, auto_key) where auto_key is not null;

-- =====================================================================
-- 5. Keep updated_at fresh
-- =====================================================================
create or replace function public.touch_updated_at() returns trigger
language plpgsql as $$
begin
  new.updated_at = now();
  return new;
end $$;

drop trigger if exists items_touch on public.items;
create trigger items_touch before update on public.items
  for each row execute function public.touch_updated_at();

drop trigger if exists aliases_touch on public.item_aliases;
create trigger aliases_touch before update on public.item_aliases
  for each row execute function public.touch_updated_at();

-- =====================================================================
-- 6. Row Level Security: you only ever see your own household's data
-- =====================================================================
alter table public.households        enable row level security;
alter table public.household_members enable row level security;
alter table public.items             enable row level security;
alter table public.receipts          enable row level security;
alter table public.purchases         enable row level security;
alter table public.item_aliases      enable row level security;
alter table public.applied_ops       enable row level security;
alter table public.shopping_list     enable row level security;
alter table public.recipes           enable row level security;

-- Households and members are read-only here; changes go through the functions in section 9
drop policy if exists "members read household" on public.households;
create policy "members read household" on public.households for select to authenticated
  using (id = (select public.my_household_id()));

drop policy if exists "members read members" on public.household_members;
create policy "members read members" on public.household_members for select to authenticated
  using (household_id = (select public.my_household_id()));

-- Shared data (the old per-user rules are removed)
drop policy if exists "own items" on public.items;
drop policy if exists "household items" on public.items;
create policy "household items" on public.items for all to authenticated
  using (household_id = (select public.my_household_id()))
  with check (household_id = (select public.my_household_id()));

drop policy if exists "own receipts" on public.receipts;
drop policy if exists "household receipts" on public.receipts;
create policy "household receipts" on public.receipts for all to authenticated
  using (household_id = (select public.my_household_id()))
  with check (household_id = (select public.my_household_id()));

drop policy if exists "own purchases" on public.purchases;
drop policy if exists "household purchases" on public.purchases;
create policy "household purchases" on public.purchases for all to authenticated
  using (household_id = (select public.my_household_id()))
  with check (household_id = (select public.my_household_id()));

drop policy if exists "own aliases" on public.item_aliases;
drop policy if exists "household aliases" on public.item_aliases;
create policy "household aliases" on public.item_aliases for all to authenticated
  using (household_id = (select public.my_household_id()))
  with check (household_id = (select public.my_household_id()));

drop policy if exists "household shopping list" on public.shopping_list;
create policy "household shopping list" on public.shopping_list for all to authenticated
  using (household_id = (select public.my_household_id()))
  with check (household_id = (select public.my_household_id()));

drop policy if exists "household recipes" on public.recipes;
create policy "household recipes" on public.recipes for all to authenticated
  using (household_id = (select public.my_household_id()))
  with check (household_id = (select public.my_household_id()));

drop policy if exists "own ops" on public.applied_ops;
create policy "own ops" on public.applied_ops for all to authenticated
  using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);

-- =====================================================================
-- 7. Realtime: everyone's phones and laptops stay in sync
-- =====================================================================
do $$
begin
  alter publication supabase_realtime add table public.items;
exception when duplicate_object then null;
end $$;

do $$
begin
  alter publication supabase_realtime add table public.household_members;
exception when duplicate_object then null;
end $$;

do $$
begin
  alter publication supabase_realtime add table public.shopping_list;
exception when duplicate_object then null;
end $$;

do $$
begin
  alter publication supabase_realtime add table public.recipes;
exception when duplicate_object then null;
end $$;

-- =====================================================================
-- 8. Private storage for receipt photos (stored as <user_id>/<receipt_id>.jpg)
-- =====================================================================
insert into storage.buckets (id, name, public)
values ('receipts', 'receipts', false)
on conflict (id) do nothing;

drop policy if exists "own receipt files" on storage.objects;
create policy "own receipt files" on storage.objects for all to authenticated
  using (bucket_id = 'receipts' and (storage.foldername(name))[1] = (select auth.uid())::text)
  with check (bucket_id = 'receipts' and (storage.foldername(name))[1] = (select auth.uid())::text);

-- =====================================================================
-- 9. Functions the app calls
-- =====================================================================

-- Offline-safe quantity change: +1 / -2 from any device adds up; a retried change is applied once.
create or replace function public.apply_quantity_delta(p_op_id uuid, p_item_id uuid, p_delta numeric)
returns void
language plpgsql
security invoker          -- runs as the caller, so Row Level Security still applies
set search_path = public
as $$
begin
  insert into public.applied_ops (op_id) values (p_op_id) on conflict (op_id) do nothing;
  if not found then
    return;               -- already applied on an earlier attempt
  end if;

  update public.items
     set quantity = greatest(0, round(quantity + p_delta, 2))
   where id = p_item_id;
end $$;

-- "I cooked this" (p_delta = 1) and its undo (-1). Optionally saves / unsaves the recipe too.
-- Each change has an id, so a retry after a dropped connection is applied once.
create or replace function public.mark_recipe_cooked(p_op_id uuid, p_recipe uuid, p_delta int, p_saved boolean default null)
returns void
language plpgsql
security invoker          -- runs as the caller, so Row Level Security still applies
set search_path = public
as $$
begin
  insert into public.applied_ops (op_id) values (p_op_id) on conflict (op_id) do nothing;
  if not found then
    return;
  end if;

  update public.recipes
     set cooked_count   = greatest(0, cooked_count + p_delta),
         last_cooked_at = case when p_delta > 0 then now()
                               when cooked_count + p_delta <= 0 then null
                               else last_cooked_at end,
         saved          = coalesce(p_saved, saved),
         saved_at       = case when p_saved is true  then coalesce(saved_at, now())
                               when p_saved is false then null
                               else saved_at end,
         saved_by       = case when p_saved is true  then coalesce(saved_by, auth.uid())
                               when p_saved is false then null
                               else saved_by end
   where id = p_recipe;
end $$;

create or replace function public.default_display_name() returns text
language sql stable set search_path = public as $$
  select left(coalesce(
    nullif(btrim(auth.jwt() -> 'user_metadata' ->> 'name'), ''),
    initcap(split_part(auth.jwt() ->> 'email', '@', 1)),
    'Me'), 40)
$$;

-- Gives a new user their own household ("Srini's kitchen"). Returns the household id.
create or replace function public.ensure_household() returns uuid
language plpgsql security definer set search_path = public as $$
declare
  v_uid  uuid := auth.uid();
  v_hid  uuid;
  v_name text;
begin
  if v_uid is null then raise exception 'Please sign in again'; end if;

  select household_id into v_hid from household_members where user_id = v_uid;
  if v_hid is not null then return v_hid; end if;

  v_name := public.default_display_name();
  insert into households (name, created_by) values (left(v_name || '''s kitchen', 60), v_uid) returning id into v_hid;
  insert into household_members (user_id, household_id, role, display_name, email)
  values (v_uid, v_hid, 'owner', v_name, auth.jwt() ->> 'email')
  on conflict (user_id) do nothing;

  if not found then   -- created at the same moment from another device
    delete from households where id = v_hid;
    select household_id into v_hid from household_members where user_id = v_uid;
  end if;
  return v_hid;
end $$;

-- Everything the Household screen needs, in one call
create or replace function public.my_household() returns json
language plpgsql security definer set search_path = public as $$
declare
  v_hid uuid := public.ensure_household();
begin
  return (
    select json_build_object(
      'id', h.id,
      'name', h.name,
      'invite_code', h.invite_code,
      'my_role', (select m.role from household_members m where m.user_id = auth.uid()),
      'members', coalesce((
        select json_agg(json_build_object(
          'user_id', m.user_id, 'role', m.role, 'display_name', m.display_name,
          'email', m.email, 'joined_at', m.joined_at) order by m.joined_at)
        from household_members m where m.household_id = h.id), '[]'::json)
    )
    from households h where h.id = v_hid
  );
end $$;

-- What an invite code points to, shown before you accept it
create or replace function public.preview_invite(p_code text) returns json
language plpgsql stable security definer set search_path = public as $$
declare
  v_hid   uuid;
  v_count int;
begin
  if auth.uid() is null then raise exception 'Please sign in again'; end if;
  select id into v_hid from households where invite_code = public.normalize_invite_code(p_code);
  if v_hid is null then return null; end if;
  select count(*) into v_count from household_members where household_id = v_hid;

  return (
    select json_build_object(
      'name', h.name,
      'member_count', v_count,
      'owner_name', (select coalesce(m.display_name, split_part(m.email, '@', 1))
                       from household_members m where m.household_id = h.id and m.role = 'owner' limit 1),
      'already_member', exists (select 1 from household_members m where m.household_id = h.id and m.user_id = auth.uid()),
      'full', v_count >= 10
    )
    from households h where h.id = v_hid
  );
end $$;

-- Internal: move one household's data into another, combining items with the same name and storage spot
create or replace function public.move_household_data(p_from uuid, p_to uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  create temp table if not exists _pp_merge (old_id uuid primary key, target_id uuid not null) on commit drop;
  delete from _pp_merge;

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
  delete from items where id in (select old_id from _pp_merge);

  update items     set household_id = p_to where household_id = p_from;
  update receipts  set household_id = p_to where household_id = p_from;
  update purchases set household_id = p_to where household_id = p_from;
  update shopping_list set household_id = p_to where household_id = p_from;
  update recipes set household_id = p_to where household_id = p_from;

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

-- Join with an invite code. If you were alone in your old household you can bring your items along.
create or replace function public.join_household(p_code text, p_bring_items boolean default true) returns uuid
language plpgsql security definer set search_path = public as $$
declare
  v_uid    uuid := auth.uid();
  v_target uuid;
  v_old    uuid;
  v_name   text;
  v_role   text;
  v_count  int;
begin
  if v_uid is null then raise exception 'Please sign in again'; end if;

  select id into v_target from households where invite_code = public.normalize_invite_code(p_code) for update;
  if v_target is null then raise exception 'That invite code isn''t valid. Check it, or ask for a new one.'; end if;

  select household_id, display_name, role into v_old, v_name, v_role
    from household_members where user_id = v_uid for update;
  if v_old = v_target then return v_target; end if;

  if (select count(*) from household_members where household_id = v_target) >= 10 then
    raise exception 'This household is full (10 members max).';
  end if;

  if v_old is not null then
    select count(*) into v_count from household_members where household_id = v_old;
    if v_count = 1 and p_bring_items then
      perform public.move_household_data(v_old, v_target);
    end if;
    delete from household_members where user_id = v_uid;
    if v_count = 1 then
      delete from households where id = v_old;       -- also removes anything you chose not to bring
    elsif v_role = 'owner' then
      perform public.promote_next_owner(v_old);
    end if;
  end if;

  insert into household_members (user_id, household_id, role, display_name, email)
  values (v_uid, v_target, 'member', coalesce(v_name, public.default_display_name()), auth.jwt() ->> 'email');
  return v_target;
end $$;

-- Leave and start a new, empty kitchen. The items stay with the other members.
create or replace function public.leave_household() returns uuid
language plpgsql security definer set search_path = public as $$
declare
  v_uid   uuid := auth.uid();
  v_hid   uuid;
  v_name  text;
  v_role  text;
  v_count int;
  v_new   uuid;
begin
  if v_uid is null then raise exception 'Please sign in again'; end if;
  select household_id, display_name, role into v_hid, v_name, v_role
    from household_members where user_id = v_uid for update;
  if v_hid is null then return public.ensure_household(); end if;

  select count(*) into v_count from household_members where household_id = v_hid;
  if v_count <= 1 then raise exception 'You''re the only member, so there''s nothing to leave.'; end if;

  delete from household_members where user_id = v_uid;
  if v_role = 'owner' then perform public.promote_next_owner(v_hid); end if;

  v_new := public.ensure_household();
  update household_members set display_name = coalesce(v_name, display_name) where user_id = v_uid;
  return v_new;
end $$;

create or replace function public.remove_member(p_user_id uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not exists (select 1 from household_members where user_id = auth.uid() and role = 'owner') then
    raise exception 'Only the household owner can remove members.';
  end if;
  if p_user_id = auth.uid() then raise exception 'Use "Leave household" to remove yourself.'; end if;
  delete from household_members where user_id = p_user_id and household_id = public.my_household_id();
  if not found then raise exception 'That person isn''t in your household.'; end if;
end $$;

create or replace function public.rename_household(p_name text) returns void
language plpgsql security definer set search_path = public as $$
begin
  if nullif(btrim(p_name), '') is null then raise exception 'Give your household a name.'; end if;
  update households set name = left(btrim(p_name), 60)
   where id = public.my_household_id()
     and exists (select 1 from household_members where user_id = auth.uid() and role = 'owner');
  if not found then raise exception 'Only the household owner can rename it.'; end if;
end $$;

create or replace function public.reset_invite_code() returns text
language plpgsql security definer set search_path = public as $$
declare
  v_code text;
begin
  update households set invite_code = public.new_invite_code()
   where id = public.my_household_id()
     and exists (select 1 from household_members where user_id = auth.uid() and role = 'owner')
  returning invite_code into v_code;
  if v_code is null then raise exception 'Only the household owner can reset the invite code.'; end if;
  return v_code;
end $$;

create or replace function public.set_display_name(p_name text) returns void
language sql security definer set search_path = public as $$
  update household_members set display_name = nullif(left(btrim(p_name), 40), '') where user_id = auth.uid();
$$;

-- How fast each item gets used: median gap between purchases on different days (last 9 purchases).
-- Needs 2+ gaps (3 purchases); until then usage_days stays null and nothing is predicted.
create or replace function public.refresh_item_usage(p_item uuid) returns void
language plpgsql security definer set search_path = public as $$
declare
  v_median numeric;
  v_gaps   int;
  v_days   numeric;
begin
  if p_item is null then return; end if;

  with d as (
    select distinct purchased_on from purchases
     where item_id = p_item
     order by purchased_on desc
     limit 9
  ), g as (
    select purchased_on - lag(purchased_on) over (order by purchased_on) as gap from d
  )
  select percentile_cont(0.5) within group (order by gap), count(gap)
    into v_median, v_gaps
    from g where gap > 0;

  v_gaps := coalesce(v_gaps, 0);
  v_days := case when v_gaps >= 2 then least(365, greatest(1, round(v_median, 1))) end;

  update items
     set usage_days = v_days, usage_samples = v_gaps
   where id = p_item
     and (usage_days is distinct from v_days or usage_samples is distinct from v_gaps);
end $$;

create or replace function public.purchases_usage_trigger() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'DELETE' then
    perform public.refresh_item_usage(old.item_id);
  else
    perform public.refresh_item_usage(new.item_id);
    if tg_op = 'UPDATE' and old.item_id is distinct from new.item_id then
      perform public.refresh_item_usage(old.item_id);
    end if;
  end if;
  return null;
end $$;

drop trigger if exists purchases_usage on public.purchases;
create trigger purchases_usage
  after insert or delete or update of item_id, purchased_on on public.purchases
  for each row execute function public.purchases_usage_trigger();

-- Learn from the history you already have
do $$
declare r record;
begin
  for r in select distinct item_id from public.purchases where item_id is not null loop
    perform public.refresh_item_usage(r.item_id);
  end loop;
end $$;

-- Deletes recipe ideas that weren't saved, 8 weeks after they were suggested. Returns how many.
create or replace function public.purge_old_recipes() returns int
language sql security definer set search_path = public as $$
  with gone as (
    delete from recipes where not saved and created_at < now() - interval '56 days' returning 1
  )
  select count(*)::int from gone
$$;

-- Run it every night at 3:17 (UTC) with pg_cron, if your project has it.
-- Without pg_cron nothing breaks: the app also runs the cleanup whenever new ideas are requested,
-- and never shows expired ideas.
do $$
begin
  create extension if not exists pg_cron;
exception when others then
  raise notice 'pg_cron is not available (%). Old recipe ideas will be cleaned up by the app instead.', sqlerrm;
end $$;

do $$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.unschedule(jobid) from cron.job where jobname in ('pantrio-purge-recipes', 'pantrypal-purge-recipes'); -- old name too
    perform cron.schedule('pantrio-purge-recipes', '17 3 * * *', 'select public.purge_old_recipes()');
  end if;
exception when others then
  raise notice 'Could not schedule the recipe clean-up (%). The app will clean up instead.', sqlerrm;
end $$;

-- =====================================================================
-- 10. Who can call what
-- =====================================================================
revoke all on function public.move_household_data(uuid, uuid) from public, anon, authenticated;
revoke all on function public.promote_next_owner(uuid)        from public, anon, authenticated;
revoke all on function public.new_invite_code()               from public, anon, authenticated;
revoke all on function public.refresh_item_usage(uuid)        from public, anon, authenticated;
revoke all on function public.purchases_usage_trigger()       from public, anon, authenticated;

revoke all on function public.my_household_id()                     from public, anon;
revoke all on function public.normalize_invite_code(text)           from public, anon;
revoke all on function public.default_display_name()                from public, anon;
revoke all on function public.ensure_household()                    from public, anon;
revoke all on function public.my_household()                        from public, anon;
revoke all on function public.preview_invite(text)                  from public, anon;
revoke all on function public.join_household(text, boolean)         from public, anon;
revoke all on function public.leave_household()                     from public, anon;
revoke all on function public.remove_member(uuid)                   from public, anon;
revoke all on function public.rename_household(text)                from public, anon;
revoke all on function public.reset_invite_code()                   from public, anon;
revoke all on function public.set_display_name(text)                from public, anon;
revoke all on function public.purge_old_recipes()                   from public, anon;
revoke all on function public.mark_recipe_cooked(uuid, uuid, int, boolean) from public, anon;
revoke all on function public.apply_quantity_delta(uuid, uuid, numeric) from public, anon;

grant execute on function public.my_household_id()                     to authenticated;
grant execute on function public.normalize_invite_code(text)           to authenticated;
grant execute on function public.default_display_name()                to authenticated;
grant execute on function public.ensure_household()                    to authenticated;
grant execute on function public.my_household()                        to authenticated;
grant execute on function public.preview_invite(text)                  to authenticated;
grant execute on function public.join_household(text, boolean)         to authenticated;
grant execute on function public.leave_household()                     to authenticated;
grant execute on function public.remove_member(uuid)                   to authenticated;
grant execute on function public.rename_household(text)                to authenticated;
grant execute on function public.reset_invite_code()                   to authenticated;
grant execute on function public.set_display_name(text)                to authenticated;
grant execute on function public.purge_old_recipes()                   to authenticated;
grant execute on function public.mark_recipe_cooked(uuid, uuid, int, boolean) to authenticated;
grant execute on function public.apply_quantity_delta(uuid, uuid, numeric) to authenticated;

-- Optional housekeeping (run occasionally, or schedule with pg_cron):
-- delete from public.applied_ops where applied_at < now() - interval '30 days';
