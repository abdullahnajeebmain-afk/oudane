-- OUDANE — migration 009: broadcasts
--
-- A broadcast is an approved Meta template sent to a filtered list of
-- customers, paced over 2-3 days. Three facts drive this whole schema:
--
--   1. A send must survive interruption. The laptop closes, the token expires,
--      the tab is refreshed. State therefore lives per recipient row, never in
--      the browser, and the list is built once and frozen.
--   2. Outside a customer's 24-hour window Meta delivers approved templates
--      only, and free text is accepted and then silently dropped. So a
--      broadcast is always a template plus its variables — never prose.
--   3. An unverified business may message 250 unique recipients per 24 hours.
--      At ~170 customers one broadcast fits, but two in a day would not.
--
-- Additive only: nothing here alters or drops an existing object.

-- ---------------------------------------------------------------------------
-- broadcasts — one row per campaign
-- ---------------------------------------------------------------------------
create table if not exists broadcasts (
  id            uuid primary key default gen_random_uuid(),

  -- Must match an approved template name in WhatsApp Manager exactly,
  -- underscores included. Not a foreign key: approval lives at Meta, and a
  -- local mirror of it would go stale silently.
  template_name text not null,
  template_lang text not null default 'en',

  -- Meta checks content against category and reclassifies or rejects a wrong
  -- one. Stored per broadcast so history shows what each send actually cost:
  -- marketing is 7.5x utility.
  category      text not null default 'marketing'
                check (category in ('marketing', 'utility')),

  -- What the owner calls it in the history list. "Diwali 2026", not a uuid.
  title         text,

  -- The draft's own settings — the occasion, the fragrance being pushed.
  -- Kept for redisplay and audit only; what actually sends is frozen per
  -- recipient below.
  settings      jsonb not null default '{}'::jsonb,

  status        text not null default 'draft'
                check (status in ('draft','sending','paused','done','cancelled')),

  -- Headroom under Meta's 250/24h unverified ceiling. A column rather than a
  -- constant in code so it can be raised the day the number is verified.
  daily_cap     int not null default 200 check (daily_cap > 0),

  created_by    uuid references staff(id),
  created_at    timestamptz not null default now(),
  started_at    timestamptz,
  finished_at   timestamptz
);

-- ---------------------------------------------------------------------------
-- broadcast_recipients — one row per person per broadcast
-- ---------------------------------------------------------------------------
create table if not exists broadcast_recipients (
  id            uuid primary key default gen_random_uuid(),
  broadcast_id  uuid not null references broadcasts(id) on delete cascade,
  customer_id   uuid not null references customers(id),

  -- Frozen at build time. The customer row can change between building the
  -- list and finishing the send two days later; the message must go where the
  -- owner saw it was going.
  phone         text not null check (phone ~ '^[6-9][0-9]{9}$'),

  -- The resolved {{1}}, {{2}}, {{3}} in Meta's positional order, e.g.
  -- ["Rahul","Diwali","Amber Noir"]. Resolved when the list is built, not at
  -- send time, so what the owner previewed is what every recipient gets — a
  -- sale made on day two cannot rewrite a message drafted on day one.
  variables     jsonb not null default '[]'::jsonb
                check (jsonb_typeof(variables) = 'array'),

  status        text not null default 'pending'
                check (status in ('pending','sent','failed','skipped')),

  wa_message_id text,        -- Meta's id, for matching delivery webhooks later
  error         text,        -- the API's own words; code 190 means token expired
  attempts      int not null default 0,
  sent_at       timestamptz,
  created_at    timestamptz not null default now(),

  -- The interruption guard. Re-running the build cannot queue a second copy,
  -- and a retry after a crash cannot message anyone twice.
  unique (broadcast_id, customer_id)
);

-- The drain query is "next N pending in this broadcast", run repeatedly.
create index if not exists broadcast_recipients_drain_idx
  on broadcast_recipients (broadcast_id, status);

-- ---------------------------------------------------------------------------
-- Sending marks the customer as messaged
-- ---------------------------------------------------------------------------
-- customers.last_messaged_at is the stop-forever guard v_due_to_buy already
-- checks. A trigger rather than a line in the send route: the route will not
-- be the only thing that ever writes here, and forgetting it means the same
-- forty people get messaged every cycle until staff stop reading the screen.
create or replace function mark_customer_messaged()
returns trigger
language plpgsql
security definer
set search_path to 'public'
as $fn$
begin
  if new.status = 'sent' and coalesce(old.status, '') is distinct from 'sent' then
    update customers
       set last_messaged_at = coalesce(new.sent_at, now())
     where id = new.customer_id;
  end if;
  return new;
