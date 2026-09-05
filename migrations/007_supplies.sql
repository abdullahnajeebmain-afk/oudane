-- ============================================================================
-- OUDANE — migration 007: bottles and alcohol
--
-- Paste into the Supabase SQL Editor and run. Safe to run twice.
--
-- Adds the two consumables that are not fragrance oil:
--   * bottles, one row per size (50 ml and 100 ml), counted in pieces
--   * alcohol, one row, counted in millilitres
--
-- Same shape as oil, deliberately: stock is sum(supply_movements.delta) and is
-- never stored as a column. The ledger is append-only — no UPDATE or DELETE
-- policy exists, so a mistake is corrected with a compensating row, exactly as
-- oil_movements works.
--
-- Alcohol per bottle is whatever the bottle is not oil:
--     size_ml * (1 - fragrances.oil_pct / 100)
-- A 50 ml at 25% oil consumes 12.5 ml of oil and 37.5 ml of alcohol. Nothing
-- new to maintain, and it self-corrects when oil_pct is edited.
--
-- Reversals follow the existing returns_oil flag, the same rule oil already
-- uses: once a perfume is mixed and bottled, none of the raw materials come
-- back. Only "billed by mistake — not made yet" returns anything.
--
-- NOTE ON HISTORY: this does not backfill sales made before it ran. Their
-- bottles and alcohol were consumed but are not in the ledger. So the opening
-- stock you enter in the app should be what is physically on the shelf TODAY,
-- not what you started the month with.
-- ============================================================================

-- ---------------------------------------------------------------- supplies --
create table if not exists supplies (
  id          uuid primary key default gen_random_uuid(),
  name        text not null,
  kind        text not null check (kind in ('bottle', 'alcohol')),
  unit        text not null check (unit in ('pcs', 'ml')),
  size_ml     int,                       -- which bottle size; null for alcohol
  active      boolean not null default true,
  sort_order  int not null default 0,
  created_at  timestamptz not null default now()
);

-- One bottle row per size, and exactly one alcohol row. Without these the
-- trigger could find two matches and silently pick one.
create unique index if not exists supplies_bottle_size_uq
  on supplies (size_ml) where kind = 'bottle';
create unique index if not exists supplies_alcohol_uq
  on supplies (kind) where kind = 'alcohol';

-- ------------------------------------------------------- movements ledger --
-- delta is negative when something is consumed, positive when it is restocked.
-- numeric rather than int because alcohol comes off in fractions of a ml.
create table if not exists supply_movements (
  id          uuid primary key default gen_random_uuid(),
  supply_id   uuid not null references supplies (id),
  delta       numeric not null,
  reason      text not null check (reason in ('sale', 'restock', 'opening', 'loss', 'correction')),
  sale_id     uuid references sales (id),
  note        text,
  created_by  uuid references staff (id),
  created_at  timestamptz not null default now()
);

create index if not exists supply_movements_supply_idx
  on supply_movements (supply_id, created_at desc);
create index if not exists supply_movements_sale_idx
  on supply_movements (sale_id);

-- ------------------------------------------------------------------ seed ---
-- Quantities start at zero on purpose. Opening stock is entered through the
-- app so it carries a date and a staff name like every other movement.
insert into supplies (name, kind, unit, size_ml, sort_order)
values ('Bottle 50 ml',  'bottle',  'pcs', 50,   1),
       ('Bottle 100 ml', 'bottle',  'pcs', 100,  2),
       ('Alcohol',       'alcohol', 'ml',  null, 3)
on conflict do nothing;

-- --------------------------------------------------------------- trigger ---
create or replace function consume_supplies()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_oil_pct   numeric;
  v_alcohol   numeric;
  v_bottle_id uuid;
  v_alc_id    uuid;
  v_sign      int;
