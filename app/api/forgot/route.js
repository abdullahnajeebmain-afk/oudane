// FILE: oudane/app/api/forgot/route.js
//
// Forgot password, by username. Only the owner gets a reset email: Supabase's
// built-in mailer delivers to the project team only, and staff passwords are
// set by the owner from Account. So a staff username gets told to ask the owner,
// and the owner's email is looked up here so the browser never sees it.
//
// Unknown usernames get the same "sent" answer as the owner, so this can't be
// used to find out which usernames exist.

import { createClient } from '@supabase/supabase-js';
import { getSupabaseAdmin } from '../../../lib/supabaseAdmin';

export async function POST(request) {
  let body;
  try {
    body = await request.json();
  } catch {
    return Response.json({ error: 'Expected JSON.' }, { status: 400 });
  }
  const username = String(body?.username || '').trim().toLowerCase();
  if (!username) return Response.json({ error: 'Enter your username.' }, { status: 400 });

  const admin = getSupabaseAdmin();
  const { data: staff } = await admin.from('staff').select('id,is_owner').eq('username', username).maybeSingle();
  if (!staff) return Response.json({ sent: true });
  if (!staff.is_owner) return Response.json({ staff: true });

  const { data: user } = await admin.auth.admin.getUserById(staff.id);
  if (!user?.user?.email) return Response.json({ sent: true });

  const anon = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { error } = await anon.auth.resetPasswordForEmail(user.user.email, {
    // The page's own origin (a tunnel or Vercel URL), not the server's localhost.
    redirectTo: request.headers.get('origin') || new URL(request.url).origin,
  });
  if (error) return Response.json({ error: error.message }, { status: 400 });
  return Response.json({ sent: true });
}
