// FILE: oudane/app/messages/page.js
//
// Broadcast. The screen the whole product argues for: a list of customers the
// bill screen captured, and one approved template sent to all of them.
//
// Three things here are not obvious and are load-bearing:
//
//   * You cannot edit the wording. Details_CLAUDE_2 §12 asks for "a template
//     that can be edited before sending", but an approved Meta template's body
//     is fixed at Meta — only its {{n}} slots are fillable. So what is editable
//     is the variables, and the preview shows the exact resolved message. A
//     free-text send outside a customer's 24-hour window returns ok:true with a
//     real message id and is then silently dropped, which is the worst possible
//     failure: it looks like it worked.
//   * The recipient list is frozen when the broadcast is created, variables and
//     all. A send runs over 2-3 days; a sale made on day two must not rewrite a
//     message the owner approved on day one.
//   * Nothing about progress lives in this component. Closing the tab mid-send
//     loses nothing — /api/whatsapp/broadcast reads the next pending rows from
//     the database every time it is called.
//
// Owner only, matching the nav and the RLS on both tables.

'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { supabase } from '../../lib/supabase';
import BackToMore from '../../components/BackToMore';
import {
  BROADCAST_TEMPLATES, templateByName, resolveVariables, fillBody,
} from '../../lib/templates';

const rupees = (n) => `₹${Number(n || 0).toLocaleString('en-IN')}`;
const shortDate = (d) =>
  new Date(d).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' });

// India, marketing rate, GST included — the figure that makes the case. Utility
// is 0.1150, but every broadcast template is marketing by category.
const PER_MESSAGE = 0.8631 * 1.18;

const AUDIENCES = [
  { key: 'buyers', label: 'Bought before' },
  { key: 'never',  label: 'Never bought' },
  { key: 'all',    label: 'Everyone' },
];

const QUIET = [
  { days: 0,  label: 'No limit' },
  { days: 7,  label: '7 days' },
  { days: 30, label: '30 days' },
  { days: 90, label: '90 days' },
];

export default function MessagesPage() {
  const [isOwner, setIsOwner] = useState(null);
  const [broadcasts, setBroadcasts] = useState([]);
  const [audience, setAudience] = useState([]);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);

  const [view, setView] = useState('list');   // 'list' | 'new' | broadcast id
  const [openId, setOpenId] = useState(null);

  const load = useCallback(async () => {
    setLoading(true);
    const { data: auth } = await supabase.auth.getUser();
    const { data: staff } = await supabase
      .from('staff').select('is_owner').eq('id', auth?.user?.id ?? '').maybeSingle();
    setIsOwner(!!staff?.is_owner);

    const [bRes, aRes] = await Promise.all([
      supabase.from('v_broadcasts').select('*').order('created_at', { ascending: false }),
      supabase.from('v_broadcast_audience').select('*'),
    ]);
    if (bRes.error) setError(bRes.error.message);
    if (aRes.error) setError(aRes.error.message);
    setBroadcasts(bRes.data || []);
    setAudience(aRes.data || []);
    setLoading(false);
  }, []);

  useEffect(() => { load(); }, [load]);

  const open = useMemo(
    () => broadcasts.find((b) => b.id === openId) || null, [broadcasts, openId]);

  if (isOwner === false) {
    return (
      <div className="p-6">
        <h1 className="mb-1 text-[22px] font-semibold tracking-tight">Messages</h1>
        <p className="text-[14px] text-muted">
          Broadcasts are the owner&rsquo;s screen. Ask the owner to sign in.
        </p>
      </div>
    );
  }

  return (
    // The desktop pane clips overflow (app/layout.js), so this screen scrolls
    // itself like every other one. The phone column already has its padding.
    <div className="desk:h-screen desk:overflow-y-auto desk:p-6">
      {/* Only on the list: a broadcast and the new-broadcast form have their own way back. */}
      {view === 'list' && !openId && isOwner && (
        <div className="mb-4 desk:hidden"><BackToMore show /></div>
      )}
      <header className="mb-5 flex items-baseline justify-between gap-3">
        <h1 className="text-[22px] font-semibold tracking-tight">
          {view === 'new' ? 'New broadcast' : openId ? 'Broadcast' : 'Messages'}
        </h1>
        {view === 'list' && !openId && (
          <button
            onClick={() => setView('new')}
            className="rounded-lg bg-accent px-4 py-2.5 text-[15px] font-semibold text-text transition-colors"
          >
            New broadcast
          </button>
        )}
        {(view === 'new' || openId) && (
          <button
            onClick={() => { setView('list'); setOpenId(null); load(); }}
            className="text-[13px] text-muted underline"
          >
            Back to all
          </button>
        )}
      </header>

      {error && (
        <div className="mb-4 rounded-lg border-2 border-warn bg-warn/10 px-4 py-3 text-[13px] text-warn">
          {error}
        </div>
      )}

      {loading && <p className="text-[14px] text-muted">Loading…</p>}

      {!loading && view === 'new' && (
        <NewBroadcast
          audience={audience}
          onCreated={async (id) => { await load(); setView('list'); setOpenId(id); }}
          onCancel={() => setView('list')}
        />
      )}

      {!loading && view === 'list' && openId && open && (
        <BroadcastDetail row={open} onChanged={load} />
      )}

      {!loading && view === 'list' && !openId && (
        <History rows={broadcasts} onOpen={setOpenId} />
      )}
    </div>
  );
}

