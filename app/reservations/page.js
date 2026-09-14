// FILE: oudane/app/reservations/page.js
//
// A reservation is not a sale. No stock moves and nothing is deducted until the
// bottle is actually billed at the counter — reservations.sale_id links the two
// so conversion is measurable.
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

import { useCallback, useEffect, useMemo, useState } from 'react';
import { supabase, cleanPhone, isValidPhone, DEFAULT_PRICES, SIZES } from '../../lib/supabase';
import {
  Badge, Banner, Button, Card, Choice, EmptyState, Field, List, ListRow, PageHeader,
  Segmented, Select, Sheet, TextArea, TextInput,
} from '../../components/ui';
import { IconPlus } from '../../components/icons';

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
const isOpen = (r) => r.status === 'requested' || r.status === 'confirmed';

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
  const [openId, setOpenId] = useState(null);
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

  const openCount = rows.filter(isOpen).length;

  // Open: requests waiting on the shop first, then confirmed, newest first within.
  const shown = useMemo(() => {
    if (view === 'open') {
      return rows.filter(isOpen).sort((a, b) =>
        (a.status === 'requested' ? 0 : 1) - (b.status === 'requested' ? 0 : 1));
    }
    if (view === 'closed') return rows.filter((r) => !isOpen(r));
    return rows;
  }, [rows, view]);

  const open = openId ? rows.find((r) => r.id === openId) || null : null;

  function priceOf(row) {
    const f = frs.find((x) => x.id === meta[row.id]?.fragrance_id);
    const p = f ? (row.size_ml === 50 ? f.price_50 : f.price_100) : null;
    return p ?? DEFAULT_PRICES[row.size_ml] ?? 0;
  }

  const totals = useMemo(() => {
    const collected = rows.filter((r) => r.status === 'collected').length;
    const closed = rows.filter((r) => !isOpen(r)).length;
    return { collected, closed, rate: closed ? Math.round((collected / closed) * 100) : null };
  }, [rows]);

  const close = () => { setOpenId(null); setMode(null); };
  const changed = () => { close(); load(); };
  const addNew = () => { setOpenId(null); setMode('add'); };

  const fid = open ? meta[open.id]?.fragrance_id : null;
  const need = open ? (open.size_ml * (frs.find((f) => f.id === fid)?.oil_pct || 0)) / 100 : 0;

  return (
    <div className="desk:h-screen desk:overflow-y-auto desk:p-6">
      <div className="space-y-5 desk:mx-auto desk:max-w-5xl">
        <PageHeader
          title="Reservations"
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
              {shown.map((r) => (
                <ListRow
                  key={r.id} onClick={() => { setMode(null); setOpenId(r.id); }}
                  title={r.customer_name || phoneText(r.phone)}
                  subtitle={`${r.fragrance_name} · ${r.size_ml} ml · ${ago(r.created_at)}`}
                  trailing={
                    <span className="flex flex-col items-end gap-1">
                      <span className={`text-body-sm font-semibold tabular-nums ${isOpen(r) ? '' : 'text-fg-muted'}`}>{rupees(priceOf(r))}</span>
                      {r.can_make === false && isOpen(r) ? <Badge tone="warning">Low oil</Badge> : <StatusBadge status={r.status} />}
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
                    <th className="w-[26%] px-4 py-2.5 font-medium">Customer</th>
                    <th className="w-[30%] px-4 py-2.5 font-medium">Wants</th>
                    <th className="px-4 py-2.5 font-medium">Status</th>
                    <th className="px-4 py-2.5 font-medium">Asked</th>
                    <th className="px-4 py-2.5 text-right font-medium">Value</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {shown.map((r) => (
                    <tr
                      key={r.id} tabIndex={0}
                      onClick={() => { setMode(null); setOpenId(r.id); }}
                      onKeyDown={(e) => { if (e.key === 'Enter') { setMode(null); setOpenId(r.id); } }}
                      className="cursor-pointer outline-none transition-colors hover:bg-subtle focus-visible:bg-subtle"
                    >
                      <td className="px-4 py-3">
                        <div className="font-medium">{r.customer_name || phoneText(r.phone)}</div>
                        <div className="text-small text-fg-muted tabular-nums">{r.customer_name ? phoneText(r.phone) : 'No name'}</div>
                      </td>
                      <td className="px-4 py-3">
                        <div>{r.fragrance_name} <span className="text-fg-muted">· {r.size_ml} ml</span></div>
                      </td>
                      <td className="px-4 py-3">
                        <span className="flex flex-wrap gap-1.5">
                          <StatusBadge status={r.status} />
                          {r.can_make === false && isOpen(r) && <Badge tone="warning">Low oil</Badge>}
                        </span>
                      </td>
                      <td className="px-4 py-3 text-fg-muted tabular-nums">{ago(r.created_at)}</td>
                      <td className={`px-4 py-3 text-right font-semibold tabular-nums ${isOpen(r) ? '' : 'text-fg-muted'}`}>
                        {rupees(priceOf(r))}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </Card>
          </>
        )}

        <p className="text-small text-fg-muted">
          Reserving doesn’t hold stock — nothing is deducted until the bottle is billed.
          {totals.rate !== null && (
            <span className="tabular-nums"> {totals.collected} of {totals.closed} closed reservations became sales ({totals.rate}%).</span>
          )}
        </p>
      </div>

      {mode === 'add' && <AddReservation fragrances={frs} onClose={close} onCreated={changed} />}
      {open && mode !== 'add' && (
        <DetailSheet
          row={open} price={priceOf(open)} fragranceId={fid}
          visits={visits[open.phone] || 0} canMessage={windowOpen(convs[open.phone])}
          oilLeft={fid != null ? oil[fid] : null} oilNeeded={need}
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
      <dd className="text-body-sm font-medium tabular-nums">{value}</dd>
    </div>
  );
}

/* ------------------------------------------------------------ details ---- */

function DetailSheet({
  row, price, fragranceId, visits, canMessage, oilLeft, oilNeeded,
  onClose, onChanged, onCancelClick, cancelling, onBackFromCancel,
}) {
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [reason, setReason] = useState('');
  const [draft, setDraft] = useState('');

  const openStatus = isOpen(row);
  const rule = CANCEL_REASONS.find(([k]) => k === reason)?.[3];
  const who = row.customer_name || phoneText(row.phone);

  const defaultMessage = useMemo(() => {
    const name = firstName(row.customer_name);
    if (reason === 'out_of_stock') {
      return `Hi ${name}, sorry — we have run out of ${row.fragrance_name} and cannot prepare your `
           + `${row.size_ml}ml at the moment. We will message you as soon as it is back in. `
           + 'Would you like to try something similar meanwhile?';
    }
    if (reason === 'customer_cancelled') {
      return `Hi ${name}, we have cancelled your ${row.fragrance_name} ${row.size_ml}ml as requested. `
           + 'Message us any time if you change your mind.';
    }
    return '';
  }, [reason, row]);

  useEffect(() => { setDraft(defaultMessage); }, [defaultMessage]);

  async function setStatus(status, extra = {}) {
    const { data: auth } = await supabase.auth.getUser();
    const { error } = await supabase.from('reservations')
      .update({ status, updated_at: new Date().toISOString(), updated_by: auth?.user?.id ?? null, ...extra })
      .eq('id', row.id);
    if (error) throw error;
  }

  const plain = (e) => (/fetch|network/i.test(e.message || '') ? 'No internet connection. Nothing changed — try again.' : e.message);

  async function confirm() {
    setBusy(true); setErr('');
    try {
      await setStatus('confirmed');
      // Best effort: the reservation is confirmed either way. A failed message
      // must not leave the row stuck in requested.
      if (canMessage) {
        try {
          await sendMessage({
            to: row.phone,
            text: `Hi ${firstName(row.customer_name)}, your ${row.fragrance_name} ${row.size_ml}ml is `
                + `reserved and will be ready at the shop. ${rupees(price)}, nothing to pay now.`,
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
            to: row.phone,
            template: 'reservation_followup',
            variables: [firstName(row.customer_name), row.fragrance_name, `${row.size_ml}ml`],
          });
        } else {
          await sendMessage({ to: row.phone, text: draft });
        }
      }
      await setStatus('cancelled', {
        note: [row.note, `cancelled: ${reason.replace(/_/g, ' ')}`].filter(Boolean).join(' · '),
      });
      onChanged();
    } catch (e) { setErr(plain(e)); } finally { setBusy(false); }
  }

  function billItNow() {
    // Hands the bill screen everything it needs to pre-fill. Completing that
    // sale is what marks this collected — there is no other route to it.
    const q = new URLSearchParams({
      reservation: row.id, phone: row.phone,
      fragrance: fragranceId || '', size: String(row.size_ml),
    });
    window.location.href = `/?${q.toString()}`;
  }

  const summary = `${row.fragrance_name} · ${row.size_ml} ml · ${rupees(price)}`;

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
                Hi {firstName(row.customer_name)}, we set aside your {row.fragrance_name} in {row.size_ml}ml
                but have not seen you at the shop yet. It is still available if you would like it. Reply to
                this message and we will keep it ready for you.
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
      footer={openStatus && (
        <div className="space-y-2">
          <div className="flex flex-col gap-2 desk:flex-row-reverse">
            {row.status === 'requested' && (
              <Button tone="primary" block className="desk:w-auto" disabled={busy} onClick={confirm}>
                {busy ? 'Confirming…' : canMessage ? 'Confirm and message' : 'Confirm'}
              </Button>
            )}
            <Button tone={row.status === 'confirmed' ? 'primary' : 'secondary'} block className="desk:w-auto" onClick={billItNow}>
              Bill it now
            </Button>
            <Button tone="destructive-soft" block className="desk:mr-auto desk:w-auto" onClick={onCancelClick}>
              Cancel reservation
            </Button>
          </div>
          {row.status === 'requested' && !canMessage && (
            <p className="text-small text-fg-muted">Their reply window is closed, so confirming won’t message them.</p>
          )}
        </div>
      )}
    >
      <div className="space-y-4">
        <div className="flex flex-wrap items-center gap-2">
          <StatusBadge status={row.status} />
          <span className="text-small text-fg-muted tabular-nums">
            {row.customer_name ? `${phoneText(row.phone)} · ` : ''}Asked {ago(row.created_at)} · {row.source === 'whatsapp' ? 'WhatsApp' : 'In the shop'}
          </span>
        </div>

        {err && <Banner tone="critical" title="Something went wrong">{err}</Banner>}

        {row.can_make === false && openStatus && (
          <Banner tone="warning" title="Not enough oil to make this">
            A {row.size_ml} ml needs about {Math.round(oilNeeded)} ml of {row.fragrance_name}
            {oilLeft != null ? `; about ${Math.max(0, Math.round(oilLeft))} ml is left` : ''}. Restock before confirming, or cancel as out of stock.
          </Banner>
        )}

        <dl className="divide-y divide-border border-y border-border">
          <Detail label="Fragrance" value={row.fragrance_name} />
          <Detail label="Size" value={`${row.size_ml} ml`} />
          <Detail label="Price" value={rupees(price)} />
          <Detail label="Bought before" value={visits ? `${visits} time${visits === 1 ? '' : 's'}` : 'First time'} />
          {row.note && <Detail label="Note" value={row.note} />}
        </dl>

        {row.status === 'collected' && <Banner tone="success" title="Collected — this became a sale" />}
        {row.status === 'cancelled' && <Banner tone="info" title="Cancelled" />}
      </div>
    </Sheet>
  );
}

/* ------------------------------------------------------------ add ------- */

function AddReservation({ fragrances, onClose, onCreated }) {
  const [phone, setPhone] = useState('');
  const [customer, setCustomer] = useState(null);
  const [visits, setVisits] = useState(0);
  const [fragranceId, setFragranceId] = useState('');
  const [size, setSize] = useState(50);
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

  const f = fragrances.find((x) => x.id === fragranceId);
  const priceFor = (s) => (f ? (s === 50 ? f.price_50 : f.price_100) : DEFAULT_PRICES[s]);
  const validPhone = isValidPhone(phone);
  const ready = validPhone && fragranceId && !busy;
  const missing = !validPhone ? 'Enter a 10-digit phone number' : !fragranceId ? 'Choose a fragrance' : '';

  async function create() {
    if (!ready) return;
    setBusy(true); setErr('');
    const { data: auth } = await supabase.auth.getUser();
    const { error } = await supabase.from('reservations').insert({
      customer_id: customer?.id ?? null,
      phone,
      fragrance_id: fragranceId,
      size_ml: size,
      status: 'requested',
      source: 'manual',
      note: note || null,
      updated_by: auth?.user?.id ?? null,
    });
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
            {missing || `${f?.name} · ${size} ml · ${rupees(priceFor(size))}`}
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

        <Field label="Fragrance">
          {(p) => (
            <Select {...p} value={fragranceId} onChange={(e) => setFragranceId(e.target.value)}>
              <option value="">Choose a fragrance</option>
              {fragrances.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
            </Select>
          )}
        </Field>

        <Field label="Size">
          {() => (
            <div className="grid grid-cols-2 gap-2">
              {SIZES.map((s) => (
                <Choice key={s} selected={size === s} onClick={() => setSize(s)} description={rupees(priceFor(s))}>{s} ml</Choice>
              ))}
            </div>
          )}
        </Field>

        <Field label="Note" optional>
          {(p) => <TextInput {...p} value={note} onChange={(e) => setNote(e.target.value)} placeholder="e.g. Coming in on Friday" />}
        </Field>
      </div>
    </Sheet>
  );
}
