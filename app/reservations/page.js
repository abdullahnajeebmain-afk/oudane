// FILE: oudane/app/reservations/page.js
//
// A reservation is not a sale. No stock moves and nothing is deducted until the
// bottles are actually billed at the counter — reservations.sale_id links each
// bottle to its sale row so conversion is measurable.
//
// One reservation can hold several bottles (migration 015). Each bottle is its
// own row, as sales are; rows reserved together share group_id, and the view's
// group_key folds them back into one reservation here. Every action — confirm,
// cancel, bill — applies to the whole reservation.
//
// There is no "mark collected" action on purpose. A reservation that produced
// no sale was never collected, so the only way to close one as collected is to
// bill it, which is what "Bill it now" does.
//
// Cancelling asks why, because the reason picks the message: running out of
// stock and a customer not turning up are not the same apology. "Entered by
// mistake" sends nothing at all.
//
// List on a phone, table on desktop; details, cancel and add open in a Sheet
// (bottom sheet on phone, dialog on desktop). Built from components/ui.js.

'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { supabase, cleanPhone, isValidPhone, DEFAULT_PRICES, SIZES } from '../../lib/supabase';
import {
  Badge, Banner, Button, Card, Choice, EmptyState, Field, IconButton, List, ListRow, PageHeader,
  Segmented, Select, Sheet, TextArea, TextInput,
} from '../../components/ui';
import { IconClose, IconPlus } from '../../components/icons';

// The reason decides the message, and whether one can be sent at all.
//   template — must go as an approved template, because by the time this is
//              used the 24-hour window has closed.
//   silent   — no message, ever.
const CANCEL_REASONS = [
  ['out_of_stock', 'Out of stock', 'We can’t make it right now', 'text'],
  ['didnt_collect', 'Didn’t collect', 'Confirmed but never came in', 'template'],
  ['customer_cancelled', 'Customer cancelled', 'They asked us to', 'text'],
  ['mistake', 'Entered by mistake', 'No message is sent', 'silent'],
];

const rupees = (n) => `₹${Number(n || 0).toLocaleString('en-IN')}`;
const firstName = (n) => String(n || '').trim().split(/\s+/)[0] || 'there';
const phoneText = (p) => (p && p.length === 10 ? `+91 ${p.slice(0, 5)} ${p.slice(5)}` : p || '');
const isOpenStatus = (s) => s === 'requested' || s === 'confirmed';

// "Oud Classic 50ml", "Oud Classic 50ml and Rose Attar 100ml",
// "Oud Classic 50ml, Rose Attar 100ml and Musk Soft 50ml" — for messages.
const andList = (parts) =>
  parts.length < 2 ? parts.join('') : `${parts.slice(0, -1).join(', ')} and ${parts[parts.length - 1]}`;

function ago(iso) {
  const mins = Math.floor((Date.now() - new Date(iso)) / 60000);
  if (mins < 1) return 'just now';
  if (mins < 60) return `${mins} min ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs} hr ago`;
  const days = Math.floor(hrs / 24);
  if (days === 1) return 'yesterday';
  return `${days} days ago`;
}

const STATUS = {
  requested: ['brand', 'Requested'],
  confirmed: ['success', 'Confirmed'],
  collected: ['neutral', 'Collected'],
  cancelled: ['neutral', 'Cancelled'],
};
const StatusBadge = ({ status }) => {
  const [tone, text] = STATUS[status] || ['neutral', status];
  return <Badge tone={tone}>{text}</Badge>;
};

// One status for the reservation: anything still waiting on the shop wins,
// then confirmed; a reservation is cancelled only when every bottle is.
function groupStatus(items) {
  const s = items.map((it) => it.status);
  if (s.includes('requested')) return 'requested';
  if (s.includes('confirmed')) return 'confirmed';
  if (s.every((x) => x === 'cancelled')) return 'cancelled';
  return 'collected';
}