/* ========================================================================= */
/* History                                                                   */
/* ========================================================================= */

function History({ rows, onOpen }) {
  if (rows.length === 0) {
    return (
      <p className="text-[14px] text-muted">
        No broadcasts yet. The first one is the pitch.
      </p>
    );
  }

  return (
    <div className="rounded-xl border border-line bg-surface">
      {rows.map((b, i) => {
        const done = b.sent + b.failed;
        return (
          <button
            key={b.id}
            onClick={() => onOpen(b.id)}
            className={`flex w-full items-center justify-between gap-4 px-4 py-3.5 text-left transition-colors hover:bg-surface-2 ${
              i < rows.length - 1 ? 'border-b border-line' : ''
            }`}
          >
            <span className="min-w-0">
              <span className="block truncate text-[15px] font-medium">
                {b.title || templateByName(b.template_name)?.label || b.template_name}
              </span>
              <span className="block text-[12px] tabular-nums text-muted">
                {shortDate(b.created_at)} · {b.template_name}
              </span>
            </span>
            <span className="shrink-0 text-right">
              <span className="block text-[15px] font-medium tabular-nums">
                {b.sent} / {b.total}
              </span>
              <span className="block text-[12px] text-muted">
                <StatusWord b={b} />
              </span>
            </span>
          </button>
        );
      })}
    </div>
  );
}

function StatusWord({ b }) {
  if (b.status === 'done')      return <span className="text-ok">Sent</span>;
  if (b.status === 'sending')   return <>Sending · {b.pending} left</>;
  if (b.status === 'paused')    return <span className="text-warn">Paused · {b.pending} left</span>;
  if (b.status === 'cancelled') return <>Cancelled</>;
  return <>Draft</>;
}

/* ========================================================================= */
/* New broadcast                                                             */
/* ========================================================================= */

