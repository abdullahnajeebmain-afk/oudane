// FILE: oudane/lib/supabaseAdmin.js
//
// Service-role Supabase client. It bypasses RLS, which is exactly why the
// WhatsApp webhook needs it — Meta is not signed in as any user — and exactly
// why it must never reach the browser.
//
// Import this ONLY from server code under app/api/**. The `server-only`
// package is not installed, so the window check below is the guard.
//
// Exported as a function rather than a ready-made client on purpose: the key
// is read on first use, so a missing SUPABASE_SERVICE_ROLE_KEY fails at the
// call with a readable message instead of crashing the build.

import { createClient } from '@supabase/supabase-js';

if (typeof window !== 'undefined') {
  throw new Error(
    'lib/supabaseAdmin.js was imported into browser code. It carries a ' +
    'service-role key that bypasses RLS — use lib/supabase.js on the client.'
  );
}

let client = null;

export function getSupabaseAdmin() {
  if (client) return client;

  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;

  if (!url) {
    throw new Error('NEXT_PUBLIC_SUPABASE_URL is not set in .env.local.');
  }
  if (!serviceKey) {
    throw new Error(
      'SUPABASE_SERVICE_ROLE_KEY is not set. Supabase dashboard -> Project ' +
      'Settings -> API -> service_role key. Add it to .env.local with NO ' +
      'NEXT_PUBLIC_ prefix, then restart next dev.'
    );
  }

  // No session handling: this client is the service role on every call, so
  // there is nobody to sign in, persist or refresh.
  client = createClient(url, serviceKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  return client;
}
