// FILE: oudane/app/inventory/page.js
//
// One screen, not two tabs. Low stock is the default view because the owner's
// real question is "do I need to order anything", and the count in the label
// answers it without a tap.
//
// Days-of-cover is used to decide what counts as low but is NEVER shown — an
// estimate divided by an estimate compounds error, and a wrong day count
// destroys trust fast. Stock reads "125 ml approx" instead.
//
// Supplies (bottles and alcohol, migration 007) sit behind their own segment,
// but a low supply also surfaces in the Low stock view — running out of 50ml
// bottles stops selling just as hard as running out of oil.
//
// The supplies queries fail soft. Before 007 is applied the two views do not
// exist, and the screen must still work: the segment simply does not appear.
//
// Two layouts. Under 1120px: a list of names and stock levels, with the detail
// arriving as a bottom sheet. At or above it: the mockup's table, which has
// room for price, oil % and what has actually been selling, plus a side panel
// that stays open while you work down the list.

'use client';

import { useEffect, useMemo, useState } from 'react';
import { supabase } from '../../lib/supabase';

const PRESETS = [250, 500, 1000];        // placeholder — needs real container sizes
const LOSS_REASONS = ['broken', 'spilled', 'spoiled', 'other'];
const COVER_DAYS = 21;                   // reorder threshold, incl. supplier lead time

// Placeholders, same status as the oil presets above: two minutes to change,
// and wrong until the shop's real case and drum sizes arrive at onboarding.
const SUPPLY_PRESETS = { bottle: [50, 100, 250], alcohol: [500, 1000, 5000] };
// Used only before there is enough sales history to measure a burn rate.
const SUPPLY_FLOOR = { bottle: 20, alcohol: 500 };

const rupees = (n) =>
  n === null || n === undefined ? '—' : `₹${Number(n).toLocaleString('en-IN')}`;
const ml = (n) => `${Math.round(n).toLocaleString('en-IN')} ml`;
const count = (n) => Math.round(n).toLocaleString('en-IN');
const shortDate = (d) =>
  new Date(d).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' });

// Bottles are counted, alcohol is measured. "approx" belongs only on the one
// that is an estimate.
const supplyQty = (s) =>
  s.missing_restock ? 'needs correcting'
    : s.unit === 'pcs' ? `${count(s.qty)} left`
    : `${ml(s.qty)} approx`;