end;
$fn$;

drop trigger if exists trg_mark_customer_messaged on broadcast_recipients;
create trigger trg_mark_customer_messaged
  after insert or update of status on broadcast_recipients
  for each row execute function mark_customer_messaged();

-- ---------------------------------------------------------------------------
-- v_broadcasts — the persistent progress count
-- ---------------------------------------------------------------------------
-- Progress is derived, never stored. A counter column and the row states would
-- drift apart the first time a send is interrupted mid-flight, and the counter
-- is the one the owner would be reading.
create or replace view v_broadcasts as
select
  b.id, b.template_name, b.template_lang, b.category, b.title, b.settings,
  b.status, b.daily_cap, b.created_by, b.created_at, b.started_at, b.finished_at,
  s.name                                                as created_by_name,
  count(r.id)                                           as total,
  count(*) filter (where r.status = 'sent')             as sent,
  count(*) filter (where r.status = 'failed')           as failed,
  count(*) filter (where r.status = 'pending')          as pending,
  count(*) filter (where r.status = 'skipped')          as skipped,
  -- What the drain checks before sending another batch. Counted from rows
  -- rather than tracked, so a restart cannot lose the day's tally.
  count(*) filter (
    where r.status = 'sent' and r.sent_at > now() - interval '24 hours'
  )                                                     as sent_24h
from broadcasts b
left join broadcast_recipients r on r.broadcast_id = b.id
left join staff s on s.id = b.created_by
group by b.id, b.template_name, b.template_lang, b.category, b.title,
         b.settings, b.status, b.daily_cap, b.created_by, b.created_at,
         b.started_at, b.finished_at, s.name;

-- ---------------------------------------------------------------------------
-- v_broadcast_audience — the pool the screen filters and counts
-- ---------------------------------------------------------------------------
-- Every customer plus the handful of facts the filters and the template
-- variables need. Deliberately not v_due_to_buy: that view answers "whose
-- bottle is running out", which is one campaign out of four, and its own
-- 21-day window would silently shrink a festival send.
create or replace view v_broadcast_audience as
select
  c.id                        as customer_id,
  c.name,
  c.phone,
  c.consent,
  c.last_messaged_at,
  ls.fragrance_name           as last_fragrance,
  ls.size_ml                  as last_size_ml,
  ls.sold_at                  as last_bought,
  case when ls.sold_at is null then null
       else (current_date - ls.sold_at::date) end as days_since_purchase,
  coalesce(agg.bottles, 0)    as bottles_bought,
  coalesce(agg.spend, 0)      as lifetime_spend
from customers c
-- Latest real bottle. Reversals and reversed rows are excluded: they were
-- never sold, and "your Oud Muattar is running low" about a bottle that was
-- billed by mistake is the message that loses a customer.
left join lateral (
  select v.fragrance_name, v.size_ml, v.sold_at
    from v_sales_enriched v
   where v.customer_id = c.id
     and not v.is_reversal and not v.was_reversed
   order by v.sold_at desc
   limit 1
) ls on true
left join lateral (
  select count(*) as bottles, sum(v.price) as spend
    from v_sales_enriched v
   where v.customer_id = c.id
     and not v.is_reversal and not v.was_reversed
) agg on true;

-- ---------------------------------------------------------------------------
-- RLS — owner only
-- ---------------------------------------------------------------------------
-- Messages is an owner-only tab in the nav. The send route runs on the
-- service-role key and bypasses these, which is what lets a drain finish a
-- broadcast with nobody signed in.
alter table broadcasts           enable row level security;
alter table broadcast_recipients enable row level security;

drop policy if exists broadcasts_owner on broadcasts;
create policy broadcasts_owner on broadcasts
  for all using (is_owner()) with check (is_owner());

drop policy if exists broadcast_recipients_owner on broadcast_recipients;
create policy broadcast_recipients_owner on broadcast_recipients
  for all using (is_owner()) with check (is_owner());

-- A view runs as its owner by default, which bypasses the RLS of whoever is
-- querying it. Without these two lines the policies above are decoration: a
-- signed-in staff member could not read `broadcasts` but could read
-- `v_broadcasts` over it. Verified both ways — a non-owner sees zero rows.
--
-- The eleven older views in this database are still definer views. That is a
-- separate question and mostly harmless, because the tables under them are
-- readable by any signed-in user anyway; these two are the first views over an
-- owner-only table.
alter view v_broadcasts         set (security_invoker = on);
alter view v_broadcast_audience set (security_invoker = on);
