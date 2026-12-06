-- =====================================================================
-- PantryPal one-time fixes (December 2026)
-- Run ONCE in Supabase -> SQL Editor, after running schema.sql.
--
-- 1. Receipt dates that were read month-first: "05/12/2026" saved as 12 May
--    instead of 5 December. Only changes a receipt when swapping day and month
--    puts it within ~6 weeks of the day it was scanned.
-- 2. Removes use-by dates the app used to estimate for scanned items.
--    (Dates you typed in yourself on items you added by hand are kept.)
-- =====================================================================

drop table if exists _pp_date_fix;

create temp table _pp_date_fix as
select r.id,
       r.purchased_at as old_date,
       make_date(extract(year from r.purchased_at)::int,
                 extract(day from r.purchased_at)::int,     -- day becomes the month
                 extract(month from r.purchased_at)::int)   -- month becomes the day
         as new_date
from public.receipts r
where r.purchased_at is not null
  and extract(day from r.purchased_at) <= 12
  and extract(day from r.purchased_at) <> extract(month from r.purchased_at)
  and r.purchased_at < r.created_at::date - 45                       -- stored date is far before the scan...
  and make_date(extract(year from r.purchased_at)::int,
                extract(day from r.purchased_at)::int,
                extract(month from r.purchased_at)::int)
      between r.created_at::date - 45 and r.created_at::date + 1;   -- ...but swapped, it's right around it

-- 1a. Receipts, their purchase history rows, and items first added from them
update public.receipts  r set purchased_at  = f.new_date from _pp_date_fix f where r.id = f.id;
update public.purchases p set purchased_on  = f.new_date from _pp_date_fix f where p.receipt_id = f.id and p.purchased_on = f.old_date;
update public.items     i set purchase_date = f.new_date from _pp_date_fix f where i.receipt_id = f.id and i.purchase_date = f.old_date;

-- 1b. Items topped up from a fixed receipt: "last bought" = their most recent purchase
update public.items i
   set purchase_date = s.last_bought
  from (select item_id, max(purchased_on) as last_bought
          from public.purchases where item_id is not null group by item_id) s
 where s.item_id = i.id
   and i.purchase_date in (select old_date from _pp_date_fix)
   and i.purchase_date is distinct from s.last_bought;

-- 2. Use-by dates on anything that came from a receipt
update public.items
   set expiry_date = null
 where expiry_date is not null
   and (receipt_id is not null
        or id in (select item_id from public.purchases where receipt_id is not null and item_id is not null));

-- Summary
select (select count(*) from _pp_date_fix)                                   as receipt_dates_fixed,
       (select count(*) from public.items where expiry_date is not null)     as items_still_with_use_by_date;
