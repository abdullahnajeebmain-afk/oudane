-- Runnable check for the attribution rule in v_broadcast_sales (migration 016).
-- Same join as the view, over fixtures instead of tables. Every row of the
-- result should read ok = true. Paste into the SQL editor; it writes nothing.
--
--   s1  bought 2 days after broadcast A            -> A
--   s2  bought 2 days after B, 5 after A           -> B (latest wins, no double count)
--   s3  bought 8 days after A                      -> none (outside 7 days)
--   s4  bought before any broadcast                -> none
--   s5  was reversed                               -> none
--   s6  message failed, not sent                   -> none

with recipients(broadcast_id, customer_id, status, sent_at) as (values
  ('A', 'c1', 'sent',   timestamptz '2026-09-01 10:00'),
  ('A', 'c2', 'sent',   timestamptz '2026-09-01 10:00'),
  ('B', 'c2', 'sent',   timestamptz '2026-09-04 10:00'),
  ('A', 'c3', 'sent',   timestamptz '2026-09-01 10:00'),
  ('A', 'c4', 'sent',   timestamptz '2026-09-10 10:00'),
  ('A', 'c5', 'sent',   timestamptz '2026-09-01 10:00'),
  ('A', 'c6', 'failed', timestamptz '2026-09-01 10:00')
),
sales(id, customer_id, sold_at, reverses_sale_id) as (values
  ('s1', 'c1', timestamptz '2026-09-03 12:00', null),
  ('s2', 'c2', timestamptz '2026-09-06 12:00', null),
  ('s3', 'c3', timestamptz '2026-09-09 12:00', null),
  ('s4', 'c4', timestamptz '2026-09-05 12:00', null),
  ('s5', 'c5', timestamptz '2026-09-02 12:00', null),
  ('r5', 'c5', timestamptz '2026-09-02 13:00', 's5'),
  ('s6', 'c6', timestamptz '2026-09-02 12:00', null)
),
credited as (
  select s.id, r.broadcast_id
    from sales s
    join lateral (
          select br.broadcast_id from recipients br
           where br.customer_id = s.customer_id and br.status = 'sent'
             and br.sent_at < s.sold_at and s.sold_at < br.sent_at + interval '7 days'
           order by br.sent_at desc limit 1
         ) r on true
   where s.reverses_sale_id is null
     and not exists (select 1 from sales x where x.reverses_sale_id = s.id)
),
expected(id, broadcast_id) as (values ('s1', 'A'), ('s2', 'B'))
select coalesce(e.id, c.id) as sale, e.broadcast_id as expected, c.broadcast_id as got,
       e.broadcast_id is not distinct from c.broadcast_id as ok
  from expected e full join credited c on c.id = e.id;
