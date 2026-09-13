-- OUDANE — migration 010: flag reasons the app actually offers
--
-- The Sales screen merged "wrong fragrance" and "wrong size" into one staff
-- button, "Wrong item", and added "Billed by mistake" (not_made). The check on
-- sale_flags was never updated, so every flag with either reason failed with a
-- constraint violation and staff could not flag those bills at all.
--
-- The new list is a superset: the old values stay valid, so nothing already
-- stored (there were no rows when this was written) can break.

alter table sale_flags drop constraint if exists sale_flags_reason_check;

alter table sale_flags add constraint sale_flags_reason_check check (
  reason in (
    'wrong_item', 'wrong_fragrance', 'wrong_size', 'wrong_price',
    'returned', 'not_made', 'other'
  )
);
