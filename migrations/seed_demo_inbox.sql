-- Demo seed: five WhatsApp chats for the inbox. Data only — no schema.
-- Needs migration 018 (wa_messages.sent_by).
--
-- Times are relative to now(), because the 24-hour reply window is the point of
-- two of them. Re-run it (removal block first) on the morning of a demo, or the
-- "waiting" chat will have a closed window by then.
--
--   Ayesha Siddiqui   asked for gift boxes, the bot couldn't help, flagged for
--                     staff 12 min ago and she added a detail since. Window open.
--   Sana Shaikh       went through the bot and reserved Rose Attar 100ml two
--                     hours ago — the reservation is real, so it shows on
--                     Reservations and the Bill screen offers it for her number.
--   New number       asked if it's a real person, then priced Oud Classic 50ml.
--   (98234 56710)     Not a customer yet; left at "Reserve it?". Window open.
--   Rahul Patil       priced Woody Amber three days ago. Window closed, so the
--                     reply box is off.
--   Imran Khan        asked for staff about engraving; Abdullah replied 40 min
--                     ago and Imran hasn't answered — "Replied", not waiting.
--
-- Bodies match what lib/waBot.js logs: the bot's text, and for a tap the
-- title of the row or button the customer chose.
--
-- Remove it again:
--   delete from reservations where phone = '9845012304' and source = 'whatsapp';
--   delete from wa_messages where wa_message_id like 'wamid.DEMOCHAT%';
--   delete from wa_conversations where phone in ('9845012302','9845012304','9823456710','9845012303','9845012305');

do $$
declare
  conv uuid;
  n int := 0;
  m record;
begin
  if exists (select 1 from wa_messages where wa_message_id like 'wamid.DEMOCHAT%') then
    raise exception 'Demo inbox already seeded — run the removal block first.';
  end if;

  for m in
    select * from (values
      -- phone, minutes ago, direction, body
      ('9845012302', 34, 'in',  'Hi'),
      ('9845012302', 34, 'out', 'Welcome to OUDANE. Which fragrance are you looking for?'),
      ('9845012302', 31, 'in',  'Something else'),
      ('9845012302', 31, 'out', 'Type the name of the fragrance you are looking for.'),
      ('9845012302', 12, 'in',  'Do you make gift boxes for Diwali? Need 3 of them'),
      ('9845012302', 12, 'out', 'I could not find that one. Our staff will reply here shortly.'),
      ('9845012302',  9, 'in',  'Budget is around 3000 for all three'),

      ('9845012304', 131, 'in',  'Hi'),
      ('9845012304', 131, 'out', 'Welcome to OUDANE. Which fragrance are you looking for?'),
      ('9845012304', 129, 'in',  'Rose Attar'),
      ('9845012304', 129, 'out', 'Rose Attar — which size?'),
      ('9845012304', 128, 'in',  '100ml'),
      ('9845012304', 128, 'out', 'Rose Attar 100ml — ₹1,250. Available now.'),
      ('9845012304', 127, 'in',  'Reserve it'),
      ('9845012304', 127, 'out', 'Reserved: Rose Attar 100ml, ₹1,250. Come by the shop and we will have it ready. Nothing to pay now.'),

      ('9823456710', 58, 'in',  'Is this a real person?'),
      ('9823456710', 58, 'out', 'You are talking to an automated assistant. I can check fragrances, prices and availability. Reply "staff" any time and a person will take over.'),
      ('9823456710', 56, 'in',  'Oud Classic'),
      ('9823456710', 56, 'out', 'Oud Classic — which size?'),
      ('9823456710', 55, 'in',  '50ml'),
      ('9823456710', 55, 'out', 'Oud Classic 50ml — ₹850. Available now.'),

      ('9845012303', 4325, 'in',  'Price of Woody Amber?'),
      ('9845012303', 4325, 'out', 'Woody Amber — which size?'),
      ('9845012303', 4323, 'in',  '50ml'),
      ('9845012303', 4323, 'out', 'Woody Amber 50ml — ₹650. Available now.'),
      ('9845012303', 4320, 'in',  'Ok I will come on the weekend'),
      ('9845012303', 4320, 'out', 'Woody Amber 50ml — ₹650. Available now.'),

      ('9845012305', 95, 'in',  'Hi, can I speak to someone about engraving a bottle?'),
      ('9845012305', 95, 'out', 'No problem — one of our staff will reply here shortly.'),
      ('9845012305', 52, 'in',  'It is for my wife, just her initials'),
      ('9845012305', 40, 'staff', 'Yes we can do initials on the 100ml bottle, it takes one day. Shall I note it down for you?')
    ) as t(phone, mins, dir, body)
  loop
    n := n + 1;
    select id into conv from wa_conversations where phone = m.phone;
    if conv is null then
      insert into wa_conversations (phone, state, created_at)
      values (m.phone, 'idle', now() - make_interval(mins => m.mins)) returning id into conv;
    end if;
    -- A second apart within the same minute, so replies sort after questions.
    insert into wa_messages (conversation_id, direction, body, wa_message_id, created_at)
    values (conv, case when m.dir = 'staff' then 'out' else m.dir end, m.body, 'wamid.DEMOCHAT' || n,
            now() - make_interval(mins => m.mins) + make_interval(secs => case when m.dir = 'in' then 0 else 2 end));
    -- A staff reply carries its sender, as /api/whatsapp/send records it.
    if m.dir = 'staff' then
      update wa_messages set sent_by = (select id from staff where is_owner limit 1),
                             sent_by_name = (select name from staff where is_owner limit 1)
       where wa_message_id = 'wamid.DEMOCHAT' || n;
    end if;
    conv := null;
  end loop;

  -- Conversation state as the bot would have left it.
  update wa_conversations c set
    last_inbound_at  = (select max(created_at) from wa_messages where conversation_id = c.id and direction = 'in'),
    last_outbound_at = (select max(created_at) from wa_messages where conversation_id = c.id and direction = 'out'),
    needs_attention  = c.phone in ('9845012302', '9845012305'),
    state            = case c.phone when '9823456710' then 'awaiting_confirm'
                                    when '9845012303' then 'awaiting_confirm'
                                    else 'idle' end
  where c.phone in ('9845012302','9845012304','9823456710','9845012303','9845012305');

  -- Sana's reservation, exactly as createReservation writes it.
  insert into reservations (customer_id, phone, fragrance_id, size_ml, status, source, created_at, updated_at)
  select cu.id, '9845012304', f.id, 100, 'requested', 'whatsapp', now() - interval '127 minutes', now() - interval '127 minutes'
    from customers cu, fragrances f
   where cu.phone = '9845012304' and f.name = 'Rose Attar';
end $$;
