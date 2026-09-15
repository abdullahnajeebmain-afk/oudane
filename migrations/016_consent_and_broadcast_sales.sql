-- 016: consent that means something, and sales credited to broadcasts.
--
-- Consent
--   customers.consent defaulted to true, so every captured number counted as
--   opted in to marketing without anyone being asked. WhatsApp's business
--   policy and India's DPDP Act both want an affirmative yes. The bill screen
--   now asks and writes it explicitly; the default flips to false so any other
--   path that creates a customer (the WhatsApp bot) no longer opts people in by
--   accident. Existing rows are left as they are.
--   consent_updated_at is the record of when the answer was given or changed.
--
-- Broadcast sales
--   A sale counts for a broadcast when the customer was sent that broadcast in
--   the 7 days before buying. If several broadcasts reached them in that week,
--   the latest one gets the credit, so no rupee is counted twice. Reversed
--   bottles and reversal rows are left out: they were never really sold.
--   Built on broadcast_recipients.sent_at rather than customers.last_messaged_at,
--   which is overwritten by every later message (including reservation texts).
--   security_invoker, so it inherits the owner-only policy on recipients.

alter table customers alter column consent set default false;
alter table customers add column if not exists consent_updated_at timestamptz;

create or replace view v_broadcast_sales with (security_invoker = on) as
select s.id as sale_id,
       s.bill_id,
       s.customer_id,
       s.price,
       s.sold_at,
       r.broadcast_id,
       r.sent_at
  from sales s
  join lateral (
        select br.broadcast_id, br.sent_at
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
       coalesce(sum(price), 0)::bigint                     as revenue,
       count(distinct customer_id)                          as buyers,
       count(distinct coalesce(bill_id, sale_id))           as bills
  from v_broadcast_sales
 group by broadcast_id;
