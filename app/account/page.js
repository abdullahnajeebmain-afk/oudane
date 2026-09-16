// FILE: oudane/app/account/page.js
//
// Account and, for the owner, staff logins. On a phone everyone reaches it
// through More (app/more/page.js); the desktop sidebar links it directly.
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
import {
  Badge, Banner, Button, Card, Field, List, PageHeader, SectionHeader, TextInput,
} from '../../components/ui';
import { IconPlus } from '../../components/icons';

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

// Names are shown as the owner typed them, first letter up, so "osama" and
// "Abdullah" sit together in one list.
const display = (n) => (n ? n.charAt(0).toUpperCase() + n.slice(1) : '');

export default function Page() {
  const [me, setMe] = useState(null);

  useEffect(() => {
    (async () => {
      const { data: auth } = await supabase.auth.getUser();
      if (!auth?.user) return;
      const { data: mine } = await supabase
        .from('staff').select('name,username,is_owner').eq('id', auth.user.id).maybeSingle();
      setMe({ email: auth.user.email, name: mine?.name, username: mine?.username, isOwner: !!mine?.is_owner });
    })();
  }, []);

  return (
    <div className="desk:h-screen desk:overflow-y-auto desk:p-6">
      <div className="space-y-6 desk:mx-auto desk:max-w-5xl desk:*:max-w-3xl">
        <PageHeader title="Account" back="/more" backLabel="Back to More" backPhoneOnly />

        <Card className="flex items-center gap-3">
          <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-subtle text-body font-semibold uppercase text-fg-secondary">
            {(me?.name || '·').slice(0, 1)}
          </span>
          <span className="min-w-0 flex-1">
            <span className="block truncate text-body font-semibold">{display(me?.name) || ' '}</span>
            {/* Username on its own line: it's what they sign in with, so it must never be cut off. */}
            <span className="block truncate text-small text-fg-secondary">{me?.username ? `Username ${me.username}` : ' '}</span>
            <span className="block truncate text-small text-fg-muted">{me?.email || ' '}</span>
          </span>
          <Button tone="secondary" onClick={() => supabase.auth.signOut()}>Sign out</Button>
        </Card>

        {me?.isOwner && <StaffSection />}
      </div>
    </div>
  );
}

function StaffSection() {
  const [staff, setStaff] = useState([]);
  const [openId, setOpenId] = useState(null);     // staff row with its password form open
  const [confirmId, setConfirmId] = useState(null); // staff row asking "deactivate?"
  const [busyId, setBusyId] = useState(null);
  const [error, setError] = useState('');
  const [adding, setAdding] = useState(false);

  async function load() {
    try {
      setStaff((await staffApi({ action: 'list' })).staff);
    } catch (err) {
      setError(err.message);
    }
  }

  useEffect(() => { load(); }, []);

  async function toggle(s) {
    setBusyId(s.id); setError('');
    try {
      await staffApi({ action: s.active ? 'deactivate' : 'reactivate', id: s.id });
      await load();
    } catch (err) {
      setError(err.message);
    }
    setBusyId(null); setConfirmId(null);
  }

  return (
    <section>
      <SectionHeader
        title="Staff" count={staff.length || null}
        action={!adding && <Button tone="secondary" size="sm" icon={IconPlus} onClick={() => setAdding(true)}>Add staff</Button>}
      />
      {error && <Banner tone="critical" title="Something went wrong" className="mb-3">{error}</Banner>}

      {adding && <AddStaff onAdded={load} onClose={() => setAdding(false)} />}

      <List>
        {staff.map((s) => (
          <li key={s.id} className="px-4 py-3">
            <div className="flex min-h-10 items-center gap-3">
              <span className="min-w-0 flex-1">
                <span className={`block truncate text-body font-medium desk:text-body-sm ${s.active ? '' : 'text-fg-muted'}`}>
                  {display(s.name)}
                </span>
                <span className="block text-small text-fg-muted">{s.is_owner ? 'Owner' : 'Staff'} · {s.username}</span>
              </span>
              {!s.is_owner && !s.active && <Badge>Deactivated</Badge>}
              {!s.is_owner && openId !== s.id && confirmId !== s.id && (
                <span className="flex shrink-0 gap-2">
                  {s.active && <Button tone="secondary" size="sm" onClick={() => setOpenId(s.id)}>Set password</Button>}
                  <Button
                    tone={s.active ? 'destructive-soft' : 'secondary'} size="sm" disabled={busyId === s.id}
                    onClick={() => (s.active ? setConfirmId(s.id) : toggle(s))}
                  >
                    {busyId === s.id ? 'Saving…' : s.active ? 'Deactivate' : 'Reactivate'}
                  </Button>
                </span>
              )}
            </div>

            {confirmId === s.id && (
              <div className="mt-3 flex flex-wrap items-center justify-between gap-3 rounded-control bg-subtle p-3">
                <p className="text-body-sm">{display(s.name)} won’t be able to sign in. You can reactivate them later.</p>
                <span className="flex gap-2">
                  <Button tone="secondary" size="sm" onClick={() => setConfirmId(null)}>Keep</Button>
                  <Button tone="destructive" size="sm" disabled={busyId === s.id} onClick={() => toggle(s)}>
                    {busyId === s.id ? 'Saving…' : 'Deactivate'}
                  </Button>
                </span>
              </div>
            )}

            {openId === s.id && <SetPassword person={s} onDone={() => setOpenId(null)} />}
          </li>
        ))}
      </List>
      <p className="mt-2 text-small text-fg-muted">To change your own password, sign out and use Forgot password.</p>
    </section>
  );
}

