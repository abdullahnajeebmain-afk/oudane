-- 018: who sent each message, and which chats are really waiting on staff.
--
-- sent_by / sent_by_name
--   Outgoing messages were indistinguishable: the bot's menu and a staff reply
--   looked the same in the thread. The send route now records the staff member
--   (id, and name copied at send time so the thread never needs to read the
--   staff table); the broadcast route records "Broadcast"; the bot leaves both
--   null. A null sender on an outgoing message means the bot.
--
-- awaiting_staff
--   needs_attention alone can't tell "nobody has answered" from "staff answered
--   and the customer went quiet". A flagged chat is awaiting staff only when the
--   customer spoke after the last staff reply (or no staff reply exists). The
--   inbox sorts and counts by this; lib/waBot.js hands a chat back to the bot
--   once the last staff reply is more than 24 hours old.
--
-- last_customer_message
--   The list previews what the customer said, not the bot's last menu.

alter table wa_messages add column if not exists sent_by uuid references staff(id);
alter table wa_messages add column if not exists sent_by_name text;

create or replace view v_wa_inbox as
 SELECT c.id,
    c.phone,
    COALESCE(c.customer_id, cu.id) AS customer_id,
    c.state,
    c.needs_attention,
    c.last_inbound_at,
    c.last_outbound_at,
    cu.name AS customer_name,
    ( SELECT m.body
           FROM wa_messages m
          WHERE m.conversation_id = c.id
          ORDER BY m.created_at DESC
         LIMIT 1) AS last_message,
    ( SELECT count(*) AS count
           FROM wa_messages m
          WHERE m.conversation_id = c.id) AS message_count,
    c.last_inbound_at > (now() - '24:00:00'::interval) AS window_open,
    ( SELECT m.body
           FROM wa_messages m
          WHERE m.conversation_id = c.id AND m.direction = 'in'
          ORDER BY m.created_at DESC
         LIMIT 1) AS last_customer_message,
    s.last_staff_reply_at,
    c.needs_attention AND (s.last_staff_reply_at IS NULL OR c.last_inbound_at > s.last_staff_reply_at) AS awaiting_staff
   FROM wa_conversations c
     LEFT JOIN customers cu ON cu.id = c.customer_id OR (c.customer_id IS NULL AND cu.phone = c.phone)
     LEFT JOIN LATERAL ( SELECT max(m.created_at) AS last_staff_reply_at
           FROM wa_messages m
          WHERE m.conversation_id = c.id AND m.direction = 'out' AND m.sent_by IS NOT NULL) s ON true
  ORDER BY (c.needs_attention AND (s.last_staff_reply_at IS NULL OR c.last_inbound_at > s.last_staff_reply_at)) DESC,
           c.needs_attention DESC, c.last_inbound_at DESC NULLS LAST;
