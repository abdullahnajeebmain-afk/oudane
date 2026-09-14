-- OUDANE — migration 011: offers, and a record of every discount
--
-- Before this, a sale stored only the price paid. A ₹950 bottle sold at ₹700
-- looked the same whether it was a festival offer, a typo, or cash walking out
-- of the till. Now every sale also stores the normal price, the offer that
-- lowered it, or — for a price typed below normal by hand — that the owner
-- approved it. The database refuses a lowered price that has neither.
--
-- Three kinds of offer, created by the owner only:
--   bill_percent   percent off every bottle in a bill        (percent)
--   special_price  one fragrance and size at a set price     (fragrance_id, size_ml, price)
--   buy_x_get_y    buy X, get the next Y at percent off      (buy_qty, get_qty, percent,
--                  optionally limited to one fragrance        fragrance_id)
--
-- Additive only: existing sales keep list_price, offer_id and price_reason null,
-- and the check below lets those rows stand.

create table if not exists offers (
  id            uuid primary key default gen_random_uuid(),
  name          text not null,
  kind          text not null check (kind in ('bill_percent', 'special_price', 'buy_x_get_y')),
  percent       numeric check (percent > 0 and percent <= 100),
  fragrance_id  uuid references fragrances (id),
  size_ml       integer check (size_ml > 0),
  price         numeric check (price > 0),
  buy_qty       integer check (buy_qty > 0),
  get_qty       integer check (get_qty > 0),
  starts_on     date not null default current_date,
  ends_on       date,
  -- Offers end, they are never deleted: sales point at them.
  active        boolean not null default true,
  created_by    uuid references staff (id),
  created_at    timestamptz not null default now(),

  constraint offers_shape check (
       (kind = 'bill_percent'  and percent is not null)
    or (kind = 'special_price' and fragrance_id is not null and size_ml is not null and price is not null)
    or (kind = 'buy_x_get_y'   and buy_qty is not null and get_qty is not null and percent is not null)
  ),
  constraint offers_dates check (ends_on is null or ends_on >= starts_on)
);

alter table offers enable row level security;

drop policy if exists offers_read on offers;
create policy offers_read on offers
  for select to authenticated using (true);

drop policy if exists offers_write on offers;
create policy offers_write on offers
  for all to authenticated using (is_owner()) with check (is_owner());

-- ---------------------------------------------------------------------------
-- sales: what the bottle would have cost, and why it didn't
-- ---------------------------------------------------------------------------
alter table sales add column if not exists list_price   numeric;
alter table sales add column if not exists offer_id     uuid references offers (id);
alter table sales add column if not exists price_reason text;

alter table sales drop constraint if exists sales_price_reason_ck;
alter table sales add constraint sales_price_reason_ck
  check (price_reason is null or price_reason in ('owner_approved'));

-- The rule staff cannot route around from the browser: a bottle sold below its
-- normal price must carry an offer or the owner's approval. Reversals are
-- exempt (their price is negative by design), as are rows from before 011.
alter table sales drop constraint if exists sales_discount_explained_ck;
alter table sales add constraint sales_discount_explained_ck check (
     reverses_sale_id is not null
  or list_price is null
  or price >= list_price
  or offer_id is not null
  or price_reason is not null
);

-- ---------------------------------------------------------------------------
-- v_sales_enriched: same columns in the same order, new ones appended
-- (v_dashboard and v_broadcast_audience depend on it, so nothing moves)
-- ---------------------------------------------------------------------------
create or replace view v_sales_enriched as
select
  s.id,
  s.customer_id,
  s.fragrance_id,
  s.size_ml,
  s.price,
  s.sold_at,
  s.created_by,
  s.created_at,
  s.bill_id,
  s.payment_mode,
  s.bill_number,
  s.reverses_sale_id,
  s.reversal_reason,
  f.name as fragrance_name,
  c.name as customer_name,
  c.phone as customer_phone,
  s.reverses_sale_id is not null as is_reversal,
  exists (select 1 from sales r where r.reverses_sale_id = s.id) as was_reversed,
  exists (select 1 from sale_flags fl where fl.sale_id = s.id and fl.resolved_at is null) as is_flagged,
  c.last_messaged_at is not null
    and s.sold_at > c.last_messaged_at
    and s.sold_at < c.last_messaged_at + interval '7 days' as recovered,
  s.list_price,
  s.offer_id,
  s.price_reason,
  o.name as offer_name
from sales s
join fragrances f on f.id = s.fragrance_id
left join customers c on c.id = s.customer_id
left join offers o on o.id = s.offer_id;
