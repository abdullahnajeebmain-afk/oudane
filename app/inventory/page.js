// FILE: oudane/app/inventory/page.js
//
// One screen, not two tabs. Low stock is the default view because the owner's
// real question is "do I need to order anything", and the count in the label
// answers it without a tap. Low items are ordered by what sells, because a
// bestseller running low is a lost sale and a slow one is not.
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
// Stock movements are append-only, so nothing here saves on a single tap:
// an amount is chosen first, then committed with a button that names it.
//
// Two layouts. Under 1120px: a list of names and stock levels, with the detail
// arriving as a bottom sheet. At or above it: the mockup's table, plus a side
// panel that stays open while you work down the list.

'use client';

import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { supabase } from '../../lib/supabase';

const PRESETS = [250, 500, 1000];        // placeholder — needs real container sizes
const LOSS_REASONS = ['broken', 'spilled', 'spoiled', 'other'];
const COVER_DAYS = 21;                   // reorder threshold, incl. supplier lead time
const SOLD_DAYS = 30;                    // same window the bill screen's top sellers use

// Placeholders, same status as the oil presets above: two minutes to change,
// and wrong until the shop's real case and drum sizes arrive at onboarding.
const SUPPLY_PRESETS = { bottle: [50, 100, 250], alcohol: [500, 1000, 5000] };
// Used only before there is enough sales history to measure a burn rate.
const SUPPLY_FLOOR = { bottle: 20, alcohol: 500 };

const rupees = (n) =>
  n === null || n === undefined || n === '' ? '—' : `₹${Number(n).toLocaleString('en-IN')}`;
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
const supplyAmount = (n, unit) =>
  unit === 'pcs' ? `${count(n)} bottle${n === 1 ? '' : 's'}` : ml(n);

const stockText = (r) => r.missing_restock ? 'needs correcting' : `${ml(r.oil_ml)} approx`;

// Staff see this with stock in their hands: say what happened, and that the
// thing they meant to record is not recorded.
function plainError(e) {
  const msg = e?.message || String(e || '');
  if ((typeof navigator !== 'undefined' && !navigator.onLine) || /fetch|network/i.test(msg)) {
    return 'No internet connection — nothing was saved. Try again when you are back online.';
  }
  return `Not saved (${msg || 'unknown error'}). Try again.`;
}

const label = 'mb-2 block text-[11px] font-medium uppercase tracking-[0.14em] text-muted';
const input =
  'w-full rounded-lg border border-line bg-surface px-4 py-3 text-base outline-none transition-colors focus:border-accent';
const secondary =
  'rounded-lg border border-line bg-surface text-[15px] font-medium text-text transition-colors hover:bg-surface-2';
const primary =
  'rounded-lg bg-accent text-[16px] font-semibold text-text transition-colors disabled:bg-surface-2 disabled:text-muted';
const toggle = (on) =>
  `rounded-lg border text-[15px] tabular-nums transition-colors ${
    on ? 'border-text bg-text font-semibold text-paper' : 'border-line bg-surface font-medium text-text hover:bg-surface-2'
  }`;

