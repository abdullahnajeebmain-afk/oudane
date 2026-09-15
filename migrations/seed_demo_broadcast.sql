-- Demo seed: a Navratri broadcast that went out, and the customers it brought back.
-- Data only — no schema. Safe to run once; the guard at the top stops a second run.
--
-- What it creates
--   8 customers (phones 98450 123 01–08), each with one bottle bought in August,
--     consent given at that sale.
--   1 broadcast, "Navratri — Oud Classic" (festival_gifting), sent 8 Sept 2026
--     10:45–11:05 IST to every customer who has consented (existing ones too).
--   5 bills from 4 of those customers between 9 and 14 Sept — inside the 7-day
--     window, so v_broadcast_sales credits them: ₹6,100, 4 customers, 5 bills.
--   Sales go through the normal insert, so the oil trigger deducts stock as a
--   real sale would.
--
-- Remove it again (run as one block in the SQL editor):
--   delete from sales where bill_id in (select md5('oudane-demo-bill-' || n)::uuid from generate_series(1, 13) n);
--   delete from broadcast_recipients where broadcast_id in (select id from broadcasts where settings->>'demo' = 'true');
--   delete from broadcasts where settings->>'demo' = 'true';
--   delete from customers where phone like '98450123%';
--   -- oil: the trigger's movements for those sales stay; add a restock if it matters.

do $$
declare
  owner_id uuid := (select id from staff where is_owner limit 1);
  bc_id    uuid := gen_random_uuid();
  f        jsonb := (select jsonb_object_agg(name, jsonb_build_object('id', id, 'p50', price_50, 'p100', price_100))
                       from fragrances where active);
  n        int := 0;
  r        record;
begin
  if exists (select 1 from broadcasts where settings->>'demo' = 'true') then
    raise exception 'Demo broadcast already seeded — run the removal block first.';
  end if;

  -- 1. Customers with an August purchase ------------------------------------
  insert into customers (phone, name, consent, consent_updated_at, created_at) values
    ('9845012301', 'Farhan Qureshi',  true, '2026-08-11 18:20+05:30', '2026-08-11 18:20+05:30'),
    ('9845012302', 'Ayesha Siddiqui', true, '2026-08-13 12:05+05:30', '2026-08-13 12:05+05:30'),
    ('9845012303', 'Rahul Patil',     true, '2026-08-16 19:40+05:30', '2026-08-16 19:40+05:30'),
    ('9845012304', 'Sana Shaikh',     true, '2026-08-19 17:10+05:30', '2026-08-19 17:10+05:30'),
    ('9845012305', 'Imran Khan',      true, '2026-08-21 20:15+05:30', '2026-08-21 20:15+05:30'),
    ('9845012306', 'Priya Kulkarni',  true, '2026-08-24 13:30+05:30', '2026-08-24 13:30+05:30'),
    ('9845012307', 'Zaid Ansari',     true, '2026-08-27 18:45+05:30', '2026-08-27 18:45+05:30'),
    ('9845012308', 'Nikhil Joshi',    true, '2026-08-29 16:00+05:30', '2026-08-29 16:00+05:30');

  -- One bill per row below: (phone, when, payment, [fragrance, size]...)
  for r in
    select * from (values
      -- August: the purchases that made them customers
      ('9845012301', '2026-08-11 18:20+05:30'::timestamptz, 'upi',  '[["Oud Classic",50]]'::jsonb),
      ('9845012302', '2026-08-13 12:05+05:30', 'cash', '[["Rose Attar",50]]'),
      ('9845012303', '2026-08-16 19:40+05:30', 'upi',  '[["Woody Amber",100]]'),
      ('9845012304', '2026-08-19 17:10+05:30', 'cash', '[["Vanilla Warm",50]]'),
      ('9845012305', '2026-08-21 20:15+05:30', 'upi',  '[["Leather Dark",100]]'),
      ('9845012306', '2026-08-24 13:30+05:30', 'upi',  '[["Rose Attar",50]]'),
      ('9845012307', '2026-08-27 18:45+05:30', 'cash', '[["Musk Soft",50]]'),
      ('9845012308', '2026-08-29 16:00+05:30', 'upi',  '[["Citrus Cologne",50]]'),
      -- After the broadcast on 8 Sept: the ones it brought back
      ('9845012301', '2026-09-09 17:20+05:30', 'upi',  '[["Oud Classic",100]]'),
      ('9845012302', '2026-09-10 12:40+05:30', 'cash', '[["Oud Classic",50],["Rose Attar",50]]'),
      ('9845012305', '2026-09-12 19:10+05:30', 'upi',  '[["Oud Classic",100]]'),
      ('9845012306', '2026-09-13 16:30+05:30', 'upi',  '[["Rose Attar",100]]'),
      ('9845012301', '2026-09-14 18:00+05:30', 'cash', '[["Musk Soft",50]]')
    ) as t(phone, sold_at, mode, items)
  loop
    n := n + 1;
    insert into sales (customer_id, fragrance_id, size_ml, price, list_price, bill_id, bill_number, payment_mode, sold_at, created_by)
    select c.id,
           (f -> (it->>0) ->> 'id')::uuid,
           (it->>1)::int,
           (f -> (it->>0) ->> case when (it->>1)::int = 50 then 'p50' else 'p100' end)::int,
           (f -> (it->>0) ->> case when (it->>1)::int = 50 then 'p50' else 'p100' end)::numeric,
           md5('oudane-demo-bill-' || n)::uuid,
           bn.v, r.mode, r.sold_at, owner_id
      from customers c,
           jsonb_array_elements(r.items) it,
           (select next_bill_number() as v) bn
     where c.phone = r.phone;
  end loop;

  -- 2. The broadcast ---------------------------------------------------------
  insert into broadcasts (id, template_name, template_lang, category, title, settings, status, created_by, created_at, started_at, finished_at)
  values (bc_id, 'festival_gifting', 'en', 'marketing', 'Navratri — Oud Classic',
          '{"occasion": "Navratri", "fragrance": "Oud Classic", "demo": true}',
          'done', owner_id, '2026-09-08 10:30+05:30', '2026-09-08 10:45+05:30', '2026-09-08 11:05+05:30');

  -- Everyone who has said yes, a message a minute or so apart.
  insert into broadcast_recipients (broadcast_id, customer_id, phone, variables, status, wa_message_id, attempts, sent_at, created_at)
  select bc_id, c.id, c.phone,
         jsonb_build_array(coalesce(initcap(split_part(c.name, ' ', 1)), 'there'), 'Navratri', 'Oud Classic'),
         'sent', 'wamid.DEMO' || row_number() over (order by c.created_at), 1,
         timestamptz '2026-09-08 10:45+05:30' + (row_number() over (order by c.created_at) * interval '70 seconds'),
         timestamptz '2026-09-08 10:30+05:30'
    from customers c
   where c.consent and c.phone ~ '^[6-9][0-9]{9}$';

  update customers c set last_messaged_at = br.sent_at
    from broadcast_recipients br
   where br.broadcast_id = bc_id and br.customer_id = c.id;
end $$;