function SetPassword({ person, onDone }) {
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [saved, setSaved] = useState(false);

  async function save(e) {
    e.preventDefault();
    if (password.length < 8) { setError('Use at least 8 characters.'); return; }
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
      <div className="mt-3">
        <Banner tone="success" title="Password saved" action={<Button size="sm" onClick={onDone}>Done</Button>}>
          {display(person.name)} signs in with the new password.
        </Banner>
      </div>
    );
  }

  return (
    <form onSubmit={save} className="mt-3 space-y-3 rounded-control bg-subtle p-3">
      <Field label={`New password for ${display(person.name)}`} error={error} help="At least 8 characters. Tell them the password.">
        {(p) => (
          <TextInput {...p} type="text" value={password} onChange={(e) => setPassword(e.target.value)}
            autoComplete="off" spellCheck={false} autoFocus />
        )}
      </Field>
      <div className="flex justify-end gap-2">
        <Button tone="secondary" onClick={onDone}>Cancel</Button>
        <Button tone="primary" type="submit" disabled={busy}>{busy ? 'Saving…' : 'Save password'}</Button>
      </div>
    </form>
  );
}

function AddStaff({ onAdded, onClose }) {
  const [name, setName] = useState('');
  const [username, setUsername] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [added, setAdded] = useState('');

  async function add(e) {
    e.preventDefault();
    if (password.length < 8) { setError('The password needs at least 8 characters.'); return; }
    setBusy(true); setError(''); setAdded('');
    try {
      await staffApi({ action: 'create', name, username, email, password });
      setAdded(`${display(name.trim())} can now sign in with the username ${username}.`);
      setName(''); setUsername(''); setEmail(''); setPassword('');
      onAdded();
    } catch (err) {
      setError(err.message); // form keeps what was typed
    }
    setBusy(false);
  }

  return (
    <Card as="form" onSubmit={add} className="mb-3 space-y-4">
      <p className="text-body font-semibold">Add staff</p>
      {added && <Banner tone="success" title="Staff added">{added}</Banner>}
      {error && <Banner tone="critical" title="Not added">{error}</Banner>}
      <div className="grid gap-4 desk:grid-cols-2">
        <Field label="Name">
          {(p) => <TextInput {...p} value={name} onChange={(e) => setName(e.target.value)} autoComplete="off" required />}
        </Field>
        <Field label="Username" help="What they type to sign in. Letters and numbers, no spaces.">
          {(p) => (
            <TextInput {...p} value={username} onChange={(e) => setUsername(e.target.value.toLowerCase().replace(/\s/g, ''))}
              autoComplete="off" autoCapitalize="none" spellCheck={false} minLength={3} maxLength={20} required />
          )}
        </Field>
        <Field label="Email" help="Only for resetting a forgotten password.">
          {(p) => <TextInput {...p} type="email" value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="off" required />}
        </Field>
        <Field label="Password" help="8+ characters. No email is sent.">
          {(p) => (
            <TextInput {...p} type="text" value={password} onChange={(e) => setPassword(e.target.value)}
              autoComplete="off" spellCheck={false} required />
          )}
        </Field>
      </div>
      <div className="flex justify-end gap-2">
        <Button tone="secondary" onClick={onClose}>Close</Button>
        <Button tone="primary" type="submit" disabled={busy}>{busy ? 'Adding…' : 'Add staff'}</Button>
      </div>
    </Card>
  );
}