// A reply window is open for 24 hours after the customer's last inbound message.
// Outside it Meta blocks free text, so the UI must not offer a box that cannot
// send — that is how you get a message that reports success and never arrives.
const windowOpen = (lastInbound) =>
  !!lastInbound && (Date.now() - new Date(lastInbound)) < 24 * 3600 * 1000;

export default function ReservationsPage() {
  const [rows, setRows] = useState([]);
  const [meta, setMeta] = useState({});        // reservation id -> fragrance_id, customer_id
  const [frs, setFrs] = useState([]);
  const [oil, setOil] = useState({});          // fragrance id -> ml left (estimate)
  const [convs, setConvs] = useState({});      // phone -> last_inbound_at
  const [visits, setVisits] = useState({});    // phone -> distinct bills
  const [view, setView] = useState('open');
  const [openKey, setOpenKey] = useState(null);
  const [mode, setMode] = useState(null);      // null | 'add' | 'cancel'
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    setLoading(true);
    const [resv, base, fragRes, oilRes, convRes, salesRes] = await Promise.all([
      supabase.from('v_reservations').select('*').order('created_at', { ascending: false }),
      supabase.from('reservations').select('id,fragrance_id,customer_id'),
      supabase.from('fragrances').select('id,name,price_50,price_100,oil_pct').eq('active', true).order('name'),
      supabase.from('v_oil_status').select('id,oil_ml'),
      supabase.from('wa_conversations').select('phone,last_inbound_at'),
      supabase.from('v_sales_enriched').select('customer_phone,bill_id,was_reversed,is_reversal'),
    ]);

    setError(resv.error ? 'Reservations could not be loaded. Check the connection and try again.' : '');
    setRows(resv.data || []);
    setMeta(Object.fromEntries((base.data || []).map((r) => [r.id, r])));
    setFrs(fragRes.data || []);
    setOil(Object.fromEntries((oilRes.data || []).map((o) => [o.id, Number(o.oil_ml) || 0])));
    setConvs(Object.fromEntries((convRes.data || []).map((x) => [x.phone, x.last_inbound_at])));

    // Distinct bills per phone — "bought before, 3 times" in the details.
    const seen = {};
    (salesRes.data || []).forEach((s) => {
      if (s.is_reversal || s.was_reversed || !s.customer_phone) return;
      (seen[s.customer_phone] ||= new Set()).add(s.bill_id);
    });
    setVisits(Object.fromEntries(Object.entries(seen).map(([k, v]) => [k, v.size])));

    setLoading(false);
  }, []);

  useEffect(() => { load(); }, [load]);

  const priceOf = useCallback((row) => {
    const f = frs.find((x) => x.id === meta[row.id]?.fragrance_id);
    const p = f ? (row.size_ml === 50 ? f.price_50 : f.price_100) : null;
    return p ?? DEFAULT_PRICES[row.size_ml] ?? 0;
  }, [frs, meta]);

  // Bottles folded into reservations. Rows arrive newest first, so the first
  // row seen carries the group's time.
  const groups = useMemo(() => {
    const m = new Map();
    rows.forEach((r) => {
      const key = r.group_key || r.id;
      if (!m.has(key)) {
        m.set(key, { key, phone: r.phone, customer_name: r.customer_name, created_at: r.created_at, source: r.source, note: r.note, items: [] });
      }
      m.get(key).items.push(r);
    });
    return [...m.values()].map((g) => {
      const status = groupStatus(g.items);
      const live = g.items.filter((it) => it.status !== 'cancelled');
      return {
        ...g, status, open: isOpenStatus(status),
        total: (live.length ? live : g.items).reduce((s, it) => s + priceOf(it), 0),
        lowOil: g.items.some((it) => it.can_make === false && isOpenStatus(it.status)),
        wants: g.items.map((it) => `${it.fragrance_name} ${it.size_ml} ml`).join(', '),
      };
    });
  }, [rows, priceOf]);

  const openCount = groups.filter((g) => g.open).length;

  // /reservations?open=<group_key> (from the inbox) opens that reservation once
  // it has loaded, then drops the query so a refresh doesn't reopen it.
  const deepLinked = useRef(false);
  useEffect(() => {
    if (deepLinked.current || loading) return;
    deepLinked.current = true;
    const key = new URLSearchParams(window.location.search).get('open');
    if (!key) return;
    window.history.replaceState(null, '', window.location.pathname);
    if (groups.some((g) => g.key === key)) { setMode(null); setOpenKey(key); }
  }, [loading, groups]);

  // Open: requests waiting on the shop first, then confirmed, newest first within.
  const shown = useMemo(() => {
    if (view === 'open') {
      return groups.filter((g) => g.open).sort((a, b) =>
        (a.status === 'requested' ? 0 : 1) - (b.status === 'requested' ? 0 : 1));
    }
    if (view === 'closed') return groups.filter((g) => !g.open);
    return groups;
  }, [groups, view]);

  const open = openKey ? groups.find((g) => g.key === openKey) || null : null;

  const totals = useMemo(() => {
    const collected = groups.filter((g) => g.status === 'collected').length;
    const closed = groups.filter((g) => !g.open).length;
    return { collected, closed, rate: closed ? Math.round((collected / closed) * 100) : null };
  }, [groups]);

  const close = () => { setOpenKey(null); setMode(null); };
  const changed = () => { close(); load(); };
  const addNew = () => { setOpenKey(null); setMode('add'); };
  const pick = (g) => { setMode(null); setOpenKey(g.key); };

  // Bottles the shop can't make right now, with the numbers that say why.
  const shortages = (g) => g.items
    .filter((it) => it.can_make === false && isOpenStatus(it.status))
    .map((it) => {
      const fid = meta[it.id]?.fragrance_id;
      const pct = frs.find((f) => f.id === fid)?.oil_pct || 0;
      return { id: it.id, name: it.fragrance_name, size: it.size_ml, need: (it.size_ml * pct) / 100, left: fid != null ? oil[fid] : null };
    });

  const itemsSubtitle = (g) => (g.items.length === 1
    ? `${g.items[0].fragrance_name} · ${g.items[0].size_ml} ml`
    : `${g.items.length} bottles · ${g.items.map((it) => it.fragrance_name).join(', ')}`);

  return (
    <div className="desk:h-screen desk:overflow-y-auto desk:p-6">
      <div className="space-y-5 desk:mx-auto desk:max-w-5xl">
        <PageHeader
          title="Reservations" back="/more" backLabel="Back to More" backPhoneOnly
          actions={<Button tone="primary" icon={IconPlus} onClick={addNew}>New<span className="hidden desk:inline">&nbsp;reservation</span></Button>}
        />

        {error && (
          <Banner tone="critical" title="Couldn’t load reservations" action={<Button size="sm" onClick={load}>Retry</Button>}>{error}</Banner>
        )}

        <Segmented
          label="Show" className="w-full desk:w-auto" value={view} onChange={setView}
          options={[['open', `Open · ${openCount}`], ['closed', 'Closed'], ['all', 'All']]}
        />

        {shown.length === 0 ? (
          <Card padded={false}>
            {loading
              ? <p role="status" className="py-10 text-center text-body-sm text-fg-muted">Loading…</p>
              : view === 'open'
                ? <EmptyState title="No open reservations" action={<Button icon={IconPlus} onClick={addNew}>New reservation</Button>}>
                    Requests from WhatsApp land here. Add one yourself when a customer calls or asks at the counter.
                  </EmptyState>
                : <EmptyState title="Nothing here yet" />}
          </Card>
        ) : (
          <>
            {/* phone */}
            <List className="desk:hidden">
              {shown.map((g) => (
                <ListRow
                  key={g.key} onClick={() => pick(g)}
                  title={g.customer_name || phoneText(g.phone)}
                  subtitle={`${itemsSubtitle(g)} · ${ago(g.created_at)}`}
                  trailing={
                    <span className="flex flex-col items-end gap-1">
                      <span className={`text-body-sm font-semibold tabular-nums ${g.open ? '' : 'text-fg-muted'}`}>{rupees(g.total)}</span>
                      {g.lowOil ? <Badge tone="critical">Low oil</Badge> : <StatusBadge status={g.status} />}
                    </span>
                  }
                />
              ))}
            </List>

            {/* desktop */}
            <Card padded={false} className="hidden overflow-hidden desk:block">
              <table className="w-full border-collapse text-body-sm">
                <thead>
                  <tr className="border-b border-border bg-subtle/60 text-left text-small font-medium text-fg-secondary">
                    <th className="w-[24%] px-4 py-2.5 font-medium">Customer</th>
                    <th className="w-[34%] px-4 py-2.5 font-medium">Wants</th>
                    <th className="px-4 py-2.5 font-medium">Status</th>
                    <th className="px-4 py-2.5 font-medium">Asked</th>
                    <th className="px-4 py-2.5 text-right font-medium">Value</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {shown.map((g) => (
                    <tr
                      key={g.key} tabIndex={0}
                      onClick={() => pick(g)}
                      onKeyDown={(e) => { if (e.key === 'Enter') pick(g); }}
                      className="cursor-pointer outline-none transition-colors hover:bg-hover active:bg-pressed focus-visible:bg-hover"
                    >
                      <td className="px-4 py-3">
                        <div className="font-medium">{g.customer_name || phoneText(g.phone)}</div>
                        <div className="text-small text-fg-muted tabular-nums">{g.customer_name ? phoneText(g.phone) : 'No name'}</div>
                      </td>
                      <td className="px-4 py-3">
                        {g.items.map((it) => (
                          <div key={it.id} className={it.status === 'cancelled' ? 'text-fg-muted line-through' : ''}>
                            {it.fragrance_name} <span className="text-fg-muted">· {it.size_ml} ml</span>
                          </div>
                        ))}
                      </td>
                      <td className="px-4 py-3">
                        <span className="flex flex-wrap gap-1.5">
                          <StatusBadge status={g.status} />
                          {g.lowOil && <Badge tone="critical">Low oil</Badge>}
                        </span>
                      </td>
                      <td className="px-4 py-3 text-fg-muted tabular-nums">{ago(g.created_at)}</td>
                      <td className={`px-4 py-3 text-right font-semibold tabular-nums ${g.open ? '' : 'text-fg-muted'}`}>
                        {rupees(g.total)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </Card>
          </>
        )}

        <p className="text-small text-fg-muted">
          Reserving doesn’t hold stock — nothing is deducted until the bottles are billed.
          {totals.rate !== null && (
            <span className="tabular-nums"> {totals.collected} of {totals.closed} closed reservations became sales ({totals.rate}%).</span>
          )}
        </p>
      </div>

      {mode === 'add' && <AddReservation fragrances={frs} onClose={close} onCreated={changed} />}
      {open && mode !== 'add' && (
        <DetailSheet
          group={open} priceOf={priceOf} visits={visits[open.phone] || 0}
          canMessage={windowOpen(convs[open.phone])} shortages={shortages(open)}
          cancelling={mode === 'cancel'}
          onClose={close} onChanged={changed}
          onCancelClick={() => setMode('cancel')} onBackFromCancel={() => setMode(null)}
        />
      )}
    </div>
  );
}

async function sendMessage(payload) {
  const { data: sess } = await supabase.auth.getSession();
  const token = sess?.session?.access_token;
  const res = await fetch('/api/whatsapp/send', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify(payload),
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok || json.ok === false) throw new Error(json.error || `Send failed (${res.status})`);
  return json;
}

// Label and value on one line, divided like a list.
function Detail({ label, value }) {
  return (
    <div className="flex items-baseline justify-between gap-4 py-2.5">
      <dt className="text-body-sm text-fg-muted">{label}</dt>
      <dd className="text-right text-body-sm font-medium tabular-nums">{value}</dd>
    </div>
  );
}

/* ------------------------------------------------------------ details ---- */

function DetailSheet({
  group, priceOf, visits, canMessage, shortages,
  onClose, onChanged, onCancelClick, cancelling, onBackFromCancel,
}) {
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [reason, setReason] = useState('');
  const [draft, setDraft] = useState('');

  const rule = CANCEL_REASONS.find(([k]) => k === reason)?.[3];
  const who = group.customer_name || phoneText(group.phone);
  // Actions apply to the bottles still open; collected or cancelled ones stay put.
  const openItems = group.items.filter((it) => isOpenStatus(it.status));
  const openTotal = openItems.reduce((s, it) => s + priceOf(it), 0);
  const bottlesText = andList(openItems.map((it) => `${it.fragrance_name} ${it.size_ml}ml`));

  const defaultMessage = useMemo(() => {
    const name = firstName(group.customer_name);
    if (reason === 'out_of_stock') {
      return `Hi ${name}, sorry — we cannot prepare your ${bottlesText} at the moment. `
           + 'We will message you as soon as it is back in. Would you like to try something similar meanwhile?';
    }
    if (reason === 'customer_cancelled') {
      return `Hi ${name}, we have cancelled your ${bottlesText} as requested. `
           + 'Message us any time if you change your mind.';
    }
    return '';
  }, [reason, group.customer_name, bottlesText]);

  useEffect(() => { setDraft(defaultMessage); }, [defaultMessage]);

  async function setStatus(ids, status, extra = {}) {
    const { data: auth } = await supabase.auth.getUser();
    const { error } = await supabase.from('reservations')
      .update({ status, updated_at: new Date().toISOString(), updated_by: auth?.user?.id ?? null, ...extra })
      .in('id', ids);
    if (error) throw error;
  }

  const plain = (e) => (/fetch|network/i.test(e.message || '') ? 'No internet connection. Nothing changed — try again.' : e.message);

  async function confirm() {
    setBusy(true); setErr('');
    try {
      await setStatus(openItems.filter((it) => it.status === 'requested').map((it) => it.id), 'confirmed');
      // Best effort: the reservation is confirmed either way. A failed message
      // must not leave the rows stuck in requested.
      if (canMessage) {
        try {
          await sendMessage({
            to: group.phone,
            text: `Hi ${firstName(group.customer_name)}, your ${bottlesText} `
                + `${openItems.length === 1 ? 'is' : 'are'} reserved and will be ready at the shop. `
                + `${rupees(openTotal)}, nothing to pay now.`,
          });
        } catch (e) { setErr(`Confirmed, but the message didn’t send: ${e.message}`); }
      }
      onChanged();
    } catch (e) { setErr(plain(e)); } finally { setBusy(false); }
  }

  async function doCancel(withMessage) {
    if (!reason) return;
    setBusy(true); setErr('');
    try {
      if (withMessage && rule !== 'silent') {
        if (rule === 'template') {
          // The window has closed by the time a no-show is obvious, so this can
          // only go as the approved template.
          await sendMessage({
            to: group.phone,
            template: 'reservation_followup',
            variables: [
              firstName(group.customer_name),
              andList(openItems.map((it) => it.fragrance_name)),
              andList([...new Set(openItems.map((it) => `${it.size_ml}ml`))]),
            ],
          });
        } else {
          await sendMessage({ to: group.phone, text: draft });
        }
      }
      await setStatus(openItems.map((it) => it.id), 'cancelled', {
        note: [group.note, `cancelled: ${reason.replace(/_/g, ' ')}`].filter(Boolean).join(' · '),
      });
      onChanged();
    } catch (e) { setErr(plain(e)); } finally { setBusy(false); }
  }

  function billItNow() {
    // The bill screen fetches these rows and adds every bottle. Completing that
    // sale is what marks them collected — there is no other route to it.
    const q = new URLSearchParams({ reservations: openItems.map((it) => it.id).join(','), phone: group.phone });
    window.location.href = `/?${q.toString()}`;
  }

  const summary = `${openItems.length === 1 ? `${openItems[0].fragrance_name} · ${openItems[0].size_ml} ml` : `${openItems.length} bottles`} · ${rupees(openTotal)}`;

  /* ---- cancel ---- */
  if (cancelling) {
    const canSend = rule === 'template' || (rule === 'text' && canMessage);
    return (
      <Sheet
        title="Cancel reservation" onClose={onBackFromCancel}
        footer={
          <div className="flex flex-col gap-2 desk:flex-row-reverse">
            {rule !== 'silent' && (
              <Button tone="destructive" block className="desk:w-auto" disabled={busy || !reason || !canSend} onClick={() => doCancel(true)}>
                {busy ? 'Cancelling…' : 'Cancel and message'}
              </Button>
            )}
            <Button tone={rule === 'silent' ? 'destructive' : 'secondary'} block className="desk:w-auto" disabled={busy || !reason} onClick={() => doCancel(false)}>
              {rule === 'silent' ? (busy ? 'Cancelling…' : 'Cancel reservation') : 'Cancel without message'}
            </Button>
            <Button tone="quiet" block className="desk:mr-auto desk:w-auto" onClick={onBackFromCancel}>Keep reservation</Button>
          </div>
        }
      >
        <div className="space-y-5">
          <p className="text-body-sm text-fg-secondary tabular-nums">{who} · {summary}</p>

          {err && <Banner tone="critical" title="Not cancelled">{err}</Banner>}

          <Field label="Reason">
            {() => (
              <div className="grid gap-2 desk:grid-cols-2">
                {CANCEL_REASONS.map(([k, label, hint]) => (
                  <Choice key={k} selected={reason === k} onClick={() => setReason(k)} description={hint}>{label}</Choice>
                ))}
              </div>
            )}
          </Field>

          {rule === 'text' && (
            canMessage ? (
              <Field label="Message" help="Their reply window is open, so this sends now. You can edit it.">
                {(p) => <TextArea {...p} rows={5} value={draft} onChange={(e) => setDraft(e.target.value)} />}
              </Field>
            ) : (
              <Banner tone="warning" title="Can’t message them right now">
                WhatsApp only delivers a typed message within 24 hours of their last message to you. Cancel without a message, or wait until they write in.
              </Banner>
            )
          )}

          {rule === 'template' && (
            <div>
              <p className="mb-1.5 text-body-sm font-medium">Message</p>
              <p className="rounded-control bg-subtle p-3 text-body-sm leading-relaxed">
                Hi {firstName(group.customer_name)}, we set aside your {andList(openItems.map((it) => it.fragrance_name))} in{' '}
                {andList([...new Set(openItems.map((it) => `${it.size_ml}ml`))])} but have not seen you at the shop yet. It is still
                available if you would like it. Reply to this message and we will keep it ready for you.
              </p>
              <p className="mt-1.5 text-small text-fg-muted">Approved WhatsApp wording — it can’t be edited.</p>
            </div>
          )}

          {rule === 'silent' && (
            <p className="rounded-control bg-subtle p-3 text-body-sm text-fg-secondary">Nothing is sent. The reservation is closed quietly.</p>
          )}
        </div>
      </Sheet>
    );
  }

  /* ---- details ---- */
  return (
    <Sheet
      title={who} onClose={onClose}
      footer={group.open && (
        <div className="space-y-2">
          <div className="flex flex-col gap-2 desk:flex-row-reverse">
            {group.status === 'requested' && (
              <Button tone="primary" block className="desk:w-auto" disabled={busy} onClick={confirm}>
                {busy ? 'Confirming…' : canMessage ? 'Confirm and message' : 'Confirm'}
              </Button>
            )}
            <Button tone={group.status === 'confirmed' ? 'primary' : 'secondary'} block className="desk:w-auto" onClick={billItNow}>
              Bill it now
            </Button>
            <Button tone="destructive-soft" block className="desk:mr-auto desk:w-auto" onClick={onCancelClick}>
              Cancel reservation
            </Button>
          </div>
          {group.status === 'requested' && !canMessage && (
            <p className="text-small text-fg-muted">Their reply window is closed, so confirming won’t message them.</p>
          )}
        </div>
      )}
    >
      <div className="space-y-4">
        <div className="flex flex-wrap items-center gap-2">
          <StatusBadge status={group.status} />
          <span className="text-small text-fg-muted tabular-nums">
            {group.customer_name ? `${phoneText(group.phone)} · ` : ''}Asked {ago(group.created_at)} · {group.source === 'whatsapp' ? 'WhatsApp' : 'In the shop'}
          </span>
        </div>

        {err && <Banner tone="critical" title="Something went wrong">{err}</Banner>}

        {shortages.length > 0 && (
          <Banner tone="warning" title={shortages.length === 1 ? 'Not enough oil to make this' : `Not enough oil for ${shortages.length} bottles`}>
            {shortages.map((s) => (
              <span key={s.id} className="block tabular-nums">
                {s.name} {s.size} ml needs about {Math.round(s.need)} ml{s.left != null ? `; about ${Math.max(0, Math.round(s.left))} ml left` : ''}.
              </span>
            ))}
            <span className="mt-1 block">Restock before confirming, or cancel as out of stock.</span>
          </Banner>
        )}

        <div>
          <p className="mb-1.5 text-body-sm font-semibold">{group.items.length === 1 ? 'Bottle' : `${group.items.length} bottles`}</p>
          <ul className="divide-y divide-border border-y border-border">
            {group.items.map((it) => (
              <li key={it.id} className="flex items-center justify-between gap-3 py-2.5">
                <span className={`min-w-0 text-body-sm ${it.status === 'cancelled' ? 'text-fg-muted line-through' : ''}`}>
                  {it.fragrance_name} <span className="text-fg-muted">· {it.size_ml} ml</span>
                </span>
                <span className="flex shrink-0 items-center gap-2">
                  {it.can_make === false && isOpenStatus(it.status) && <Badge tone="critical">Low oil</Badge>}
                  {it.status !== group.status && <StatusBadge status={it.status} />}
                  <span className="text-body-sm font-medium tabular-nums">{rupees(priceOf(it))}</span>
                </span>
              </li>
            ))}
          </ul>
        </div>

        <dl className="divide-y divide-border border-b border-border">
          <Detail label="Total" value={rupees(group.total)} />
          <Detail label="Bought before" value={visits ? `${visits} time${visits === 1 ? '' : 's'}` : 'First time'} />
          {group.note && <Detail label="Note" value={group.note} />}
        </dl>

        {group.status === 'collected' && <Banner tone="success" title="Collected — this became a sale" />}
        {group.status === 'cancelled' && <Banner tone="info" title="Cancelled" />}
      </div>
    </Sheet>
  );
}

/* ------------------------------------------------------------ add ------- */

const newLine = () => ({ key: Math.random(), fragranceId: '', size: 50 });

function AddReservation({ fragrances, onClose, onCreated }) {
  const [phone, setPhone] = useState('');
  const [customer, setCustomer] = useState(null);
  const [visits, setVisits] = useState(0);
  const [lines, setLines] = useState([newLine()]);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');

  useEffect(() => {
    if (!isValidPhone(phone)) { setCustomer(null); setVisits(0); return; }
    let cancelled = false;
    (async () => {
      const { data: c } = await supabase.from('customers')
        .select('id,name').eq('phone', phone).maybeSingle();
      if (cancelled) return;
      setCustomer(c || null);
      if (c) {
        const { data: s } = await supabase.from('v_sales_enriched')
          .select('bill_id,is_reversal,was_reversed').eq('customer_id', c.id);
        if (!cancelled) {
          const bills = new Set((s || []).filter((x) => !x.is_reversal && !x.was_reversed).map((x) => x.bill_id));
          setVisits(bills.size);
        }
      } else setVisits(0);
    })();
    return () => { cancelled = true; };
  }, [phone]);

  const priceFor = (fragranceId, size) => {
    const f = fragrances.find((x) => x.id === fragranceId);
    return f ? (size === 50 ? f.price_50 : f.price_100) ?? DEFAULT_PRICES[size] : DEFAULT_PRICES[size];
  };
  const update = (key, patch) => setLines((ls) => ls.map((l) => (l.key === key ? { ...l, ...patch } : l)));

  const chosen = lines.filter((l) => l.fragranceId);
  const total = chosen.reduce((s, l) => s + priceFor(l.fragranceId, l.size), 0);
  const validPhone = isValidPhone(phone);
  const ready = validPhone && chosen.length > 0 && !busy;
  const missing = !validPhone ? 'Enter a 10-digit phone number' : !chosen.length ? 'Choose a fragrance' : '';

  async function create() {
    if (!ready) return;
    setBusy(true); setErr('');
    const { data: auth } = await supabase.auth.getUser();
    // Bottles reserved together share a group; a single bottle needs none.
    const groupId = chosen.length > 1 ? crypto.randomUUID() : null;
    const { error } = await supabase.from('reservations').insert(chosen.map((l) => ({
      customer_id: customer?.id ?? null,
      phone,
      fragrance_id: l.fragranceId,
      size_ml: l.size,
      status: 'requested',
      source: 'manual',
      note: note || null,
      group_id: groupId,
      updated_by: auth?.user?.id ?? null,
    })));
    setBusy(false);
    if (error) {
      setErr(/fetch|network/i.test(error.message || '') ? 'No internet connection. Nothing was saved — try again.' : error.message);
    } else onCreated();
  }

  return (
    <Sheet
      title="New reservation" onClose={onClose}
      footer={
        <div className="flex items-center gap-3">
          <p className="min-w-0 flex-1 text-small text-fg-muted tabular-nums">
            {missing || `${chosen.length} bottle${chosen.length === 1 ? '' : 's'} · ${rupees(total)}`}
          </p>
          <Button tone="primary" disabled={!ready} onClick={create}>{busy ? 'Saving…' : 'Create reservation'}</Button>
        </div>
      }
    >
      <div className="space-y-5">
        {err && <Banner tone="critical" title="Not saved">{err}</Banner>}

        <Field label="Phone number">
          {(p) => (
            <TextInput {...p} prefix="+91" type="tel" inputMode="numeric" autoComplete="off" autoFocus
              value={phone} onChange={(e) => setPhone(cleanPhone(e.target.value))} placeholder="98765 43210" />
          )}
        </Field>

        {validPhone && (
          <div className="-mt-2 rounded-control bg-subtle px-3 py-2.5">
            <p className="text-body-sm font-semibold">{customer?.name || 'New customer'}</p>
            <p className="text-small text-fg-muted">{visits ? `Bought ${visits} time${visits === 1 ? '' : 's'}` : 'No purchases yet'}</p>
          </div>
        )}

        <section className="space-y-3">
          <p className="text-body-sm font-medium">Perfumes</p>
          {lines.map((l, i) => (
            <div key={l.key} className="space-y-2 rounded-control border border-border p-3">
              <div className="flex items-center gap-2">
                <Select
                  aria-label={`Fragrance ${i + 1}`} value={l.fragranceId} className="min-w-0 flex-1"
                  onChange={(e) => update(l.key, { fragranceId: e.target.value })}
                >
                  <option value="">Choose a fragrance</option>
                  {fragrances.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
                </Select>
                {lines.length > 1 && (
                  <IconButton icon={IconClose} label={`Remove perfume ${i + 1}`} onClick={() => setLines((ls) => ls.filter((x) => x.key !== l.key))} />
                )}
              </div>
              <div className="flex items-center justify-between gap-3">
                <Segmented tone="neutral"
                  label={`Size of perfume ${i + 1}`} value={l.size} onChange={(s) => update(l.key, { size: s })}
                  options={SIZES.map((s) => [s, `${s} ml`])}
                />
                <span className="text-body-sm font-semibold tabular-nums">{rupees(priceFor(l.fragranceId, l.size))}</span>
              </div>
            </div>
          ))}
          <Button tone="secondary" block icon={IconPlus} onClick={() => setLines((ls) => [...ls, newLine()])}>
            Add another perfume
          </Button>
        </section>

        <Field label="Note" optional>
          {(p) => <TextInput {...p} value={note} onChange={(e) => setNote(e.target.value)} placeholder="e.g. Coming in on Friday" />}
        </Field>
      </div>
    </Sheet>
  );
}