function NewBroadcast({ audience, onCreated, onCancel }) {
  const [templateName, setTemplateName] = useState(BROADCAST_TEMPLATES[0].name);
  const [shared, setShared] = useState({});
  const [who, setWho] = useState('buyers');
  const [quiet, setQuiet] = useState(30);
  const [title, setTitle] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');

  const template = templateByName(templateName);
  const sharedSlots = template.slots.filter((s) => s.per === 'broadcast');

  // Everyone this send would actually reach, with the reasons applied in the
  // order the owner would ask about them.
  const recipients = useMemo(() => {
    const cutoff = quiet > 0 ? Date.now() - quiet * 864e5 : null;
    return audience.filter((p) => {
      if (!p.consent) return false;                       // never a filter, a rule
      if (template.requiresPurchase && !p.last_bought) return false;
      if (who === 'buyers' && p.bottles_bought === 0) return false;
      if (who === 'never'  && p.bottles_bought > 0) return false;
      if (cutoff && p.last_messaged_at && new Date(p.last_messaged_at).getTime() > cutoff) {
        return false;
      }
      return true;
    });
  }, [audience, who, quiet, template]);

  const excluded = audience.length - recipients.length;
  const missingShared = sharedSlots.filter((s) => !(shared[s.key] || '').trim());
  const canCreate = recipients.length > 0 && missingShared.length === 0 && !busy;

  const preview = recipients.length
    ? fillBody(template, resolveVariables(template, recipients[0], shared))
    : fillBody(template, template.slots.map((s) =>
        s.per === 'broadcast' ? (shared[s.key] || `{{${s.label}}}`) : `{{${s.label}}}`));

  async function create() {
    if (!canCreate) return;
    setBusy(true); setErr('');
    try {
      const { data: auth } = await supabase.auth.getUser();

      const { data: b, error: bErr } = await supabase.from('broadcasts').insert({
        template_name: template.name,
        template_lang: 'en',
        category: template.category,
        title: title.trim() || template.label,
        settings: shared,
        status: 'draft',
        created_by: auth?.user?.id ?? null,
      }).select('id').single();
      if (bErr) throw bErr;

      // Variables resolved here, once, and frozen on the row.
      const rows = recipients.map((p) => ({
        broadcast_id: b.id,
        customer_id: p.customer_id,
        phone: p.phone,
        variables: resolveVariables(template, p, shared),
      }));

      // Chunked because a festival list is ~170 rows and one insert of that
      // size is a needlessly large request to have fail as a unit.
      for (let i = 0; i < rows.length; i += 100) {
        const { error: rErr } = await supabase
          .from('broadcast_recipients').insert(rows.slice(i, i + 100));
        if (rErr) throw rErr;
      }

      onCreated(b.id);
    } catch (e) {
      setErr(e.message || 'Could not create the broadcast.');
      setBusy(false);
    }
  }

  return (
    <div className="space-y-5 desk:grid desk:grid-cols-[1fr_360px] desk:gap-6 desk:space-y-0">
      <div className="space-y-5">

        <section>
          <p className="mb-2 text-[11px] uppercase tracking-[0.14em] text-muted">Template</p>
          <div className="grid gap-2 md:grid-cols-2">
            {BROADCAST_TEMPLATES.map((t) => (
              <button
                key={t.name}
                onClick={() => { setTemplateName(t.name); setShared({}); }}
                className={`rounded-lg border px-4 py-3.5 text-left transition-colors ${
                  t.name === templateName
                    ? 'border-accent bg-accent-tint'
                    : 'border-line bg-surface hover:bg-surface-2'
                }`}
              >
                <span className="block text-[15px] font-semibold">{t.label}</span>
                <span className="mt-0.5 block text-[12px] text-muted">{t.blurb}</span>
              </button>
            ))}
          </div>
          <p className="mt-2 text-[13px] text-muted">
            Wording is fixed by Meta&rsquo;s approval and cannot be edited here. Only the
            values below change.
          </p>
        </section>

        {sharedSlots.length > 0 && (
          <section>
            <p className="mb-2 text-[11px] uppercase tracking-[0.14em] text-muted">
              Fill in
            </p>
            <div className="space-y-2">
              {sharedSlots.map((s) => (
                <label key={s.key} className="block">
                  <span className="mb-1 block text-[13px] text-muted">{s.label}</span>
                  <input
                    value={shared[s.key] || ''}
                    onChange={(e) => setShared({ ...shared, [s.key]: e.target.value })}
                    placeholder={s.placeholder || ''}
                    className="w-full rounded-lg border border-line bg-surface px-4 py-3.5 text-base outline-none focus:border-accent"
                  />
                </label>
              ))}
            </div>
          </section>
        )}

        <section>
          <p className="mb-2 text-[11px] uppercase tracking-[0.14em] text-muted">Send to</p>
          <div className="mb-2 grid grid-cols-3 gap-2">
            {AUDIENCES.map((a) => (
              <button
                key={a.key}
                onClick={() => setWho(a.key)}
                disabled={template.requiresPurchase && a.key === 'never'}
                className={`rounded-lg border py-3 text-[14px] transition-colors disabled:opacity-40 ${
                  who === a.key
                    ? 'border-accent bg-accent font-semibold text-text'
                    : 'border-line bg-surface font-medium text-text hover:bg-surface-2'
                }`}
              >
                {a.label}
              </button>
            ))}
          </div>
          {template.requiresPurchase && (
            <p className="mb-2 text-[13px] text-muted">
              This template names what they bought, so it can only go to buyers.
            </p>
          )}

          <p className="mb-2 mt-4 text-[11px] uppercase tracking-[0.14em] text-muted">
            Skip anyone messaged within
          </p>
          <div className="grid grid-cols-4 gap-2">
            {QUIET.map((q) => (
              <button
                key={q.days}
                onClick={() => setQuiet(q.days)}
                className={`rounded-lg border py-3 text-[14px] tabular-nums transition-colors ${
                  quiet === q.days
                    ? 'border-accent bg-accent font-semibold text-text'
                    : 'border-line bg-surface font-medium text-text hover:bg-surface-2'
                }`}
              >
                {q.label}
              </button>
            ))}
          </div>
        </section>

        <section>
          <label className="block">
            <span className="mb-1 block text-[13px] text-muted">Name it (optional)</span>
            <input
              value={title} onChange={(e) => setTitle(e.target.value)}
              placeholder={template.label}
              className="w-full rounded-lg border border-line bg-surface px-4 py-3.5 text-base outline-none focus:border-accent"
            />
          </label>
        </section>
      </div>

      {/* ---- the count, the preview, the commit ---- */}
      <div className="space-y-4">
        <div className="rounded-xl border border-line bg-surface p-4">
          <p className="text-[11px] uppercase tracking-[0.14em] text-muted">Recipients</p>
          <p className="text-[44px] font-semibold leading-none tabular-nums">
            {recipients.length}
          </p>
          <p className="mt-2 text-[13px] tabular-nums text-muted">
            About {rupees(Math.round(recipients.length * PER_MESSAGE))} to send
            {excluded > 0 && <> · {excluded} filtered out</>}
          </p>
        </div>

        <div className="rounded-xl border border-line bg-surface p-4">
          <p className="mb-2 text-[11px] uppercase tracking-[0.14em] text-muted">
            {recipients.length
              ? `Exactly what ${recipients[0].name || recipients[0].phone} receives`
              : 'Preview'}
          </p>
          <p className="whitespace-pre-wrap rounded-lg bg-paper p-3 text-[14px] leading-relaxed">
            {preview}
          </p>
        </div>

        {missingShared.length > 0 && (
          <p className="text-[13px] text-muted">
            Fill in {missingShared.map((s) => s.label.toLowerCase()).join(' and ')} first.
          </p>
        )}

        {err && (
          <div className="rounded-lg border-2 border-warn bg-warn/10 px-4 py-3 text-[13px] text-warn">
            {err}
          </div>
        )}

        <button
          onClick={create}
          disabled={!canCreate}
          className="w-full rounded-lg bg-ok py-4 text-[16px] font-semibold tabular-nums text-white transition-colors disabled:bg-surface-2 disabled:text-muted"
        >
          {busy ? 'Building the list…'
            : recipients.length === 0 ? 'Nobody matches these filters'
            : `Create · ${recipients.length} recipient${recipients.length === 1 ? '' : 's'}`}
        </button>
        <button onClick={onCancel} className="w-full text-[13px] text-muted underline">
          Cancel
        </button>
      </div>
    </div>
  );
}

