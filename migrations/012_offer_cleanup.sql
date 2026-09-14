-- OUDANE — migration 012: restarting, hiding and deleting ended offers
--
-- ended_at  when an offer was ended early. Offers that simply reach ends_on
--           need no stamp; ends_on already says when. The Offers screen lists
--           an ended offer for 30 days after whichever of the two applies.
-- hidden    "Remove from list" for an offer a sale already used. Such an offer
--           cannot be deleted: the sale must keep saying which offer lowered
--           its price (sales_discount_explained_ck), and sales are never
--           edited. Never-used offers are deleted outright instead.
--
-- Additive only.

alter table offers add column if not exists ended_at timestamptz;
alter table offers add column if not exists hidden boolean not null default false;

-- Offers ended before this migration get a stamp so the 30-day window starts
-- from today rather than dropping them off the list immediately.
update offers set ended_at = now() where active = false and ended_at is null;
