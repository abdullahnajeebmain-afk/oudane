-- OUDANE — migration 013: "today" means today in the shop, not in UTC
--
-- The database runs in UTC, so `sold_at::date = current_date` put every sale
-- rung between midnight and 05:30 in Kalaburagi on the previous day. The Sales
-- tiles then disagreed with the bill list under them — on the one figure the
-- cash drawer is counted against.
--
-- Same columns, same order; only the day and month boundaries change. Other
-- views that use current_date only size rolling windows (days of history, 21
-- days of cover), where a 5½-hour offset changes nothing a person would notice.

create or replace view v_dashboard as
with shop as (
  select (now() at time zone 'Asia/Kolkata')::date as today,
         date_trunc('month', now() at time zone 'Asia/Kolkata') as month
)
select
  (select coalesce(sum(case when s.reverses_sale_id is null then 1 else -1 end), 0)
     from sales s, shop where (s.sold_at at time zone 'Asia/Kolkata')::date = shop.today) as bottles_today,
  (select count(distinct coalesce(s.bill_id, s.id))
     from sales s, shop where (s.sold_at at time zone 'Asia/Kolkata')::date = shop.today
       and s.reverses_sale_id is null) as bills_today,
  (select coalesce(sum(s.price), 0)
     from sales s, shop where (s.sold_at at time zone 'Asia/Kolkata')::date = shop.today) as revenue_today,
  (select coalesce(sum(s.price), 0)
     from sales s, shop where (s.sold_at at time zone 'Asia/Kolkata')::date = shop.today
       and s.payment_mode = 'cash') as cash_today,
  (select coalesce(sum(s.price), 0)
     from sales s, shop where (s.sold_at at time zone 'Asia/Kolkata')::date = shop.today
       and s.payment_mode = 'upi') as upi_today,
  (select coalesce(sum(case when s.reverses_sale_id is null then 1 else -1 end), 0)
     from sales s, shop where date_trunc('month', s.sold_at at time zone 'Asia/Kolkata') = shop.month) as bottles_month,
  (select coalesce(sum(s.price), 0)
     from sales s, shop where date_trunc('month', s.sold_at at time zone 'Asia/Kolkata') = shop.month) as revenue_month,
  (select count(*) from customers) as customers_total,
  (select count(*) from customers where created_at >= now() - interval '30 days') as customers_30d,
  (select coalesce(sum(e.price), 0)
     from v_sales_enriched e, shop where e.recovered
       and date_trunc('month', e.sold_at at time zone 'Asia/Kolkata') = shop.month) as recovered_month,
  (select round(100.0 * count(*) filter (where s.customer_id is not null) / nullif(count(*), 0))
     from sales s where s.sold_at >= now() - interval '30 days' and s.reverses_sale_id is null) as capture_rate_30d,
  (select count(*) from sale_flags where resolved_at is null) as flags_open;