/* ========================================================================= */
/* Detail — progress, sending, resuming                                      */
/* ========================================================================= */

function BroadcastDetail({ row, onChanged }) {
  const [running, setRunning] = useState(false);
  const [note, setNote] = useState('');
  const [err, setErr] = useState('');
  const [failed, setFailed] = useState([]);

  const template = templateByName(row.template_name);
  const done = row.sent + row.failed;
  const pct = row.total ? Math.round((done / row.total) * 100) : 0;

  const loadFailed = useCallback(async () => {
    const { data } = await supabase
      .from('broadcast_recipients')
      .select('id,phone,error')
      .eq('broadcast_id', row.id).eq('status', 'failed').limit(50);
    setFailed(data || []);
  }, [row.id]);

  useEffect(() => { loadFailed(); }, [loadFailed]);

  // Calls the drain until it says there is no more, or until the owner stops
  // it. Stopping here stops nothing at the database — the rows stay pending
  // and the next call picks them up, which is the whole point.
  async function run() {
    setRunning(true); setErr(''); setNote('');
    try {
      let more = true;
      while (more) {
        const { data: s } = await supabase.auth.getSession();
        const token = s?.session?.access_token;
        if (!token) throw new Error('Session expired. Sign in again.');

        const res = await fetch('/api/whatsapp/broadcast', {
          method: 'POST',
          headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
          body: JSON.stringify({ broadcast_id: row.id }),
        });
        const out = await res.json();
        if (!res.ok) throw new Error(out.error || 'Send failed.');

        if (out.capped)  { setNote(out.message); break; }
        if (out.aborted) {
          throw new Error(
            `Stopped after repeated failures — ${out.aborted}. `
            + 'Nobody else was messaged; fix it and resume.'
          );
        }
        setNote(`Sent ${out.progress?.sent ?? out.sent} of ${row.total}…`);
        more = out.more;
      }
      await onChanged();
      await loadFailed();
    } catch (e) {
      setErr(e.message);
      await onChanged();
    } finally {
      setRunning(false);
    }
  }

  async function setStatus(status) {
    await supabase.from('broadcasts').update({ status }).eq('id', row.id);
    await onChanged();
  }

  async function retryFailed() {
    await supabase.from('broadcast_recipients')
      .update({ status: 'pending', error: null })
      .eq('broadcast_id', row.id).eq('status', 'failed');
    await supabase.from('broadcasts').update({ status: 'sending' }).eq('id', row.id);
    await onChanged();
    await loadFailed();
  }

  return (
    <div className="space-y-5 desk:max-w-2xl">
      <div className="rounded-xl border border-line bg-surface p-4">
        <p className="text-[15px] font-semibold">{row.title || template?.label || row.template_name}</p>
        <p className="mb-4 text-[12px] tabular-nums text-muted">
          {row.template_name} · created {shortDate(row.created_at)}
          {row.created_by_name ? ` by ${row.created_by_name}` : ''}
        </p>

        <div className="mb-1 flex items-baseline justify-between">
          <span className="text-[30px] font-semibold tabular-nums">{row.sent}</span>
          <span className="text-[13px] tabular-nums text-muted">of {row.total} sent</span>
        </div>
        <div className="h-2 overflow-hidden rounded-full bg-surface-2">
          <div className="h-full bg-ok transition-colors" style={{ width: `${pct}%` }} />
        </div>

        <div className="mt-3 flex flex-wrap gap-x-5 gap-y-1 text-[13px] tabular-nums text-muted">
          <span>{row.pending} waiting</span>
          {row.failed > 0 && <span className="text-warn">{row.failed} failed</span>}
          <span>{row.sent_24h} in the last 24h of {row.daily_cap}</span>
        </div>
      </div>

      {note && (
        <div className="rounded-lg border border-line bg-surface px-4 py-3 text-[13px] tabular-nums text-muted">
          {note}
        </div>
      )}

      {err && (
        <div className="rounded-lg border-2 border-warn bg-warn/10 px-4 py-3 text-[13px] text-warn">
          {err}
        </div>
      )}

      {row.pending > 0 && row.status !== 'cancelled' && (
        <button
          onClick={run}
          disabled={running}
          className="w-full rounded-lg bg-ok py-4 text-[16px] font-semibold tabular-nums text-white transition-colors disabled:bg-surface-2 disabled:text-muted"
        >
          {running ? `Sending… ${row.sent} of ${row.total}`
            : row.sent > 0 ? `Resume · ${row.pending} left`
            : `Start sending · ${row.pending} message${row.pending === 1 ? '' : 's'}`}
        </button>
      )}

      {running && (
        <p className="text-center text-[13px] text-muted">
          Closing this page is safe — it resumes from where it stopped.
        </p>
      )}

      {row.pending === 0 && row.failed === 0 && (
        <p className="text-[14px] text-ok">Everyone on this list has been messaged.</p>
      )}

      <div className="flex flex-wrap gap-2">
        {row.status === 'sending' && !running && (
          <button
            onClick={() => setStatus('paused')}
            className="rounded-lg border border-line bg-surface px-4 py-3 text-[14px] font-medium transition-colors hover:bg-surface-2"
          >
            Pause
          </button>
        )}
        {row.failed > 0 && (
          <button
            onClick={retryFailed}
            className="rounded-lg border border-line bg-surface px-4 py-3 text-[14px] font-medium transition-colors hover:bg-surface-2"
          >
            Retry {row.failed} failed
          </button>
        )}
        {row.pending > 0 && row.status !== 'cancelled' && (
          <button
            onClick={() => setStatus('cancelled')}
            className="rounded-lg border border-warn/40 bg-warn/[0.06] px-4 py-3 text-[14px] font-semibold text-warn transition-colors hover:bg-warn/10"
          >
            Cancel the rest
          </button>
        )}
      </div>

      {failed.length > 0 && (
        <section>
          <p className="mb-2 text-[11px] uppercase tracking-[0.14em] text-muted">
            Did not send
          </p>
          <div className="rounded-xl border border-line bg-surface">
            {failed.map((f, i) => (
              <div
                key={f.id}
                className={`px-4 py-3 ${i < failed.length - 1 ? 'border-b border-line' : ''}`}
              >
                <p className="text-[14px] font-medium tabular-nums">{f.phone}</p>
                <p className="text-[12px] text-warn">{f.error}</p>
              </div>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}
