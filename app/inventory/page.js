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
// Two layouts. Under 1120px: a list, with details in a bottom sheet. At or
// above it: a table plus a side panel that stays open while you work down the
// list. Built from components/ui.js.

'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { supabase } from '../../lib/supabase';
import {
  Badge, Banner, Button, Card, Choice, EmptyState, Field, IconButton, List, ListRow, PageHeader,
  SectionHeader, Segmented, Select, Sheet, TextInput,
} from '../../components/ui';
import { IconClose, IconPlus, IconSearch } from '../../components/icons';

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
  s.missing_restock ? 'Needs correcting'
    : s.unit === 'pcs' ? `${count(s.qty)} left`
    : `${ml(s.qty)} approx`;
const supplyAmount = (n, unit) =>
  unit === 'pcs' ? `${count(n)} bottle${n === 1 ? '' : 's'}` : ml(n);

const stockText = (r) => r.missing_restock ? 'Needs correcting' : `${ml(r.oil_ml)} approx`;

// Staff see this with stock in their hands: say what happened, and that the
// thing they meant to record is not recorded.
function plainError(e) {
  const msg = e?.message || String(e || '');
  if ((typeof navigator !== 'undefined' && !navigator.onLine) || /fetch|network/i.test(msg)) {
    return 'No internet connection — nothing was saved. Try again when you are back online.';
  }
  return `Not saved (${msg || 'unknown error'}). Try again.`;
}

