-- 017: the inbox knows who it is talking to.
--
-- v_wa_inbox joined customers on wa_conversations.customer_id, which nothing
-- ever sets — the bot creates conversations from the phone number alone — so
-- every chat showed a bare number, even for a customer billed last week.
-- Match on phone instead (both are 10 digits, both unique), keeping an explicit
-- customer_id if one is ever set.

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
    c.last_inbound_at > (now() - '24:00:00'::interval) AS window_open
   FROM wa_conversations c
     LEFT JOIN customers cu ON cu.id = c.customer_id OR (c.customer_id IS NULL AND cu.phone = c.phone)
  ORDER BY c.needs_attention DESC, c.last_inbound_at DESC NULLS LAST;
