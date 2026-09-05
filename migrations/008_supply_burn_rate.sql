-- ============================================================================
-- OUDANE — migration 008: measure supply usage the way oil is measured
--
-- Paste into the Supabase SQL Editor and run. Safe to run twice.
-- Replaces the v_supply_status view from 007. No table or data changes.
--
-- Two corrections, both about how the burn rate is calculated.
--
-- 1. NET THE REVERSALS. 007 counted only negative movements, so a bottle rung
--    up and immediately reversed as "not made" counted as one used even though
--    it went straight back on the shelf. Usage was overstated. v_oil_status
--    already nets, so oil and supplies disagreed about the same event.
--
-- 2. DIVIDE BY DAYS OBSERVED, NOT A FLAT 30. This is the one that mattered.
--    007 divided by 30 regardless of how much history existed. Supplies only
--    began recording when 007 ran, so with one day of data the burn rate came
--    out roughly thirty times too low, days-of-cover came out enormous, and a
--    supply would never have crossed the 21-day threshold. Bottles would have
--    run out with the screen still calling them fine.
--
--    v_oil_status measures against whole days since the first recorded sale,
--    capped at 30. Matching that keeps one meaning for "21 days of cover"
--    across oil, bottles and alcohol.
--
-- The window is global rather than per-supply on purpose: a supply added later
-- would otherwise be judged on a few hours of history and read as either
-- infinite cover or a panic.
-- ============================================================================

-- Dropped rather than replaced: CREATE OR REPLACE VIEW can only append columns,
-- and this renames used_30d to used_window and inserts window_days ahead of the
-- existing ones. No CASCADE — nothing should depend on this view, and if
-- something does, the error is what you want to see.
drop view if exists v_supply_status;

create view v_supply_status as
with observed as (
  -- Whole days of history shared by every supply. LEAST/GREATEST ignore nulls,
  -- so an empty ledger yields 30 and the cold-start branch takes over anyway.
  select greatest(1, least(30, current_date - min(created_at)::date))::numeric as days
    from supply_movements
   where reason = 'sale'
),
totals as (
  select s.id, s.name, s.kind, s.unit, s.size_ml, s.sort_order,
         coalesce(sum(m.delta), 0) as qty
    from supplies s
    left join supply_movements m on m.supply_id = s.id
   where s.active
   group by s.id, s.name, s.kind, s.unit, s.size_ml, s.sort_order
),
burn as (
  -- No delta < 0 filter: summing every 'sale' row nets a returning reversal
  -- against the sale it cancels. Clamped at zero so a window holding more
  -- returns than sales reads as no history rather than negative usage.
  select m.supply_id,
         greatest(-sum(m.delta), 0) as used
    from supply_movements m
   where m.reason = 'sale'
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
       coalesce(b.used, 0)                                   as used_window,
       (select days from observed)                           as window_days,
       case when coalesce(b.used, 0) > 0
            then coalesce(b.used, 0) / (select days from observed)
       end                                                   as per_day,
       case when coalesce(b.used, 0) > 0
            then t.qty / (coalesce(b.used, 0) / (select days from observed))
       end                                                   as days_cover,
       (coalesce(b.used, 0) = 0)                             as cold_start,
       (t.qty < 0)                                           as missing_restock
  from totals t
  left join burn b on b.supply_id = t.id;

grant select on v_supply_status to authenticated;