// Low is said in words as well as colour: colour alone is invisible to some
// people and ambiguous to everyone else.
const LowBadge = () => <Badge tone="critical">Low</Badge>;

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
      ? 'Prices, sales counts or recent changes didn’t load. Stock levels are current.'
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
      <div className="desk:h-screen desk:overflow-y-auto desk:p-6">
        <div className="desk:mx-auto desk:max-w-5xl desk:*:max-w-2xl">
          <AddFragrance onDone={() => { setMode(null); load(); }} onGoTo={goTo} />
        </div>
      </div>
    );
  }
  if (mode === 'loss') {
    return (
      <div className="desk:h-screen desk:overflow-y-auto desk:p-6">
        <div className="desk:mx-auto desk:max-w-5xl desk:*:max-w-2xl">
          <ReportLoss
            rows={rows}
            onCancel={() => setMode(null)}
            onDone={(msg) => { setMode(null); setNotice(msg); load(); }}
          />
        </div>
      </div>
    );
  }

  const segments = (
    <Segmented
      label="Show" value={view} onChange={changeView} className="w-full desk:w-auto"
      options={[
        ['low', `Low stock · ${lowRows.length + lowSupplies.length}`],
        ['all', `All · ${rows.length}`],
        ...(suppliesReady ? [['supplies', `Supplies · ${supplies.length}`]] : []),
      ]}
    />
  );

  const searchInput = (
    <TextInput
      prefix={<IconSearch size={18} />} value={query} onChange={(e) => setQuery(e.target.value)}
      aria-label="Search all fragrances" placeholder="Search all fragrances"
    />
  );

  const movementList = (list, nameOf, deltaOf, amountOf) => (
    <Card padded={false}>
      <ul className="divide-y divide-border">
        {list.slice(0, 6).map((a) => (
          <li key={a.id} className="flex items-baseline justify-between gap-3 px-4 py-2.5 text-body-sm">
            <span className="min-w-0">
              {nameOf(a)}{' '}
              <span className={`font-medium tabular-nums ${deltaOf(a) < 0 ? 'text-critical-fg' : 'text-success-fg'}`}>
                {deltaOf(a) > 0 ? '+' : ''}{amountOf(a)}
              </span>
              {a.note && <span className="text-fg-muted"> · {a.note}</span>}
            </span>
            <span className="shrink-0 text-small text-fg-muted tabular-nums">{a.staff_name} · {shortDate(a.created_at)}</span>
          </li>
        ))}
      </ul>
    </Card>
  );

  const activityList = activity.length > 0 && (
    <section>
      <SectionHeader title="Recent stock changes" />
      {movementList(activity, (a) => a.fragrance_name, (a) => a.delta_ml, (a) => ml(a.delta_ml))}
    </section>
  );

  const supplyActivityList = supplyActivity.length > 0 && (
    <section>
      <SectionHeader title="Recent supply changes" />
      {movementList(supplyActivity, (a) => a.supply_name, (a) => a.delta, (a) => supplyAmount(a.delta, a.unit))}
    </section>
  );

  const stockCell = (text, low) => (
    <span className={`text-body-sm tabular-nums ${low ? 'font-medium text-critical-fg' : 'text-fg-secondary'}`}>{text}</span>
  );

  // Phone rows.
  const supplyList = (list) => (
    <List>
      {list.map((s) => (
        <ListRow
          key={s.id} onClick={() => pickSupply(s)} title={s.name}
          trailing={<>{stockCell(supplyQty(s), isLowSupply(s))}{isLowSupply(s) && <LowBadge />}</>}
        />
      ))}
    </List>
  );

  // The measuring window grows with history until it reaches 30 days, so the
  // column heading has to say what it actually covers rather than claim 30.
  const windowDays = Math.round(Number(supplies[0]?.window_days) || 30);

  const th = 'px-4 py-2.5 text-small font-medium text-fg-secondary whitespace-nowrap';
  const td = 'px-4 py-3 text-body-sm tabular-nums whitespace-nowrap';
  // With a panel open on a narrower desktop, the columns the panel repeats go.
  const extra = panelOpen ? 'hidden min-[1400px]:table-cell' : '';

  const rowButton = (text, onClick, selected) => (
    <button
      type="button" onClick={(e) => { e.stopPropagation(); onClick(); }} aria-expanded={selected}
      className="text-left font-medium text-fg underline-offset-4 outline-none focus-visible:underline"
    >
      {text}
    </button>
  );

  const rowCls = (selected) =>
    `cursor-pointer transition-colors ${selected ? 'bg-pressed' : 'hover:bg-hover active:bg-pressed'}`;

  const supplyTable = (list) => (
    <Card padded={false} className="overflow-x-auto">
      <table className="w-full border-collapse">
        <thead>
          <tr className="border-b border-border bg-subtle/60">
            <th className={`${th} text-left`}>Item</th>
            <th className={`${th} text-right`}>Stock</th>
            <th className={`${th} text-right ${extra}`}>Used · {windowDays} days</th>
            <th className={`${th} text-right`}>Restocked</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-border">
          {list.map((s) => (
            <tr key={s.id} onClick={() => pickSupply(s)} className={rowCls(openSupply?.id === s.id)}>
              <td className="px-4 py-3 text-body-sm">
                <span className="flex items-center gap-2">
                  {rowButton(s.name, () => pickSupply(s), openSupply?.id === s.id)}
                  {isLowSupply(s) && <LowBadge />}
                </span>
              </td>
              <td className={`${td} text-right`}>{stockCell(supplyQty(s), isLowSupply(s))}</td>
              <td className={`${td} text-right text-fg-muted ${extra}`}>{supplyAmount(s.used_window || 0, s.unit)}</td>
              <td className={`${td} text-right text-fg-muted`}>
                {lastSupplyRestock[s.id] ? shortDate(lastSupplyRestock[s.id]) : 'Never'}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </Card>
  );

  const banners = (partialError || notice) && (
    <div className="space-y-2">
      {partialError && <Banner tone="warning" title="Some details didn’t load">{partialError}</Banner>}
      {notice && <Banner tone="success" title={notice} />}
    </div>
  );

  // Loading and failure are their own states: "Nothing is running low" is only
  // ever said after stock has actually loaded.
  const notReady = status === 'loading' ? (
    <Card><p role="status" className="py-6 text-center text-body-sm text-fg-muted">Checking stock…</p></Card>
  ) : status === 'failed' ? (
    <Banner tone="critical" title="Couldn’t load stock" action={<Button size="sm" onClick={retry}>Retry</Button>}>
      {loadError}
    </Banner>
  ) : null;

  const empty = (
    <Card padded={false}>
      {q
        ? <EmptyState title={`No fragrance matches “${query.trim()}”`}>Check the spelling, or add it as a new fragrance.</EmptyState>
        : view === 'low'
          ? <EmptyState title="No fragrance is running low">Every fragrance has enough oil for the next few weeks.</EmptyState>
          : <EmptyState title="No fragrances yet" />}
    </Card>
  );

  const lossButton = (
    <Button onClick={() => { setNotice(''); setMode('loss'); }}>Report a loss</Button>
  );

  const addButton = canManage && (
    <Button tone="primary" icon={IconPlus} onClick={() => { setNotice(''); setMode('add'); }}>
      Add<span className="hidden desk:inline">&nbsp;fragrance</span>
    </Button>
  );

  // Owner-only, and only in All: bringing one back is rare, and it must never
  // crowd the Low stock answer.
  const inactiveSection = canManage && view === 'all' && !q && inactive.length > 0 && (
    <InactiveList list={inactive} onChanged={load} />
  );

  const stockPanel = (variant) => openRow && (
    <StockSheet
      row={openRow} variant={variant} meta={meta[openRow.id]} low={isLow(openRow)}
      sold={sold[openRow.id] || 0} lastRestock={lastRestock[openRow.id]}
      canManage={canManage}
      onClose={() => setSheet(null)} onChanged={load}
      onDeactivated={(name) => { setSheet(null); setNotice(`${name} deactivated.`); load(); }}
    />
  );
  const supplyPanel = (variant) => openSupply && (
    <SupplySheet
      row={openSupply} variant={variant} low={isLowSupply(openSupply)}
      lastRestock={lastSupplyRestock[openSupply.id]}
      onClose={() => setSupplyOpen(null)} onChanged={load}
    />
  );

  // =========================================================================
  return (
    <>
      {/* ================= phone: list =================================== */}
      <div className="space-y-5 desk:hidden">
        <PageHeader title="Inventory" actions={addButton} />

        {banners}
        {segments}

        {notReady || (view === 'supplies' ? (
          <>
            {supplyList(supplies)}
            {supplyActivityList}
          </>
        ) : (
          <>
            {searchInput}

            {shown.length === 0 ? empty : (
              <List>
                {shown.map((r) => (
                  <ListRow
                    key={r.id} onClick={() => pickFragrance(r)} title={r.name}
                    subtitle={`${sold[r.id] || 0} sold in ${SOLD_DAYS} days`}
                    trailing={<>{stockCell(stockText(r), isLow(r))}{isLow(r) && <LowBadge />}</>}
                  />
                ))}
              </List>
            )}

            {/* A low supply belongs in the answer to "do I need to order". */}
            {view === 'low' && !q && lowSupplies.length > 0 && (
              <section>
                <SectionHeader title="Supplies running low" count={lowSupplies.length} />
                {supplyList(lowSupplies)}
              </section>
            )}

            {inactiveSection}

            <div className="[&>button]:w-full">{lossButton}</div>

            {activityList}
          </>
        ))}

        {stockPanel('sheet')}
        {supplyPanel('sheet')}
      </div>

      {/* ================= desktop: table + side panel =================== */}
      <div className="hidden h-screen desk:flex">
        <div className="min-w-0 flex-1 overflow-y-auto p-6">
          {/* Capped so the numbers stay near the names they belong to. */}
          <div className="mx-auto max-w-5xl space-y-5">
            <PageHeader title="Inventory" actions={<>{lossButton}{addButton}</>} />

            {banners}

            <div className="flex items-center gap-3">
              {segments}
              {view !== 'supplies' && status === 'ready' && <div className="min-w-0 flex-1">{searchInput}</div>}
            </div>

            {notReady || (view === 'supplies' ? (
              <>
                {supplyTable(supplies)}
                {supplyActivityList}
              </>
            ) : (
              <>
                {shown.length === 0 ? empty : (
                  <Card padded={false} className="overflow-x-auto">
                    <table className="w-full border-collapse">
                      <thead>
                        <tr className="border-b border-border bg-subtle/60">
                          <th className={`${th} text-left`}>Fragrance</th>
                          <th className={`${th} text-right`}>Stock</th>
                          <th className={`${th} text-right ${extra}`}>50 ml</th>
                          <th className={`${th} text-right ${extra}`}>100 ml</th>
                          <th className={`${th} text-right ${extra}`}>Oil %</th>
                          <th className={`${th} text-right`}>Sold · {SOLD_DAYS} days</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-border">
                        {shown.map((r) => {
                          const m = meta[r.id] || {};
                          const selected = openRow?.id === r.id;
                          return (
                            <tr key={r.id} onClick={() => pickFragrance(r)} className={rowCls(selected)}>
                              <td className="px-4 py-3 text-body-sm">
                                <span className="flex items-center gap-2">
                                  {rowButton(r.name, () => pickFragrance(r), selected)}
                                  {isLow(r) && <LowBadge />}
                                </span>
                              </td>
                              <td className={`${td} text-right`}>{stockCell(stockText(r), isLow(r))}</td>
                              <td className={`${td} text-right text-fg-muted ${extra}`}>{rupees(m.price_50)}</td>
                              <td className={`${td} text-right text-fg-muted ${extra}`}>{rupees(m.price_100)}</td>
                              <td className={`${td} text-right text-fg-muted ${extra}`}>
                                {m.oil_pct === undefined ? '—' : `${m.oil_pct}%`}
                              </td>
                              <td className={`${td} text-right font-medium`}>{sold[r.id] || 0}</td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </Card>
                )}

                {view === 'low' && !q && lowSupplies.length > 0 && (
                  <section>
                    <SectionHeader title="Supplies running low" count={lowSupplies.length} />
                    {supplyTable(lowSupplies)}
                  </section>
                )}

                {inactiveSection}
                {activityList}
              </>
            ))}
          </div>
        </div>

        {stockPanel('panel')}
        {supplyPanel('panel')}
      </div>
    </>
  );
}

/* ------------------------------------------------------------ panel chrome */
// variant 'sheet' is the phone's bottom sheet; 'panel' is the desktop side
// column. Both close with the close icon and with Escape.
function Panel({ variant, title, onClose, children }) {
  const closeRef = useRef(onClose);
  useEffect(() => { closeRef.current = onClose; });

  useEffect(() => {
    if (variant !== 'panel') return undefined;   // Sheet handles its own Escape
    const onKey = (e) => { if (e.key === 'Escape') closeRef.current(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [variant]);

  if (variant === 'sheet') return <Sheet title={title} onClose={onClose}>{children}</Sheet>;

  return (
    <aside aria-label={title} className="flex w-[380px] shrink-0 flex-col border-l border-border bg-card">
      <div className="flex min-h-[72px] items-center gap-2 border-b border-border pl-5 pr-3">
        <h2 className="min-w-0 flex-1 truncate text-title font-semibold">{title}</h2>
        <IconButton icon={IconClose} label="Close" onClick={onClose} />
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto px-5 py-5">{children}</div>
    </aside>
  );
}

function StockLine({ text, low }) {
  return (
    <div className="mb-5 flex items-center gap-2">
      <span className={`text-body-sm tabular-nums ${low ? 'font-medium text-critical-fg' : 'text-fg-secondary'}`}>{text}</span>
      {low && <Badge tone="critical">Running low</Badge>}
    </div>
  );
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

/* --------------------------------------------------------------- add stock */
// Choose, then commit. A preset or a typed amount only selects; the button that
// saves says exactly what it will record. A mis-tap on +1000 or a double tap on
// a slow network used to write a permanent row nobody but the owner could undo.
function AddStock({ heading, help, presets, unit, targetName, onAdd }) {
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
    <section className="mb-6 space-y-3">
      <div>
        <p className="text-body-sm font-semibold">{heading}</p>
        {help && <p className="mt-0.5 text-small text-fg-muted">{help}</p>}
      </div>

      <div className="grid grid-cols-3 gap-2">
        {presets.map((p) => (
          <Choice
            key={p} selected={picked === p && !custom} className="tabular-nums"
            onClick={() => { setPicked(picked === p && !custom ? null : p); setCustom(''); setDone(''); }}
          >
            {count(p)}
          </Choice>
        ))}
      </div>

      <TextInput
        type="tel" inputMode="numeric" value={custom} suffix={unitName}
        aria-label={`Other amount in ${unitName}`} placeholder="Other amount"
        onChange={(e) => { setCustom(e.target.value.replace(/\D/g, '')); setDone(''); }}
      />

      {err && <Banner tone="critical" title="Not added">{err}</Banner>}
      {done && <Banner tone="success" title={done} />}

      <Button tone="primary" size="lg" block onClick={commit} disabled={!amount || busy}>
        {busy ? 'Adding…' : amount ? `Add ${supplyAmount(amount, unit)}` : 'Choose an amount'}
      </Button>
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
      <StockLine text={supplyQty(row)} low={low} />
      {row.missing_restock && <NeedsCorrecting />}

      <AddStock
        heading={opening ? 'What you have now' : 'Add stock'}
        help={opening
          ? 'Approximate is fine. Count what is on the shelf today — sales made before this was set up are not in the running total.'
          : null}
        presets={SUPPLY_PRESETS[row.kind] || []}
        unit={row.unit} targetName={row.name} onAdd={addStock}
      />

      <dl className="divide-y divide-border border-y border-border">
        <Detail
          label={`Used in last ${Math.round(Number(row.window_days) || 30)} days`}
          value={supplyAmount(row.used_window || 0, row.unit)}
        />
        <Detail label="Last restocked" value={lastRestock ? shortDate(lastRestock) : 'Never'} />
      </dl>
    </Panel>
  );
}

function NeedsCorrecting() {
  return (
    <Banner tone="warning" title="Stock needs correcting" className="mb-5">
      The estimate went below zero, so a delivery wasn’t recorded. Add that delivery below and the level corrects itself.
    </Banner>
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
      <StockLine text={stockText(row)} low={low} />
      {row.missing_restock && <NeedsCorrecting />}

      {editing ? (
        <EditFragrance
          row={row} onCancel={() => setEditing(false)}
          onSaved={() => { setEditing(false); onChanged(); }}
        />
      ) : (
        <>
          <AddStock heading="Add stock" presets={PRESETS} unit="ml" targetName={row.name} onAdd={addOil} />

          <dl className="mb-6 divide-y divide-border border-y border-border">
            <Detail label="Price 50 ml" value={rupees(meta?.price_50)} />
            <Detail label="Price 100 ml" value={rupees(meta?.price_100)} />
            <Detail label="Oil concentration" value={meta?.oil_pct == null ? '—' : `${meta.oil_pct}%`} />
            <Detail label={`Sold in ${SOLD_DAYS} days`} value={`${sold} bottle${sold === 1 ? '' : 's'}`} />
            <Detail label="Last restocked" value={lastRestock ? shortDate(lastRestock) : 'Never'} />
          </dl>

          {canManage && (
            <section className="space-y-2">
              <p className="text-body-sm font-semibold">Manage</p>
              {err && <Banner tone="critical" title="Not saved">{err}</Banner>}
              <Button block onClick={() => setEditing(true)}>Edit price and oil %</Button>
              {!confirming ? (
                <Button tone="destructive-soft" block onClick={() => setConfirming(true)}>Deactivate</Button>
              ) : (
                <div className="space-y-3 rounded-control bg-subtle p-3">
                  <p className="text-body-sm">
                    {row.name} stops appearing on the bill. Its sales and stock history stay, and you can bring it back from All.
                  </p>
                  <div className="grid grid-cols-2 gap-2">
                    <Button block onClick={() => setConfirming(false)}>Keep it</Button>
                    <Button tone="destructive" block onClick={deactivate} disabled={busy}>
                      {busy ? 'Saving…' : 'Deactivate'}
                    </Button>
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
      <SectionHeader title="Deactivated" count={list.length} />
      {err && <Banner tone="critical" title="Not saved" className="mb-2">{err}</Banner>}
      <List>
        {list.map((f) => (
          <ListRow
            key={f.id} title={<span className="text-fg-secondary">{f.name}</span>}
            trailing={
              <Button size="sm" onClick={() => reactivate(f)} disabled={busyId === f.id}>
                {busyId === f.id ? 'Saving…' : 'Reactivate'}
              </Button>
            }
          />
        ))}
      </List>
    </section>
  );
}

/* ------------------------------------------------------------------- edit */
// A numeric field with a unit drawn beside it.
function NumField({ label, value, onChange, prefix, suffix, error, help, integer }) {
  return (
    <Field label={label} error={error} help={help}>
      {(p) => (
        <TextInput
          {...p} type="tel" inputMode={integer ? 'numeric' : 'decimal'} prefix={prefix} suffix={suffix} value={value}
          onChange={(e) => onChange(e.target.value.replace(integer ? /\D/g : /[^\d.]/g, ''))}
        />
      )}
    </Field>
  );
}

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
    <section className="space-y-4">
      <p className="text-body-sm font-semibold">Edit price and oil %</p>
      <div className="grid grid-cols-2 gap-3">
        <NumField label="50 ml" prefix="₹" value={p50} onChange={setP50} integer />
        <NumField label="100 ml" prefix="₹" value={p100} onChange={setP100} integer />
      </div>
      <NumField
        label="Oil concentration" suffix="%" value={pct} onChange={setPct}
        error={!pctOk && pct !== '' ? 'Oil % must be between 1 and 100.' : ''}
        help="Affects future sales only. Past sales keep the rate that applied at the time."
      />
      {err && <Banner tone="critical" title="Not saved">{err}</Banner>}
      <div className="grid grid-cols-2 gap-2">
        <Button block onClick={onCancel}>Cancel</Button>
        <Button tone="primary" block onClick={save} disabled={busy || !pctOk}>{busy ? 'Saving…' : 'Save changes'}</Button>
      </div>
    </section>
  );
}

/* -------------------------------------------------------------- add form */
// Stays open after saving. A delivery can bring five new fragrances and
// navigating back four times is exactly the friction to avoid. The green
// confirmation matters — cleared fields alone read as "did that work?" and
// people add the same thing twice.
function AddFragrance({ onDone, onGoTo }) {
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
      if (sErr) stockNote = ' The opening stock didn’t save — add it from the list.';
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
    <div className="space-y-5">
      <PageHeader title="Add fragrance" back={onDone} backLabel="Back to inventory" actions={<Button onClick={onDone}>Done</Button>} />

      {flash && <Banner tone="success" title={flash} />}
      {err && <Banner tone="critical" title="Not added">{err}</Banner>}

      <Card className="space-y-4">
        <Field label="Fragrance name">
          {(p) => (
            <TextInput
              {...p} value={name} autoFocus placeholder="e.g. Musk Abiyad"
              onChange={(e) => { setName(e.target.value); setFlash(''); setForce(false); }}
            />
          )}
        </Field>

        {dupe && (
          <Banner
            tone="warning"
            title={dupe.active === false ? 'This exists, but is deactivated' : 'This already exists'}
            action={
              <div className="flex flex-wrap gap-2">
                {dupe.active === false
                  ? <Button size="sm" tone="primary" onClick={() => reactivate(dupe)} disabled={busy}>Reactivate it</Button>
                  : <Button size="sm" tone="primary" onClick={() => onGoTo(dupe.id)}>Open it</Button>}
                <Button size="sm" onClick={() => setForce(true)}>Add as a separate fragrance</Button>
              </div>
            }
          >
            <span className="tabular-nums">{rupees(dupe.price_50)} / {rupees(dupe.price_100)} · {dupe.oil_pct}% oil</span>
          </Banner>
        )}

        <fieldset disabled={!!dupe} className={`space-y-4 ${dupe ? 'opacity-40' : ''}`}>
          <div className="grid grid-cols-2 gap-3">
            <NumField label="Price 50 ml" prefix="₹" value={p50} onChange={setP50} integer />
            <NumField label="Price 100 ml" prefix="₹" value={p100} onChange={setP100} integer />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <NumField label="Oil %" suffix="%" value={pct} onChange={setPct} error={!pctOk ? 'Between 1 and 100.' : ''} />
            <NumField label="Oil you have" suffix="ml" value={stock} onChange={setStock} integer help="Approximate is fine." />
          </div>
          <Button tone="primary" size="lg" block onClick={add} disabled={busy || !name.trim() || !pctOk}>
            {busy ? 'Adding…' : 'Add fragrance'}
          </Button>
        </fieldset>
      </Card>

      {added.length > 0 && (
        <section>
          <SectionHeader title="Added just now" count={added.length} />
          <List>
            {added.map((a) => (
              <ListRow
                key={a.id} title={a.name}
                trailing={
                  <span className="text-small tabular-nums text-fg-muted">
                    {rupees(a.p50)} / {rupees(a.p100)}{a.stock ? ` · ${ml(Number(a.stock))}` : ''}
                  </span>
                }
              />
            ))}
          </List>
        </section>
      )}
    </div>
  );
}

/* ------------------------------------------------------------------- loss */
function ReportLoss({ rows, onDone, onCancel }) {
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
    <div className="space-y-5">
      <PageHeader title="Report a loss" back={onCancel} backLabel="Back to inventory" />

      {err && <Banner tone="critical" title="Not recorded">{err}</Banner>}

      <Card className="space-y-5">
        <Field label="Fragrance" help={chosen ? `In stock: ${stockText(chosen)}` : undefined}>
          {(p) => (
            <Select {...p} value={fragranceId} onChange={(e) => setFragranceId(e.target.value)}>
              <option value="">Choose a fragrance</option>
              {rows.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
            </Select>
          )}
        </Field>

        <div className="space-y-2">
          <NumField label="How much was lost" suffix="ml" value={amount} onChange={setAmount} integer />
          {overStock && (
            <Banner tone="warning" title="More than the estimated stock">Check the amount — it can still be recorded.</Banner>
          )}
        </div>

        <Field label="What happened">
          {() => (
            <div className="grid grid-cols-2 gap-2">
              {LOSS_REASONS.map((r) => (
                <Choice key={r} selected={reason === r} onClick={() => setReason(r)} className="capitalize">{r}</Choice>
              ))}
            </div>
          )}
        </Field>

        <Field label="Note" optional>
          {(p) => <TextInput {...p} value={note} onChange={(e) => setNote(e.target.value)} />}
        </Field>

        <div className="space-y-2">
          <Button tone="primary" size="lg" block onClick={submit} disabled={busy || !fragranceId || !amount || !reason}>
            {busy ? 'Saving…' : 'Report loss'}
          </Button>
          <p className="text-center text-small text-fg-muted">Recorded with your name and shown to the owner.</p>
        </div>
      </Card>
    </div>
  );
}