begin
  -- A reversal that does not return raw materials writes nothing at all.
  if new.reverses_sale_id is not null and coalesce(new.returns_oil, false) = false then
    return new;
  end if;

  -- A sale consumes; a reversal that returns puts the same amount back.
  v_sign := case when new.reverses_sale_id is null then -1 else 1 end;

  select oil_pct into v_oil_pct from fragrances where id = new.fragrance_id;

  -- If oil_pct is missing, this treats the bottle as all alcohol. That
  -- over-counts alcohol use, which under-counts alcohol stock — the safer
  -- failure, because running out mid-sale costs a customer.
  v_alcohol := new.size_ml * (1 - coalesce(v_oil_pct, 0) / 100.0);

  select id into v_bottle_id
    from supplies
   where kind = 'bottle' and size_ml = new.size_ml and active;

  select id into v_alc_id
    from supplies
   where kind = 'alcohol' and active;

  -- A size with no bottle row records nothing rather than failing the sale.
  -- Billing must never be blocked by a supplies gap.
  if v_bottle_id is not null then
    insert into supply_movements (supply_id, delta, reason, sale_id, created_by)
    values (v_bottle_id, v_sign * 1, 'sale', new.id, new.created_by);
  end if;

  if v_alc_id is not null and v_alcohol > 0 then
    insert into supply_movements (supply_id, delta, reason, sale_id, created_by)
    values (v_alc_id, v_sign * v_alcohol, 'sale', new.id, new.created_by);
  end if;

  return new;
end
$$;

drop trigger if exists sales_consume_supplies on sales;
create trigger sales_consume_supplies
  after insert on sales
  for each row execute function consume_supplies();

-- ------------------------------------------------------------------- RLS ---
alter table supplies         enable row level security;
alter table supply_movements enable row level security;

drop policy if exists supplies_read           on supplies;
drop policy if exists supplies_write          on supplies;
drop policy if exists supply_movements_read   on supply_movements;
drop policy if exists supply_movements_insert on supply_movements;

create policy supplies_read on supplies
  for select to authenticated using (true);

-- Adding or renaming a supply is an owner decision.
create policy supplies_write on supplies
  for all to authenticated using (is_owner()) with check (is_owner());

create policy supply_movements_read on supply_movements
  for select to authenticated using (true);

-- Staff record what they can see: stock arriving, an opening count, breakage.
-- 'correction' stays owner-only, matching how oil is handled. 'sale' rows come
-- from the trigger, which runs security definer and bypasses this.
create policy supply_movements_insert on supply_movements
  for insert to authenticated
  with check (reason in ('restock', 'opening', 'loss') or is_owner());

-- No update or delete policy anywhere: the ledger is append-only.

-- ----------------------------------------------------------------- views ---
-- Mirrors v_oil_status so the app can judge "running low" the same way for a
-- bottle as it does for an oil: days of cover against the 21-day reorder rule,
-- falling back to a flat count before there is any sales history.
create or replace view v_supply_status as
with totals as (
  select s.id, s.name, s.kind, s.unit, s.size_ml, s.sort_order,
         coalesce(sum(m.delta), 0) as qty
    from supplies s
    left join supply_movements m on m.supply_id = s.id
   where s.active
   group by s.id, s.name, s.kind, s.unit, s.size_ml, s.sort_order
),
burn as (
  select m.supply_id,
         -sum(m.delta) as used_30d
    from supply_movements m
   where m.reason = 'sale'
     and m.delta < 0
     and m.created_at >= now() - interval '30 days'
   group by m.supply_id
)
select t.id,
       t.name,
       t.kind,
       t.unit,
       t.size_ml,
       t.sort_order,
       t.qty,
       coalesce(b.used_30d, 0)                               as used_30d,
       case when coalesce(b.used_30d, 0) > 0
            then b.used_30d / 30.0 end                       as per_day,
       case when coalesce(b.used_30d, 0) > 0
            then t.qty / (b.used_30d / 30.0) end             as days_cover,
       (coalesce(b.used_30d, 0) = 0)                         as cold_start,
       (t.qty < 0)                                           as missing_restock
  from totals t
  left join burn b on b.supply_id = t.id;

-- Sale rows are excluded: the owner wants to see stock arriving and breakage,
-- not one line per bottle sold. Same as v_stock_activity does for oil.
create or replace view v_supply_activity as
select m.id,
       m.supply_id,
       s.name  as supply_name,
       s.unit,
       m.delta,
       m.reason,
       m.note,
       m.created_at,
       st.name as staff_name
  from supply_movements m
  join supplies s on s.id = m.supply_id
  left join staff st on st.id = m.created_by
 where m.reason <> 'sale'
 order by m.created_at desc;

-- ---------------------------------------------------------------- grants ---
-- The app never adds a supply — the three rows are seeded above — but the
-- owner policy is meaningless without the privilege behind it.
grant select, insert, update on supplies  to authenticated;
grant select, insert  on supply_movements to authenticated;
grant select          on v_supply_status   to authenticated;
grant select          on v_supply_activity to authenticated;
