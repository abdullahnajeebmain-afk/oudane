-- 023: three tiers of broadcast attribution, strongest first.
--
-- Migration 016 credited a broadcast with any sale to anyone it reached inside
-- 7 days. That over-credits by design: the regulars who were coming on Thursday
-- anyway get counted, and the number reads like profit the message created.
--
-- The mainstream tools solve this by crediting engagement, not delivery, and by
-- shortening the window as the signal weakens (Klaviyo: ~12h on a delivered
-- SMS, 5 days on a click). WhatsApp gives a signal email never had — delivered,
-- read and replied all come back on the webhook — so a sale is now graded:
--
--   replied    they wrote back after the message, then bought.   7 days
--   read       WhatsApp says they opened it, then bought.        48 hours
--   delivered  it reached the phone and they bought.            7 days  (weakest)
--
-- Each sale takes the strongest tier it qualifies for, and every sale still
-- appears exactly once, so the old total is unchanged — it is just now split
-- into what can be defended and what cannot.

alter table broadcast_recipients add column if not exists delivered_at timestamptz;
alter table broadcast_recipients add column if not exists read_at timestamptz;

create or replace view v_broadcast_sales with (security_invoker = on) as
select s.id as sale_id,
       s.bill_id,
       s.customer_id,
       s.price,
       s.sold_at,
       r.broadcast_id,
       r.sent_at,
       r.tier
  from sales s
  join lateral (
        select br.broadcast_id,
               br.sent_at,
               case
                 -- Wrote back after the message: the customer acted on it.
                 when exists (
                        select 1
                          from wa_messages m
                          join wa_conversations c on c.id = m.conversation_id
                         where c.phone = br.phone
                           and m.direction = 'in'
                           and m.created_at > br.sent_at
                           and m.created_at < s.sold_at
                      ) then 'replied'
                 -- Opened it, and bought soon after: strong signal, short window.
                 when br.read_at is not null and s.sold_at < br.read_at + interval '48 hours'
                      then 'read'
                 else 'delivered'
               end as tier
          from broadcast_recipients br
         where br.customer_id = s.customer_id
           and br.status = 'sent'
           and br.sent_at < s.sold_at
           and s.sold_at < br.sent_at + interval '7 days'
         order by br.sent_at desc
         limit 1
       ) r on true
 where s.reverses_sale_id is null
   and not exists (select 1 from sales x where x.reverses_sale_id = s.id);

create or replace view v_broadcast_revenue with (security_invoker = on) as
select broadcast_id,
       coalesce(sum(price), 0)::bigint                                as revenue,
       count(distinct customer_id)                                    as buyers,
       count(distinct coalesce(bill_id, sale_id))                     as bills,
       coalesce(sum(price) filter (where tier = 'replied'), 0)::bigint as revenue_replied,
       coalesce(sum(price) filter (where tier = 'read'), 0)::bigint    as revenue_read,
       count(distinct customer_id) filter (where tier = 'replied')     as buyers_replied
  from v_broadcast_sales
 group by broadcast_id;
