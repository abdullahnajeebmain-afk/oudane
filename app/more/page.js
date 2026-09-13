// FILE: oudane/app/more/page.js
//
// Account and, for the owner, staff logins.
//
// Sign out lives here because the phone tab bar has no room for it; the desktop
// sidebar keeps its own.
//
// Passwords the owner sets are shown as plain text on purpose: the owner has to
// read it out to the staff member standing next to them, and a masked field
// invites the browser to save it as the owner's own password.

'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { supabase } from '../../lib/supabase';

const label = 'mb-2 text-[11px] font-medium uppercase tracking-[0.14em] text-muted';
const input =
  'w-full rounded-lg border border-line bg-surface px-4 py-3 text-base outline-none transition-colors focus:border-accent';
const primary =
  'rounded-lg bg-accent px-5 py-3 text-[15px] font-semibold text-text transition-colors disabled:opacity-50';
const secondary =
  'rounded-lg border border-line bg-surface px-4 py-3 text-[15px] font-medium text-text transition-colors hover:bg-surface-2';

async function staffApi(payload) {
  const { data } = await supabase.auth.getSession();
  const res = await fetch('/api/staff', {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      authorization: `Bearer ${data?.session?.access_token ?? ''}`,
    },
    body: JSON.stringify(payload),
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(body.error || 'Could not reach the server. Check the connection and try again.');
  return body;
}

export default function Page() {
  const [me, setMe] = useState(null);

  useEffect(() => {
    (async () => {
      const { data: auth } = await supabase.auth.getUser();
      if (!auth?.user) return;
      const { data: mine } = await supabase
        .from('staff').select('name,is_owner').eq('id', auth.user.id).maybeSingle();
      setMe({ email: auth.user.email, name: mine?.name, isOwner: !!mine?.is_owner });
    })();
  }, []);

  return (
    <div className="desk:h-screen desk:overflow-y-auto desk:p-6">
      <div className="space-y-6 desk:max-w-xl">
        {/* The owner's phone tab bar has four tabs plus this one, so on the phone
            it is "More" and carries Messages. The desktop sidebar lists
            Messages itself, so there it is simply Account. */}
        <h1 className="text-[22px] font-semibold tracking-tight desk:text-[23px] desk:tracking-[-0.02em]">
          {me?.isOwner ? <><span className="desk:hidden">More</span><span className="hidden desk:inline">Account</span></> : 'Account'}
        </h1>

        {me?.isOwner && (
          <Link
            href="/messages"
            className="flex min-h-16 items-center justify-between gap-3 rounded-xl border border-line bg-surface p-4 transition-colors hover:bg-surface-2 desk:hidden"
          >
            <span>
              <span className="block text-[16px] font-semibold">Messages</span>
              <span className="block text-[13px] text-muted">Broadcasts to your customers</span>
            </span>
            <span className="shrink-0 text-[14px] font-medium">Open</span>
          </Link>
        )}

        <section>
          <h2 className={label}>Signed in</h2>
          <div className="flex items-center justify-between gap-3 rounded-xl border border-line bg-surface p-4">
            <div className="min-w-0">
              <p className="truncate text-[16px] font-medium">{me?.name || ' '}</p>
              <p className="truncate text-[13px] text-muted">{me?.email || ' '}</p>
            </div>
            <button onClick={() => supabase.auth.signOut()} className={`shrink-0 whitespace-nowrap ${secondary}`}>
              Sign out
            </button>
          </div>
        </section>

        {me?.isOwner && <StaffSection />}
      </div>
    </div>
  );
}

function StaffSection() {
  const [staff, setStaff] = useState([]);
  const [resetting, setResetting] = useState(null); // staff id with the form open
  const [busyId, setBusyId] = useState(null);
  const [error, setError] = useState('');

  async function load() {
    try {
      setStaff((await staffApi({ action: 'list' })).staff);
    } catch (err) {
      setError(err.message);
    }
  }

  useEffect(() => { load(); }, []);

  // No confirm step: reactivating is one tap on the same row.
  async function toggle(s) {
    setBusyId(s.id); setError('');
    try {
      await staffApi({ action: s.active ? 'deactivate' : 'reactivate', id: s.id });
      await load();
    } catch (err) {
      setError(err.message);
    }
    setBusyId(null);
  }

  return (
    <>
      <section>
        <h2 className={label}>Staff</h2>
        {error && <p className="mb-2 text-[13px] text-warn">{error}</p>}
        <div className="divide-y divide-line rounded-xl border border-line bg-surface">
          {staff.map((s) => (
            <div key={s.id} className="p-4">
              <p className={`truncate text-[16px] font-medium ${s.active ? '' : 'text-muted'}`}>{s.name}</p>
              <p className="text-[13px] text-muted">
                {s.is_owner ? 'Owner' : s.active ? 'Staff' : 'Staff · Deactivated, cannot sign in'}
              </p>
              {!s.is_owner && resetting !== s.id && (
                <div className="mt-3 flex flex-wrap gap-2">
                  {s.active && (
                    <button onClick={() => setResetting(s.id)} className={secondary}>
                      Set new password
                    </button>
                  )}
                  <button
                    onClick={() => toggle(s)} disabled={busyId === s.id}
                    className={s.active
                      ? 'rounded-lg border border-warn/40 bg-warn/[0.06] px-4 py-3 text-[15px] font-medium text-warn transition-colors hover:bg-warn/10 disabled:opacity-50'
                      : `${secondary} disabled:opacity-50`}
                  >
                    {busyId === s.id ? 'Saving…' : s.active ? 'Deactivate' : 'Reactivate'}
                  </button>
                </div>
              )}
              {resetting === s.id && (
                <SetPassword person={s} onDone={() => setResetting(null)} />
              )}
            </div>
          ))}
        </div>
        <p className="mt-2 text-[13px] text-muted">
          Your own password: sign out, then use Forgot password.
        </p>
      </section>

      <AddStaff onAdded={load} />
    </>
  );
}

function SetPassword({ person, onDone }) {
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [saved, setSaved] = useState(false);

  async function save(e) {
    e.preventDefault();
    setBusy(true); setError('');
    try {
      await staffApi({ action: 'set_password', id: person.id, password });
      setSaved(true);
    } catch (err) {
      setError(err.message);
    }
    setBusy(false);
  }

  if (saved) {
    return (
      <div className="mt-3 flex items-center justify-between gap-3">
        <p className="text-[14px] text-ok">Saved. {person.name} signs in with the new password.</p>
        <button onClick={onDone} className={secondary}>Done</button>
      </div>
    );
  }

  return (
    <form onSubmit={save} className="mt-3 space-y-2">
      <input
        type="text" value={password} onChange={(e) => setPassword(e.target.value)}
        placeholder={`New password for ${person.name}`} autoComplete="off" spellCheck={false}
        minLength={8} required autoFocus className={input}
      />
      {error && <p className="text-[13px] text-warn">{error}</p>}
      <div className="flex gap-2">
        <button type="submit" disabled={busy} className={primary}>
          {busy ? 'Saving…' : 'Save password'}
        </button>
        <button type="button" onClick={onDone} className={secondary}>Cancel</button>
      </div>
    </form>
  );
}

function AddStaff({ onAdded }) {
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [added, setAdded] = useState('');

  async function add(e) {
    e.preventDefault();
    setBusy(true); setError(''); setAdded('');
    try {
      await staffApi({ action: 'create', name, email, password });
      setAdded(`${name.trim()} can now sign in with ${email.trim().toLowerCase()}.`);
      setName(''); setEmail(''); setPassword('');
      onAdded();
    } catch (err) {
      setError(err.message); // form keeps what was typed
    }
    setBusy(false);
  }

  return (
    <section>
      <h2 className={label}>Add staff</h2>
      <form onSubmit={add} className="space-y-2 rounded-xl border border-line bg-surface p-4">
        <input
          value={name} onChange={(e) => setName(e.target.value)}
          placeholder="Name" autoComplete="off" required className={input}
        />
        <input
          type="email" value={email} onChange={(e) => setEmail(e.target.value)}
          placeholder="Email they'll sign in with" autoComplete="off" required className={input}
        />
        <input
          type="text" value={password} onChange={(e) => setPassword(e.target.value)}
          placeholder="Password" autoComplete="off" spellCheck={false}
          minLength={8} required className={input}
        />
        <p className="text-[13px] text-muted">
          At least 8 characters. Tell them the password; no email is sent.
        </p>
        {error && <p className="text-[13px] text-warn">{error}</p>}
        {added && <p className="text-[14px] text-ok">{added}</p>}
        <button type="submit" disabled={busy} className={`${primary} w-full`}>
          {busy ? 'Adding…' : 'Add staff'}
        </button>
      </form>
    </section>
  );
}
