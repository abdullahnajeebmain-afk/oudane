-- 022: a flat rupee discount on the bill.
--
-- "₹200 off" is how a shop announces a festival offer; a percentage is how
-- software thinks. Both now exist.
--
-- The amount is spread across the bottles in proportion to their normal price,
-- because a sale stores one row per bottle and revenue is the sum of those
-- rows. Rounding lands on the last bottle so the bill adds up exactly.
--
-- It is a bill offer, so it can carry a min_spend (migration 021). Without one,
-- the bill screen refuses it on any bill worth less than the discount: a free
-- bottle is only ever the Y in buy X get Y.

alter table offers add column if not exists amount numeric check (amount > 0);

alter table offers drop constraint if exists offers_kind_check;
alter table offers add constraint offers_kind_check
  check (kind in ('bill_percent', 'bill_amount', 'special_price', 'buy_x_get_y'));

alter table offers drop constraint if exists offers_shape;
alter table offers add constraint offers_shape check (
     (kind = 'bill_percent'  and percent is not null)
  or (kind = 'bill_amount'   and amount is not null)
  or (kind = 'special_price' and fragrance_id is not null and size_ml is not null and price is not null)
  or (kind = 'buy_x_get_y'   and buy_qty is not null and get_qty is not null and percent is not null)
);

alter table offers drop constraint if exists offers_min_spend_ck;
alter table offers add constraint offers_min_spend_ck check (
  min_spend is null
  or (min_spend > 0 and kind in ('bill_percent', 'bill_amount', 'buy_x_get_y'))
);
