-- 021: a minimum bill for an offer.
--
-- "₹2,000 and above, 10% off" is the offer a shop asks for by name at a
-- festival, and it is the one condition every POS has that this one did not.
--
-- It applies to bill offers only (bill_percent, buy_x_get_y): a special price
-- IS the price of that bottle, so a threshold on it would mean the shelf price
-- changes depending on what else is in the basket.
--
-- The bill is measured before the offer, on normal prices, so the discount can
-- never pull the bill under its own threshold and cancel itself.

alter table offers add column if not exists min_spend numeric;

alter table offers drop constraint if exists offers_min_spend_ck;
alter table offers add constraint offers_min_spend_ck check (
  min_spend is null
  or (min_spend > 0 and kind in ('bill_percent', 'buy_x_get_y'))
);
