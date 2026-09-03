// FILE: oudane/app/inventory/page.js  — REPLACE the stub
//
// One screen, not two tabs. Low stock is the default view because the owner's
// real question is "do I need to order anything", and the count in the label
// answers it without a tap.
//
// Days-of-cover is used to decide what counts as low but is NEVER shown — an
// estimate divided by an estimate compounds error, and a wrong day count
// destroys trust fast. Stock reads "125 ml approx" instead.

'use client';

import { useEffect, useMemo, useState } from 'react';
import { supabase } from '../../lib/supabase';

const PRESETS = [250, 500, 1000];        // placeholder — needs real container sizes
const LOSS_REASONS = ['broken', 'spilled', 'spoiled', 'other'];
const COVER_DAYS = 21;                   // reorder threshold, incl. supplier lead time

export default function InventoryPage() {
  const [rows, setRows] = useState([]);
  const [activity, setActivity] = useState([]);
  const [view, setView] = useState('low');     // 'low' | 'all'
  const [query, setQuery] = useState('');
  const [sheet, setSheet] = useState(null);    // fragrance row being acted on
  const [mode, setMode] = useState(null);      // null | 'add' | 'loss'
  const [error, setError] = useState('');

  async function load() {
    const [{ data: st, error: e1 }, { data: act }] = await Promise.all([
      supabase.from('v_oil_status').select('*'),
      supabase.from('v_stock_activity').select('*').limit(6),
    ]);
    if (e1) setError(e1.message);
    setRows((st || []).sort((a, b) => a.name.localeCompare(b.name)));
    setActivity(act || []);
  }
  useEffect(() => { load(); }, []);

  // Cold start: with almost no sales history there is no burn rate, so fall
  // back to a flat ml threshold rather than showing an empty screen.
  const isLow = (r) =>
    r.missing_restock ||
    (r.days_cover === null ? Number(r.oil_ml) < 100 : r.days_cover < COVER_DAYS);

  const lowRows = useMemo(() => rows.filter(isLow), [rows]);

  const shown = useMemo(() => {
    if (view === 'low') return lowRows;
    const q = query.trim().toLowerCase();
    return q ? rows.filter((r) => r.name.toLowerCase().includes(q)) : rows;
  }, [view, rows, lowRows, query]);

  if (mode === 'add') return <AddFragrance onDone={() => { setMode(null); load(); }} />;
  if (mode === 'loss') return <ReportLoss rows={rows} onDone={() => { setMode(null); load(); }} />;

  return (
    <div className="space-y-4">
      <header className="flex items-baseline justify-between">
        <h1 className="text-[22px] font-semibold tracking-tight">Inventory</h1>
        <button onClick={() => setMode('add')} className="text-[14px] font-medium text-accent-deep">
          + Add fragrance
        </button>
      </header>

      {error && (
        <p className="rounded-lg border border-warn bg-warn/10 px-4 py-3 text-[14px] text-warn">{error}</p>
      )}

      <div className="grid grid-cols-2 gap-1 rounded-lg bg-surface-2 p-1">
        {[['low', `Low stock · ${lowRows.length}`], ['all', `All · ${rows.length}`]].map(([k, label]) => (
          <button
            key={k} onClick={() => setView(k)}
            className={`rounded-md py-2.5 text-[14px] ${
              view === k ? 'border border-line bg-surface font-semibold' : 'font-medium text-muted'
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      {view === 'all' && (
        <input
          value={query} onChange={(e) => setQuery(e.target.value)}
          placeholder="Search fragrances"
          className="w-full rounded-lg border border-line bg-surface px-4 py-3.5 text-base outline-none focus:border-accent"
        />
      )}

      <div className="rounded-lg border border-line bg-surface">
        {shown.map((r, i) => (
          <button
            key={r.id} onClick={() => setSheet(r)}
            className={`flex w-full items-center justify-between p-3.5 text-left ${
              i < shown.length - 1 ? 'border-b border-line' : ''
            }`}
          >
            <span className="text-[15px] font-medium">{r.name}</span>
            <span className={`text-[13px] font-medium tabular-nums ${isLow(r) ? 'text-warn' : 'text-muted'}`}>
              {r.missing_restock
                ? 'needs correcting'
                : `${Math.round(r.oil_ml).toLocaleString('en-IN')} ml approx`}
            </span>
          </button>
        ))}
        {shown.length === 0 && (
          <p className="p-5 text-center text-[14px] text-muted">
            {view === 'low' ? 'Nothing running low.' : 'No fragrance matches.'}
          </p>
        )}
      </div>

      <button
        onClick={() => setMode('loss')}
        className="w-full rounded-lg border border-line py-3 text-[14px] font-medium text-muted"
      >
        Report a loss
      </button>

      {activity.length > 0 && (
        <section>
          <p className="mb-2 text-[11px] uppercase tracking-[0.14em] text-muted">Recent stock changes</p>
          {activity.map((a) => (
            <div key={a.id} className="flex justify-between py-1.5 text-[13px]">
              <span>
                {a.fragrance_name}{' '}
                <span className={`font-medium tabular-nums ${a.delta_ml < 0 ? 'text-warn' : 'text-ok'}`}>
                  {a.delta_ml > 0 ? '+' : ''}{Math.round(a.delta_ml)} ml
                </span>
                {a.note && <span className="text-muted"> {a.note}</span>}
              </span>
              <span className="text-muted">
                {a.staff_name} · {new Date(a.created_at).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' })}
              </span>
            </div>
          ))}
        </section>
      )}

      {sheet && <StockSheet row={sheet} onClose={() => setSheet(null)} onSaved={() => { setSheet(null); load(); }} />}
    </div>
  );
}

/* ------------------------------------------------------------------ sheet */
function StockSheet({ row, onClose, onSaved }) {
  const [custom, setCustom] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [editing, setEditing] = useState(false);

  async function addStock(ml) {
    if (!ml || ml <= 0) return;
    setBusy(true); setErr('');
    const { data: auth } = await supabase.auth.getUser();
    const { error } = await supabase.from('oil_movements').insert({
      fragrance_id: row.id, delta_ml: ml, reason: 'restock', created_by: auth?.user?.id ?? null,
    });
    setBusy(false);
    if (error) setErr(error.message); else onSaved();
  }

  async function deactivate() {
    setBusy(true);
    const { error } = await supabase.from('fragrances').update({ active: false }).eq('id', row.id);
    setBusy(false);
    if (error) setErr(error.message); else onSaved();
  }

  return (
    <div className="fixed inset-0 z-30 flex items-end bg-text/40" onClick={onClose}>
      <div
        className="mx-auto w-full max-w-md rounded-t-2xl border-t border-line bg-surface px-4 pb-6 pt-3 md:max-w-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="mx-auto mb-4 h-1 w-9 rounded-full bg-line" />

        <div className="mb-5 flex items-baseline justify-between">
          <span className="text-[19px] font-semibold">{row.name}</span>
          <span className="text-[13px] font-medium tabular-nums text-muted">
            {Math.round(row.oil_ml).toLocaleString('en-IN')} ml approx
          </span>
        </div>

        {err && <p className="mb-3 text-[13px] text-warn">{err}</p>}

        {!editing ? (
          <>
            <p className="mb-2 text-[11px] uppercase tracking-[0.14em] text-muted">Add stock</p>
            <div className="mb-2 grid grid-cols-3 gap-2">
              {PRESETS.map((p) => (
                <button
                  key={p} disabled={busy} onClick={() => addStock(p)}
                  className="rounded-lg bg-accent py-3.5 text-[15px] font-semibold tabular-nums text-text disabled:opacity-50"
                >
                  +{p}
                </button>
              ))}
            </div>
            <div className="mb-6 flex gap-2">
              <input
                type="tel" inputMode="numeric" value={custom}
                onChange={(e) => setCustom(e.target.value.replace(/\D/g, ''))}
                placeholder="Other amount"
                className="flex-1 rounded-lg border border-line bg-paper px-4 py-3 text-base outline-none focus:border-accent"
              />
              {custom && (
                <button
                  onClick={() => addStock(Number(custom))} disabled={busy}
                  className="rounded-lg bg-accent px-5 text-[15px] font-semibold text-text"
                >
                  Add
                </button>
              )}
            </div>

            <p className="mb-2 text-[11px] uppercase tracking-[0.14em] text-muted">Manage</p>
            <button
              onClick={() => setEditing(true)}
              className="mb-2 w-full rounded-lg border border-line py-3 text-[15px] font-medium"
            >
              Edit price and oil %
            </button>
            <button
              onClick={deactivate} disabled={busy}
              className="w-full rounded-lg border border-warn/40 py-3 text-[15px] font-medium text-warn"
            >
              Deactivate fragrance
            </button>
          </>
        ) : (
          <EditFragrance row={row} onCancel={() => setEditing(false)} onSaved={onSaved} />
        )}
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------- edit */
function EditFragrance({ row, onCancel, onSaved }) {
  const [p50, setP50] = useState('');
  const [p100, setP100] = useState('');
  const [pct, setPct] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    supabase.from('fragrances').select('price_50,price_100,oil_pct').eq('id', row.id).single()
      .then(({ data }) => {
        if (!data) return;
        setP50(data.price_50 ?? ''); setP100(data.price_100 ?? ''); setPct(data.oil_pct ?? '');
      });
  }, [row.id]);

  async function save() {
    setBusy(true);
    await supabase.from('fragrances').update({
      price_50: p50 ? Number(p50) : null,
      price_100: p100 ? Number(p100) : null,
      oil_pct: Number(pct),
    }).eq('id', row.id);
    setBusy(false);
    onSaved();
  }

  return (
    <>
      <div className="mb-3 grid grid-cols-3 gap-2">
        <Field label="₹ 50 ml" value={p50} onChange={setP50} />
        <Field label="₹ 100 ml" value={p100} onChange={setP100} />
        <Field label="Oil %" value={pct} onChange={setPct} />
      </div>
      <p className="mb-4 text-[12px] text-muted">
        Changing oil % affects future sales only. Past sales keep the rate that applied at the time.
      </p>
      <button onClick={save} disabled={busy}
        className="mb-2 w-full rounded-lg bg-accent py-3.5 text-[16px] font-semibold text-text">
        Save changes
      </button>
      <button onClick={onCancel} className="w-full py-2 text-[14px] text-muted">Cancel</button>
    </>
  );
}

function Field({ label, value, onChange }) {
  return (
    <div>
      <label className="mb-1.5 block text-[11px] uppercase tracking-[0.14em] text-muted">{label}</label>
      <input
        type="tel" inputMode="numeric" value={value}
        onChange={(e) => onChange(e.target.value.replace(/[^\d.]/g, ''))}
        className="w-full rounded-lg border border-line bg-paper px-3 py-3 text-base tabular-nums outline-none focus:border-accent"
      />
    </div>
  );
}

/* -------------------------------------------------------------- add form */
// Stays open after saving. A delivery can bring five new fragrances and
// navigating back four times is exactly the friction to avoid. The green
// confirmation matters — cleared fields alone read as "did that work?" and
// people add the same thing twice.
function AddFragrance({ onDone }) {
  const [name, setName] = useState('');
  const [p50, setP50] = useState('650');
  const [p100, setP100] = useState('950');
  const [pct, setPct] = useState('25');
  const [stock, setStock] = useState('');
  const [existing, setExisting] = useState([]);
  const [added, setAdded] = useState([]);
  const [flash, setFlash] = useState('');
  const [busy, setBusy] = useState(false);
  const [force, setForce] = useState(false);
  const [err, setErr] = useState('');

  useEffect(() => {
    supabase.from('fragrances').select('id,name,oil_pct,price_50,price_100,active')
      .then(({ data }) => setExisting(data || []));
  }, []);

  const norm = (s) => s.trim().toLowerCase().replace(/\s+/g, ' ');
  const dupe = !force && name.trim()
    ? existing.find((f) => norm(f.name) === norm(name))
    : null;

  async function add() {
    if (!name.trim() || dupe) return;
    setBusy(true); setErr('');
    const { data, error } = await supabase.from('fragrances').insert({
      name: name.trim(),
      price_50: p50 ? Number(p50) : null,
      price_100: p100 ? Number(p100) : null,
      oil_pct: Number(pct) || 25,
    }).select('id,name').single();

    if (error) { setErr(error.message); setBusy(false); return; }

    if (stock) {
      const { data: auth } = await supabase.auth.getUser();
      await supabase.from('oil_movements').insert({
        fragrance_id: data.id, delta_ml: Number(stock), reason: 'opening',
        created_by: auth?.user?.id ?? null,
      });
    }

    setAdded((a) => [{ name: data.name, p50, p100, stock }, ...a]);
    setExisting((e) => [...e, { id: data.id, name: data.name }]);
    setFlash(`Added ${data.name}`);
    setName(''); setStock(''); setForce(false);
    setBusy(false);
  }

  return (
    <div className="space-y-4">
      <header className="flex items-baseline justify-between">
        <h1 className="text-[22px] font-semibold tracking-tight">Add fragrance</h1>
        <button onClick={onDone} className="text-[15px] font-medium text-accent-deep">Done</button>
      </header>

      {flash && (
        <div className="rounded-lg border border-ok/30 bg-ok/10 px-4 py-2.5 text-[14px] font-medium text-ok">
          {flash}
        </div>
      )}
      {err && <p className="rounded-lg border border-warn bg-warn/10 px-4 py-3 text-[14px] text-warn">{err}</p>}

      <div>
        <label className="mb-1.5 block text-[11px] uppercase tracking-[0.14em] text-muted">Fragrance name</label>
        <input
          value={name} onChange={(e) => { setName(e.target.value); setFlash(''); }}
          placeholder="e.g. Musk Abiyad" autoFocus
          className={`w-full rounded-lg border bg-surface px-4 py-3.5 text-base outline-none ${
            dupe ? 'border-accent' : 'border-line focus:border-accent'
          }`}
        />
      </div>

      {dupe && (
        <div className="rounded-lg border border-accent-line bg-accent-tint p-3.5">
          <p className="mb-0.5 text-[15px] font-semibold text-accent-deep">This already exists</p>
          <p className="mb-3.5 text-[13px] tabular-nums text-muted">
            ₹{dupe.price_50} / ₹{dupe.price_100} · {dupe.oil_pct}% oil
            {dupe.active === false && ' · currently deactivated'}
          </p>
          <button onClick={onDone}
            className="mb-2 w-full rounded-lg bg-accent py-3 text-[15px] font-semibold text-text">
            Go to it in the list
          </button>
          <button onClick={() => { setForce(true); setName(name + ' '); }}
            className="w-full rounded-lg border border-line bg-surface py-3 text-[15px] font-medium text-muted">
            Add as a separate fragrance
          </button>
        </div>
      )}

      <div className={dupe ? 'pointer-events-none opacity-40' : ''}>
        <div className="mb-3.5 grid grid-cols-2 gap-3">
          <Field label="Price 50 ml" value={p50} onChange={setP50} />
          <Field label="Price 100 ml" value={p100} onChange={setP100} />
        </div>
        <div className="mb-1.5 grid grid-cols-2 gap-3">
          <Field label="Oil %" value={pct} onChange={setPct} />
          <Field label="Oil you have" value={stock} onChange={setStock} />
        </div>
        <p className="mb-5 text-[12px] text-muted">
          Include what&apos;s in storage. Approximate is fine.
        </p>
        <button
          onClick={add} disabled={busy || !name.trim()}
          className="w-full rounded-lg bg-accent py-4 text-[17px] font-semibold text-text disabled:bg-surface-2 disabled:text-muted"
        >
          {busy ? 'Adding…' : 'Add fragrance'}
        </button>
      </div>

      {added.length > 0 && (
        <section>
          <p className="mb-2 text-[11px] uppercase tracking-[0.14em] text-muted">
            Added just now · {added.length}
          </p>
          <div className="rounded-lg border border-line bg-surface">
            {added.map((a, i) => (
              <div key={i} className={`flex items-baseline justify-between p-3 ${
                i < added.length - 1 ? 'border-b border-line' : ''}`}>
                <span className="text-[15px]">{a.name}</span>
                <span className="text-[13px] tabular-nums text-muted">
                  ₹{a.p50} / ₹{a.p100}{a.stock ? ` · ${Number(a.stock).toLocaleString('en-IN')} ml` : ''}
                </span>
              </div>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}

/* ------------------------------------------------------------------- loss */
function ReportLoss({ rows, onDone }) {
  const [fragranceId, setFragranceId] = useState('');
  const [amount, setAmount] = useState('');
  const [reason, setReason] = useState('');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');

  async function submit() {
    if (!fragranceId || !amount || !reason) return;
    setBusy(true); setErr('');
    const { data: auth } = await supabase.auth.getUser();
    const { error } = await supabase.from('oil_movements').insert({
      fragrance_id: fragranceId,
      delta_ml: -Math.abs(Number(amount)),
      reason: 'loss',
      note: note ? `${reason} — ${note}` : reason,
      created_by: auth?.user?.id ?? null,
    });
    setBusy(false);
    if (error) setErr(error.message); else onDone();
  }

  return (
    <div className="space-y-4">
      <header className="flex items-baseline justify-between">
        <h1 className="text-[22px] font-semibold tracking-tight">Report a loss</h1>
        <button onClick={onDone} className="text-[15px] font-medium text-muted">Cancel</button>
      </header>

      {err && <p className="rounded-lg border border-warn bg-warn/10 px-4 py-3 text-[14px] text-warn">{err}</p>}

      <div>
        <label className="mb-1.5 block text-[11px] uppercase tracking-[0.14em] text-muted">Fragrance</label>
        <select
          value={fragranceId} onChange={(e) => setFragranceId(e.target.value)}
          className="w-full rounded-lg border border-line bg-surface px-4 py-3.5 text-base outline-none focus:border-accent"
        >
          <option value="">Choose…</option>
          {rows.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
        </select>
      </div>

      <div>
        <label className="mb-1.5 block text-[11px] uppercase tracking-[0.14em] text-muted">How much was lost</label>
        <div className="flex items-center rounded-lg border border-line bg-surface px-4">
          <input
            type="tel" inputMode="numeric" value={amount}
            onChange={(e) => setAmount(e.target.value.replace(/\D/g, ''))}
            className="w-full bg-transparent py-3.5 text-base tabular-nums outline-none"
          />
          <span className="text-[15px] text-muted">ml</span>
        </div>
      </div>

      <div>
        <label className="mb-1.5 block text-[11px] uppercase tracking-[0.14em] text-muted">What happened</label>
        <div className="grid grid-cols-2 gap-2">
          {LOSS_REASONS.map((r) => (
            <button
              key={r} onClick={() => setReason(r)}
              className={`rounded-lg py-3 text-[15px] font-medium capitalize ${
                reason === r ? 'bg-accent text-text' : 'border border-line bg-surface'
              }`}
            >
              {r}
            </button>
          ))}
        </div>
      </div>

      <input
        value={note} onChange={(e) => setNote(e.target.value)}
        placeholder="Note (optional)"
        className="w-full rounded-lg border border-line bg-surface px-4 py-3.5 text-base outline-none focus:border-accent"
      />

      <p className="text-[12px] text-muted">
        This is recorded with your name and shown to the owner.
      </p>

      <button
        onClick={submit} disabled={busy || !fragranceId || !amount || !reason}
        className="w-full rounded-lg bg-accent py-4 text-[17px] font-semibold text-text disabled:bg-surface-2 disabled:text-muted"
      >
        {busy ? 'Saving…' : 'Report loss'}
      </button>
    </div>
  );
}
