// FILE: oudane/components/AuthGate.js
//
// Sign in, forgot password, and set a new password from the emailed link.
//
// The reset email only reaches addresses on the Supabase project's team (the
// built-in mailer's rule), which in practice means the owner. Staff passwords
// are reset by the owner from More -> Staff, so the forgot screen says so.
//
// The link lands back here with a recovery token in the URL. Supabase signs the
// user in from it, which would normally drop them straight into the app — so
// `mode` is forced to 'recover' and the new-password form shows until they save.

'use client';

import { useEffect, useState } from 'react';
import { supabase } from '../lib/supabase';

const inputClass =
  'w-full rounded-lg border border-line bg-surface px-4 py-3.5 text-base outline-none transition-colors focus:border-accent';
const primaryClass =
  'w-full rounded-lg bg-accent py-3.5 font-semibold text-text transition-colors disabled:opacity-50';
const linkButtonClass =
  'w-full rounded-lg border border-line bg-surface py-3.5 text-[15px] font-medium text-text transition-colors hover:bg-surface-2';

export default function AuthGate({ children }) {
  const [session, setSession] = useState(null);
  const [checking, setChecking] = useState(true);
  const [mode, setMode] = useState('signin'); // signin | forgot | recover
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    // Read before Supabase strips the token from the URL; the event below can
    // fire before this component subscribes, so this is the reliable signal.
    // An expired link comes back as #error_code=otp_expired with no session.
    const hash = window.location.hash;
    if (hash.includes('type=recovery') || hash.includes('otp_expired')) setMode('recover');

    supabase.auth.getSession().then(({ data }) => {
      setSession(data.session);
      setChecking(false);
    });
    const { data: sub } = supabase.auth.onAuthStateChange((event, s) => {
      if (event === 'PASSWORD_RECOVERY') setMode('recover');
      // A half-rung bill and the cached staff row belong to the person who
      // signed out, not to whoever picks up the counter phone next.
      if (event === 'SIGNED_OUT') { try { sessionStorage.clear(); } catch {} }
      setSession(s);
    });
    return () => sub.subscription.unsubscribe();
  }, []);

  function go(next) {
    setMode(next); setError(''); setNotice(''); setPassword('');
  }

  async function signIn(e) {
    e.preventDefault();
    setBusy(true); setError('');
    const { error } = await supabase.auth.signInWithPassword({ email, password });
    if (error) setError(error.message);
    setBusy(false);
  }

  async function sendReset(e) {
    e.preventDefault();
    setBusy(true); setError(''); setNotice('');
    const { error } = await supabase.auth.resetPasswordForEmail(email.trim(), {
      redirectTo: window.location.origin,
    });
    if (error) setError(error.message);
    // Same message whether or not the address has an account.
    else setNotice('If that email has an account, a reset link is on its way. Open it on this device.');
    setBusy(false);
  }

  async function saveNewPassword(e) {
    e.preventDefault();
    setBusy(true); setError('');
    const { error } = await supabase.auth.updateUser({ password });
    setBusy(false);
    if (error) return setError(error.message);
    go('signin'); // session is already live, so the app opens
  }

  if (checking) return <div className="p-8 text-center text-muted">Loading…</div>;

  if (session && mode !== 'recover') return children;

  // An expired or already-used link leaves no session; send them back to ask again.
  if (mode === 'recover' && !session) {
    return (
      <Shell title="Link expired" sub="Reset links work once and expire after an hour.">
        <button onClick={() => go('forgot')} className={primaryClass}>Send a new link</button>
      </Shell>
    );
  }

  if (mode === 'recover') {
    return (
      <Shell title="Set a new password" sub={session.user.email}>
        <form onSubmit={saveNewPassword} className="space-y-3">
          <input
            type="password" value={password} onChange={(e) => setPassword(e.target.value)}
            placeholder="New password" autoComplete="new-password" minLength={8} required autoFocus
            className={inputClass}
          />
          <p className="text-[13px] text-muted">At least 8 characters.</p>
          {error && <p className="text-sm text-warn">{error}</p>}
          <button type="submit" disabled={busy} className={primaryClass}>
            {busy ? 'Saving…' : 'Save and open OUDANE'}
          </button>
        </form>
      </Shell>
    );
  }

  if (mode === 'forgot') {
    return (
      <Shell title="Reset password" sub="We'll email you a link to set a new one.">
        <form onSubmit={sendReset} className="space-y-3">
          <input
            type="email" value={email} onChange={(e) => setEmail(e.target.value)}
            placeholder="Email" autoComplete="username" required autoFocus
            className={inputClass}
          />
          {error && <p className="text-sm text-warn">{error}</p>}
          {notice && <p className="text-sm text-ok">{notice}</p>}
          <button type="submit" disabled={busy} className={primaryClass}>
            {busy ? 'Sending…' : 'Email me a reset link'}
          </button>
          <p className="pt-1 text-[13px] text-muted">Staff: ask the owner to set a new password for you.</p>
          <button type="button" onClick={() => go('signin')} className={linkButtonClass}>
            Back to sign in
          </button>
        </form>
      </Shell>
    );
  }

  return (
    <Shell title="OUDANE" sub="Sign in to start billing.">
      <form onSubmit={signIn} className="space-y-3">
        <input
          type="email" value={email} onChange={(e) => setEmail(e.target.value)}
          placeholder="Email" autoComplete="username"
          className={inputClass}
        />
        <input
          type="password" value={password} onChange={(e) => setPassword(e.target.value)}
          placeholder="Password" autoComplete="current-password"
          className={inputClass}
        />
        {error && <p className="text-sm text-warn">{error}</p>}
        <button type="submit" disabled={busy} className={primaryClass}>
          {busy ? 'Signing in…' : 'Sign in'}
        </button>
        <button type="button" onClick={() => go('forgot')} className={linkButtonClass}>
          Forgot password?
        </button>
      </form>
    </Shell>
  );
}

function Shell({ title, sub, children }) {
  return (
    <div className="flex min-h-screen items-center justify-center px-6">
      <div className="w-full max-w-sm">
        <h1 className="mb-1 text-3xl font-semibold tracking-tight text-text">{title}</h1>
        <p className="mb-8 text-sm text-muted">{sub}</p>
        {children}
      </div>
    </div>
  );
}
