-- PantryPal schema. Paste into Supabase -> SQL Editor -> Run. Safe to re-run.

create extension if not exists pg_trgm;   -- fuzzy search ("tomatos" ~ "Tomatoes")

-- ---------- receipts ----------
create table if not exists public.receipts (
  id            uuid primary key default gen_random_uuid(),
  user_id       uuid not null default auth.uid() references auth.users on delete cascade,
  store         text,
  purchased_at  date,
  total         numeric(10,2),
  image_path    text,                -- path inside the private "receipts" storage bucket
  raw           jsonb,               -- what the AI returned, for debugging / re-processing
  created_at    timestamptz not null default now()
);

-- ---------- items (your inventory) ----------
create table if not exists public.items (
  id             uuid primary key default gen_random_uuid(),
  user_id        uuid not null default auth.uid() references auth.users on delete cascade,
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
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now()
);

create index if not exists items_user_idx      on public.items (user_id);
create index if not exists items_expiry_idx    on public.items (user_id, expiry_date);
create index if not exists items_name_trgm_idx on public.items using gin (name gin_trgm_ops);

-- ---------- aliases: "BNLS CHKN BRST" -> "Chicken Breast" ----------
create table if not exists public.item_aliases (
  user_id    uuid not null default auth.uid() references auth.users on delete cascade,
  raw_text   text not null,
  name       text not null,
  category   text,
  location   text,
  updated_at timestamptz not null default now(),
  primary key (user_id, raw_text)
);

-- ---------- keep updated_at fresh ----------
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

-- ---------- Row Level Security: every user only sees their own data ----------
alter table public.items        enable row level security;
alter table public.receipts     enable row level security;
alter table public.item_aliases enable row level security;

drop policy if exists "own items" on public.items;
create policy "own items" on public.items for all to authenticated
  using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);

drop policy if exists "own receipts" on public.receipts;
create policy "own receipts" on public.receipts for all to authenticated
  using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);

drop policy if exists "own aliases" on public.item_aliases;
create policy "own aliases" on public.item_aliases for all to authenticated
  using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);

-- ---------- realtime: laptop and phone stay in sync ----------
do $$
begin
  alter publication supabase_realtime add table public.items;
exception when duplicate_object then null;
end $$;

-- ---------- private storage bucket for receipt photos (stored as <user_id>/<file>.jpg) ----------
insert into storage.buckets (id, name, public)
values ('receipts', 'receipts', false)
on conflict (id) do nothing;

drop policy if exists "own receipt files" on storage.objects;
create policy "own receipt files" on storage.objects for all to authenticated
  using (bucket_id = 'receipts' and (storage.foldername(name))[1] = (select auth.uid())::text)
  with check (bucket_id = 'receipts' and (storage.foldername(name))[1] = (select auth.uid())::text);

-- =====================================================================
-- Offline sync (added with offline mode)
-- Quantity changes made offline are sent as deltas (+1 / -2) so changes
-- from two devices add up instead of overwriting each other. Each change
-- carries a unique id, so a retry after a dropped connection is never
-- applied twice.
-- =====================================================================
create table if not exists public.applied_ops (
  op_id      uuid primary key,
  user_id    uuid not null default auth.uid() references auth.users on delete cascade,
  applied_at timestamptz not null default now()
);

alter table public.applied_ops enable row level security;

drop policy if exists "own ops" on public.applied_ops;
create policy "own ops" on public.applied_ops for all to authenticated
  using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);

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

revoke all on function public.apply_quantity_delta(uuid, uuid, numeric) from public, anon;
grant execute on function public.apply_quantity_delta(uuid, uuid, numeric) to authenticated;

-- Optional housekeeping (run occasionally, or schedule with pg_cron):
-- delete from public.applied_ops where applied_at < now() - interval '30 days';

-- =====================================================================
-- Store & price history (added with price tracking). Safe to re-run.
-- items.last_store / last_price: quick "where & how much last time"
-- purchases: one row per receipt line or manual add, for history
-- =====================================================================
alter table public.items
  add column if not exists last_store text,
  add column if not exists last_price numeric(10,2) check (last_price >= 0);

create table if not exists public.purchases (
  id            uuid primary key default gen_random_uuid(),
  user_id       uuid not null default auth.uid() references auth.users on delete cascade,
  item_id       uuid references public.items on delete set null,   -- history survives deleting the item
  item_name     text not null,
  store         text,
  quantity      numeric(10,2) not null default 1 check (quantity >= 0),
  unit          text,
  unit_price    numeric(10,2) check (unit_price >= 0),            -- per pack, or per kg
  total_price   numeric(10,2) check (total_price >= 0),           -- whole line
  purchased_on  date not null default current_date,
  receipt_id    uuid references public.receipts on delete set null,
  created_at    timestamptz not null default now()
);

create index if not exists purchases_item_idx  on public.purchases (user_id, item_id, purchased_on desc);
create index if not exists purchases_store_idx on public.purchases (user_id, store, purchased_on desc);

alter table public.purchases enable row level security;

drop policy if exists "own purchases" on public.purchases;
create policy "own purchases" on public.purchases for all to authenticated
  using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
