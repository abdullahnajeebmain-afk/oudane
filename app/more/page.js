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
  const [staff, setStaff] = useState([]);

  async function load() {
    const { data: auth } = await supabase.auth.getUser();
    if (!auth?.user) return;
    const { data: rows } = await supabase
      .from('staff').select('id,name,is_owner').order('is_owner', { ascending: false }).order('name');
    setStaff(rows || []);
    const mine = (rows || []).find((r) => r.id === auth.user.id);
    setMe({ email: auth.user.email, name: mine?.name, isOwner: !!mine?.is_owner });
  }

  useEffect(() => { load(); }, []);

  return (
    <div className="desk:h-screen desk:overflow-y-auto desk:p-6">
      <div className="space-y-6 desk:max-w-xl">
        <h1 className="text-[22px] font-semibold tracking-tight desk:text-[23px] desk:tracking-[-0.02em]">
          More
        </h1>

        <section>
          <h2 className={label}>Signed in</h2>
          <div className="flex items-center justify-between gap-3 rounded-xl border border-line bg-surface p-4">
            <div className="min-w-0">
              <p className="truncate text-[16px] font-medium">{me?.name || ' '}</p>
              <p className="truncate text-[13px] text-muted">{me?.email || ' '}</p>
            </div>
            <button onClick={() => supabase.auth.signOut()} className={secondary}>
              Sign out
            </button>
          </div>
        </section>

        {me?.isOwner && <StaffSection staff={staff} onChange={load} />}
      </div>
    </div>
  );
}

function StaffSection({ staff, onChange }) {
  const [resetting, setResetting] = useState(null); // staff id with the form open

  return (
    <>
      <section>
        <h2 className={label}>Staff</h2>
        <div className="divide-y divide-line rounded-xl border border-line bg-surface">
          {staff.map((s) => (
            <div key={s.id} className="p-4">
              <div className="flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <p className="truncate text-[16px] font-medium">{s.name}</p>
                  <p className="text-[13px] text-muted">{s.is_owner ? 'Owner' : 'Staff'}</p>
                </div>
                {!s.is_owner && resetting !== s.id && (
                  <button onClick={() => setResetting(s.id)} className={secondary}>
                    Set new password
                  </button>
                )}
              </div>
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

      <AddStaff onAdded={onChange} />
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
