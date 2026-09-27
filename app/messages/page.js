// FILE: oudane/app/messages/page.js
//
// Broadcast. The screen the whole product argues for: a list of customers the
// bill screen captured, and one approved template sent to all of them.
//
// Three things here are not obvious and are load-bearing:
//
//   * You cannot edit the wording. An approved Meta template's body is fixed at
//     Meta — only its {{n}} slots are fillable. So what is editable is the
//     variables, and the preview shows the exact resolved message. A free-text
//     send outside a customer's 24-hour window returns ok:true with a real
//     message id and is then silently dropped: it looks like it worked.
//   * The recipient list is frozen when the broadcast is created, variables and
//     all. A send runs over 2-3 days; a sale made on day two must not rewrite a
//     message the owner approved on day one.
//   * Nothing about progress lives in this component. Closing the tab mid-send
//     loses nothing — /api/whatsapp/broadcast reads the next pending rows from
//     the database every time it is called.
//
// Owner only, matching the nav and the RLS on both tables. Built from
// components/ui.js.

'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { supabase } from '../../lib/supabase';
import {
  BROADCAST_TEMPLATES, templateByName, resolveVariables, fillBody,
} from '../../lib/templates';
import {
  Badge, Banner, Button, Card, Choice, EmptyState, Field, List, ListRow, PageHeader,
  SectionHeader, Segmented, Stat, TextInput,
} from '../../components/ui';
import { IconPlus } from '../../components/icons';

const rupees = (n) => `₹${Number(n || 0).toLocaleString('en-IN')}`;
const shortDate = (d) =>
  new Date(d).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', timeZone: 'Asia/Kolkata' });
const phoneText = (p) => (p && p.length === 10 ? `+91 ${p.slice(0, 5)} ${p.slice(5)}` : p || '');

// India, marketing rate, GST included — the figure that makes the case. Utility
// is 0.1150, but every broadcast template is marketing by category.
const PER_MESSAGE = 0.8631 * 1.18;

// Short, owner-facing descriptions. lib/templates.js keeps the longer notes
// for whoever maintains the approved templates.
const TEMPLATE_HINT = {
  festival_gifting: 'An occasion and a fragrance to feature',
  bottle_finishing: 'Customers whose last bottle is running low',
  new_arrival: 'A new fragrance on the shelf',
  enquiry_followup: 'People who asked and didn’t buy',
};

const AUDIENCES = [
  { key: 'buyers', label: 'Buyers' },
  { key: 'never',  label: 'Non-buyers' },
  { key: 'all',    label: 'Everyone' },
];

const QUIET = [
  { days: 0,  label: 'Off' },
  { days: 7,  label: '7 days' },
  { days: 30, label: '30 days' },
  { days: 90, label: '90 days' },
];

const STATUS = {
  done: ['success', 'Sent'],
  sending: ['info', 'Sending'],
  paused: ['warning', 'Paused'],
  cancelled: ['neutral', 'Cancelled'],
  draft: ['neutral', 'Not started'],
};
const StatusBadge = ({ status }) => {
  const [tone, text] = STATUS[status] || STATUS.draft;
  return <Badge tone={tone}>{text}</Badge>;
};

