// FILE: oudane/components/AuthGate.js  — REPLACE WHOLE FILE
// Same logic as before, restyled to the light palette.

'use client';

import { useEffect, useState } from 'react';
import { supabase } from '../lib/supabase';

export default function AuthGate({ children }) {
  const [session, setSession] = useState(null);
  const [checking, setChecking] = useState(true);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    supabase.auth.getSession().then(({ data }) => {
      setSession(data.session);
      setChecking(false);
    });
    const { data: sub } = supabase.auth.onAuthStateChange((_e, s) => setSession(s));
    return () => sub.subscription.unsubscribe();
  }, []);

  async function signIn(e) {
    e.preventDefault();
    setBusy(true); setError('');
    const { error } = await supabase.auth.signInWithPassword({ email, password });
    if (error) setError(error.message);
    setBusy(false);
  }

  if (checking) return <div className="p-8 text-center text-muted">Loading…</div>;

  if (!session) {
    return (
      <div className="flex min-h-screen items-center justify-center px-6">
        <div className="w-full max-w-sm">
          <h1 className="mb-1 text-3xl font-semibold tracking-tight text-text">OUDANE</h1>
          <p className="mb-8 text-sm text-muted">Sign in to start billing.</p>
          <form onSubmit={signIn} className="space-y-3">
            <input
              type="email" value={email} onChange={(e) => setEmail(e.target.value)}
              placeholder="Email" autoComplete="username"
              className="w-full rounded-lg border border-line bg-surface px-4 py-3.5 text-base outline-none focus:border-accent"
            />
            <input
              type="password" value={password} onChange={(e) => setPassword(e.target.value)}
              placeholder="Password" autoComplete="current-password"
              className="w-full rounded-lg border border-line bg-surface px-4 py-3.5 text-base outline-none focus:border-accent"
            />
            {error && <p className="text-sm text-warn">{error}</p>}
            <button
              type="submit" disabled={busy}
              className="w-full rounded-lg bg-accent py-3.5 font-semibold text-text disabled:opacity-50"
            >
              {busy ? 'Signing in…' : 'Sign in'}
            </button>
          </form>
        </div>
      </div>
    );
  }

  return children;
}
