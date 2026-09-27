-- 020: keep what Meta actually posted.
--
-- The app stores its own reading of a message (wa_messages). When a line in the
-- inbox is disputed — "I never sent that" — there is nothing to check it
-- against. This keeps the raw webhook so sender, type and timestamp can be read
-- exactly as Meta sent them.
--
-- Everything is stored, including delivery receipts, because a missing message
-- is as interesting as an unexpected one. Written by the service role only; no
-- policy is added, so RLS denies every browser session (the inbox has no reason
-- to read it, and it holds customer phone numbers in raw form).

create table if not exists wa_webhook_log (
  id          uuid primary key default gen_random_uuid(),
  received_at timestamptz not null default now(),
  kind        text,          -- 'message' | 'status' | null for anything else
  phone       text,          -- sender for a message, recipient for a receipt
  wa_message_id text,
  payload     jsonb not null
);

create index if not exists wa_webhook_log_received_idx on wa_webhook_log (received_at desc);
create index if not exists wa_webhook_log_message_idx on wa_webhook_log (wa_message_id);

alter table wa_webhook_log enable row level security;

-- Debugging something recent is the only use, so rows expire. Called from the
-- webhook route now and then rather than by a scheduler, which the free tier
-- does not run.
create or replace function purge_wa_webhook_log()
returns void language sql security definer set search_path = public as $$
  delete from wa_webhook_log where received_at < now() - interval '90 days';
$$;