export default function MessagesPage() {
  const [isOwner, setIsOwner] = useState(null);
  const [broadcasts, setBroadcasts] = useState([]);
  const [audience, setAudience] = useState([]);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);

  const [view, setView] = useState('list');   // 'list' | 'new'
  const [openId, setOpenId] = useState(null);

  const load = useCallback(async () => {
    setLoading(true);
    const { data: sess } = await supabase.auth.getSession();
    const { data: staff } = await supabase
      .from('staff').select('is_owner').eq('id', sess?.session?.user?.id ?? '').maybeSingle();
    setIsOwner(!!staff?.is_owner);

    const [bRes, aRes, revRes] = await Promise.all([
      supabase.from('v_broadcasts').select('*').order('created_at', { ascending: false }),
      supabase.from('v_broadcast_audience').select('*'),
      // Sales within 7 days of each send (migration 016). Fails soft: a
      // broadcast without the figure is still a broadcast.
      supabase.from('v_broadcast_revenue').select('*'),
    ]);
    setError(bRes.error || aRes.error ? 'Broadcasts could not be loaded. Check the connection and try again.' : '');
    const rev = Object.fromEntries((revRes.data || []).map((r) => [r.broadcast_id, r]));
    setBroadcasts((bRes.data || []).map((b) => ({ ...b, revenue: rev[b.id] || null })));
    setAudience(aRes.data || []);
    setLoading(false);
  }, []);

  useEffect(() => { load(); }, [load]);

  const open = useMemo(
    () => broadcasts.find((b) => b.id === openId) || null, [broadcasts, openId]);

  const backToList = () => { setView('list'); setOpenId(null); load(); };

  if (isOwner === false) {
    return (
      <Shell>
        <PageHeader title="Messages" />
        <Card padded={false}>
          <EmptyState title="Only the owner can send broadcasts">Ask the owner to sign in to send messages to customers.</EmptyState>
        </Card>
      </Shell>
    );
  }

  const header = view === 'new'
    ? <PageHeader title="New broadcast" back={() => setView('list')} backLabel="Back to messages" />
    : open
      ? <PageHeader
          title={open.title || templateByName(open.template_name)?.label || 'Broadcast'}
          subtitle={`Created ${shortDate(open.created_at)}${open.created_by_name ? ` by ${open.created_by_name}` : ''}`}
          back={backToList} backLabel="Back to messages"
          actions={<StatusBadge status={open.status} />}
        />
      : <PageHeader
          title="Messages" back={isOwner ? '/more' : undefined} backLabel="Back to More" backPhoneOnly
          actions={<Button tone="primary" icon={IconPlus} onClick={() => setView('new')}>New broadcast</Button>}
        />;

  return (
    <Shell wide={view === 'new'}>
      {header}

      {error && (
        <Banner tone="critical" title="Couldn’t load messages" action={<Button size="sm" onClick={load}>Retry</Button>}>{error}</Banner>
      )}

      {loading && !broadcasts.length && <p role="status" className="py-8 text-center text-body-sm text-fg-muted">Loading…</p>}

      {!loading && view === 'new' && (
        <NewBroadcast
          audience={audience}
          onCreated={async (id) => { await load(); setView('list'); setOpenId(id); }}
          onCancel={() => setView('list')}
        />
      )}

      {view === 'list' && openId && open && <BroadcastDetail row={open} onChanged={load} />}

      {!loading && view === 'list' && !openId && (
        <History rows={broadcasts} onOpen={setOpenId} onNew={() => setView('new')} />
      )}
    </Shell>
  );
}

// The desktop pane clips overflow (app/layout.js), so this screen scrolls itself.
function Shell({ children, wide }) {
  return (
    <div className="desk:h-screen desk:overflow-y-auto desk:p-6">
      <div className={`space-y-5 desk:mx-auto desk:max-w-5xl ${wide ? '' : 'desk:*:max-w-3xl'}`}>{children}</div>
    </div>
  );
}

/* ========================================================================= */
/* History                                                                   */
/* ========================================================================= */

