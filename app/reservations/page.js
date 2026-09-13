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
// Two layouts, same as the other screens: list plus bottom sheet on a phone,
// table plus side panel at 1120px and up.

'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { supabase, cleanPhone, isValidPhone, DEFAULT_PRICES, SIZES } from '../../lib/supabase';

const VIEWS = [
  ['open', 'Open'],
  ['requested', 'Requested'],
  ['confirmed', 'Confirmed'],
  ['all', 'All'],
];

// The reason decides the message, and whether one can be sent at all.
//   template — must go as an approved template, because by the time this is
//              used the 24-hour window has closed.
//   silent   — no message, ever.
const CANCEL_REASONS = [
  ['out_of_stock', 'Out of stock', 'We cannot make it right now', 'text'],
  ['didnt_collect', 'Did not collect', 'Confirmed but never turned up', 'template'],
  ['customer_cancelled', 'Customer cancelled', 'They asked us to', 'text'],
  ['mistake', 'Entered by mistake', 'No message will be sent', 'silent'],
];

const rupees = (n) => `₹${Number(n || 0).toLocaleString('en-IN')}`;
const firstName = (n) => String(n || '').trim().split(/\s+/)[0] || 'there';

function ago(iso) {
  const mins = Math.floor((Date.now() - new Date(iso)) / 60000);
  if (mins < 1) return 'just now';
  if (mins < 60) return `${mins} min ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs} hour${hrs === 1 ? '' : 's'} ago`;
  const days = Math.floor(hrs / 24);
  if (days === 1) return 'yesterday';
  return `${days} days ago`;
}

