// FILE: oudane/components/AuthGate.js
//
// Sign in with a username, forgot password, and set a new password from the
// emailed link. Staff sign in with a username (app/api/login/route.js); the
// email on the login is only for password resets.
//
// The reset email only reaches addresses on the Supabase project's team (the
// built-in mailer's rule), which in practice means the owner. Staff passwords
// are reset by the owner from Account -> Staff, so the forgot screen says so.
//
// The link lands back here with a recovery token in the URL. Supabase signs the
// user in from it, which would normally drop them straight into the app — so
// `mode` is forced to 'recover' and the new-password form shows until they save.

'use client';

import { useEffect, useState } from 'react';
import { supabase } from '../lib/supabase';
import { Banner, Button, Card, Field, TextInput } from './ui';

// Supabase's wording is for developers; staff at a counter need the next step.
const plain = (msg = '') =>
  /invalid login credentials/i.test(msg) ? 'That username and password don’t match. Check both and try again.'
    : /fetch|network/i.test(msg) ? 'No internet connection. Try again when you are back online.'
    : msg;

export default function AuthGate({ children }) {
  const [session, setSession] = useState(null);
  const [checking, setChecking] = useState(true);
  const [mode, setMode] = useState('signin'); // signin | forgot | recover
  const [username, setUsername] = useState('');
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
    try {
      const res = await fetch('/api/login', {
        method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ username, password }),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) setError(body.error || 'Sign in failed. Try again.');
      else {
        const { error } = await supabase.auth.setSession(body);
        if (error) setError(error.message);
      }
    } catch {
      setError('No internet connection. Try again when you are back online.');
    }
    setBusy(false);
  }

  async function sendReset(e) {
    e.preventDefault();
    setBusy(true); setError(''); setNotice('');
    // By username (app/api/forgot/route.js): only the owner is emailed a link,
    // so a staff member can't reset — or be confused into resetting — the owner's.
    try {
      const res = await fetch('/api/forgot', {
        method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ username }),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) setError(body.error || 'Something went wrong. Try again.');
      else if (body.staff) setNotice('staff');
      else setNotice('If that username is the owner’s, a reset link is on its way to the owner’s email. Open it on this device.');
    } catch {
      setError('No internet connection. Try again when you are back online.');
    }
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


  if (checking) return <p role="status" className="p-8 text-center text-body-sm text-fg-muted">Loading…</p>;

  if (session && mode !== 'recover') return children;

  const errorBanner = error && <Banner tone="critical" title="Something went wrong">{plain(error)}</Banner>;

  // An expired or already-used link leaves no session; send them back to ask again.
  if (mode === 'recover' && !session) {
    return (
      <Shell title="Link expired" sub="Reset links work once and expire after an hour.">
        <Button tone="primary" size="lg" block onClick={() => go('forgot')}>Send a new link</Button>
      </Shell>
    );
  }

  if (mode === 'recover') {
    return (
      <Shell title="Set a new password" sub={`For ${session.user.email}`}>
        <form onSubmit={saveNewPassword} className="space-y-4">
          <Field label="New password" help="At least 8 characters.">
            {(p) => (
              <TextInput {...p} type="password" value={password} onChange={(e) => setPassword(e.target.value)}
                autoComplete="new-password" minLength={8} required autoFocus />
            )}
          </Field>
          {errorBanner}
          <Button tone="primary" size="lg" block type="submit" disabled={busy}>
            {busy ? 'Saving…' : 'Save password'}
          </Button>
        </form>
      </Shell>
    );
  }

  if (mode === 'forgot') {
    return (
      <Shell title="Reset password" sub="Type your username.">
        <form onSubmit={sendReset} className="space-y-4">
          <Field label="Username">
            {(p) => (
              <TextInput {...p} value={username} onChange={(e) => { setUsername(e.target.value); setNotice(''); }}
                autoComplete="off" autoCapitalize="none" autoCorrect="off" spellCheck={false} required autoFocus />
            )}
          </Field>
          {errorBanner}
          {notice === 'staff' && (
            <Banner tone="info" title="Ask the owner">
              Staff passwords are set by the owner, in Account → Staff → Set password.
            </Banner>
          )}
          {notice && notice !== 'staff' && <Banner tone="success" title="Check the owner’s email">{notice}</Banner>}
          {/* Staff can't reset by email, so once we know it's a staff username the
              only way on is back to sign in. Editing the username brings it back. */}
          {notice !== 'staff' && (
            <Button tone="primary" size="lg" block type="submit" disabled={busy}>
              {busy ? 'Checking…' : 'Continue'}
            </Button>
          )}
          <Button tone="quiet" block onClick={() => go('signin')}>Back to sign in</Button>
        </form>
      </Shell>
    );
  }

  return (
    <Shell title="Sign in" sub="Use the username and password the owner gave you.">
      <form onSubmit={signIn} className="space-y-4">
        <Field label="Username">
          {(p) => (
            <TextInput {...p} value={username} onChange={(e) => setUsername(e.target.value)} autoComplete="username"
              autoCapitalize="none" autoCorrect="off" spellCheck={false} required autoFocus />
          )}
        </Field>
        <Field label="Password">
          {(p) => (
            <TextInput {...p} type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="current-password" />
          )}
        </Field>
        {errorBanner}
        <Button tone="primary" size="lg" block type="submit" disabled={busy}>
          {busy ? 'Signing in…' : 'Sign in'}
        </Button>
        <Button tone="quiet" block onClick={() => go('forgot')}>Forgot password?</Button>
      </form>
    </Shell>
  );
}

function Shell({ title, sub, children }) {
  return (
    <div className="flex min-h-dvh items-center justify-center bg-bg px-4 py-10">
      <div className="w-full max-w-sm">
        <p className="mb-6 text-center font-display text-title font-bold tracking-[-0.02em]">OUDANE</p>
        <Card className="p-6!">
          <h1 className="font-display text-title font-semibold tracking-[-0.01em]">{title}</h1>
          <p className="mb-6 mt-1 truncate text-body-sm text-fg-muted">{sub}</p>
          {children}
        </Card>
      </div>
    </div>
  );
}
