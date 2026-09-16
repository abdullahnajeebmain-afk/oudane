// FILE: oudane/app/api/login/route.js
//
// Sign in with a username (migration 019). Supabase logins are keyed by email,
// so the server looks up the email for the username with the service role and
// signs in on the staff member's behalf, returning the session for the browser
// to adopt. The email never reaches the browser, so the lookup can't be used to
// collect staff emails. Anything with an "@" is treated as an email, so the
// owner can still sign in the old way.
//
// ponytail: Supabase rate-limits sign-ins per IP, and here every attempt comes
// from the server's IP. Fine for one shop; add a per-username attempt counter
// if this ever faces the open internet at scale.

import { createClient } from '@supabase/supabase-js';
import { getSupabaseAdmin } from '../../../lib/supabaseAdmin';

const WRONG = 'That username and password don’t match. Check both and try again.';

export async function POST(request) {
  let body;
  try {
    body = await request.json();
  } catch {
    return Response.json({ error: 'Expected JSON.' }, { status: 400 });
  }
  const login = String(body?.username || '').trim().toLowerCase();
  const password = String(body?.password || '');
  if (!login || !password) return Response.json({ error: 'Enter your username and password.' }, { status: 400 });

  let email = login;
  if (!login.includes('@')) {
    const admin = getSupabaseAdmin();
    const { data: staff } = await admin.from('staff').select('id').eq('username', login).maybeSingle();
    if (!staff) return Response.json({ error: WRONG }, { status: 401 });
    const { data: user } = await admin.auth.admin.getUserById(staff.id);
    if (!user?.user?.email) return Response.json({ error: WRONG }, { status: 401 });
    email = user.user.email;
  }

  const anon = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { data, error } = await anon.auth.signInWithPassword({ email, password });
  if (error) {
    const wrong = /invalid login credentials/i.test(error.message);
    const banned = /banned/i.test(error.message);
    return Response.json(
      { error: wrong ? WRONG : banned ? 'This login has been switched off. Ask the owner.' : error.message },
      { status: wrong || banned ? 401 : 400 }
    );
  }
  return Response.json({
    access_token: data.session.access_token,
    refresh_token: data.session.refresh_token,
  });
}
