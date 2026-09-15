-- 015: a reservation can hold several bottles.
--
-- Each bottle stays its own row (status, can_make and sale_id are per bottle,
-- as sales are). Rows reserved together share group_id; a single-bottle
-- reservation, including every one the WhatsApp bot creates, leaves it null
-- and groups by its own id.

alter table reservations add column if not exists group_id uuid;
create index if not exists reservations_group_id_idx on reservations (group_id);

create or replace view v_reservations as
 SELECT r.id,
    r.phone,
    r.size_ml,
    r.status,
    r.source,
    r.note,
    r.created_at,
    r.updated_at,
    r.sale_id,
    f.name AS fragrance_name,
    cu.name AS customer_name,
    st.name AS updated_by_name,
    COALESCE(( SELECT sum(m.delta_ml) AS sum
           FROM oil_movements m
          WHERE m.fragrance_id = r.fragrance_id), 0::numeric) >= (r.size_ml::numeric * f.oil_pct / 100.0) AS can_make,
    COALESCE(r.group_id, r.id) AS group_key
   FROM reservations r
     JOIN fragrances f ON f.id = r.fragrance_id
     LEFT JOIN customers cu ON cu.id = r.customer_id
     LEFT JOIN staff st ON st.id = r.updated_by
  ORDER BY r.created_at DESC;