export default function InventoryPage() {
  const [rows, setRows] = useState([]);
  const [status, setStatus] = useState('loading');  // loading | ready | failed
  const [loadError, setLoadError] = useState('');
  const [partialError, setPartialError] = useState('');
  const [inactive, setInactive] = useState([]);
  const [activity, setActivity] = useState([]);
  const [meta, setMeta] = useState({});             // fragrance id -> price/oil_pct
  const [sold, setSold] = useState({});             // fragrance id -> bottles, last 30 days
  const [supplies, setSupplies] = useState([]);
  const [supplyActivity, setSupplyActivity] = useState([]);
  const [suppliesReady, setSuppliesReady] = useState(false);
  const [view, setView] = useState('low');          // 'low' | 'all' | 'supplies'
  const [query, setQuery] = useState('');
  const [sheet, setSheet] = useState(null);         // fragrance being acted on
  const [supplyOpen, setSupplyOpen] = useState(null);
  const [mode, setMode] = useState(null);           // null | 'add' | 'loss'
  const [notice, setNotice] = useState('');
  const [isOwner, setIsOwner] = useState(false);

  // Adding, editing, deactivating and reactivating fragrances are owner-only in
  // the database (fragrances_write checks is_owner()). This is the one switch
  // that shows or hides them; if a client wants staff to have any of them, the
  // policy must change with it, or staff get buttons that do nothing.
  const canManage = isOwner;

  useEffect(() => {
    (async () => {
      const { data: auth } = await supabase.auth.getUser();
      if (!auth?.user) return;
      const { data: st } = await supabase
        .from('staff').select('is_owner').eq('id', auth.user.id).maybeSingle();
      setIsOwner(!!st?.is_owner);
    })();
  }, []);

  // Returns the fresh rows so a caller can open one straight after reloading.
  async function load() {
    const since = new Date(Date.now() - SOLD_DAYS * 864e5).toISOString();

    const [stRes, actRes, frsRes, soldRes, supRes, supActRes] = await Promise.all([
      supabase.from('v_oil_status').select('*'),
      // Pulled wider than the six shown so "last restocked" can be derived
      // for the side panel without a query per fragrance.
      supabase.from('v_stock_activity').select('*').limit(200),
      supabase.from('fragrances').select('id,name,price_50,price_100,oil_pct,active'),
      supabase.from('v_sales_enriched')
        .select('fragrance_id,is_reversal,was_reversed')
        .gte('sold_at', since),
      supabase.from('v_supply_status').select('*').order('sort_order'),
      supabase.from('v_supply_activity').select('*').limit(200),
    ]);

    // Without the stock view there is no honest answer to show. Never fall
    // through to "nothing running low" on a failed load.
    if (stRes.error) {
      setLoadError(plainError(stRes.error).replace('nothing was saved', 'stock could not be loaded'));
      setStatus('failed');
      return null;
    }
    const fresh = (stRes.data || []).sort((a, b) => a.name.localeCompare(b.name));
    setRows(fresh);
    setStatus('ready');
    setLoadError('');

    setPartialError(actRes.error || frsRes.error || soldRes.error
      ? 'Some details did not load (prices, sales counts or recent changes). Stock levels are current.'
      : '');

    setActivity(actRes.data || []);

    const m = {};
    (frsRes.data || []).forEach((f) => { m[f.id] = f; });
    setMeta(m);
    setInactive((frsRes.data || []).filter((f) => f.active === false)
      .sort((a, b) => a.name.localeCompare(b.name)));

    // Reversed bottles are dropped: they were never really sold, and counting
    // them makes a fragrance look like it is moving when it is not.
    const counts = {};
    (soldRes.data || []).filter((r) => !r.is_reversal && !r.was_reversed)
      .forEach((r) => { counts[r.fragrance_id] = (counts[r.fragrance_id] || 0) + 1; });
    setSold(counts);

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
    return fresh;
  }
  useEffect(() => { load(); }, []);

  function retry() { setStatus('loading'); load(); }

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

  const lowRows = useMemo(
    () => rows.filter(isLow).sort((a, b) =>
      (sold[b.id] || 0) - (sold[a.id] || 0) || a.name.localeCompare(b.name)),
    [rows, sold]);
  const lowSupplies = useMemo(() => supplies.filter(isLowSupply), [supplies]);

  // A search always looks through every fragrance: staff holding a delivery
  // search for the bottle in their hand, which is usually not one running low.
  const q = query.trim().toLowerCase();
  const shown = useMemo(() => {
    if (q) return rows.filter((r) => r.name.toLowerCase().includes(q));
    return view === 'low' ? lowRows : rows;
  }, [q, view, rows, lowRows]);

  // Keep an open panel pointing at fresh data after a restock.
  const openRow = sheet ? rows.find((r) => r.id === sheet.id) || sheet : null;
  const openSupply = supplyOpen
    ? supplies.find((s) => s.id === supplyOpen.id) || supplyOpen : null;
  const panelOpen = !!(openRow || openSupply);

  function pickFragrance(r) { setSupplyOpen(null); setSheet(r); setNotice(''); }
  function pickSupply(s) { setSheet(null); setSupplyOpen(s); setNotice(''); }
  function changeView(k) { setView(k); setSheet(null); setSupplyOpen(null); setNotice(''); }

  async function goTo(id) {
    setMode(null); setQuery(''); setView('all');
    const fresh = await load();
    const r = fresh?.find((x) => x.id === id);
    if (r) pickFragrance(r);
  }

  if (mode === 'add') {
    return (
      <div className="desk:mx-auto desk:h-screen desk:max-w-2xl desk:overflow-y-auto desk:p-6">
        <AddFragrance onDone={() => { setMode(null); load(); }} onGoTo={goTo} />
      </div>
    );
  }
  if (mode === 'loss') {
    return (
      <div className="desk:mx-auto desk:h-screen desk:max-w-2xl desk:overflow-y-auto desk:p-6">
        <ReportLoss
          rows={rows}
          onCancel={() => setMode(null)}
          onDone={(msg) => { setMode(null); setNotice(msg); load(); }}
        />
      </div>
    );
  }

  const SEGMENTS = [
    ['low', `Low stock · ${lowRows.length + lowSupplies.length}`],
    ['all', `All · ${rows.length}`],
    ...(suppliesReady ? [['supplies', `Supplies · ${supplies.length}`]] : []),
  ];

  const segmented = SEGMENTS.map(([k, text]) => (
    <button
      key={k} onClick={() => changeView(k)} aria-pressed={view === k}
      className={`min-h-11 rounded-md px-2 text-[14px] transition-colors desk:px-6 ${
        view === k
          ? 'border border-line bg-surface font-semibold'
          : 'font-medium text-muted hover:text-text'
      }`}
    >
      {text}
    </button>
  ));

  const searchInput = (
    <input
      value={query} onChange={(e) => setQuery(e.target.value)}
      aria-label="Search all fragrances"
      placeholder="Search all fragrances"
      className={`${input} py-3.5`}
    />
  );

  const activityList = activity.slice(0, 6).map((a) => (
    <div key={a.id} className="flex justify-between gap-3 py-1.5 text-[13px]">
      <span>
        {a.fragrance_name}{' '}
        <span className={`font-medium tabular-nums ${a.delta_ml < 0 ? 'text-warn' : 'text-ok'}`}>
          {a.delta_ml > 0 ? '+' : ''}{ml(a.delta_ml)}
        </span>
        {a.note && <span className="text-muted"> {a.note}</span>}
      </span>
      <span className="shrink-0 text-muted">
        {a.staff_name} · {shortDate(a.created_at)}
      </span>
    </div>
  ));

  const supplyActivityList = supplyActivity.slice(0, 6).map((a) => (
    <div key={a.id} className="flex justify-between gap-3 py-1.5 text-[13px]">
      <span>
        {a.supply_name}{' '}
        <span className={`font-medium tabular-nums ${a.delta < 0 ? 'text-warn' : 'text-ok'}`}>
          {a.delta > 0 ? '+' : ''}{supplyAmount(a.delta, a.unit)}
        </span>
        {a.note && <span className="text-muted"> {a.note}</span>}
      </span>
      <span className="shrink-0 text-muted">
        {a.staff_name} · {shortDate(a.created_at)}
      </span>
    </div>
  ));

  // Low is said in words as well as red: colour alone is invisible to some
  // people and ambiguous to everyone else.
  const lowTag = <span className="font-medium text-warn"> · running low</span>;

  // Compact list used on the phone, and in the Low stock view on both.
  const supplyList = (list) => (
    <div className="rounded-xl border border-line bg-surface">
      {list.map((s, i) => (
        <button
          key={s.id} onClick={() => pickSupply(s)}
          className={`flex min-h-12 w-full items-center justify-between gap-3 p-3.5 text-left transition-colors hover:bg-surface-2 ${
            i < list.length - 1 ? 'border-b border-line' : ''
          }`}
        >
          <span className="text-[15px] font-medium">
            {s.name}{isLowSupply(s) && <span className="block text-[13px]">{lowTag}</span>}
          </span>
          <span className={`shrink-0 text-[14px] font-medium tabular-nums ${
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

  const th = 'border-b border-line bg-paper px-3.5 py-2.5 text-[11px] font-medium uppercase tracking-[0.14em] text-muted whitespace-nowrap';
  const td = 'px-3.5 py-3 text-[15px] tabular-nums whitespace-nowrap';
  // With a panel open on a narrower desktop, the columns the panel repeats go.
  const extra = panelOpen ? 'hidden min-[1320px]:table-cell' : '';

  const rowButton = (text, onClick, selected) => (
    <button
      onClick={(e) => { e.stopPropagation(); onClick(); }} aria-expanded={selected}
      className="text-left font-medium underline-offset-4 outline-none focus-visible:underline"
    >
      {text}
    </button>
  );

  const supplyTable = (list) => (
    <div className="overflow-x-auto rounded-xl border border-line bg-surface">
      <table className="w-full border-collapse">
        <thead>
          <tr>
            <th className={`${th} text-left`}>Item</th>
            <th className={`${th} text-right`}>Stock</th>
            <th className={`${th} text-right ${extra}`}>Used · {windowDays} days</th>
            <th className={`${th} text-right`}>Restocked</th>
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
              <td className="px-3.5 py-3 text-[15px]">
                {rowButton(s.name, () => pickSupply(s), openSupply?.id === s.id)}
                {isLowSupply(s) && <span className="block text-[13px]">{lowTag}</span>}
              </td>
              <td className={`${td} text-right ${isLowSupply(s) ? 'font-medium text-warn' : 'text-muted'}`}>
                {supplyQty(s)}
              </td>
              <td className={`${td} text-right text-muted ${extra}`}>
                {supplyAmount(s.used_window || 0, s.unit)}
              </td>
              <td className={`${td} text-right text-muted`}>
                {lastSupplyRestock[s.id] ? shortDate(lastSupplyRestock[s.id]) : 'never'}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );

  const banners = (
    <>
      {partialError && (
        <p className="rounded-lg border border-warn/40 bg-warn/[0.06] px-4 py-3 text-[14px] text-warn">{partialError}</p>
      )}
      {notice && (
        <p role="status" className="rounded-lg border border-ok/30 bg-ok/10 px-4 py-3 text-[14px] font-medium text-ok">
          {notice}
        </p>
      )}
    </>
  );

  // Loading and failure are their own states: "No fragrance is running low" is
  // only ever said after stock has actually loaded.
  const notReady = status === 'loading' ? (
    <p className="rounded-xl border border-line bg-surface p-6 text-center text-[15px] text-muted" role="status">
      Checking stock…
    </p>
  ) : status === 'failed' ? (
    <div className="rounded-xl border-2 border-warn bg-warn/10 p-4" role="alert">
      <p className="text-[15px] font-semibold text-warn">Couldn’t load stock</p>
      <p className="mt-1 text-[13px] text-text">{loadError}</p>
      <button onClick={retry} className={`mt-3 h-12 w-full ${secondary}`}>Retry</button>
    </div>
  ) : null;

  const emptyMessage = q
    ? `No fragrance matches “${query.trim()}”.`
    : view === 'low' ? 'No fragrance is running low.' : 'No fragrances yet.';

  const lossButton = (
    <button onClick={() => { setNotice(''); setMode('loss'); }} className={`h-12 px-5 ${secondary}`}>
      Report a loss
    </button>
  );

  const addButton = canManage && (
    <button onClick={() => { setNotice(''); setMode('add'); }} className={`h-12 shrink-0 px-4 ${secondary}`}>
      Add fragrance
    </button>
  );

  // Owner-only, and only in All: bringing one back is rare, and it must never
  // crowd the Low stock answer.
  const inactiveSection = canManage && view === 'all' && !q && inactive.length > 0 && (
    <InactiveList list={inactive} onChanged={load} />
  );

  // =========================================================================
  return (
    <>
      {/* ================= phone: list =================================== */}
      <div className="space-y-4 desk:hidden">
        <header className="flex items-center justify-between gap-3">
          <h1 className="text-[22px] font-semibold tracking-tight">Inventory</h1>
          {addButton}
        </header>

        {banners}

        <div
          className="grid gap-1 rounded-lg bg-surface-2 p-1"
          style={{ gridTemplateColumns: `repeat(${SEGMENTS.length}, minmax(0, 1fr))` }}
        >
          {segmented}
        </div>

        {notReady || (view === 'supplies' ? (
          <>
            {supplyList(supplies)}
            {supplyActivity.length > 0 && (
              <section>
                <p className={label}>Recent supply changes</p>
                {supplyActivityList}
              </section>
            )}
          </>
        ) : (
          <>
            {searchInput}

            <div className="rounded-xl border border-line bg-surface">
              {shown.map((r, i) => (
                <button
                  key={r.id} onClick={() => pickFragrance(r)}
                  className={`flex min-h-12 w-full items-center justify-between gap-3 p-3.5 text-left transition-colors hover:bg-surface-2 ${
                    i < shown.length - 1 ? 'border-b border-line' : ''
                  }`}
                >
                  <span className="min-w-0">
                    <span className="block text-[15px] font-medium">{r.name}</span>
                    <span className="block text-[13px] tabular-nums text-muted">
                      {sold[r.id] || 0} sold in {SOLD_DAYS} days{isLow(r) && lowTag}
                    </span>
                  </span>
                  <span className={`shrink-0 text-[14px] font-medium tabular-nums ${isLow(r) ? 'text-warn' : 'text-muted'}`}>
                    {stockText(r)}
                  </span>
                </button>
              ))}
              {shown.length === 0 && (
                <p className="p-5 text-center text-[14px] text-muted">{emptyMessage}</p>
              )}
            </div>

            {/* A low supply belongs in the answer to "do I need to order". */}
            {view === 'low' && !q && lowSupplies.length > 0 && (
              <section>
                <p className={label}>Supplies running low</p>
                {supplyList(lowSupplies)}
              </section>
            )}

            {inactiveSection}

            <div className="[&>button]:w-full">{lossButton}</div>

            {activity.length > 0 && (
              <section>
                <p className={label}>Recent stock changes</p>
                {activityList}
              </section>
            )}
          </>
        ))}

        {openRow && (
          <StockSheet
            row={openRow} variant="sheet" meta={meta[openRow.id]} low={isLow(openRow)}
            sold={sold[openRow.id] || 0} lastRestock={lastRestock[openRow.id]}
            canManage={canManage}
            onClose={() => setSheet(null)} onChanged={load}
            onDeactivated={(name) => { setSheet(null); setNotice(`${name} deactivated.`); load(); }}
          />
        )}
        {openSupply && (
          <SupplySheet
            row={openSupply} variant="sheet" low={isLowSupply(openSupply)}
            lastRestock={lastSupplyRestock[openSupply.id]}
            onClose={() => setSupplyOpen(null)} onChanged={load}
          />
        )}
      </div>

      {/* ================= desktop: table + side panel =================== */}
      <div className="hidden h-screen desk:flex">
        <div className="min-w-0 flex-1 overflow-y-auto p-6">
          {/* Capped so the numbers stay near the names they belong to. */}
          <div className="max-w-4xl space-y-4">
            <div className="flex items-center justify-between gap-3">
              <h1 className="text-[22px] font-semibold tracking-[-0.02em]">Inventory</h1>
              <div className="flex gap-2">
                {lossButton}
                {addButton}
              </div>
            </div>

            {banners}

            <div className="inline-grid grid-flow-col gap-1 rounded-lg bg-surface-2 p-1">
              {segmented}
            </div>

            {notReady || (view === 'supplies' ? (
              <>
                {supplyTable(supplies)}
                {supplyActivity.length > 0 && (
                  <section className="pt-2">
                    <p className={label}>Recent supply changes</p>
                    {supplyActivityList}
                  </section>
                )}
              </>
            ) : (
              <>
                {searchInput}

                <div className="overflow-x-auto rounded-xl border border-line bg-surface">
                  {shown.length === 0 ? (
                    <p className="p-6 text-center text-[14px] text-muted">{emptyMessage}</p>
                  ) : (
                    <table className="w-full border-collapse">
                      <thead>
                        <tr>
                          <th className={`${th} text-left`}>Fragrance</th>
                          <th className={`${th} text-right`}>Stock</th>
                          <th className={`${th} text-right ${extra}`}>50 ml</th>
                          <th className={`${th} text-right ${extra}`}>100 ml</th>
                          <th className={`${th} text-right ${extra}`}>Oil %</th>
                          <th className={`${th} text-right`}>Sold · {SOLD_DAYS} days</th>
                        </tr>
                      </thead>
                      <tbody>
                        {shown.map((r) => {
                          const m = meta[r.id] || {};
                          const selected = openRow?.id === r.id;
                          return (
                            <tr
                              key={r.id} onClick={() => pickFragrance(r)}
                              className={`cursor-pointer border-b border-line last:border-b-0 ${
                                selected ? 'bg-accent-tint' : 'hover:bg-surface-2'
                              }`}
                            >
                              <td className="px-3.5 py-3 text-[15px]">
                                {rowButton(r.name, () => pickFragrance(r), selected)}
                                {isLow(r) && <span className="block text-[13px]">{lowTag}</span>}
                              </td>
                              <td className={`${td} text-right ${isLow(r) ? 'font-medium text-warn' : 'text-muted'}`}>
                                {stockText(r)}
                              </td>
                              <td className={`${td} text-right text-muted ${extra}`}>{rupees(m.price_50)}</td>
                              <td className={`${td} text-right text-muted ${extra}`}>{rupees(m.price_100)}</td>
                              <td className={`${td} text-right text-muted ${extra}`}>
                                {m.oil_pct === undefined ? '—' : `${m.oil_pct}%`}
                              </td>
                              <td className={`${td} text-right font-medium`}>{sold[r.id] || 0}</td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  )}
                </div>

                {view === 'low' && !q && lowSupplies.length > 0 && (
                  <section className="pt-2">
                    <p className={label}>Supplies running low</p>
                    {supplyTable(lowSupplies)}
                  </section>
                )}

                {inactiveSection}

                {activity.length > 0 && (
                  <section className="pt-2">
                    <p className={label}>Recent stock changes</p>
                    {activityList}
                  </section>
                )}
              </>
            ))}
          </div>
        </div>

        {openRow && (
          <StockSheet
            row={openRow} variant="panel" meta={meta[openRow.id]} low={isLow(openRow)}
            sold={sold[openRow.id] || 0} lastRestock={lastRestock[openRow.id]}
            canManage={canManage}
            onClose={() => setSheet(null)} onChanged={load}
            onDeactivated={(name) => { setSheet(null); setNotice(`${name} deactivated.`); load(); }}
          />
        )}
        {openSupply && (
          <SupplySheet
            row={openSupply} variant="panel" low={isLowSupply(openSupply)}
            lastRestock={lastSupplyRestock[openSupply.id]}
            onClose={() => setSupplyOpen(null)} onChanged={load}
          />
        )}
      </div>
    </>
  );
}

/* ------------------------------------------------------------ panel chrome */
// variant 'sheet' is the phone's bottom sheet; 'panel' is the desktop side
// column. Both close with a real button and with Escape.
function Panel({ variant, title, onClose, children }) {
  const ref = useRef(null);
  const closeRef = useRef(onClose);
  useEffect(() => { closeRef.current = onClose; });

  useEffect(() => {
    const onKey = (e) => { if (e.key === 'Escape') closeRef.current(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  // Focus moves into the sheet once, on open, so a keyboard or screen reader
  // is not left on the row behind it.
  useEffect(() => { if (variant === 'sheet') ref.current?.focus(); }, [variant]);

  const closeButton = (
    <button onClick={onClose} className={`h-10 shrink-0 px-3 ${secondary} text-[14px]!`}>
      Close
    </button>
  );

  if (variant === 'panel') {
    return (
      <aside aria-label={title} className="w-[360px] shrink-0 overflow-y-auto border-l border-line bg-surface px-5 py-6">
        <div className="mb-1 flex items-start justify-between gap-3">
          <h2 className="text-[19px] font-semibold">{title}</h2>
          {closeButton}
        </div>
        {children}
      </aside>
    );
  }

  return (
    <div className="fixed inset-0 z-30 flex items-end bg-text/40" onClick={onClose}>
      <div
        ref={ref} tabIndex={-1} role="dialog" aria-modal="true" aria-label={title}
        className="mx-auto max-h-[90dvh] w-full max-w-md overflow-y-auto rounded-t-xl border-t border-line bg-surface px-4 pb-6 pt-4 outline-none md:max-w-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <h2 className="mb-1 text-[19px] font-semibold">{title}</h2>
        {children}
        <button onClick={onClose} className={`mt-6 h-12 w-full ${secondary}`}>Close</button>
      </div>
    </div>
  );
}

/* --------------------------------------------------------------- add stock */
// Choose, then commit. A preset or a typed amount only selects; the button that
// saves says exactly what it will record. A mis-tap on +1000 or a double tap on
// a slow network used to write a permanent row nobody but the owner could undo.
function AddStock({ heading, help, presets, unit, targetName, onAdd }) {
  const id = useId();
  const [picked, setPicked] = useState(null);
  const [custom, setCustom] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [done, setDone] = useState('');

  const amount = custom ? Number(custom) : picked;
  const unitName = unit === 'pcs' ? 'bottles' : 'ml';

  async function commit() {
    if (!amount || busy) return;
    setBusy(true); setErr(''); setDone('');
    const error = await onAdd(amount);
    setBusy(false);
    if (error) { setErr(plainError(error)); return; }
    setDone(`Added ${supplyAmount(amount, unit)} to ${targetName}.`);
    setPicked(null); setCustom('');
  }

  return (
    <section className="mb-6">
      <p className={label}>{heading}</p>
      {help && <p className="mb-2 text-[13px] text-muted">{help}</p>}

      <div className="mb-2 grid grid-cols-3 gap-2">
        {presets.map((p) => (
          <button
            key={p} aria-pressed={picked === p && !custom}
            onClick={() => { setPicked(picked === p && !custom ? null : p); setCustom(''); setDone(''); }}
            className={`h-12 ${toggle(picked === p && !custom)}`}
          >
            {count(p)}
          </button>
        ))}
      </div>

      <label htmlFor={id} className="sr-only">Other amount in {unitName}</label>
      <div className="mb-3 flex items-center rounded-lg border border-line bg-surface transition-colors focus-within:border-accent-deep">
        <input
          id={id} type="tel" inputMode="numeric" value={custom}
          onChange={(e) => { setCustom(e.target.value.replace(/\D/g, '')); setDone(''); }}
          placeholder="Other amount"
          className="min-w-0 flex-1 bg-transparent px-4 py-3 text-base tabular-nums outline-none"
        />
        <span className="pr-4 text-[15px] text-muted">{unitName}</span>
      </div>

      {err && <p className="mb-2 text-[13px] text-warn" role="alert">{err}</p>}
      {done && <p className="mb-2 text-[14px] font-medium text-ok" role="status">{done}</p>}

      <button onClick={commit} disabled={!amount || busy} className={`h-14 w-full ${primary}`}>
        {busy ? 'Adding…' : amount ? `Add ${supplyAmount(amount, unit)} to ${targetName}` : 'Choose an amount'}
      </button>
    </section>
  );
}

/* ---------------------------------------------------------- supply sheet */
// A supply has no price and no oil %, so the panel carries usage and restock
// history instead.
function SupplySheet({ row, onClose, onChanged, variant = 'sheet', low, lastRestock }) {
  // The very first entry is an opening count, not a delivery. Recording it as
  // 'opening' keeps the ledger honest about which is which.
  const opening = !lastRestock;

  async function addStock(amount) {
    const { data: auth } = await supabase.auth.getUser();
    const { error } = await supabase.from('supply_movements').insert({
      supply_id: row.id,
      delta: amount,
      reason: opening ? 'opening' : 'restock',
      created_by: auth?.user?.id ?? null,
    });
    if (!error) onChanged();
    return error;
  }

  return (
    <Panel variant={variant} title={row.name} onClose={onClose}>
      <p className={`mb-5 text-[14px] tabular-nums ${low ? 'font-medium text-warn' : 'text-muted'}`}>
        {supplyQty(row)}{low && ' · running low'}
      </p>
      {row.missing_restock && <NeedsCorrecting />}

      <AddStock
        heading={opening ? 'What you have now' : 'Add stock'}
        help={opening
          ? 'Approximate is fine. Count what is on the shelf today — sales made before this was set up are not in the running total.'
          : null}
        presets={SUPPLY_PRESETS[row.kind] || []}
        unit={row.unit} targetName={row.name} onAdd={addStock}
      />

      {variant === 'panel' && (
        <>
          <p className={label}>Details</p>
          <div className="border-t border-line">
            <Stat
              label={`Used in last ${Math.round(Number(row.window_days) || 30)} days`}
              value={supplyAmount(row.used_window || 0, row.unit)}
            />
            <Stat label="Last restocked" last value={lastRestock ? shortDate(lastRestock) : 'never'} />
          </div>
        </>
      )}
    </Panel>
  );
}

function NeedsCorrecting() {
  return (
    <p className="mb-5 rounded-lg border border-warn/40 bg-warn/[0.06] px-3.5 py-3 text-[13px] text-text">
      The estimate went below zero, which means a delivery was not recorded. Add
      that delivery below and the level corrects itself.
    </p>
  );
}

/* ------------------------------------------------------------ stock sheet */
function StockSheet({ row, onClose, onChanged, onDeactivated, variant = 'sheet', meta, sold, lastRestock, low, canManage }) {
  const [editing, setEditing] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');

  async function addOil(amount) {
    const { data: auth } = await supabase.auth.getUser();
    const { error } = await supabase.from('oil_movements').insert({
      fragrance_id: row.id, delta_ml: amount, reason: 'restock', created_by: auth?.user?.id ?? null,
    });
    if (!error) onChanged();
    return error;
  }

  async function deactivate() {
    setBusy(true); setErr('');
    // .select() so a policy that silently matches no rows reads as a failure,
    // not as success.
    const { data, error } = await supabase
      .from('fragrances').update({ active: false }).eq('id', row.id).select('id');
    setBusy(false);
    if (error || !data?.length) {
      setErr(error ? plainError(error) : 'Not saved — only the owner can deactivate a fragrance.');
      return;
    }
    onDeactivated(row.name);
  }

  return (
    <Panel variant={variant} title={row.name} onClose={onClose}>
      <p className={`mb-5 text-[14px] tabular-nums ${low ? 'font-medium text-warn' : 'text-muted'}`}>
        {stockText(row)}{low && ' · running low'}
      </p>
      {row.missing_restock && <NeedsCorrecting />}

      {editing ? (
        <EditFragrance
          row={row} onCancel={() => setEditing(false)}
          onSaved={() => { setEditing(false); onChanged(); }}
        />
      ) : (
        <>
          <AddStock
            heading="Add stock" presets={PRESETS} unit="ml"
            targetName={row.name} onAdd={addOil}
          />

          {variant === 'panel' && (
            <>
              <p className={label}>Details</p>
              <div className="mb-6 border-t border-line">
                <Stat label="Price 50 ml" value={rupees(meta?.price_50)} />
                <Stat label="Price 100 ml" value={rupees(meta?.price_100)} />
                <Stat label="Oil concentration" value={meta?.oil_pct == null ? '—' : `${meta.oil_pct}%`} />
                <Stat label={`Sold in ${SOLD_DAYS} days`} value={`${sold} bottle${sold === 1 ? '' : 's'}`} />
                <Stat label="Last restocked" last value={lastRestock ? shortDate(lastRestock) : 'never'} />
              </div>
            </>
          )}

          {variant === 'sheet' && (
            <p className="mb-6 text-[13px] tabular-nums text-muted">
              {sold} sold in {SOLD_DAYS} days · last restocked {lastRestock ? shortDate(lastRestock) : 'never'}
            </p>
          )}

          {canManage && (
            <section>
              <p className={label}>Manage</p>
              {err && <p className="mb-2 text-[13px] text-warn" role="alert">{err}</p>}
              <button onClick={() => setEditing(true)} className={`mb-2 h-12 w-full ${secondary}`}>
                Edit price and oil %
              </button>
              {!confirming ? (
                <button
                  onClick={() => setConfirming(true)}
                  className="h-12 w-full rounded-lg border border-warn/40 bg-warn/[0.06] text-[15px] font-medium text-warn transition-colors hover:bg-warn/10"
                >
                  Deactivate fragrance
                </button>
              ) : (
                <div className="rounded-lg border border-warn/40 bg-warn/[0.06] p-3.5">
                  <p className="mb-3 text-[14px] text-text">
                    Deactivate {row.name}? It stops appearing on the bill. Its sales and
                    stock history stay, and you can bring it back from All.
                  </p>
                  <div className="grid grid-cols-2 gap-2">
                    <button onClick={() => setConfirming(false)} className={`h-12 ${secondary}`}>
                      Keep it
                    </button>
                    <button
                      onClick={deactivate} disabled={busy}
                      className="h-12 rounded-lg bg-warn text-[15px] font-semibold text-paper transition-colors disabled:opacity-60"
                    >
                      {busy ? 'Saving…' : 'Deactivate'}
                    </button>
                  </div>
                </div>
              )}
            </section>
          )}
        </>
      )}
    </Panel>
  );
}

function Stat({ label: text, value, last }) {
  return (
    <div className={`flex items-baseline justify-between gap-3 py-2.5 ${last ? '' : 'border-b border-line'}`}>
      <span className="text-[14px] text-muted">{text}</span>
      <span className="text-[14px] font-medium tabular-nums">{value}</span>
    </div>
  );
}

/* --------------------------------------------------------------- inactive */
function InactiveList({ list, onChanged }) {
  const [busyId, setBusyId] = useState(null);
  const [err, setErr] = useState('');

  async function reactivate(f) {
    setBusyId(f.id); setErr('');
    const { data, error } = await supabase
      .from('fragrances').update({ active: true }).eq('id', f.id).select('id');
    setBusyId(null);
    if (error || !data?.length) {
      setErr(error ? plainError(error) : 'Not saved — only the owner can reactivate a fragrance.');
      return;
    }
    onChanged();
  }

  return (
    <section>
      <p className={label}>Deactivated · {list.length}</p>
      {err && <p className="mb-2 text-[13px] text-warn" role="alert">{err}</p>}
      <div className="rounded-xl border border-line bg-surface">
        {list.map((f, i) => (
          <div key={f.id} className={`flex items-center justify-between gap-3 p-3.5 ${
            i < list.length - 1 ? 'border-b border-line' : ''}`}>
            <span className="text-[15px] text-muted">{f.name}</span>
            <button onClick={() => reactivate(f)} disabled={busyId === f.id} className={`h-11 px-4 ${secondary}`}>
              {busyId === f.id ? 'Saving…' : 'Reactivate'}
            </button>
          </div>
        ))}
      </div>
    </section>
  );
}

/* ------------------------------------------------------------------- edit */
function EditFragrance({ row, onCancel, onSaved }) {
  const [p50, setP50] = useState('');
  const [p100, setP100] = useState('');
  const [pct, setPct] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');

  useEffect(() => {
    supabase.from('fragrances').select('price_50,price_100,oil_pct').eq('id', row.id).single()
      .then(({ data }) => {
        if (!data) return;
        setP50(data.price_50 ?? ''); setP100(data.price_100 ?? ''); setPct(data.oil_pct ?? '');
      });
  }, [row.id]);

  // An empty or zero oil % would make every future sale use no oil at all.
  const pctOk = Number(pct) > 0 && Number(pct) <= 100;

  async function save() {
    if (!pctOk) return;
    setBusy(true); setErr('');
    const { data, error } = await supabase.from('fragrances').update({
      price_50: p50 ? Number(p50) : null,
      price_100: p100 ? Number(p100) : null,
      oil_pct: Number(pct),
    }).eq('id', row.id).select('id');
    setBusy(false);
    if (error || !data?.length) {
      setErr(error ? plainError(error) : 'Not saved — only the owner can change prices and oil %.');
      return;
    }
    onSaved();
  }

  return (
    <section>
      <p className={label}>Edit price and oil %</p>
      <div className="mb-3 grid grid-cols-3 gap-2">
        <Field label="50 ml ₹" value={p50} onChange={setP50} />
        <Field label="100 ml ₹" value={p100} onChange={setP100} />
        <Field label="Oil %" value={pct} onChange={setPct} invalid={!pctOk && pct !== ''} />
      </div>
      <p className={`mb-4 text-[13px] ${!pctOk ? 'font-medium text-warn' : 'text-muted'}`}>
        {!pctOk
          ? 'Oil % must be between 1 and 100.'
          : 'Changing oil % affects future sales only. Past sales keep the rate that applied at the time.'}
      </p>
      {err && <p className="mb-3 text-[13px] text-warn" role="alert">{err}</p>}
      <div className="grid grid-cols-2 gap-2">
        <button onClick={onCancel} className={`h-12 ${secondary}`}>Cancel</button>
        <button onClick={save} disabled={busy || !pctOk} className={`h-12 ${primary}`}>
          {busy ? 'Saving…' : 'Save changes'}
        </button>
      </div>
    </section>
  );
}

function Field({ label: text, value, onChange, invalid, suffix }) {
  const id = useId();
  return (
    <div>
      <label htmlFor={id} className="mb-1.5 block text-[11px] font-medium uppercase tracking-[0.14em] text-muted">
        {text}
      </label>
      <div className={`flex items-center rounded-lg border bg-surface transition-colors focus-within:border-accent-deep ${
        invalid ? 'border-warn' : 'border-line'
      }`}>
        <input
          id={id} type="tel" inputMode="decimal" value={value}
          onChange={(e) => onChange(e.target.value.replace(/[^\d.]/g, ''))}
          className="min-w-0 flex-1 bg-transparent px-3 py-3 text-base tabular-nums outline-none"
        />
        {suffix && <span className="pr-3 text-[15px] text-muted">{suffix}</span>}
      </div>
    </div>
  );
}

/* -------------------------------------------------------------- add form */
// Stays open after saving. A delivery can bring five new fragrances and
// navigating back four times is exactly the friction to avoid. The green
// confirmation matters — cleared fields alone read as "did that work?" and
// people add the same thing twice.
function AddFragrance({ onDone, onGoTo }) {
  const nameId = useId();
  const [name, setName] = useState('');
  const [p50, setP50] = useState('650');   // placeholder defaults, see lib/supabase.js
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
  const pctOk = Number(pct) > 0 && Number(pct) <= 100;

  async function add() {
    if (!name.trim() || dupe || !pctOk) return;
    setBusy(true); setErr('');
    const { data, error } = await supabase.from('fragrances').insert({
      name: name.trim(),
      price_50: p50 ? Number(p50) : null,
      price_100: p100 ? Number(p100) : null,
      oil_pct: Number(pct),
    }).select('id,name,oil_pct,price_50,price_100,active').single();

    if (error) { setErr(plainError(error)); setBusy(false); return; }

    let stockNote = '';
    if (stock) {
      const { data: auth } = await supabase.auth.getUser();
      const { error: sErr } = await supabase.from('oil_movements').insert({
        fragrance_id: data.id, delta_ml: Number(stock), reason: 'opening',
        created_by: auth?.user?.id ?? null,
      });
      // The fragrance exists either way; say which half failed so the oil is
      // added from the list rather than the fragrance added twice.
      if (sErr) stockNote = ' The opening stock did not save — add it from the list.';
    }

    setAdded((a) => [{ id: data.id, name: data.name, p50, p100, stock: stockNote ? '' : stock }, ...a]);
    setExisting((e) => [...e, data]);
    setFlash(`Added ${data.name}.${stockNote}`);
    setName(''); setStock(''); setForce(false);
    setBusy(false);
  }

  async function reactivate(f) {
    setBusy(true); setErr('');
    const { data, error } = await supabase
      .from('fragrances').update({ active: true }).eq('id', f.id).select('id');
    setBusy(false);
    if (error || !data?.length) { setErr(error ? plainError(error) : 'Not saved.'); return; }
    onGoTo(f.id);
  }

  return (
    <div className="space-y-4">
      <header className="flex items-center justify-between gap-3">
        <h1 className="text-[22px] font-semibold tracking-tight">Add fragrance</h1>
        <button onClick={onDone} className={`h-12 px-5 ${secondary}`}>Done</button>
      </header>

      {flash && (
        <p role="status" className="rounded-lg border border-ok/30 bg-ok/10 px-4 py-3 text-[14px] font-medium text-ok">
          {flash}
        </p>
      )}
      {err && <p role="alert" className="rounded-lg border border-warn bg-warn/10 px-4 py-3 text-[14px] text-warn">{err}</p>}

      <div>
        <label htmlFor={nameId} className={label}>Fragrance name</label>
        <input
          id={nameId}
          value={name}
          onChange={(e) => { setName(e.target.value); setFlash(''); setForce(false); }}
          placeholder="e.g. Musk Abiyad" autoFocus
          className={`${input} py-3.5 ${dupe ? 'border-accent-deep!' : ''}`}
        />
      </div>

      {dupe && (
        <div className="rounded-xl border border-accent-line bg-accent-tint p-3.5">
          <p className="mb-0.5 text-[15px] font-semibold text-accent-deep">
            {dupe.active === false ? 'This exists, but is deactivated' : 'This already exists'}
          </p>
          <p className="mb-3.5 text-[13px] tabular-nums text-muted">
            {rupees(dupe.price_50)} / {rupees(dupe.price_100)} · {dupe.oil_pct}% oil
          </p>
          {dupe.active === false ? (
            <button onClick={() => reactivate(dupe)} disabled={busy} className={`mb-2 h-12 w-full ${primary}`}>
              Reactivate it
            </button>
          ) : (
            <button onClick={() => onGoTo(dupe.id)} className={`mb-2 h-12 w-full ${primary}`}>
              Open it in the list
            </button>
          )}
          <button onClick={() => setForce(true)} className={`h-12 w-full ${secondary}`}>
            Add as a separate fragrance
          </button>
        </div>
      )}

      <div className={dupe ? 'pointer-events-none opacity-40' : ''}>
        <div className="mb-3.5 grid grid-cols-2 gap-3">
          <Field label="Price 50 ml" value={p50} onChange={setP50} suffix="₹" />
          <Field label="Price 100 ml" value={p100} onChange={setP100} suffix="₹" />
        </div>
        <div className="mb-1.5 grid grid-cols-2 gap-3">
          <Field label="Oil %" value={pct} onChange={setPct} suffix="%" invalid={!pctOk} />
          <Field label="Oil you have" value={stock} onChange={setStock} suffix="ml" />
        </div>
        <p className={`mb-5 text-[13px] ${pctOk ? 'text-muted' : 'font-medium text-warn'}`}>
          {pctOk
            ? 'Include what’s in storage. Approximate is fine.'
            : 'Oil % must be between 1 and 100.'}
        </p>
        <button
          onClick={add} disabled={busy || !name.trim() || !pctOk}
          className={`h-14 w-full ${primary} text-[17px]!`}
        >
          {busy ? 'Adding…' : 'Add fragrance'}
        </button>
      </div>

      {added.length > 0 && (
        <section>
          <p className={label}>Added just now · {added.length}</p>
          <div className="rounded-xl border border-line bg-surface">
            {added.map((a, i) => (
              <div key={a.id} className={`flex items-baseline justify-between gap-3 p-3 ${
                i < added.length - 1 ? 'border-b border-line' : ''}`}>
                <span className="text-[15px]">{a.name}</span>
                <span className="text-[13px] tabular-nums text-muted">
                  {rupees(a.p50)} / {rupees(a.p100)}{a.stock ? ` · ${ml(Number(a.stock))}` : ''}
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
function ReportLoss({ rows, onDone, onCancel }) {
  const ids = { f: useId(), a: useId(), n: useId() };
  const [fragranceId, setFragranceId] = useState('');
  const [amount, setAmount] = useState('');
  const [reason, setReason] = useState('');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');

  const chosen = rows.find((r) => r.id === fragranceId);
  // A warning, not a block: the estimate drifts, and a real loss must still be
  // recordable when the number on screen is too low.
  const overStock = chosen && !chosen.missing_restock && Number(amount) > Number(chosen.oil_ml);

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
    if (error) setErr(plainError(error));
    else onDone(`Loss recorded: ${ml(Number(amount))} of ${chosen?.name || 'fragrance'}, ${reason}.`);
  }

  return (
    <div className="space-y-4">
      <header className="flex items-center justify-between gap-3">
        <h1 className="text-[22px] font-semibold tracking-tight">Report a loss</h1>
        <button onClick={onCancel} className={`h-12 px-5 ${secondary}`}>Cancel</button>
      </header>

      {err && <p role="alert" className="rounded-lg border border-warn bg-warn/10 px-4 py-3 text-[14px] text-warn">{err}</p>}

      <div>
        <label htmlFor={ids.f} className={label}>Fragrance</label>
        <select
          id={ids.f} value={fragranceId} onChange={(e) => setFragranceId(e.target.value)}
          className={`${input} py-3.5`}
        >
          <option value="">Choose…</option>
          {rows.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
        </select>
        {chosen && (
          <p className="mt-1.5 text-[13px] tabular-nums text-muted">In stock: {stockText(chosen)}</p>
        )}
      </div>

      <div>
        <label htmlFor={ids.a} className={label}>How much was lost</label>
        <div className={`flex items-center rounded-lg border bg-surface px-4 transition-colors focus-within:border-accent-deep ${
          overStock ? 'border-warn' : 'border-line'
        }`}>
          <input
            id={ids.a} type="tel" inputMode="numeric" value={amount}
            onChange={(e) => setAmount(e.target.value.replace(/\D/g, ''))}
            className="w-full bg-transparent py-3.5 text-base tabular-nums outline-none"
          />
          <span className="text-[15px] text-muted">ml</span>
        </div>
        {overStock && (
          <p className="mt-1.5 text-[13px] font-medium text-warn">
            That is more than the estimated stock. Check the amount — it can still be recorded.
          </p>
        )}
      </div>

      <div>
        <p className={label}>What happened</p>
        <div className="grid grid-cols-2 gap-2">
          {LOSS_REASONS.map((r) => (
            <button
              key={r} onClick={() => setReason(r)} aria-pressed={reason === r}
              className={`h-12 capitalize ${toggle(reason === r)}`}
            >
              {r}
            </button>
          ))}
        </div>
      </div>

      <div>
        <label htmlFor={ids.n} className="sr-only">Note</label>
        <input
          id={ids.n} value={note} onChange={(e) => setNote(e.target.value)}
          placeholder="Note (optional)"
          className={`${input} py-3.5`}
        />
      </div>

      <p className="text-[13px] text-muted">
        This is recorded with your name and shown to the owner.
      </p>

      <button
        onClick={submit} disabled={busy || !fragranceId || !amount || !reason}
        className={`h-14 w-full ${primary} text-[17px]!`}
      >
        {busy ? 'Saving…' : 'Report loss'}
      </button>
    </div>
  );
}