const STATUS_STYLE = {
  requested: 'border-accent-line bg-accent-tint text-accent-deep',
  confirmed: 'border-ok/30 bg-ok/10 text-ok',
  collected: 'border-line bg-surface-2 text-muted',
  cancelled: 'border-warn/30 bg-warn/10 text-warn',
};
const STATUS_LABEL = {
  requested: 'Requested', confirmed: 'Confirmed',
  collected: 'Collected', cancelled: 'Cancelled',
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
  const [convs, setConvs] = useState({});      // phone -> last_inbound_at
  const [visits, setVisits] = useState({});    // phone -> distinct bills
  const [view, setView] = useState('open');
  const [openId, setOpenId] = useState(null);
  const [mode, setMode] = useState(null);      // null | 'add' | 'cancel'
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    setLoading(true);
    const [resv, base, fragRes, convRes, salesRes] = await Promise.all([
      supabase.from('v_reservations').select('*').order('created_at', { ascending: false }),
      supabase.from('reservations').select('id,fragrance_id,customer_id'),
      supabase.from('fragrances').select('id,name,price_50,price_100').eq('active', true).order('name'),
      supabase.from('wa_conversations').select('phone,last_inbound_at'),
      supabase.from('v_sales_enriched').select('customer_phone,bill_id,was_reversed,is_reversal'),
    ]);

    if (resv.error) setError(resv.error.message);
    setRows(resv.data || []);

    const m = {};
    (base.data || []).forEach((r) => { m[r.id] = r; });
    setMeta(m);
    setFrs(fragRes.data || []);

    const c = {};
    (convRes.data || []).forEach((x) => { c[x.phone] = x.last_inbound_at; });
    setConvs(c);

    // Distinct bills per phone — "bought before, 3 times" in the panel.
    const seen = {};
    (salesRes.data || []).forEach((s) => {
      if (s.is_reversal || s.was_reversed || !s.customer_phone) return;
      (seen[s.customer_phone] ||= new Set()).add(s.bill_id);
    });
    setVisits(Object.fromEntries(Object.entries(seen).map(([k, v]) => [k, v.size])));

    setLoading(false);
  }, []);

  useEffect(() => { load(); }, [load]);

  const counts = useMemo(() => ({
    open: rows.filter((r) => r.status === 'requested' || r.status === 'confirmed').length,
    requested: rows.filter((r) => r.status === 'requested').length,
    confirmed: rows.filter((r) => r.status === 'confirmed').length,
    all: rows.length,
  }), [rows]);

  const shown = useMemo(() => {
    if (view === 'open') return rows.filter((r) => r.status === 'requested' || r.status === 'confirmed');
    if (view === 'all') return rows;
    return rows.filter((r) => r.status === view);
  }, [rows, view]);

  const open = openId ? rows.find((r) => r.id === openId) || null : null;

  function priceOf(row) {
    const fid = meta[row.id]?.fragrance_id;
    const f = frs.find((x) => x.id === fid);
    const p = f ? (row.size_ml === 50 ? f.price_50 : f.price_100) : null;
    return p ?? DEFAULT_PRICES[row.size_ml] ?? 0;
  }

  const totals = useMemo(() => {
    const collected = rows.filter((r) => r.status === 'collected').length;
    const cancelled = rows.filter((r) => r.status === 'cancelled').length;
    const closed = collected + cancelled;
    return { collected, cancelled, rate: closed ? Math.round((collected / closed) * 100) : null };
  }, [rows]);

  function pick(row) { setMode(null); setOpenId(row.id); }

  /* ---- shared bits ---------------------------------------------------- */

  const errorBox = error ? (
    <p className="rounded-lg border border-warn bg-warn/10 px-4 py-3 text-[14px] text-warn">{error}</p>
  ) : null;

  const segmented = VIEWS.map(([k, label]) => (
    <button
      key={k} onClick={() => setView(k)}
      aria-pressed={view === k}
      className={`flex min-h-12 flex-col items-center justify-center rounded-md px-1 py-1.5 text-[13px] leading-tight transition-colors desk:flex-row desk:gap-1 desk:px-5 desk:text-[14px] ${
        view === k
          ? 'border border-line bg-surface font-semibold'
          : 'font-medium text-muted hover:text-text'
      }`}
    >
      {/* Stacked on the phone: four "Label · n" pairs do not fit one line at
          375px, and a label that wraps mid-word reads as broken. */}
      <span>{label}</span>
      <span className="tabular-nums"><span className="hidden desk:inline">· </span>{counts[k]}</span>
    </button>
  ));

  const addButton = (
    <button
      onClick={() => { setOpenId(null); setMode('add'); }}
      className="rounded-lg border border-line bg-surface px-4 py-2.5 text-[14px] font-semibold transition-colors hover:border-accent hover:bg-surface-2"
    >
      Add manually
    </button>
  );

  const footNote = (
    <p className="mt-4 text-[13px] leading-relaxed text-muted">
      Reserving does not hold stock. Nothing is deducted until the bottle is
      actually billed at the counter.
      {totals.rate !== null && (
        <>
          {' '}
          <span className="tabular-nums">
            {rows.length} reservations · {totals.collected} collected ·{' '}
            {totals.cancelled} cancelled ·{' '}
          </span>
          <b className="text-text tabular-nums">{totals.rate}% turn into sales</b>
        </>
      )}
    </p>
  );

  const statusPill = (s) => (
    <span className={`rounded border px-2 py-0.5 text-[12px] font-medium ${STATUS_STYLE[s] || ''}`}>
      {STATUS_LABEL[s] || s}
    </span>
  );

  const panelProps = {
    row: open, price: open ? priceOf(open) : 0,
    fragranceId: open ? meta[open.id]?.fragrance_id : null,
    visits: open ? (visits[open.phone] || 0) : 0,
    canMessage: open ? windowOpen(convs[open.phone]) : false,
    onClose: () => { setOpenId(null); setMode(null); },
    onChanged: () => { setOpenId(null); setMode(null); load(); },
    onCancelClick: () => setMode('cancel'),
    cancelling: mode === 'cancel',
    onBackFromCancel: () => setMode(null),
  };

  const addProps = {
    fragrances: frs,
    onClose: () => setMode(null),
    onCreated: () => { setMode(null); load(); },
  };

  const emptyText = loading ? 'Loading…'
    : view === 'open' ? 'Nothing open.'
    : 'Nothing here.';

  // =========================================================================
  return (
    <>
      {/* ================= phone ======================================== */}
      <div className="space-y-4 desk:hidden">
        <header className="flex items-center justify-between gap-3">
          <h1 className="text-[22px] font-semibold tracking-tight">Reservations</h1>
          <button
            onClick={() => { setOpenId(null); setMode('add'); }}
            className="h-12 shrink-0 rounded-lg border border-line bg-surface px-4 text-[15px] font-medium transition-colors hover:bg-surface-2"
          >
            Add manually
          </button>
        </header>

        {errorBox}

        <div
          className="grid gap-1 rounded-lg bg-surface-2 p-1"
          style={{ gridTemplateColumns: `repeat(${VIEWS.length}, minmax(0, 1fr))` }}
        >
          {segmented}
        </div>

        <div className="rounded-lg border border-line bg-surface">
          {shown.length === 0 && (
            <p className="p-5 text-center text-[14px] text-muted">{emptyText}</p>
          )}
          {shown.map((r, i) => (
            <button
              key={r.id} onClick={() => pick(r)}
              className={`flex w-full items-start justify-between gap-3 p-3.5 text-left ${
                i < shown.length - 1 ? 'border-b border-line' : ''
              } ${r.status === 'collected' || r.status === 'cancelled' ? 'opacity-55' : ''}`}
            >
              <span className="min-w-0">
                <span className="block text-[15px] font-medium">
                  {r.customer_name || r.phone}
                </span>
                <span className="mt-0.5 block truncate text-[13px] text-muted">
                  {r.fragrance_name} · {r.size_ml}ml
                </span>
                {r.can_make === false && r.status !== 'collected' && r.status !== 'cancelled' && (
                  <span className="mt-0.5 block text-[12px] text-warn">
                    Might not be able to make this
                  </span>
                )}
                <span className="mt-1 block text-[12px] tabular-nums text-muted">
                  {ago(r.created_at)}
                </span>
              </span>
              <span className="flex shrink-0 flex-col items-end gap-1">
                {statusPill(r.status)}
                <span className="text-[15px] font-semibold tabular-nums">{rupees(priceOf(r))}</span>
              </span>
            </button>
          ))}
        </div>

        {footNote}

        {mode === 'add' && <AddReservation {...addProps} variant="sheet" />}
        {open && mode !== 'add' && <DetailPanel {...panelProps} variant="sheet" />}
      </div>

      {/* ================= desktop ====================================== */}
      <div className="hidden h-screen desk:flex">
        <div className="min-w-0 flex-1 overflow-y-auto p-6">
          <div className="mb-4 flex items-center justify-between">
            <h1 className="text-[23px] font-semibold tracking-[-0.02em]">Reservations</h1>
            {addButton}
          </div>

          {errorBox && <div className="mb-4">{errorBox}</div>}

          <div className="mb-3.5 inline-grid grid-flow-col gap-1 rounded-lg bg-surface-2 p-1">
            {segmented}
          </div>

          <div className="overflow-hidden rounded-lg border border-line bg-surface">
            {shown.length === 0 ? (
              <p className="p-6 text-center text-[14px] text-muted">{emptyText}</p>
            ) : (
              <table className="w-full border-collapse">
                <thead>
                  <tr>
                    {[['Customer', 'w-[24%]'], ['Wants', 'w-[28%]'], ['Status', ''], ['Asked', '']].map(([h, w]) => (
                      <th key={h} className={`${w} border-b border-line bg-paper px-3.5 py-2.5 text-left text-[11px] font-medium uppercase tracking-[0.14em] text-muted`}>
                        {h}
                      </th>
                    ))}
                    <th className="border-b border-line bg-paper px-3.5 py-2.5 text-right text-[11px] font-medium uppercase tracking-[0.14em] text-muted">
                      Value
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {shown.map((r) => {
                    const dim = r.status === 'collected' || r.status === 'cancelled';
                    return (
                      <tr
                        key={r.id} onClick={() => pick(r)}
                        className={`cursor-pointer border-b border-line last:border-b-0 ${
                          openId === r.id ? 'bg-accent-tint' : 'hover:bg-surface-2'
                        } ${dim ? 'opacity-55' : ''}`}
                      >
                        <td className="px-3.5 py-3">
                          <div className="text-[15px] font-medium">{r.customer_name || r.phone}</div>
                          <div className="text-[12px] tabular-nums text-muted">
                            {r.customer_name ? r.phone : 'no name'}
                          </div>
                        </td>
                        <td className="px-3.5 py-3">
                          <div className="text-[15px]">
                            {r.fragrance_name} <span className="text-muted">· {r.size_ml}ml</span>
                          </div>
                          {r.can_make === false && !dim && (
                            <div className="mt-0.5 text-[12px] text-warn">
                              Might not be able to make this
                            </div>
                          )}
                        </td>
                        <td className="px-3.5 py-3">{statusPill(r.status)}</td>
                        <td className="px-3.5 py-3 text-[14px] tabular-nums text-muted">
                          {ago(r.created_at)}
                        </td>
                        <td className={`px-3.5 py-3 text-right text-[15px] font-semibold tabular-nums ${
                          dim ? 'text-muted' : ''
                        }`}>
                          {rupees(priceOf(r))}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            )}
          </div>

          {footNote}
        </div>

        {mode === 'add' && <AddReservation {...addProps} variant="panel" />}
        {open && mode !== 'add' && <DetailPanel {...panelProps} variant="panel" />}
        {!open && mode !== 'add' && (
          <div className="w-[372px] shrink-0 border-l border-line bg-surface px-5 py-6">
            <div className="rounded-lg border border-line bg-paper px-4 py-5">
              <p className="mb-1.5 text-[15px] font-semibold">
                {counts.requested > 0
                  ? `${counts.requested} waiting on you`
                  : counts.open > 0 ? `${counts.open} open` : 'Nothing selected'}
              </p>
              <p className="text-[14px] leading-relaxed text-muted">
                {counts.requested > 0
                  ? 'Pick one to confirm it, bill it, or cancel it.'
                  : 'Pick a reservation to see its details.'}
              </p>
            </div>
          </div>
        )}
      </div>
    </>
  );
}

/* ------------------------------------------------------------- shell ---- */

function Shell({ variant, children, onClose }) {
  if (variant === 'panel') {
    return (
      <div className="w-[372px] shrink-0 overflow-y-auto border-l border-line bg-surface px-5 py-6">
        {children}
      </div>
    );
  }
  return (
    <div className="fixed inset-0 z-30 flex items-end bg-text/40" onClick={onClose}>
      <div
        className="mx-auto max-h-[85vh] w-full max-w-md overflow-y-auto rounded-t-2xl border-t border-line bg-surface px-4 pb-6 pt-3 md:max-w-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="mx-auto mb-4 h-1 w-9 rounded-full bg-line" />
        {children}
      </div>
    </div>
  );
}

function Stat({ label, value, last }) {
  return (
    <div className={`flex items-baseline justify-between py-2.5 ${last ? '' : 'border-b border-line'}`}>
      <span className="text-[14px] text-muted">{label}</span>
      <span className="text-[14px] font-medium tabular-nums">{value}</span>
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

/* -------------------------------------------------------- detail panel -- */

function DetailPanel({
  row, price, fragranceId, visits, canMessage, variant,
  onClose, onChanged, onCancelClick, cancelling, onBackFromCancel,
}) {
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [reason, setReason] = useState('');
  const [draft, setDraft] = useState('');
  const [editing, setEditing] = useState(false);

  const openStatus = row.status === 'requested' || row.status === 'confirmed';
  const rule = CANCEL_REASONS.find(([k]) => k === reason)?.[3];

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

  useEffect(() => { setDraft(defaultMessage); setEditing(false); }, [defaultMessage]);

  async function setStatus(status, extra = {}) {
    const { data: auth } = await supabase.auth.getUser();
    const { error } = await supabase.from('reservations')
      .update({ status, updated_at: new Date().toISOString(), updated_by: auth?.user?.id ?? null, ...extra })
      .eq('id', row.id);
    if (error) throw error;
  }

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
        } catch (e) { setErr(`Confirmed, but the message failed: ${e.message}`); }
      }
      onChanged();
    } catch (e) { setErr(e.message); } finally { setBusy(false); }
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
    } catch (e) { setErr(e.message); } finally { setBusy(false); }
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

  /* ---- cancel sub-view ---- */
  if (cancelling) {
    return (
      <Shell variant={variant} onClose={onBackFromCancel}>
        <div className="mb-1 flex items-baseline justify-between gap-3">
          <span className="text-[19px] font-semibold">Cancel reservation</span>
          <button onClick={onBackFromCancel} className="text-[18px] leading-none text-muted hover:text-text">×</button>
        </div>
        <p className="mb-5 text-[13px] tabular-nums text-muted">
          {row.customer_name || row.phone} · {row.fragrance_name} {row.size_ml}ml · {rupees(price)}
        </p>

        {err && <p className="mb-3 text-[13px] text-warn">{err}</p>}

        <p className="mb-2 text-[11px] uppercase tracking-[0.14em] text-muted">Why?</p>
        <div className="mb-5 space-y-2">
          {CANCEL_REASONS.map(([k, label, hint]) => (
            <button
              key={k} onClick={() => setReason(k)}
              className={`w-full rounded-lg border px-3.5 py-3 text-left transition-colors ${
                reason === k ? 'border-accent bg-accent-tint' : 'border-line bg-paper hover:bg-surface-2'
              }`}
            >
              <span className="block text-[15px] font-medium">{label}</span>
              <span className="mt-0.5 block text-[12px] text-muted">{hint}</span>
            </button>
          ))}
        </div>

        {reason && rule === 'text' && (
          <>
            <div className="mb-2 flex items-baseline justify-between">
              <span className="text-[11px] uppercase tracking-[0.14em] text-muted">Message they will get</span>
              {canMessage && (
                <button onClick={() => setEditing(!editing)} className="text-[13px] font-semibold text-accent-deep">
                  {editing ? 'Done' : 'Edit'}
                </button>
              )}
            </div>
            {editing ? (
              <textarea
                value={draft} onChange={(e) => setDraft(e.target.value)} rows={5}
                className="mb-2 w-full rounded-lg border border-line bg-paper px-3.5 py-3 text-[14px] leading-relaxed outline-none focus:border-accent"
              />
            ) : (
              <p className="mb-2 rounded-lg border border-line bg-paper px-3.5 py-3 text-[14px] leading-relaxed">
                {draft}
              </p>
            )}
            <p className={`mb-5 text-[12px] ${canMessage ? 'text-ok' : 'text-warn'}`}>
              {canMessage
                ? '● Reply window open · message sends now'
                : '● Reply window closed · free text cannot be delivered. Cancel without messaging, '
                  + 'or wait for them to message you first.'}
            </p>
          </>
        )}

        {reason && rule === 'template' && (
          <>
            <p className="mb-2 text-[11px] uppercase tracking-[0.14em] text-muted">Message they will get</p>
            <p className="mb-2 rounded-lg border border-line bg-paper px-3.5 py-3 text-[14px] leading-relaxed">
              Hi {firstName(row.customer_name)}, we set aside your {row.fragrance_name} in{' '}
              {row.size_ml}ml but have not seen you at the shop yet. It is still available if you
              would like it. Reply to this message and we will keep it ready for you.
            </p>
            <p className="mb-5 text-[12px] text-muted">
              Sent as the approved <b className="text-text">reservation_followup</b> template, because
              the reply window has closed. The wording is fixed by Meta and cannot be edited here.
            </p>
          </>
        )}

        {reason && rule === 'silent' && (
          <p className="mb-5 rounded-lg border border-line bg-paper px-3.5 py-3 text-[13px] text-muted">
            Nothing will be sent. The reservation is closed quietly.
          </p>
        )}

        {reason && rule !== 'silent' && (
          <button
            onClick={() => doCancel(true)} disabled={busy || (rule === 'text' && !canMessage)}
            className="mb-2 w-full rounded-lg border border-warn/45 bg-warn/[0.06] py-3.5 text-[15px] font-semibold text-warn transition-colors hover:bg-warn/10 disabled:opacity-40"
          >
            {busy ? 'Working…' : 'Cancel and send message'}
          </button>
        )}
        <button
          onClick={() => doCancel(false)} disabled={busy || !reason}
          className="mb-2 w-full rounded-lg border border-line bg-surface py-3.5 text-[15px] font-medium transition-colors hover:bg-surface-2 disabled:opacity-40"
        >
          Cancel without messaging
        </button>
        <button onClick={onBackFromCancel} className="w-full py-2 text-[14px] text-muted">
          Never mind
        </button>
      </Shell>
    );
  }

  /* ---- detail ---- */
  return (
    <Shell variant={variant} onClose={onClose}>
      <div className="mb-1 flex items-baseline justify-between gap-3">
        <span className="text-[19px] font-semibold">{row.customer_name || row.phone}</span>
        <button onClick={onClose} className="text-[18px] leading-none text-muted hover:text-text">×</button>
      </div>
      <p className="mb-5 text-[13px] tabular-nums text-muted">
        {row.phone} · asked {ago(row.created_at)} · via {row.source === 'whatsapp' ? 'WhatsApp' : 'the shop'}
      </p>

      {err && <p className="mb-3 text-[13px] text-warn">{err}</p>}

      {row.can_make === false && (
        <div className="mb-5 rounded-lg border border-warn/35 bg-warn/[0.07] px-3.5 py-3">
          <p className="mb-1 text-[14px] font-semibold text-warn">Might not be able to make this</p>
          <p className="text-[13px] leading-relaxed text-muted">
            There is not enough {row.fragrance_name} oil for a {row.size_ml}ml at its current
            concentration. Restock before confirming, or cancel as out of stock.
          </p>
        </div>
      )}

      <p className="mb-2 text-[11px] uppercase tracking-[0.14em] text-muted">Wants</p>
      <div className="mb-6 border-t border-line">
        <Stat label="Fragrance" value={row.fragrance_name} />
        <Stat label="Size" value={`${row.size_ml} ml`} />
        <Stat label="Price" value={rupees(price)} />
        <Stat label="Bought before" value={visits ? `${visits} time${visits === 1 ? '' : 's'}` : 'first time'} last />
      </div>

      {row.status === 'collected' && (
        <p className="mb-5 rounded-lg border border-line bg-paper px-3.5 py-3 text-[13px] text-muted">
          Collected — this became a sale.
        </p>
      )}
      {row.status === 'cancelled' && (
        <p className="mb-5 rounded-lg border border-line bg-paper px-3.5 py-3 text-[13px] text-muted">
          Cancelled.{row.note ? ` ${row.note}` : ''}
        </p>
      )}

      {openStatus && (
        <>
          <p className="mb-2 text-[11px] uppercase tracking-[0.14em] text-muted">Actions</p>

          {row.status === 'requested' && (
            <button
              onClick={confirm} disabled={busy}
              className="mb-2 w-full rounded-lg bg-accent py-3.5 text-[15px] font-semibold text-text transition-colors disabled:opacity-50"
            >
              {busy ? 'Working…' : canMessage ? 'Confirm and message them' : 'Confirm'}
              {!canMessage && (
                <span className="mt-0.5 block text-[12px] font-normal text-text/70">
                  Reply window closed — no message will be sent
                </span>
              )}
            </button>
          )}

          <button
            onClick={billItNow}
            className="mb-2 w-full rounded-lg border border-line bg-surface py-3.5 text-center transition-colors hover:bg-surface-2"
          >
            <span className="block text-[15px] font-semibold">Bill it now</span>
            <span className="mt-0.5 block text-[12px] font-normal text-muted">
              Opens the bill screen with this already added
            </span>
          </button>

          <button
            onClick={onCancelClick}
            className="w-full rounded-lg border border-warn/40 bg-warn/[0.06] py-3.5 text-[15px] font-semibold text-warn transition-colors hover:bg-warn/10"
          >
            Cancel reservation
          </button>
        </>
      )}
    </Shell>
  );
}

/* ------------------------------------------------------- add manually --- */

function AddReservation({ fragrances, onClose, onCreated, variant }) {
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
  const price = f ? (size === 50 ? f.price_50 : f.price_100) : DEFAULT_PRICES[size];
  const ready = isValidPhone(phone) && fragranceId && !busy;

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
    if (error) setErr(error.message); else onCreated();
  }

  return (
    <Shell variant={variant} onClose={onClose}>
      <div className="mb-5 flex items-baseline justify-between gap-3">
        <span className="text-[19px] font-semibold">New reservation</span>
        <button onClick={onClose} className="text-[18px] leading-none text-muted hover:text-text">×</button>
      </div>

      {err && <p className="mb-3 text-[13px] text-warn">{err}</p>}

      <p className="mb-2 text-[11px] uppercase tracking-[0.14em] text-muted">Phone number</p>
      <input
        type="tel" inputMode="numeric" autoComplete="off" value={phone}
        onChange={(e) => setPhone(cleanPhone(e.target.value))}
        placeholder="9876543210"
        className="mb-2 w-full rounded-lg border border-line bg-surface px-4 py-3 text-[24px] font-medium tabular-nums tracking-[0.02em] outline-none focus:border-accent"
      />
      {isValidPhone(phone) && (
        <div className="mb-4 rounded-lg border border-accent-line bg-accent-tint px-3.5 py-2.5">
          <p className="text-[15px] font-semibold text-accent-deep">
            {customer?.name || 'New customer'}
          </p>
          <p className="mt-0.5 text-[12px] text-muted">
            {visits ? `Bought ${visits} time${visits === 1 ? '' : 's'}` : 'No purchases yet'}
          </p>
        </div>
      )}

      <p className="mb-2 text-[11px] uppercase tracking-[0.14em] text-muted">Fragrance</p>
      <select
        value={fragranceId} onChange={(e) => setFragranceId(e.target.value)}
        className="mb-4 w-full rounded-lg border border-line bg-surface px-4 py-3 text-base outline-none focus:border-accent"
      >
        <option value="">Choose one…</option>
        {fragrances.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
      </select>

      <p className="mb-2 text-[11px] uppercase tracking-[0.14em] text-muted">Size</p>
      <div className="mb-4 grid grid-cols-2 gap-2">
        {SIZES.map((s) => {
          const p = f ? (s === 50 ? f.price_50 : f.price_100) : DEFAULT_PRICES[s];
          return (
            <button
              key={s} onClick={() => setSize(s)}
              className={`rounded-lg py-3 text-[15px] transition-colors ${
                size === s
                  ? 'border border-accent bg-accent font-semibold text-text'
                  : 'border border-line bg-paper font-medium hover:bg-surface-2'
              }`}
            >
              {s}ml <span className="font-medium tabular-nums">· {rupees(p)}</span>
            </button>
          );
        })}
      </div>

      <p className="mb-2 text-[11px] uppercase tracking-[0.14em] text-muted">
        Note <span className="normal-case tracking-normal">(optional)</span>
      </p>
      <input
        value={note} onChange={(e) => setNote(e.target.value)}
        placeholder="Called about it, coming Friday"
        className="mb-5 w-full rounded-lg border border-line bg-surface px-4 py-3 text-base outline-none focus:border-accent"
      />

      <button
        onClick={create} disabled={!ready}
        className="mb-2 w-full rounded-lg bg-accent py-3.5 text-[16px] font-semibold text-text transition-colors disabled:bg-surface-2 disabled:text-muted"
      >
        {busy ? 'Saving…' : !isValidPhone(phone) ? 'Enter a phone number'
          : !fragranceId ? 'Choose a fragrance' : `Create reservation · ${rupees(price)}`}
      </button>
      <button onClick={onClose} className="w-full py-2 text-[14px] text-muted">Cancel</button>
    </Shell>
  );
}
