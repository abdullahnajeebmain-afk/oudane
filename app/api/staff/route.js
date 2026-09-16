// FILE: oudane/app/api/staff/route.js
//
// Owner-only account management: list staff, add a login, set a new password,
// deactivate and reactivate.
//
// It runs on the server because both need the service-role key. The owner types
// the password; nobody is emailed. Supabase's built-in mailer only delivers to
// the project's own team, and counter staff often have no working email anyway,
// so a forgotten staff password is fixed by the owner, in the shop.

import { createClient } from '@supabase/supabase-js';
import { getSupabaseAdmin } from '../../../lib/supabaseAdmin';

// ponytail: same check as app/api/whatsapp/broadcast/route.js; move to lib/ if a
// fourth route needs it.
async function callingOwner(request) {
  const header = request.headers.get('authorization') || '';
  const token = header.startsWith('Bearer ') ? header.slice(7) : null;
  if (!token) return null;

  const anon = createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY
  );
  const { data, error } = await anon.auth.getUser(token);
  if (error || !data?.user) return null;

  const { data: staff } = await getSupabaseAdmin()
    .from('staff').select('id,is_owner').eq('id', data.user.id).maybeSingle();
  return staff?.is_owner ? staff : null;
}

const MIN_PASSWORD = 8;

export async function POST(request) {
  if (!(await callingOwner(request))) {
    return Response.json({ error: 'Only the owner can manage staff.' }, { status: 403 });
  }

  let body;
  try {
    body = await request.json();
  } catch {
    return Response.json({ error: 'Expected JSON.' }, { status: 400 });
  }

  const { action, password } = body || {};
  const admin = getSupabaseAdmin();

  // Staff rows plus whether each login is switched off. The ban lives on the
  // auth user, which the browser cannot read.
  if (action === 'list') {
    const [{ data: rows, error }, { data: users }] = await Promise.all([
      admin.from('staff').select('id,name,username,is_owner')
        .order('is_owner', { ascending: false }).order('name'),
      // ponytail: first 1000 logins only; a perfume counter will not get near it.
      admin.auth.admin.listUsers({ perPage: 1000 }),
    ]);
    if (error) return Response.json({ error: error.message }, { status: 500 });
    const now = Date.now();
    const banned = new Set(
      (users?.users || [])
        .filter((u) => u.banned_until && new Date(u.banned_until).getTime() > now)
        .map((u) => u.id)
    );
    return Response.json({
      staff: rows.map((r) => ({ ...r, active: !banned.has(r.id) })),
    });
  }

  // Deactivate blocks sign-in and token refresh. Nothing is deleted: their name
  // stays on every sale and movement they recorded.
  // ponytail: a session already open keeps working until its access token
  // expires (up to an hour). Add an `active` check to RLS if that hour matters.
  if (action === 'deactivate' || action === 'reactivate') {
    const { data: target } = await admin
      .from('staff').select('id,is_owner').eq('id', body.id || '').maybeSingle();
    if (!target) return Response.json({ error: 'No such staff member.' }, { status: 404 });
    if (target.is_owner) {
      return Response.json({ error: 'An owner account cannot be deactivated.' }, { status: 400 });
    }
    const { error } = await admin.auth.admin.updateUserById(target.id, {
      ban_duration: action === 'deactivate' ? '876000h' : 'none', // ~100 years
    });
    if (error) return Response.json({ error: error.message }, { status: 400 });
    return Response.json({ ok: true });
  }

  if (typeof password !== 'string' || password.length < MIN_PASSWORD) {
    return Response.json(
      { error: `Password must be at least ${MIN_PASSWORD} characters.` },
      { status: 400 }
    );
  }

  if (action === 'create') {
    const name = (body.name || '').trim();
    const email = (body.email || '').trim().toLowerCase();
    if (!name) return Response.json({ error: 'Enter a name.' }, { status: 400 });
    if (!email.includes('@')) return Response.json({ error: 'Enter an email.' }, { status: 400 });
    // Staff sign in with this; the email is only for password resets (migration 019).
    const username = (body.username || '').trim().toLowerCase();
    if (!/^[a-z0-9._]{3,20}$/.test(username)) {
      return Response.json({ error: 'Username: 3–20 letters or numbers, no spaces.' }, { status: 400 });
    }
    const { data: taken } = await admin.from('staff').select('id').eq('username', username).maybeSingle();
    if (taken) return Response.json({ error: `The username "${username}" is already taken.` }, { status: 400 });

    // email_confirm: the owner is vouching for the address, and no mail is sent.
    const { data, error } = await admin.auth.admin.createUser({
      email, password, email_confirm: true,
    });
    if (error) return Response.json({ error: error.message }, { status: 400 });

    const { error: rowError } = await admin
      .from('staff').insert({ id: data.user.id, name, username, is_owner: false });
    if (rowError) {
      // A login with no staff row can sign in but every screen fails. Undo it.
      await admin.auth.admin.deleteUser(data.user.id);
      return Response.json({ error: rowError.message }, { status: 500 });
    }
    return Response.json({ ok: true, id: data.user.id });
  }

  if (action === 'set_password') {
    const { data: target } = await admin
      .from('staff').select('id').eq('id', body.id || '').maybeSingle();
    if (!target) return Response.json({ error: 'No such staff member.' }, { status: 404 });

    const { error } = await admin.auth.admin.updateUserById(target.id, { password });
    if (error) return Response.json({ error: error.message }, { status: 400 });
    return Response.json({ ok: true });
  }

  return Response.json({ error: 'Unknown action.' }, { status: 400 });
}