export default function InventoryPage() {
  const [rows, setRows] = useState([]);
  const [activity, setActivity] = useState([]);
  const [meta, setMeta] = useState({});            // fragrance id -> price/oil_pct
  const [soldMonth, setSoldMonth] = useState({});  // fragrance id -> bottles
  const [supplies, setSupplies] = useState([]);
  const [supplyActivity, setSupplyActivity] = useState([]);
  const [suppliesReady, setSuppliesReady] = useState(false);
  const [view, setView] = useState('low');         // 'low' | 'all' | 'supplies'
  const [query, setQuery] = useState('');
  const [sheet, setSheet] = useState(null);        // fragrance being acted on
  const [supplyOpen, setSupplyOpen] = useState(null);
  const [mode, setMode] = useState(null);          // null | 'add' | 'loss'
  const [error, setError] = useState('');

  async function load() {
    const monthStart = new Date();
    monthStart.setDate(1);
    monthStart.setHours(0, 0, 0, 0);

    const [{ data: st, error: e1 }, { data: act }, { data: frs }, { data: sold },
           supRes, supActRes] =
      await Promise.all([
        supabase.from('v_oil_status').select('*'),
        // Pulled wider than the six shown so "last restocked" can be derived
        // for the side panel without a query per fragrance.
        supabase.from('v_stock_activity').select('*').limit(200),
        supabase.from('fragrances').select('id,price_50,price_100,oil_pct'),
        supabase.from('v_sales_enriched')
          .select('fragrance_id,is_reversal,was_reversed')
          .gte('sold_at', monthStart.toISOString()),
        supabase.from('v_supply_status').select('*').order('sort_order'),
        supabase.from('v_supply_activity').select('*').limit(200),
      ]);

    if (e1) setError(e1.message);
    setRows((st || []).sort((a, b) => a.name.localeCompare(b.name)));
    setActivity(act || []);

    const m = {};
    (frs || []).forEach((f) => { m[f.id] = f; });
    setMeta(m);

    // Reversed bottles are dropped: they were never really sold, and counting
    // them makes a fragrance look like it is moving when it is not.
    const counts = {};
    (sold || []).filter((r) => !r.is_reversal && !r.was_reversed)
      .forEach((r) => { counts[r.fragrance_id] = (counts[r.fragrance_id] || 0) + 1; });
    setSoldMonth(counts);

    // Missing views mean 007 has not been run. Not an error worth showing —
    // the rest of the screen is unaffected, so the segment just stays hidden.
    if (supRes.error) {
      setSuppliesReady(false);
      setSupplies([]);
      setSupplyActivity([]);
    } else {
      setSuppliesReady(true);
      setSupplies(supRes.data || []);
      setSupplyActivity(supActRes.data || []);
    }
  }
  useEffect(() => { load(); }, []);

  // Latest positive movement per fragrance — a restock or an opening balance.
  const lastRestock = useMemo(() => {
    const m = {};
    [...activity]
      .sort((a, b) => new Date(a.created_at) - new Date(b.created_at))
      .forEach((a) => { if (a.delta_ml > 0) m[a.fragrance_id] = a.created_at; });
    return m;
  }, [activity]);

  const lastSupplyRestock = useMemo(() => {
    const m = {};
    [...supplyActivity]
      .sort((a, b) => new Date(a.created_at) - new Date(b.created_at))
      .forEach((a) => { if (a.delta > 0) m[a.supply_id] = a.created_at; });
    return m;
  }, [supplyActivity]);

  // Cold start: with almost no sales history there is no burn rate, so fall
  // back to a flat threshold rather than showing an empty screen.
  const isLow = (r) =>
    r.missing_restock ||
    (r.days_cover === null ? Number(r.oil_ml) < 100 : r.days_cover < COVER_DAYS);

  const isLowSupply = (s) =>
    s.missing_restock ||
    (s.days_cover === null
      ? Number(s.qty) < (SUPPLY_FLOOR[s.kind] ?? 0)
      : s.days_cover < COVER_DAYS);

  const lowRows = useMemo(() => rows.filter(isLow), [rows]);
  const lowSupplies = useMemo(() => supplies.filter(isLowSupply), [supplies]);

  const shown = useMemo(() => {
    const base = view === 'low' ? lowRows : rows;
    const q = query.trim().toLowerCase();
    return q ? base.filter((r) => r.name.toLowerCase().includes(q)) : base;
  }, [view, rows, lowRows, query]);

  // Keep an open panel pointing at fresh data after a restock.
  const openRow = sheet ? rows.find((r) => r.id === sheet.id) || sheet : null;
  const openSupply = supplyOpen
    ? supplies.find((s) => s.id === supplyOpen.id) || supplyOpen : null;

  function pickFragrance(r) { setSupplyOpen(null); setSheet(r); }
  function pickSupply(s) { setSheet(null); setSupplyOpen(s); }

  if (mode === 'add') {
    return (
      <div className="desk:mx-auto desk:h-screen desk:max-w-2xl desk:overflow-y-auto desk:p-6">
        <AddFragrance onDone={() => { setMode(null); load(); }} />
      </div>
    );
  }
  if (mode === 'loss') {
    return (
      <div className="desk:mx-auto desk:h-screen desk:max-w-2xl desk:overflow-y-auto desk:p-6">
        <ReportLoss rows={rows} onDone={() => { setMode(null); load(); }} />
      </div>
    );
  }

  const stockCell = (r) =>
    r.missing_restock ? 'needs correcting' : `${ml(r.oil_ml)} approx`;

  const SEGMENTS = [
    ['low', `Low stock · ${lowRows.length + lowSupplies.length}`],
    ['all', `All · ${rows.length}`],
    ...(suppliesReady ? [['supplies', `Supplies · ${supplies.length}`]] : []),
  ];

  const segmented = SEGMENTS.map(([k, label]) => (
    <button
      key={k} onClick={() => setView(k)}
      className={`rounded-md py-2.5 text-[14px] transition-colors desk:px-6 ${
        view === k
          ? 'border border-line bg-surface font-semibold'
          : 'font-medium text-muted desk:hover:text-text'
      }`}
    >
      {label}
    </button>
  ));

  const searchInput = (
    <input
      value={query} onChange={(e) => setQuery(e.target.value)}
      placeholder="Search fragrances"
      className="w-full rounded-lg border border-line bg-surface px-4 py-3.5 text-base outline-none focus:border-accent"
    />
  );

  const activityList = activity.slice(0, 6).map((a) => (
    <div key={a.id} className="flex justify-between py-1.5 text-[13px]">
      <span>
        {a.fragrance_name}{' '}
        <span className={`font-medium tabular-nums ${a.delta_ml < 0 ? 'text-warn' : 'text-ok'}`}>
          {a.delta_ml > 0 ? '+' : ''}{Math.round(a.delta_ml)} ml
        </span>
        {a.note && <span className="text-muted"> {a.note}</span>}
      </span>
      <span className="text-muted">
        {a.staff_name} · {shortDate(a.created_at)}
      </span>
    </div>
  ));

  const supplyActivityList = supplyActivity.slice(0, 6).map((a) => (
    <div key={a.id} className="flex justify-between py-1.5 text-[13px]">
      <span>
        {a.supply_name}{' '}
        <span className={`font-medium tabular-nums ${a.delta < 0 ? 'text-warn' : 'text-ok'}`}>
          {a.delta > 0 ? '+' : ''}{Math.round(a.delta)}{a.unit === 'ml' ? ' ml' : ''}
        </span>
        {a.note && <span className="text-muted"> {a.note}</span>}
      </span>
      <span className="text-muted">
        {a.staff_name} · {shortDate(a.created_at)}
      </span>
    </div>
  ));

  // Compact list used on the phone, and in the Low stock view on both.
  const supplyList = (list) => (
    <div className="rounded-lg border border-line bg-surface">
      {list.map((s, i) => (
        <button
          key={s.id} onClick={() => pickSupply(s)}
          className={`flex w-full items-center justify-between p-3.5 text-left ${
            i < list.length - 1 ? 'border-b border-line' : ''
          }`}
        >
          <span className="text-[15px] font-medium">{s.name}</span>
          <span className={`text-[13px] font-medium tabular-nums ${
            isLowSupply(s) ? 'text-warn' : 'text-muted'
          }`}>
            {supplyQty(s)}
          </span>
        </button>
      ))}
    </div>
  );

  // The measuring window grows with history until it reaches 30 days, so the
  // column heading has to say what it actually covers rather than claim 30.
  const windowDays = Math.round(Number(supplies[0]?.window_days) || 30);

  const supplyTable = (list) => (
    <div className="overflow-hidden rounded-lg border border-line bg-surface">
      <table className="w-full border-collapse">
        <thead>
          <tr>
            <th className="w-[40%] border-b border-line bg-paper px-3.5 py-2.5 text-left text-[11px] font-medium uppercase tracking-[0.14em] text-muted">
              Item
            </th>
            {['Stock', `Used in ${windowDays} days`, 'Last restocked'].map((h) => (
              <th key={h} className="border-b border-line bg-paper px-3.5 py-2.5 text-right text-[11px] font-medium uppercase tracking-[0.14em] text-muted">
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {list.map((s) => (
            <tr
              key={s.id} onClick={() => pickSupply(s)}
              className={`cursor-pointer border-b border-line last:border-b-0 ${
                openSupply?.id === s.id ? 'bg-accent-tint' : 'hover:bg-surface-2'
              }`}
            >
              <td className="px-3.5 py-3 text-[15px] font-medium">{s.name}</td>
              <td className={`px-3.5 py-3 text-right text-[15px] tabular-nums ${
                isLowSupply(s) ? 'font-medium text-warn' : 'text-muted'
              }`}>
                {supplyQty(s)}
              </td>
              <td className="px-3.5 py-3 text-right text-[15px] tabular-nums text-muted">
                {Math.round(s.used_window || 0).toLocaleString('en-IN')}
                {s.unit === 'ml' ? ' ml' : ''}
              </td>
              <td className="px-3.5 py-3 text-right text-[15px] tabular-nums text-muted">
                {lastSupplyRestock[s.id] ? shortDate(lastSupplyRestock[s.id]) : 'never'}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );

  const errorBox = error ? (
    <p className="rounded-lg border border-warn bg-warn/10 px-4 py-3 text-[14px] text-warn">{error}</p>
  ) : null;

  const emptyMessage =
    view === 'low' ? 'Nothing running low.' : 'No fragrance matches.';

  // =========================================================================
  return (
    <>
      {/* ================= phone: list =================================== */}
      <div className="space-y-4 desk:hidden">
        <header className="flex items-baseline justify-between">
          <h1 className="text-[22px] font-semibold tracking-tight">Inventory</h1>
          <button onClick={() => setMode('add')} className="text-[14px] font-medium text-accent-deep">
            + Add fragrance
          </button>
        </header>

        {errorBox}

        <div
          className="grid gap-1 rounded-lg bg-surface-2 p-1"
          style={{ gridTemplateColumns: `repeat(${SEGMENTS.length}, minmax(0, 1fr))` }}
        >
          {segmented}
        </div>

        {view === 'supplies' ? (
          <>
            {supplyList(supplies)}
            {supplyActivity.length > 0 && (
              <section>
                <p className="mb-2 text-[11px] uppercase tracking-[0.14em] text-muted">
                  Recent supply changes
                </p>
                {supplyActivityList}
              </section>
            )}
          </>
        ) : (
          <>
            {view === 'all' && searchInput}

            <div className="rounded-lg border border-line bg-surface">
              {shown.map((r, i) => (
                <button
                  key={r.id} onClick={() => pickFragrance(r)}
                  className={`flex w-full items-center justify-between p-3.5 text-left ${
                    i < shown.length - 1 ? 'border-b border-line' : ''
                  }`}
                >
                  <span className="text-[15px] font-medium">{r.name}</span>
                  <span className={`text-[13px] font-medium tabular-nums ${isLow(r) ? 'text-warn' : 'text-muted'}`}>
                    {stockCell(r)}
                  </span>
                </button>
              ))}
              {shown.length === 0 && (
                <p className="p-5 text-center text-[14px] text-muted">{emptyMessage}</p>
              )}
            </div>

            {/* A low supply belongs in the answer to "do I need to order". */}
            {view === 'low' && lowSupplies.length > 0 && (
              <section>
                <p className="mb-2 text-[11px] uppercase tracking-[0.14em] text-muted">Supplies</p>
                {supplyList(lowSupplies)}
              </section>
            )}

            <button
              onClick={() => setMode('loss')}
              className="w-full rounded-lg border border-line py-3 text-[14px] font-medium text-muted"
            >
              Report a loss
            </button>

            {activity.length > 0 && (
              <section>
                <p className="mb-2 text-[11px] uppercase tracking-[0.14em] text-muted">Recent stock changes</p>
                {activityList}
              </section>
            )}
          </>
        )}

        {openRow && (
          <StockSheet
            row={openRow} variant="sheet" meta={meta[openRow.id]}
            soldMonth={soldMonth[openRow.id] || 0} lastRestock={lastRestock[openRow.id]}
            onClose={() => setSheet(null)} onSaved={() => { setSheet(null); load(); }}
          />
        )}
        {openSupply && (
          <SupplySheet
            row={openSupply} variant="sheet" low={isLowSupply(openSupply)}
            lastRestock={lastSupplyRestock[openSupply.id]}
            onClose={() => setSupplyOpen(null)}
            onSaved={() => { setSupplyOpen(null); load(); }}
          />
        )}
      </div>

      {/* ================= desktop: table + side panel =================== */}
      <div className="hidden h-screen desk:flex">
        <div className="min-w-0 flex-1 overflow-y-auto p-6">
          <div className="mb-4 flex items-center justify-between">
            <h1 className="text-[23px] font-semibold tracking-[-0.02em]">Inventory</h1>
            <button
              onClick={() => setMode('add')}
              className="rounded-lg border border-line bg-surface px-4 py-2.5 text-[14px] font-semibold transition-colors hover:border-accent hover:bg-surface-2"
            >
              + Add fragrance
            </button>
          </div>

          {errorBox && <div className="mb-4">{errorBox}</div>}

          <div className="mb-3.5 inline-grid grid-flow-col gap-1 rounded-lg bg-surface-2 p-1">
            {segmented}
          </div>

          {view === 'supplies' ? (
            <>
              {supplyTable(supplies)}
              {supplyActivity.length > 0 && (
                <section className="mt-6">
                  <p className="mb-2 text-[11px] uppercase tracking-[0.14em] text-muted">
                    Recent supply changes
                  </p>
                  {supplyActivityList}
                </section>
              )}
            </>
          ) : (
            <>
              <div className="mb-3.5">{searchInput}</div>

              <div className="overflow-hidden rounded-lg border border-line bg-surface">
                {shown.length === 0 ? (
                  <p className="p-6 text-center text-[14px] text-muted">{emptyMessage}</p>
                ) : (
                  <table className="w-full border-collapse">
                    <thead>
                      <tr>
                        <th className="w-[34%] border-b border-line bg-paper px-3.5 py-2.5 text-left text-[11px] font-medium uppercase tracking-[0.14em] text-muted">
                          Fragrance
                        </th>
                        {['Stock', '50ml', '100ml', 'Oil %', 'Sold this month'].map((h) => (
                          <th key={h} className="border-b border-line bg-paper px-3.5 py-2.5 text-right text-[11px] font-medium uppercase tracking-[0.14em] text-muted">
                            {h}
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {shown.map((r) => {
                        const m = meta[r.id] || {};
                        return (
                          <tr
                            key={r.id} onClick={() => pickFragrance(r)}
                            className={`cursor-pointer border-b border-line last:border-b-0 ${
                              openRow?.id === r.id ? 'bg-accent-tint' : 'hover:bg-surface-2'
                            }`}
                          >
                            <td className="px-3.5 py-3 text-[15px] font-medium">{r.name}</td>
                            <td className={`px-3.5 py-3 text-right text-[15px] tabular-nums ${
                              isLow(r) ? 'font-medium text-warn' : 'text-muted'
                            }`}>
                              {stockCell(r)}
                            </td>
                            <td className="px-3.5 py-3 text-right text-[15px] tabular-nums text-muted">
                              {rupees(m.price_50)}
                            </td>
                            <td className="px-3.5 py-3 text-right text-[15px] tabular-nums text-muted">
                              {rupees(m.price_100)}
                            </td>
                            <td className="px-3.5 py-3 text-right text-[15px] tabular-nums text-muted">
                              {m.oil_pct === undefined ? '—' : `${m.oil_pct}%`}
                            </td>
                            <td className="px-3.5 py-3 text-right text-[15px] font-medium tabular-nums">
                              {soldMonth[r.id] || 0}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                )}
              </div>

              {view === 'low' && lowSupplies.length > 0 && (
                <section className="mt-5">
                  <p className="mb-2 text-[11px] uppercase tracking-[0.14em] text-muted">Supplies</p>
                  {supplyTable(lowSupplies)}
                </section>
              )}

              <button
                onClick={() => setMode('loss')}
                className="mt-3.5 rounded-lg border border-line bg-surface px-4 py-2.5 text-[14px] font-medium text-muted transition-colors hover:border-accent hover:text-text"
              >
                Report a loss
              </button>

              {activity.length > 0 && (
                <section className="mt-6">
                  <p className="mb-2 text-[11px] uppercase tracking-[0.14em] text-muted">
                    Recent stock changes
                  </p>
                  {activityList}
                </section>
              )}
            </>
          )}
        </div>

        {openRow && (
          <StockSheet
            row={openRow} variant="panel" meta={meta[openRow.id]}
            soldMonth={soldMonth[openRow.id] || 0} lastRestock={lastRestock[openRow.id]}
            low={isLow(openRow)}
            onClose={() => setSheet(null)} onSaved={() => { setSheet(null); load(); }}
          />
        )}
        {openSupply && (
          <SupplySheet
            row={openSupply} variant="panel" low={isLowSupply(openSupply)}
            lastRestock={lastSupplyRestock[openSupply.id]}
            onClose={() => setSupplyOpen(null)}
            onSaved={() => { setSupplyOpen(null); load(); }}
          />
        )}
      </div>
    </>
  );
}

/* ---------------------------------------------------------- supply sheet */
// Same two-variant pattern as StockSheet. A supply has no price and no oil %,
// so the panel carries usage and restock history instead.
function SupplySheet({ row, onClose, onSaved, variant = 'sheet', low, lastRestock }) {
  const [custom, setCustom] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');

  // The very first entry is an opening count, not a delivery. Recording it as
  // 'opening' keeps the ledger honest about which is which.
  const opening = !lastRestock;
  const presets = SUPPLY_PRESETS[row.kind] || [];

  async function addStock(amount) {
    if (!amount || amount <= 0) return;
    setBusy(true); setErr('');
    const { data: auth } = await supabase.auth.getUser();
    const { error } = await supabase.from('supply_movements').insert({
      supply_id: row.id,
      delta: amount,
      reason: opening ? 'opening' : 'restock',
      created_by: auth?.user?.id ?? null,
    });
    setBusy(false);
    if (error) setErr(error.message); else onSaved();
  }

  const content = (
    <>
      <div className="mb-1 flex items-baseline justify-between gap-3">
        <span className="text-[19px] font-semibold">{row.name}</span>
        {variant === 'panel' ? (
          <button onClick={onClose} className="text-[18px] leading-none text-muted hover:text-text">
            ×
          </button>
        ) : (
          <span className="text-[13px] font-medium tabular-nums text-muted">{supplyQty(row)}</span>
        )}
      </div>

      {variant === 'panel' && (
        <p className={`mb-6 text-[14px] tabular-nums ${low ? 'font-medium text-warn' : 'text-muted'}`}>
          {supplyQty(row)}{low && ' · running low'}
        </p>
      )}
      {variant === 'sheet' && <div className="mb-5" />}

      {err && <p className="mb-3 text-[13px] text-warn">{err}</p>}

      <p className="mb-2 text-[11px] uppercase tracking-[0.14em] text-muted">
        {opening ? 'What you have now' : 'Add stock'}
      </p>
      {opening && (
        <p className="mb-2 text-[12px] text-muted">
          Approximate is fine. Count what is on the shelf today — sales made
          before this was set up are not in the running total.
        </p>
      )}
      <div className="mb-2 grid grid-cols-3 gap-2">
        {presets.map((p) => (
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
          placeholder={row.unit === 'pcs' ? 'Other count' : 'Other amount'}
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

      {variant === 'panel' && (
        <>
          <p className="mb-2 text-[11px] uppercase tracking-[0.14em] text-muted">Details</p>
          <div className="border-t border-line">
            <Stat
              label={`Used in last ${Math.round(Number(row.window_days) || 30)} days`}
              value={`${Math.round(row.used_window || 0).toLocaleString('en-IN')}${row.unit === 'ml' ? ' ml' : ''}`}
            />
            <Stat
              label="Counted in"
              value={row.unit === 'pcs' ? 'bottles' : 'millilitres'}
            />
            <Stat
              label="Last restocked" last
              value={lastRestock ? shortDate(lastRestock) : 'never'}
            />
          </div>
        </>
      )}
    </>
  );

  if (variant === 'panel') {
    return (
      <div className="w-[360px] shrink-0 overflow-y-auto border-l border-line bg-surface px-5 py-6">
        {content}
      </div>
    );
  }

  return (
    <div className="fixed inset-0 z-30 flex items-end bg-text/40" onClick={onClose}>
      <div
        className="mx-auto w-full max-w-md rounded-t-2xl border-t border-line bg-surface px-4 pb-6 pt-3 md:max-w-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="mx-auto mb-4 h-1 w-9 rounded-full bg-line" />
        {content}
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ sheet */
// variant 'sheet' is the phone's bottom sheet; 'panel' is the desktop side
// column, which has room for the price, oil % and restock detail the table
// row cannot carry.
function StockSheet({ row, onClose, onSaved, variant = 'sheet', meta, soldMonth, lastRestock, low }) {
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

  const stockLine = row.missing_restock
    ? 'needs correcting'
    : `${Math.round(row.oil_ml).toLocaleString('en-IN')} ml approx`;

  const content = (
    <>
      <div className="mb-1 flex items-baseline justify-between gap-3">
        <span className="text-[19px] font-semibold">{row.name}</span>
        {variant === 'panel' ? (
          <button onClick={onClose} className="text-[18px] leading-none text-muted hover:text-text">
            ×
          </button>
        ) : (
          <span className="text-[13px] font-medium tabular-nums text-muted">{stockLine}</span>
        )}
      </div>

      {variant === 'panel' && (
        <p className={`mb-6 text-[14px] tabular-nums ${low ? 'font-medium text-warn' : 'text-muted'}`}>
          {stockLine}{low && ' · running low'}
        </p>
      )}

      {variant === 'sheet' && <div className="mb-5" />}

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

          {variant === 'panel' && (
            <>
              <p className="mb-2 text-[11px] uppercase tracking-[0.14em] text-muted">Details</p>
              <div className="mb-6 border-t border-line">
                <Stat label="Price 50 ml" value={meta?.price_50 == null ? '—' : `₹${Number(meta.price_50).toLocaleString('en-IN')}`} />
                <Stat label="Price 100 ml" value={meta?.price_100 == null ? '—' : `₹${Number(meta.price_100).toLocaleString('en-IN')}`} />
                <Stat label="Oil concentration" value={meta?.oil_pct == null ? '—' : `${meta.oil_pct}%`} />
                <Stat label="Sold this month" value={`${soldMonth} bottle${soldMonth === 1 ? '' : 's'}`} />
                <Stat
                  label="Last restocked" last
                  value={lastRestock
                    ? new Date(lastRestock).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' })
                    : 'never'}
                />
              </div>
            </>
          )}

          <p className="mb-2 text-[11px] uppercase tracking-[0.14em] text-muted">Manage</p>
          <button
            onClick={() => setEditing(true)}
            className="mb-2 w-full rounded-lg border border-line py-3 text-[15px] font-medium transition-colors hover:bg-surface-2"
          >
            Edit price and oil %
          </button>
          <button
            onClick={deactivate} disabled={busy}
            className="w-full rounded-lg border border-warn/40 bg-warn/[0.06] py-3 text-[15px] font-medium text-warn transition-colors hover:bg-warn/10"
          >
            Deactivate fragrance
          </button>
        </>
      ) : (
        <EditFragrance row={row} onCancel={() => setEditing(false)} onSaved={onSaved} />
      )}
    </>
  );

  if (variant === 'panel') {
    return (
      <div className="w-[360px] shrink-0 overflow-y-auto border-l border-line bg-surface px-5 py-6">
        {content}
      </div>
    );
  }

  return (
    <div className="fixed inset-0 z-30 flex items-end bg-text/40" onClick={onClose}>
      <div
        className="mx-auto w-full max-w-md rounded-t-2xl border-t border-line bg-surface px-4 pb-6 pt-3 md:max-w-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="mx-auto mb-4 h-1 w-9 rounded-full bg-line" />
        {content}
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
