-- OUDANE — migration 014: sales rows say what kind of offer they used
--
-- Reversing part of a buy-X-get-Y bill can leave the customer holding a free
-- bottle after returning the one they paid for. The Sales screen warns about
-- that, and needs to know the offer's kind to do it. Appended column only, so
-- v_dashboard and v_broadcast_audience, which read this view, are unaffected.

create or replace view v_sales_enriched as
select
  s.id, s.customer_id, s.fragrance_id, s.size_ml, s.price, s.sold_at, s.created_by, s.created_at,
  s.bill_id, s.payment_mode, s.bill_number, s.reverses_sale_id, s.reversal_reason,
  f.name as fragrance_name, c.name as customer_name, c.phone as customer_phone,
  s.reverses_sale_id is not null as is_reversal,
  exists (select 1 from sales r where r.reverses_sale_id = s.id) as was_reversed,
  exists (select 1 from sale_flags fl where fl.sale_id = s.id and fl.resolved_at is null) as is_flagged,
  c.last_messaged_at is not null
    and s.sold_at > c.last_messaged_at
    and s.sold_at < c.last_messaged_at + interval '7 days' as recovered,
  s.list_price, s.offer_id, s.price_reason, o.name as offer_name,
  o.kind as offer_kind
from sales s
join fragrances f on f.id = s.fragrance_id
left join customers c on c.id = s.customer_id
left join offers o on o.id = s.offer_id;
