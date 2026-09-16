-- 019: staff sign in with a username, not an email.
--
-- Counter staff mix up email addresses; a short username they chose is easier.
-- The email stays on the login for password resets. The lookup from username to
-- login happens server-side (app/api/login/route.js, service role), so a
-- stranger can't use it to discover emails.
--
-- Lowercase letters, digits, dots and underscores, 3-20 long. Stored lowercase,
-- so "Osama" and "osama" are the same username.

alter table staff add column if not exists username text;

-- Existing staff get their name, squashed and lowercased, with a number on a clash.
with base as (
  select id, lower(regexp_replace(name, '[^A-Za-z0-9]', '', 'g')) as u,
         row_number() over (partition by lower(regexp_replace(name, '[^A-Za-z0-9]', '', 'g')) order by created_at, id) as n
  from staff where username is null
)
update staff s
   set username = left(case when length(b.u) >= 3 then b.u else 'staff' || b.u end, 18)
                  || case when b.n > 1 then b.n::text else '' end
  from base b where b.id = s.id;

alter table staff alter column username set not null;
alter table staff drop constraint if exists staff_username_ck;
alter table staff add constraint staff_username_ck check (username ~ '^[a-z0-9._]{3,20}$');
create unique index if not exists staff_username_key on staff (username);