function History({ rows, onOpen, onNew }) {
  if (rows.length === 0) {
    return (
      <Card padded={false}>
        <EmptyState title="No broadcasts yet" action={<Button tone="primary" icon={IconPlus} onClick={onNew}>New broadcast</Button>}>
          Send an offer or a reminder to customers who have bought before.
        </EmptyState>
      </Card>
    );
  }

  return (
    <section>
      <SectionHeader title="History" count={rows.length} />
      <List>
        {rows.map((b) => (
          <ListRow
            key={b.id}
            onClick={() => onOpen(b.id)}
            title={b.title || templateByName(b.template_name)?.label || 'Broadcast'}
            subtitle={`${shortDate(b.created_at)} · ${b.sent} of ${b.total} sent`}
            // The money sits with the badge, where a long subtitle can't truncate it.
            trailing={
              <span className="flex flex-col items-end gap-1">
                {b.revenue?.revenue ? <span className="text-body-sm font-semibold tabular-nums">{rupees(b.revenue.revenue)}</span> : null}
                <StatusBadge status={b.status} />
              </span>
            }
          />
        ))}
      </List>
    </section>
  );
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
  const noConsent = audience.filter((p) => !p.consent).length;
  const missingShared = sharedSlots.filter((s) => !(shared[s.key] || '').trim());
  const canCreate = recipients.length > 0 && missingShared.length === 0 && !busy;
  const cost = Math.round(recipients.length * PER_MESSAGE);

  // Unfilled values show as a visible [Label], never as a gap in the sentence.
  const sample = recipients[0];
  const values = sample
    ? resolveVariables(template, sample, shared).map((v, i) => v || `[${template.slots[i].label}]`)
    : template.slots.map((s) => (s.per === 'broadcast' && shared[s.key]) || `[${s.label}]`);
  const preview = fillBody(template, values);

  async function create() {
    if (!canCreate) return;
    setBusy(true); setErr('');
    try {
      const { data: sess } = await supabase.auth.getSession();

      const { data: b, error: bErr } = await supabase.from('broadcasts').insert({
        template_name: template.name,
        template_lang: 'en',
        category: template.category,
        title: title.trim() || template.label,
        settings: shared,
        status: 'draft',
        created_by: sess?.session?.user?.id ?? null,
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
      setErr(/fetch|network/i.test(e.message || '') ? 'No internet connection — nothing was created. Try again.' : `Not created (${e.message}). Try again.`);
      setBusy(false);
    }
  }

  const summary = (
    <div className="flex items-center gap-3">
      <div className="min-w-0 flex-1">
        <p className="font-display text-title font-semibold tabular-nums">
          {recipients.length} recipient{recipients.length === 1 ? '' : 's'}
        </p>
        <p className="truncate text-small text-fg-muted tabular-nums">
          About {rupees(cost)} to send{excluded > 0 ? ` · ${excluded} filtered out` : ''}
        </p>
      </div>
      <Button tone="primary" disabled={!canCreate} onClick={create}>
        {busy ? 'Creating…' : 'Create broadcast'}
      </Button>
    </div>
  );

  return (
    <div className="space-y-5 desk:grid desk:grid-cols-[minmax(0,1fr)_380px] desk:items-start desk:gap-6 desk:space-y-0">
      <div className="space-y-5">
        <Card className="space-y-5">
          <Field label="Message" help="The wording is approved by WhatsApp and can’t be changed. Only the details below can.">
            {() => (
              <div className="grid gap-2 desk:grid-cols-2">
                {BROADCAST_TEMPLATES.map((t) => (
                  <Choice key={t.name} selected={t.name === templateName}
                    onClick={() => { setTemplateName(t.name); setShared({}); if (t.requiresPurchase && who === 'never') setWho('buyers'); }}
                    description={TEMPLATE_HINT[t.name]}>
                    {t.label}
                  </Choice>
                ))}
              </div>
            )}
          </Field>

          {sharedSlots.map((s) => (
            <Field key={s.key} label={s.label}>
              {(p) => (
                <TextInput {...p} value={shared[s.key] || ''} placeholder={s.placeholder ? `e.g. ${s.placeholder}` : ''}
                  onChange={(e) => setShared({ ...shared, [s.key]: e.target.value })} />
              )}
            </Field>
          ))}
        </Card>

        <Card className="space-y-5">
          <Field
            label="Send to"
            help={[
              template.requiresPurchase && 'This message names what they bought, so it only goes to buyers.',
              noConsent > 0 && `${noConsent} customer${noConsent === 1 ? ' hasn’t' : 's haven’t'} agreed to WhatsApp offers and ${noConsent === 1 ? 'is' : 'are'} never messaged.`,
            ].filter(Boolean).join(' ') || undefined}
          >
            {() => (
              <Segmented label="Send to" tone="neutral" className="w-full" value={who} onChange={setWho}
                options={AUDIENCES.filter((a) => !(template.requiresPurchase && a.key === 'never')).map((a) => [a.key, a.label])} />
            )}
          </Field>

          <Field label="Skip people messaged in the last" help="Stops the same customer getting two broadcasts close together.">
            {() => (
              <Segmented label="Skip people messaged in the last" tone="neutral" className="w-full" value={quiet} onChange={setQuiet}
                options={QUIET.map((q) => [q.days, q.label])} />
            )}
          </Field>

          <Field label="Name" optional help="Only you see this, in the history.">
            {(p) => <TextInput {...p} value={title} onChange={(e) => setTitle(e.target.value)} placeholder={template.label} />}
          </Field>
        </Card>
      </div>

      <div className="space-y-4 desk:sticky desk:top-0">
        <Card>
          <p className="mb-2 text-small font-medium text-fg-secondary">
            Preview{sample ? ` · as ${sample.name ? sample.name.split(' ')[0] : phoneText(sample.phone)} sees it` : ''}
          </p>
          <p className="whitespace-pre-wrap rounded-control bg-subtle p-3 text-body-sm leading-relaxed">{preview}</p>
          {missingShared.length > 0 && (
            <p className="mt-2 text-small text-fg-muted">
              Fill in {missingShared.map((s) => s.label.toLowerCase()).join(' and ')} to complete the message.
            </p>
          )}
        </Card>

        {err && <Banner tone="critical" title="Not created">{err}</Banner>}

        {recipients.length === 0 && (
          <Banner tone="warning" title="Nobody matches">Change who it goes to, or shorten the skip period.</Banner>
        )}

        <Card className="hidden desk:block">
          {summary}
          <Button tone="quiet" block className="mt-2" onClick={onCancel}>Cancel</Button>
        </Card>
      </div>

      {/* Phone: the number that justifies the send stays in view with its button. */}
      <div className="sticky bottom-[calc(var(--tabbar-h)+env(safe-area-inset-bottom))] z-10 -mx-4 border-t border-border bg-card px-4 py-3 desk:hidden">
        {summary}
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
  const [confirmCancel, setConfirmCancel] = useState(false);

  const done = row.sent + row.failed;
  const pct = row.total ? Math.round((done / row.total) * 100) : 0;
  const cancelled = row.status === 'cancelled';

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
        if (!token) throw new Error('Your session expired. Sign in again.');

        const res = await fetch('/api/whatsapp/broadcast', {
          method: 'POST',
          headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
          body: JSON.stringify({ broadcast_id: row.id }),
        });
        const out = await res.json();
        if (!res.ok) throw new Error(out.error || 'Sending failed.');

        if (out.capped)  { setNote(out.message); break; }
        if (out.aborted) {
          throw new Error(`Stopped after repeated failures — ${out.aborted}. Nobody else was messaged; fix it and resume.`);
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
    setConfirmCancel(false);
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
    <div className="space-y-5">
      <Card className="space-y-4">
        <div className="grid grid-cols-3 gap-4">
          <Stat label="Sent" value={`${row.sent} of ${row.total}`} />
          <Stat label={cancelled ? 'Not sent' : 'Waiting'} value={row.pending} />
          <Stat label="Failed" value={row.failed} />
        </div>
        <div className="h-2 overflow-hidden rounded-full bg-subtle" role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100}>
          <div className="h-full rounded-full bg-success-fg transition-[width]" style={{ width: `${pct}%` }} />
        </div>
        {/* The figure the whole product argues for — and the honest reading of
            it. The big number is everyone who bought after the message, which
            includes regulars who were coming anyway. The line under it is the
            part that can be defended: they wrote back, then bought. */}
        <div className="border-t border-border pt-4">
          <Stat
            label="Bought after this message" emphasis
            value={rupees(row.revenue?.revenue || 0)}
            detail={row.revenue
              ? `${row.revenue.buyers} customer${row.revenue.buyers === 1 ? '' : 's'} · ${row.revenue.bills} bill${row.revenue.bills === 1 ? '' : 's'} · within 7 days`
              : row.sent > 0 ? 'No one has bought since yet' : 'Counts once messages are sent'}
          />
          {row.revenue?.revenue > 0 && (
            <ul className="mt-3 space-y-1 text-small text-fg-secondary tabular-nums">
              <li className="flex justify-between gap-3">
                <span>Replied first, then bought</span>
                <span className="font-medium text-fg">{rupees(row.revenue.revenue_replied)}</span>
              </li>
              <li className="flex justify-between gap-3">
                <span>Opened it, bought within 2 days</span>
                <span className="font-medium text-fg">{rupees(row.revenue.revenue_read)}</span>
              </li>
              <li className="flex justify-between gap-3 text-fg-muted">
                <span>Reached them, bought that week</span>
                <span>{rupees(row.revenue.revenue - row.revenue.revenue_replied - row.revenue.revenue_read)}</span>
              </li>
            </ul>
          )}
          <p className="mt-2 text-small text-fg-muted">
            Buying after a message isn’t proof the message caused it. The first line is the part you can be sure of.
          </p>
        </div>
        <p className="text-small text-fg-muted tabular-nums">
          Today {row.sent_24h} of {row.daily_cap} daily limit used
        </p>
      </Card>

      {note && <Banner tone="info" title={note} />}
      {err && <Banner tone="critical" title="Sending stopped">{err}</Banner>}
      {cancelled && row.pending > 0 && (
        <Banner tone="warning" title="Broadcast cancelled">{row.pending} customer{row.pending === 1 ? '' : 's'} on the list won’t be messaged.</Banner>
      )}
      {row.pending === 0 && row.failed === 0 && !cancelled && (
        <Banner tone="success" title="Everyone on this list has been messaged" />
      )}

      {row.pending > 0 && !cancelled && (
        <div className="space-y-2">
          <Button tone="primary" size="lg" block disabled={running} onClick={run}>
            {running ? `Sending… ${row.sent} of ${row.total}`
              : row.sent > 0 ? `Resume · ${row.pending} left`
              : `Start sending · ${row.pending} message${row.pending === 1 ? '' : 's'}`}
          </Button>
          {running && <p className="text-center text-small text-fg-muted">You can close this page. Sending picks up where it stopped.</p>}
        </div>
      )}

      {(row.status === 'sending' && !running) || row.failed > 0 || (row.pending > 0 && !cancelled) ? (
        <div className="flex flex-wrap gap-2">
          {row.status === 'sending' && !running && <Button tone="secondary" onClick={() => setStatus('paused')}>Pause</Button>}
          {row.failed > 0 && <Button tone="secondary" onClick={retryFailed}>Retry {row.failed} failed</Button>}
          {row.pending > 0 && !cancelled && !confirmCancel && (
            <Button tone="destructive-soft" onClick={() => setConfirmCancel(true)}>Cancel broadcast</Button>
          )}
        </div>
      ) : null}

      {confirmCancel && (
        <Card className="space-y-3">
          <p className="text-body-sm">Stop this broadcast? The {row.pending} customer{row.pending === 1 ? '' : 's'} still waiting won’t be messaged. This can’t be undone.</p>
          <div className="flex justify-end gap-2">
            <Button tone="secondary" onClick={() => setConfirmCancel(false)}>Keep sending</Button>
            <Button tone="destructive" onClick={() => setStatus('cancelled')}>Cancel broadcast</Button>
          </div>
        </Card>
      )}

      {failed.length > 0 && (
        <section>
          <SectionHeader title="Didn’t send" count={failed.length} />
          <List>
            {failed.map((f) => (
              <ListRow key={f.id} title={phoneText(f.phone)} subtitle={f.error} />
            ))}
          </List>
        </section>
      )}
    </div>
  );
}
