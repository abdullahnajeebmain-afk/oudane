// FILE: oudane/app/sales/page.js
//
// One screen, split by role.
//   Staff: bills for Today or 7 days, read-only, may flag a bill for the owner.
//   Owner: today's figures and the cash close, then the same list for a chosen
//          range with discounts, flags and corrections, plus CSV export.
//
// Two zones, same order on both layouts: Today (one card, fixed to today) and
// Bills (range, flagged, search, range figures, the list). Every box uses the
// one `card` style so edges, corners and padding agree. Under 1120px the bill
// opens as a bottom sheet; at or above it, as a side panel — beside the table
// from 1360px, laid over it below that so the table keeps its width.
//
// "Today" is today in the shop (lib/shopTime.js, and v_dashboard in migration
// 013). The close is worked out from the same rows as the list under it, so the
// two can never disagree.
//
// Sales are insert-and-read only (migration 003). Nothing here edits a sale. A
// correction inserts NEW rows with NEGATIVE prices referencing the originals —
// the trigger sees reverses_sale_id and puts oil back only when returns_oil.
//
// No charts: at 3-4 bottles a day a trend line shows noise.

'use client';

import { useEffect, useMemo, useState } from 'react';
import { supabase } from '../../lib/supabase';
import { shopDate, shopDayStart, todayISO } from '../../lib/shopTime';

const RANGES = [['today', 'Today'], ['7', '7 days'], ['30', '30 days']];
// Staff look back a week — enough to find a bill a customer returns with.
// A display limit, not a security one: sales stay readable under RLS.
const STAFF_RANGES = RANGES.slice(0, 2);
// Staff pick a rough label — the owner opens the bill either way.
const FLAG_REASONS = [
  ['wrong_item', 'Wrong item', 'The fragrance or size billed is not what was sold'],
  ['wrong_price', 'Wrong price', 'The amount charged is wrong'],
  ['returned', 'Customer returned', 'The customer brought the bottle back'],
  ['not_made', 'Billed by mistake', 'Billed, but the perfume was never made'],
  ['other', 'Other', 'Say what happened in the note'],
];
// returnsOil is the point: once a perfume is mixed and bottled the oil cannot go
// back in the container. Only a sale never prepared returns it. 'other' is false
// — under-counting stock is the safer failure.
const REVERSAL_REASONS = [
  ['wrong_fragrance', 'Wrong fragrance', false],
  ['wrong_size',      'Wrong size',      false],
  ['wrong_price',     'Wrong price',     false],
  ['returned',        'Customer returned', false],
  ['not_made',        'Not made yet',    true],
  ['other',           'Other',           false],
];
const REASON_LABEL = Object.fromEntries(
  [...REVERSAL_REASONS, ...FLAG_REASONS, ['wrong_item', 'Wrong item']].map(([k, l]) => [k, l]));
const CAPTURE_TARGET = 60;   // below this, staff have stopped asking for numbers

const rupees = (n) => `₹${Number(n || 0).toLocaleString('en-IN')}`;
const clock = (d) => new Date(d).toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit', timeZone: 'Asia/Kolkata' });
const stamp = (d) => new Date(d).toLocaleString('en-IN', {
  day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', timeZone: 'Asia/Kolkata',
});
const plainError = (e, what) => {
  const msg = e?.message || '';
  if (/fetch|network/i.test(msg) || (typeof navigator !== 'undefined' && !navigator.onLine)) {
    return `No internet connection — ${what}. Try again when you are back online.`;
  }
  return `${what[0].toUpperCase()}${what.slice(1)} (${msg || 'unknown error'}). Try again.`;
};

const label = 'mb-2 block text-[11px] font-medium uppercase tracking-[0.14em] text-muted';
const secondary =
  'rounded-lg border border-line bg-surface text-[15px] font-medium text-text transition-colors hover:bg-surface-2';
const danger =
  'rounded-lg bg-warn text-[16px] font-semibold text-paper transition-colors disabled:bg-surface-2 disabled:text-muted';
const toggle = (on) =>
  `rounded-lg border text-[14px] transition-colors ${
    on ? 'border-text bg-text font-semibold text-paper' : 'border-line bg-surface font-medium text-text hover:bg-surface-2'
  }`;

// One line per bottle collapses to "Oud Muattar 50ml ×2". Reversed bottles keep
// their own entry so the table can strike them rather than hide the correction.
function itemsSummary(items) {
  const map = new Map();
  items.filter((it) => !it.is_reversal).forEach((it) => {
    const key = `${it.fragrance_name}|${it.size_ml}|${it.was_reversed ? 'r' : ''}`;
    map.set(key, (map.get(key) || 0) + 1);
  });
  return [...map.entries()].map(([key, n]) => {
    const [nm, sz, r] = key.split('|');
    return { label: `${nm} ${sz}ml${n > 1 ? ` ×${n}` : ''}`, reversed: r === 'r' };
  });
}

const customerLabel = (b) => b.customer_name || b.customer_phone || 'Walk-in';

// Rows come back one per bottle; group them into bills for display.
function groupBills(rows) {
  const map = new Map();
  rows.forEach((r) => {
    const key = r.bill_id || r.id;
    if (!map.has(key)) {
      map.set(key, {
        key, bill_number: r.bill_number, sold_at: r.sold_at, payment_mode: r.payment_mode,
        customer_name: r.customer_name, customer_phone: r.customer_phone,
        items: [], total: 0, bottles: 0, flagged: false, hasReversal: false,
      });
    }
    const b = map.get(key);
    b.items.push(r);
    b.total += Number(r.price);
    b.bottles += r.is_reversal ? -1 : 1;
    if (r.is_flagged) b.flagged = true;
    if (r.is_reversal) b.hasReversal = true;
  });
  return [...map.values()].sort((a, b) => new Date(b.sold_at) - new Date(a.sold_at));
}

// One card style for every box on the screen, so edges, corners and padding agree.
const card = 'rounded-xl border border-line bg-surface p-4';

export default function SalesPage() {
  // null until known, so the owner's three ranges don't appear after a jump.
  const [isOwner, setIsOwner] = useState(null);
  const [dash, setDash] = useState(null);
  const [rows, setRows] = useState([]);
  const [flags, setFlags] = useState([]);
  const [fragranceCount, setFragranceCount] = useState(0);
  const [range, setRange] = useState('today');
  const [onlyFlagged, setOnlyFlagged] = useState(false);
  const [openKey, setOpenKey] = useState(null);
  const [showTop, setShowTop] = useState(false);
  const [status, setStatus] = useState('loading');   // loading | ready | failed
  const [loadError, setLoadError] = useState('');
  // Tapping Cash or UPI on the Today card narrows the list to today's bills paid
  // that way — the list is the breakdown, so the card needs no list of its own.
  const [modeFilter, setModeFilter] = useState(null);   // null | 'cash' | 'upi'
  const [search, setSearch] = useState('');
  // Flagged bills whatever the range: "2 flagged" must never lead to an empty list.
  const [flaggedRows, setFlaggedRows] = useState([]);

  // The cached staff row (components/Nav.js) answers owner-or-not on first
  // paint; the fetch below confirms it.
  useEffect(() => {
    try {
      const cached = JSON.parse(sessionStorage.getItem('oudane.who') || 'null');
      if (cached) setIsOwner(!!cached.is_owner);
    } catch {}
  }, []);

  async function load({ quiet = false } = {}) {
    if (!quiet) setStatus('loading');
    const { data: sess } = await supabase.auth.getSession();
    const uid = sess?.session?.user?.id;
    let owner = false;
    if (uid) {
      const { data: st } = await supabase.from('staff').select('is_owner').eq('id', uid).maybeSingle();
      owner = !!st?.is_owner;
      setIsOwner(owner);
    }

    const effective = !owner && range === '30' ? '7' : range;
    const since = effective === 'today'
      ? shopDayStart()
      : new Date(Date.now() - Number(effective) * 864e5).toISOString();

    const [salesRes, dashRes, flagRes, fragRes] = await Promise.all([
      supabase.from('v_sales_enriched').select('*').gte('sold_at', since).order('sold_at', { ascending: false }),
      owner ? supabase.from('v_dashboard').select('*').single() : Promise.resolve({ data: null }),
      supabase.from('v_open_flags').select('*'),
      supabase.from('fragrances').select('id', { count: 'exact', head: true }).eq('active', true),
    ]);

    if (salesRes.error) {
      setLoadError(plainError(salesRes.error, 'sales could not be loaded'));
      setStatus('failed');
      return;
    }
    const openFlags = flagRes?.data || [];
    const flaggedNumbers = [...new Set(openFlags.map((f) => f.bill_number).filter(Boolean))];
    const flaggedRes = flaggedNumbers.length
      ? await supabase.from('v_sales_enriched').select('*').in('bill_number', flaggedNumbers)
      : { data: [] };

    setRows(salesRes.data || []);
    setDash(dashRes?.data || null);
    setFlags(openFlags);
    setFlaggedRows(flaggedRes.data || []);
    setFragranceCount(fragRes?.count ?? 0);
    setStatus('ready');
  }

  useEffect(() => { load(); }, [range]);

  const bills = useMemo(() => groupBills(rows), [rows]);
  const flaggedBills = useMemo(() => groupBills(flaggedRows), [flaggedRows]);

  // The open bill is looked up by key so it refreshes after a correction.
  const openBill = openKey
    ? bills.find((b) => b.key === openKey) || flaggedBills.find((b) => b.key === openKey) || null
    : null;
  const openFlag = openBill ? flags.find((f) => openBill.items.some((it) => it.id === f.sale_id)) : null;

  // Today's close, from the same rows as the list. Every range includes today,
  // so switching range never changes these numbers. Reversal rows carry the
  // original's payment mode and a negative price, so they net out by themselves.
  const today = todayISO();
  const close = useMemo(() => {
    const todays = bills.filter((b) => shopDate(new Date(b.sold_at)) === today);
    const pick = (mode) => {
      const list = todays.filter((b) => b.payment_mode === mode);
      return { list, total: list.reduce((s, b) => s + b.total, 0) };
    };
    return {
      todays, cash: pick('cash'), upi: pick('upi'),
      revenue: todays.reduce((s, b) => s + b.total, 0),
      bottles: todays.reduce((s, b) => s + b.bottles, 0),
    };
  }, [bills, today]);

  // Ranked by bottles sold in the visible range. Reversals excluded.
  const topFragrances = useMemo(() => {
    const c = {};
    rows.filter((r) => !r.is_reversal && !r.was_reversed)
      .forEach((r) => { c[r.fragrance_name] = (c[r.fragrance_name] || 0) + 1; });
    return Object.entries(c).sort((a, b) => b[1] - a[1]);
  }, [rows]);
  const soldBottles = topFragrances.reduce((s, [, n]) => s + n, 0);

  const average = useMemo(() => {
    const live = bills.filter((b) => b.bottles > 0);
    if (!live.length) return null;
    return {
      bill: Math.round(live.reduce((s, b) => s + b.total, 0) / live.length),
      bottles: (live.reduce((s, b) => s + b.bottles, 0) / live.length).toFixed(1),
    };
  }, [bills]);

  // What discounts gave away in the range: offers vs owner-approved prices.
  const discounts = useMemo(() => {
    const byOffer = {};
    let offers = 0, approved = 0, approvedBottles = 0, offerBottles = 0;
    rows.filter((r) => !r.is_reversal && !r.was_reversed
      && r.list_price != null && Number(r.price) < Number(r.list_price))
      .forEach((r) => {
        const off = Number(r.list_price) - Number(r.price);
        if (r.price_reason) { approved += off; approvedBottles += 1; }
        else if (r.offer_name) {
          offers += off; offerBottles += 1;
          const o = (byOffer[r.offer_name] ||= { off: 0, bottles: 0 });
          o.off += off; o.bottles += 1;
        }
      });
    return { offers, offerBottles, approved, approvedBottles,
      byOffer: Object.entries(byOffer).sort((a, b) => b[1].off - a[1].off) };
  }, [rows]);

  function exportCsv() {
    const head = ['Bill', 'Date', 'Customer', 'Phone', 'Fragrance', 'Size ml', 'Price', 'Normal price', 'Offer', 'Price note', 'Payment', 'Reversal'];
    const q = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
    const lines = rows.map((r) => [
      r.bill_number, stamp(r.sold_at), r.customer_name, r.customer_phone, r.fragrance_name,
      r.size_ml, r.price, r.list_price, r.offer_name,
      r.price_reason === 'owner_approved' ? 'owner approved' : '',
      r.payment_mode, r.is_reversal ? 'yes' : '',
    ].map(q).join(','));
    const blob = new Blob([[head.map(q).join(','), ...lines].join('\n')], { type: 'text/csv' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `oudane-sales-${today}.csv`;
    a.click();
    URL.revokeObjectURL(a.href);
  }

  const ranges = isOwner ? RANGES : STAFF_RANGES;
  const rangeLabel = RANGES.find(([k]) => k === range)[1].toLowerCase();
  const openFlagsCount = flags.length;

  // What the list shows: flagged bills (any date), or today's cash / UPI bills,
  // or the chosen range — then narrowed by the search box.
  const q = search.trim();
  const baseBills = onlyFlagged ? flaggedBills
    : modeFilter ? close[modeFilter].list
    : bills;
  const shownBills = q
    ? baseBills.filter((b) => String(b.bill_number || '').includes(q) || (b.customer_phone || '').includes(q))
    : baseBills;

  const captureLow = dash?.capture_rate_30d != null && Number(dash.capture_rate_30d) < CAPTURE_TARGET;

  function pickMode(mode) {
    setOnlyFlagged(false);
    setModeFilter(modeFilter === mode ? null : mode);
  }

  /* ---- pieces both layouts use ------------------------------------------ */

  const exportButton = isOwner && rows.length > 0 && (
    <button onClick={exportCsv} className={`h-12 shrink-0 px-4 ${secondary}`}>Export CSV</button>
  );

  const failedBox = status === 'failed' ? (
    <div role="alert" className="rounded-xl border-2 border-warn bg-warn/10 p-4">
      <p className="text-[15px] font-semibold text-warn">Couldn’t load sales</p>
      <p className="mt-1 text-[13px] text-text">{loadError}</p>
      <button onClick={() => load()} className={`mt-3 h-12 w-full ${secondary}`}>Retry</button>
    </div>
  ) : null;

  // ---- Today zone: one card, fixed to today whatever the range below ----
  // Revenue leads; Cash and UPI are the close. Tapping either filters the list.
  const todayCard = isOwner && status === 'ready' ? (
    <section aria-labelledby="today-h" className={`${card} desk:grid desk:grid-cols-3 desk:gap-4`}>
      <div className="desk:pr-2">
        <h2 id="today-h" className="text-[11px] font-medium uppercase tracking-[0.14em] text-muted">Today</h2>
        <p className="mt-1 text-[30px] font-semibold leading-tight tabular-nums">{rupees(close.revenue)}</p>
        <p className="text-[13px] tabular-nums text-muted">
          {close.bottles} bottle{close.bottles === 1 ? '' : 's'} · {close.todays.length} bill{close.todays.length === 1 ? '' : 's'}
          {dash && ` · ${rupees(dash.revenue_month)} this month`}
        </p>
      </div>
      <div className="mt-4 grid grid-cols-2 gap-3 border-t border-line pt-4 desk:col-span-2 desk:mt-0 desk:border-t-0 desk:pt-0">
        {[['cash', 'Cash', 'in the drawer'], ['upi', 'UPI', 'to the account']].map(([mode, title, note]) => {
          const on = modeFilter === mode;
          return (
            <button
              key={mode} onClick={() => pickMode(mode)} aria-pressed={on}
              className={`min-h-16 rounded-lg border px-3 py-2.5 text-left transition-colors ${
                on ? 'border-text bg-surface-2' : 'border-line bg-surface hover:bg-surface-2'
              }`}
            >
              <span className="flex items-baseline justify-between gap-2">
                <span className="text-[13px] font-medium text-muted">{title}</span>
                <span className="text-[13px] tabular-nums text-muted">
                  {close[mode].list.length} bill{close[mode].list.length === 1 ? '' : 's'}
                </span>
              </span>
              <span className="block text-[20px] font-semibold tabular-nums">{rupees(close[mode].total)}</span>
              <span className="block truncate text-[13px] text-muted">{on ? 'shown below' : note}</span>
            </button>
          );
        })}
      </div>
    </section>
  ) : null;

  // Only when it needs acting on. A healthy rate is not news.
  const captureWarning = isOwner && captureLow ? (
    <p role="status" className="flex min-h-12 items-center rounded-xl border border-warn/40 bg-warn/[0.06] px-4 py-2 text-[14px] text-warn">
      Only {dash.capture_rate_30d}% of sales had a phone number (30 days). Ask every customer.
    </p>
  ) : null;

  // ---- Bills zone ----
  const rangePicker = isOwner !== null && (
    <div
      className="grid gap-1 rounded-lg bg-surface-2 p-1"
      style={{ gridTemplateColumns: `repeat(${ranges.length}, minmax(0, 1fr))` }}
    >
      {ranges.map(([k, text]) => (
        <button
          key={k} aria-pressed={range === k && !modeFilter && !onlyFlagged}
          onClick={() => { setRange(k); setOnlyFlagged(false); setModeFilter(null); }}
          className={`min-h-11 rounded-md px-4 text-[14px] transition-colors ${
            range === k && !modeFilter && !onlyFlagged
              ? 'border border-line bg-surface font-semibold' : 'font-medium text-muted hover:text-text'
          }`}
        >
          {text}
        </button>
      ))}
    </div>
  );

  const flaggedToggle = openFlagsCount > 0 && (isOwner || flaggedBills.length > 0) ? (
    <button
      onClick={() => { setModeFilter(null); setOnlyFlagged(!onlyFlagged); }} aria-pressed={onlyFlagged}
      className={`h-12 shrink-0 rounded-lg border px-4 text-[15px] font-semibold transition-colors ${
        onlyFlagged ? 'border-warn bg-warn text-paper' : 'border-warn/40 bg-warn/[0.06] text-warn hover:bg-warn/10'
      }`}
    >
      Flagged · {openFlagsCount}
    </button>
  ) : null;

  const searchBox = (
    <div>
      <label htmlFor="bill-search" className="sr-only">Find a bill by bill number or phone</label>
      <input
        id="bill-search" type="tel" inputMode="numeric" value={search}
        onChange={(e) => setSearch(e.target.value.replace(/\D/g, ''))}
        placeholder="Find a bill: bill number or phone"
        className="h-12 w-full rounded-lg border border-line bg-surface px-4 text-base tabular-nums outline-none transition-colors focus:border-accent"
      />
    </div>
  );

  // Range figures, on the same card style and grid as everything else. They
  // follow the range picker above them and are hidden while a filter is on.
  const rangeCards = isOwner && status === 'ready' && !onlyFlagged && !modeFilter && rows.length > 0 ? (
    <div className="grid grid-cols-2 gap-3 desk:grid-cols-3">
      <button onClick={() => setShowTop(true)} className={`${card} text-left transition-colors hover:bg-surface-2`}>
        <span className="block text-[11px] font-medium uppercase tracking-[0.14em] text-muted">Top seller</span>
        <span className="mt-1 block truncate text-[17px] font-semibold leading-[1.45]">{topFragrances[0]?.[0] ?? '—'}</span>
        <span className="block text-[13px] tabular-nums text-muted">
          {topFragrances[0] ? `${topFragrances[0][1]} sold · ` : ''}<span className="font-medium text-text">See all</span>
        </span>
      </button>
      <div className={card}>
        <p className="text-[11px] font-medium uppercase tracking-[0.14em] text-muted">Average bill</p>
        <p className="mt-1 text-[20px] font-semibold leading-tight tabular-nums">{average ? rupees(average.bill) : '—'}</p>
        <p className="text-[13px] tabular-nums text-muted">{average ? `${average.bottles} bottles per bill` : 'no sales yet'}</p>
      </div>
      <div className={`${card} col-span-2 desk:col-span-1`}>
        <p className="text-[11px] font-medium uppercase tracking-[0.14em] text-muted">Discounts</p>
        <p className="mt-1 text-[20px] font-semibold leading-tight tabular-nums">
          {discounts.offers + discounts.approved > 0 ? `${rupees(discounts.offers + discounts.approved)} off` : 'None'}
        </p>
        <p className="truncate text-[13px] tabular-nums text-muted" title={discounts.byOffer.map(([n, v]) => `${n}: ${v.bottles}`).join(', ')}>
          {discounts.offers + discounts.approved > 0
            ? [
                discounts.offerBottles && `${discounts.offerBottles} by offers`,
                discounts.approvedBottles && `${discounts.approvedBottles} owner-approved`,
              ].filter(Boolean).join(' · ')
            : 'no bottles discounted'}
        </p>
      </div>
    </div>
  ) : null;

  // Says what the list is showing when it is not simply the chosen range.
  const listNote = onlyFlagged ? `Flagged bills, any date · ${shownBills.length}`
    : modeFilter ? `Today’s ${modeFilter === 'upi' ? 'UPI' : 'cash'} bills · ${rupees(close[modeFilter].total)}`
    : null;

  const listHeader = listNote ? (
    <div className="flex min-h-12 items-center justify-between gap-3">
      <p className="text-[14px] font-medium">{listNote}</p>
      <button onClick={() => { setOnlyFlagged(false); setModeFilter(null); }} className={`h-11 shrink-0 px-4 ${secondary}`}>
        Show all bills
      </button>
    </div>
  ) : null;

  const emptyText = q ? `No bill matches “${q}”.`
    : onlyFlagged ? 'No flagged bills.'
    : modeFilter ? `No ${modeFilter === 'upi' ? 'UPI' : 'cash'} bills today.`
    : 'No sales in this period.';

  const phoneRows = (
    <div className="overflow-hidden rounded-xl border border-line bg-surface">
      {status === 'loading' && <p role="status" className="p-5 text-center text-[14px] text-muted">Loading sales…</p>}
      {status === 'ready' && shownBills.length === 0 && <p className="p-5 text-center text-[14px] text-muted">{emptyText}</p>}
      {status === 'ready' && shownBills.map((b, i) => (
        <button
          key={b.key} onClick={() => setOpenKey(b.key)}
          className={`flex min-h-16 w-full items-center justify-between gap-3 px-4 py-3 text-left transition-colors hover:bg-surface-2 ${
            i < shownBills.length - 1 ? 'border-b border-line' : ''
          }`}
        >
          <span className="min-w-0">
            {/* Bill number first: it is what a returning customer holds. */}
            <span className="text-[15px] font-medium tabular-nums">
              {b.bill_number ? `#${b.bill_number} · ` : ''}{customerLabel(b)}
            </span>
            {b.flagged && (
              <span className="ml-2 rounded bg-warn/15 px-1.5 py-0.5 text-[12px] font-semibold text-warn">flagged</span>
            )}
            <span className="block truncate text-[13px] text-muted">
              {itemsSummary(b.items).map((it) => it.reversed ? `${it.label} (reversed)` : it.label).join(', ')}
            </span>
            <span className="block text-[13px] tabular-nums text-muted">
              {[b.payment_mode?.toUpperCase(), range === 'today' && !onlyFlagged ? clock(b.sold_at) : stamp(b.sold_at)].filter(Boolean).join(' · ')}
            </span>
          </span>
          <span className={`shrink-0 text-right text-[15px] font-semibold tabular-nums ${b.hasReversal ? 'text-muted' : ''}`}>
            {rupees(b.total)}
            {b.hasReversal && <span className="block text-[12px] font-medium text-warn">corrected</span>}
          </span>
        </button>
      ))}
    </div>
  );

  const billSheet = (variant) => openBill && (
    <BillSheet
      key={openBill.key} bill={openBill} isOwner={isOwner} flag={openFlag} variant={variant}
      onClose={() => setOpenKey(null)} onChanged={() => load({ quiet: true })}
    />
  );

  // =========================================================================
  return (
    <>
      {/* ================= phone: stacked ================================ */}
      <div className="space-y-5 desk:hidden">
        <h1 className="text-[22px] font-semibold tracking-tight">Sales</h1>

        {failedBox}
        {todayCard}
        {captureWarning}

        <section aria-label="Bills" className="space-y-3">
          <div className="flex gap-2">
            <div className="min-w-0 flex-1">{rangePicker}</div>
            {flaggedToggle}
          </div>
          {searchBox}
          {rangeCards}
          {listHeader}
          {phoneRows}
          {exportButton && <div className="[&>button]:w-full">{exportButton}</div>}
        </section>

        {billSheet('sheet')}
      </div>

      {/* ================= desktop: table + side panel =================== */}
      <div className="hidden h-screen desk:flex">
        <div className="min-w-0 flex-1 overflow-y-auto p-6">
          <div className="max-w-5xl space-y-5">
            <h1 className="text-[22px] font-semibold tracking-[-0.02em]">Sales</h1>

            {failedBox}
            {todayCard}
            {captureWarning}

            <section aria-label="Bills" className="space-y-3">
              <div className="flex flex-wrap items-center gap-2">
                <div className="w-[340px]">{rangePicker}</div>
                {flaggedToggle}
                <div className="min-w-[240px] flex-1">{searchBox}</div>
                {exportButton}
              </div>
              {rangeCards}
              {listHeader}

              <div className="overflow-x-auto rounded-xl border border-line bg-surface">
                {status === 'loading' && <p role="status" className="p-6 text-center text-[14px] text-muted">Loading sales…</p>}
                {status === 'ready' && shownBills.length === 0 && <p className="p-6 text-center text-[14px] text-muted">{emptyText}</p>}
                {status === 'ready' && shownBills.length > 0 && (
                  <table className="w-full table-fixed border-collapse">
                    <thead>
                      <tr>
                        {[['Bill', 'w-[10%]'], ['Customer', 'w-[22%]'], ['Items', ''], ['Payment', 'w-[10%]'], ['Time', 'w-[14%]']].map(([h, w]) => (
                          <th key={h} className={`${w} border-b border-line bg-paper px-4 py-2.5 text-left text-[11px] font-medium uppercase tracking-[0.14em] text-muted`}>{h}</th>
                        ))}
                        <th className="w-[12%] border-b border-line bg-paper px-4 py-2.5 text-right text-[11px] font-medium uppercase tracking-[0.14em] text-muted">Total</th>
                      </tr>
                    </thead>
                    <tbody>
                      {shownBills.map((b) => {
                        const selected = openKey === b.key;
                        const summary = itemsSummary(b.items);
                        return (
                          <tr
                            key={b.key} onClick={() => setOpenKey(b.key)}
                            className={`cursor-pointer border-b border-line last:border-b-0 ${selected ? 'bg-surface-2' : 'hover:bg-surface-2'}`}
                          >
                            <td className="px-4 py-3 text-[15px] tabular-nums">
                              {/* A real button so the bill opens from the keyboard too. */}
                              <button
                                onClick={(e) => { e.stopPropagation(); setOpenKey(b.key); }} aria-expanded={selected}
                                className="font-medium underline-offset-4 outline-none focus-visible:underline"
                              >
                                {b.bill_number ? `#${b.bill_number}` : 'Bill'}
                              </button>
                            </td>
                            <td className="truncate px-4 py-3 text-[15px]">
                              {customerLabel(b)}
                              {b.flagged && <span className="ml-2 rounded bg-warn/15 px-1.5 py-0.5 text-[12px] font-semibold text-warn">flagged</span>}
                            </td>
                            <td className="truncate px-4 py-3 text-[14px] text-muted" title={summary.map((it) => it.label).join(', ')}>
                              {summary.map((it, n, arr) => (
                                <span key={it.label} className={it.reversed ? 'line-through' : ''}>
                                  {it.label}{n < arr.length - 1 ? ', ' : ''}
                                </span>
                              ))}
                            </td>
                            <td className="px-4 py-3 text-[13px] font-medium text-muted">{b.payment_mode?.toUpperCase() || '—'}</td>
                            <td className="whitespace-nowrap px-4 py-3 text-[14px] tabular-nums text-muted">
                              {range === 'today' && !onlyFlagged ? clock(b.sold_at) : stamp(b.sold_at)}
                            </td>
                            <td className={`whitespace-nowrap px-4 py-3 text-right text-[15px] font-semibold tabular-nums ${b.hasReversal ? 'text-muted' : ''}`}>
                              {rupees(b.total)}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                )}
              </div>
            </section>
          </div>
        </div>

        {billSheet('panel')}
      </div>

      {showTop && (
        <TopFragrances
          list={topFragrances} sold={soldBottles} fragranceCount={fragranceCount}
          rangeLabel={rangeLabel} onClose={() => setShowTop(false)}
        />
      )}
    </>
  );
}



function useEscape(onClose) {
  useEffect(() => {
    const onKey = (e) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);
}

/* -------------------------------------------------------- top fragrances */
function TopFragrances({ list, sold, fragranceCount, rangeLabel, onClose }) {
  useEscape(onClose);
  const max = list[0]?.[1] || 1;
  const dead = Math.max(0, fragranceCount - list.length);

  return (
    <div className="fixed inset-0 z-40 flex items-end bg-text/40 desk:items-center desk:justify-center" onClick={onClose}>
      <div
        role="dialog" aria-modal="true" aria-label="What's selling"
        className="mx-auto max-h-[85vh] w-full max-w-md overflow-y-auto rounded-t-xl border-t border-line bg-surface px-4 pb-6 pt-4 md:max-w-2xl desk:max-w-lg desk:rounded-xl desk:border desk:px-5 desk:pt-5"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="mb-1 flex items-baseline justify-between">
          <h2 className="text-[19px] font-semibold">What’s selling</h2>
          <span className="text-[13px] text-muted">{rangeLabel}</span>
        </div>
        <p className="mb-5 text-[13px] tabular-nums text-muted">
          {sold} bottle{sold === 1 ? '' : 's'} across {list.length} fragrance{list.length === 1 ? '' : 's'}
        </p>

        {list.length === 0 ? (
          <p className="py-6 text-center text-[14px] text-muted">Nothing sold in this period.</p>
        ) : (
          <ol className="mb-4 divide-y divide-line rounded-lg border border-line">
            {list.map(([name, n], i) => (
              <li key={name} className="flex items-center gap-3 px-3.5 py-3">
                <span className="w-5 text-[13px] font-semibold tabular-nums text-muted">{i + 1}</span>
                <span className="min-w-0 flex-1 truncate text-[15px] font-medium">{name}</span>
                <span className="h-1.5 w-[80px] overflow-hidden rounded-full bg-surface-2" aria-hidden="true">
                  <span className="block h-full rounded-full bg-muted/60" style={{ width: `${Math.round((n / max) * 100)}%` }} />
                </span>
                <span className="w-7 text-right text-[14px] font-semibold tabular-nums">{n}</span>
              </li>
            ))}
          </ol>
        )}

        {/* Dead stock is money on a shelf, and nothing else in the app says so. */}
        {dead > 0 && (
          <p className="mb-4 rounded-lg border border-line bg-paper px-3.5 py-3 text-[13px] text-muted">
            <span className="font-semibold text-text">{dead} fragrance{dead === 1 ? '' : 's'}</span> sold nothing in this period.
          </p>
        )}

        <button onClick={onClose} className={`h-12 w-full ${secondary}`}>Close</button>
      </div>
    </div>
  );
}

/* ------------------------------------------------------------- bill sheet */
// variant 'sheet' is the phone's bottom sheet; 'panel' is the desktop side
// column. The bill opens read-only. The owner corrects it through one path:
// choose bottles (skipped for a one-bottle bill), choose a reason, confirm a
// button that names the bottles and the money.
function BillSheet({ bill, isOwner, flag, onClose, onChanged, variant = 'sheet' }) {
  // idle | select | reason | flag | dismiss | done
  const [step, setStep] = useState('idle');
  const [picked, setPicked] = useState(new Set());
  const [reason, setReason] = useState('');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [done, setDone] = useState('');
  useEscape(onClose);

  const live = bill.items.filter((it) => !it.is_reversal && !it.was_reversed);
  const target = live.filter((it) => picked.has(it.id));
  const targetTotal = target.reduce((s, it) => s + Number(it.price), 0);

  // One row per bottle. A reversal's negative row is folded into its original
  // line; it is only shown on its own when the original is outside the range.
  const originalIds = new Set(bill.items.filter((it) => !it.is_reversal).map((it) => it.id));
  const displayItems = bill.items.filter((it) => !it.is_reversal || !originalIds.has(it.reverses_sale_id));

  // Partly reversing a buy-X-get-Y bill can leave a free bottle standing after
  // the paid one goes back. Warn, and offer to include the whole bill.
  const offerWarning = target.length > 0 && target.length < live.length
    && live.some((it) => it.offer_kind === 'buy_x_get_y')
    ? live.find((it) => it.offer_kind === 'buy_x_get_y').offer_name : null;

  const scope = target.length === 1
    ? `${target[0].fragrance_name} ${target[0].size_ml}ml`
    : target.length === live.length ? `all ${target.length} bottles` : `${target.length} bottles`;

  function startCorrection() {
    setErr(''); setReason('');
    if (live.length === 1) { setPicked(new Set([live[0].id])); setStep('reason'); }
    else { setPicked(new Set()); setStep('select'); }
  }

  function togglePick(id) {
    setPicked((prev) => { const n = new Set(prev); n.has(id) ? n.delete(id) : n.add(id); return n; });
  }

  async function submitFlag() {
    if (!reason) return;
    setBusy(true); setErr('');
    const { data: sess } = await supabase.auth.getSession();
    const { error } = await supabase.from('sale_flags').insert({
      sale_id: bill.items[0].id, flagged_by: sess?.session?.user?.id ?? null, reason, note: note || null,
    });
    setBusy(false);
    if (error) {
      setErr(error.code === '23505' || /duplicate/.test(error.message)
        ? 'This bill is already flagged.'
        : plainError(error, 'the flag was not sent'));
      return;
    }
    setDone('Flag sent. The owner will see it on this screen.');
    setStep('done');
    onChanged();
  }

  async function resolveFlag(userId) {
    if (!flag) return null;
    const { data, error } = await supabase.from('sale_flags')
      .update({ resolved_at: new Date().toISOString(), resolved_by: userId }).eq('id', flag.id).select('id');
    return error || (!data?.length ? { message: 'the flag could not be updated' } : null);
  }

  async function dismiss() {
    setBusy(true); setErr('');
    const { data: sess } = await supabase.auth.getSession();
    const error = await resolveFlag(sess?.session?.user?.id ?? null);
    setBusy(false);
    if (error) { setErr(plainError(error, 'the flag was not cleared')); return; }
    setDone('Flag cleared. The bill is unchanged.');
    setStep('done');
    onChanged();
  }

  async function reverse() {
    if (!reason || target.length === 0) return;
    setBusy(true); setErr('');
    const { data: sess } = await supabase.auth.getSession();
    const userId = sess?.session?.user?.id ?? null;
    const returnsOil = (REVERSAL_REASONS.find(([k]) => k === reason) || [])[2] === true;
    // NEGATIVE price is what makes revenue net out; size_ml stays positive.
    // returns_oil decides whether the trigger writes an oil movement at all.
    const toInsert = target.map((it) => ({
      customer_id: it.customer_id, fragrance_id: it.fragrance_id, size_ml: it.size_ml,
      price: -Number(it.price),
      bill_id: it.bill_id, bill_number: it.bill_number, payment_mode: it.payment_mode,
      list_price: it.list_price == null ? null : -Number(it.list_price),
      offer_id: it.offer_id ?? null, price_reason: it.price_reason ?? null,
      reverses_sale_id: it.id, reversal_reason: reason, returns_oil: returnsOil, created_by: userId,
    }));
    const { error } = await supabase.from('sales').insert(toInsert);
    if (error) { setBusy(false); setErr(plainError(error, 'nothing was reversed')); return; }

    // Reversing settles the flag, so the owner never does the work twice. The
    // reversal already stands if this fails; say so rather than offer a retry.
    const flagError = await resolveFlag(userId);
    setBusy(false);
    setDone(`Reversed ${scope} · ${rupees(targetTotal)} taken off today’s ${bill.payment_mode === 'upi' ? 'UPI' : 'cash'}.`
      + (returnsOil ? ' The oil went back to stock.' : '')
      + (flagError ? ' The flag is still open — clear it with Dismiss.' : ''));
    setStep('done');
    onChanged();
  }

  const customerLine = [bill.customer_name, bill.customer_phone].filter(Boolean).join(' · ') || 'Walk-in';
  const cancel = () => { setStep('idle'); setReason(''); setPicked(new Set()); setErr(''); };

  const content = (
    <>
      <div className="mb-1 flex items-start justify-between gap-3">
        <h2 className="text-[19px] font-semibold tabular-nums">{bill.bill_number ? `Bill #${bill.bill_number}` : 'Bill'}</h2>
        <span className="flex items-center gap-3">
          <span className="text-[17px] font-semibold tabular-nums">{rupees(bill.total)}</span>
          {variant === 'panel' && <button onClick={onClose} className={`h-11 px-3 ${secondary}`}>Close</button>}
        </span>
      </div>
      <p className="mb-5 text-[13px] text-muted">
        {customerLine}{bill.payment_mode && ` · ${bill.payment_mode.toUpperCase()}`} · {stamp(bill.sold_at)}
      </p>

      {/* The flag goes above the items: it is why the owner opened this. */}
      {flag && (
        <div className="mb-4 rounded-lg border border-warn/35 bg-warn/[0.07] px-3.5 py-3">
          <p className="mb-1 text-[11px] font-medium uppercase tracking-[0.14em] text-warn">
            Flagged by {flag.flagged_by_name || 'staff'} · {stamp(flag.created_at)}
          </p>
          <p className="text-[15px] font-semibold">{REASON_LABEL[flag.reason] || flag.reason.replace(/_/g, ' ')}</p>
          {flag.note && <p className="mt-0.5 text-[14px] leading-snug text-muted">&ldquo;{flag.note}&rdquo;</p>}
        </div>
      )}

      {err && <p role="alert" className="mb-3 rounded-lg border border-warn bg-warn/10 px-3.5 py-2.5 text-[14px] text-warn">{err}</p>}
      {step === 'done' && (
        <p role="status" className="mb-4 rounded-lg border border-ok/30 bg-ok/10 px-3.5 py-3 text-[14px] font-medium text-ok">{done}</p>
      )}

      <p className={label}>{step === 'select' ? 'Choose the bottles to reverse' : 'Items'}</p>
      <ul className="mb-5 divide-y divide-line border-y border-line">
        {displayItems.map((it) => {
          const reversed = it.is_reversal || it.was_reversed;
          const rev = it.was_reversed ? bill.items.find((r) => r.is_reversal && r.reverses_sale_id === it.id) : null;
          const why = it.is_reversal ? it.reversal_reason : rev?.reversal_reason;
          const discounted = !it.is_reversal && it.list_price != null && Number(it.price) < Number(it.list_price);
          const selectable = step === 'select' && !reversed;
          const on = picked.has(it.id);

          const body = (
            <>
              <span className="min-w-0 flex-1">
                <span className={`block text-[15px] ${reversed ? 'text-muted line-through' : ''}`}>
                  {it.fragrance_name} <span className="text-muted">· {it.size_ml}ml</span>
                </span>
                {discounted && (
                  <span className="block text-[13px] tabular-nums text-muted">
                    <s>{rupees(it.list_price)}</s>
                    {it.price_reason === 'owner_approved'
                      ? <span className="text-warn"> · owner approved</span>
                      : it.offer_name ? <span className="text-accent-deep"> · {it.offer_name}</span> : null}
                  </span>
                )}
                {reversed && why && (
                  <span className="block text-[13px] font-medium text-warn">Reversed: {REASON_LABEL[why] || why}</span>
                )}
              </span>
              <span className={`shrink-0 text-[15px] font-medium tabular-nums ${reversed ? 'text-muted line-through' : ''}`}>
                {rupees(it.price)}
              </span>
            </>
          );

          return (
            <li key={it.id}>
              {selectable ? (
                <button
                  onClick={() => togglePick(it.id)} aria-pressed={on}
                  className={`flex min-h-12 w-full items-center gap-3 px-2 py-2.5 text-left transition-colors ${on ? 'bg-warn/[0.08]' : 'hover:bg-surface-2'}`}
                >
                  <span aria-hidden="true" className={`h-5 w-5 shrink-0 rounded border-2 ${on ? 'border-warn bg-warn' : 'border-line bg-surface'}`} />
                  {body}
                </button>
              ) : (
                <div className={`flex items-center gap-3 px-2 py-2.5 ${step === 'reason' && picked.has(it.id) ? 'bg-warn/[0.08]' : ''}`}>{body}</div>
              )}
            </li>
          );
        })}
      </ul>

      {/* ---- idle ---- */}
      {(step === 'idle' || step === 'done') && (
        <div className="space-y-2">
          {isOwner === false && !bill.flagged && step === 'idle' && (
            <button onClick={() => { setReason(''); setStep('flag'); }} className={`h-12 w-full ${secondary}`}>
              Flag this bill for the owner
            </button>
          )}
          {isOwner === false && bill.flagged && (
            <p className="rounded-lg border border-warn/40 bg-warn/10 px-3.5 py-3 text-[14px] text-warn">
              {flag
                ? <>Flagged by {flag.flagged_by_name || 'staff'}: <b className="font-semibold">{REASON_LABEL[flag.reason] || flag.reason}</b>. The owner will review it.</>
                : 'Already flagged for the owner to review.'}
            </p>
          )}

          {isOwner && flag && (
            <button onClick={() => { setErr(''); setStep('dismiss'); }} className={`min-h-12 w-full px-4 py-2.5 text-left ${secondary}`}>
              <span className="block text-[15px] font-semibold">Dismiss — the bill is correct</span>
              <span className="block text-[13px] text-muted">Clears the flag. Nothing else changes.</span>
            </button>
          )}
          {isOwner && live.length > 0 && (
            <button onClick={startCorrection}
              className="min-h-12 w-full rounded-lg border border-warn/40 bg-warn/[0.06] px-4 py-2.5 text-left transition-colors hover:bg-warn/10">
              <span className="block text-[15px] font-semibold text-warn">Correct this bill</span>
              <span className="block text-[13px] text-muted">
                {live.length === 1 ? 'Reverse the bottle — the money comes off' : 'Choose which bottles to reverse'}
              </span>
            </button>
          )}
          {isOwner && live.length === 0 && (
            <p className="py-2 text-center text-[14px] text-muted">Every bottle on this bill has been reversed.</p>
          )}
        </div>
      )}

      {/* ---- choose bottles ---- */}
      {step === 'select' && (
        <div className="space-y-2">
          <button onClick={() => setPicked(new Set(picked.size === live.length ? [] : live.map((it) => it.id)))}
            className={`h-11 w-full ${secondary}`}>
            {picked.size === live.length ? 'Clear selection' : `Select all ${live.length} bottles`}
          </button>
          <button onClick={() => setStep('reason')} disabled={target.length === 0}
            className={`h-12 w-full ${danger}`}>
            {target.length === 0 ? 'Choose at least one bottle' : `Next: reason for ${scope} · ${rupees(targetTotal)}`}
          </button>
          <button onClick={cancel} className={`h-12 w-full ${secondary}`}>Cancel</button>
        </div>
      )}

      {/* ---- dismiss ---- */}
      {step === 'dismiss' && (
        <div className="space-y-2">
          <p className="text-[14px] leading-snug">The flag will be cleared and the bill left exactly as it is.</p>
          <button onClick={dismiss} disabled={busy} className={`h-12 w-full ${secondary} font-semibold`}>
            {busy ? 'Saving…' : 'Dismiss the flag'}
          </button>
          <button onClick={cancel} className={`h-12 w-full ${secondary}`}>Cancel</button>
        </div>
      )}

      {/* ---- flag (staff) or reason (owner) ---- */}
      {(step === 'flag' || step === 'reason') && (
        <div>
          <p className={label}>{step === 'flag' ? 'What is wrong?' : 'Why is it being reversed?'}</p>
          <div className="mb-3 grid grid-cols-2 gap-2">
            {(step === 'flag' ? FLAG_REASONS : REVERSAL_REASONS).map(([k, text]) => (
              <button key={k} onClick={() => setReason(k)} aria-pressed={reason === k}
                className={`min-h-12 px-2 py-2 leading-tight ${toggle(reason === k)}`}>
                {text}
              </button>
            ))}
          </div>

          {step === 'flag' && (
            <>
              {reason && (
                <p className="mb-2 text-[13px] text-muted">{FLAG_REASONS.find(([k]) => k === reason)?.[2]}</p>
              )}
              <label htmlFor={`flag-note-${bill.key}`} className="sr-only">Note</label>
              <input
                id={`flag-note-${bill.key}`} value={note} onChange={(e) => setNote(e.target.value)}
                placeholder={reason === 'other' ? 'What happened?' : 'Note (optional)'}
                className="mb-2 w-full rounded-lg border border-line bg-surface px-4 py-3 text-base outline-none transition-colors focus:border-accent"
              />
              <p className="mb-3 text-[13px] text-muted">Recorded with your name. The bill itself is not changed.</p>
              <div className="space-y-2">
                <button onClick={submitFlag} disabled={busy || !reason || (reason === 'other' && !note.trim())}
                  className={`h-12 w-full ${secondary} font-semibold disabled:text-muted`}>
                  {busy ? 'Sending…' : reason === 'other' && !note.trim() ? 'Add a note to send' : 'Send flag to the owner'}
                </button>
                <button onClick={cancel} className={`h-12 w-full ${secondary}`}>Cancel</button>
              </div>
            </>
          )}

          {step === 'reason' && (
            <>
              {/* Spell out where the money and the oil go — the two consequences
                  that are not obvious from the reason itself. */}
              <div className="mb-3 rounded-lg border border-line bg-paper px-3.5 py-3 text-[14px]">
                <p className="font-medium tabular-nums">
                  Reversing {scope} · {rupees(targetTotal)} comes off today’s {bill.payment_mode === 'upi' ? 'UPI' : 'cash'}
                </p>
                <p className="mt-0.5 text-[13px] text-muted">
                  {!reason ? 'The reason decides whether the oil goes back to stock.'
                    : (REVERSAL_REASONS.find(([k]) => k === reason) || [])[2]
                      ? 'The oil goes back to stock — the perfume was never made.'
                      : 'The oil stays used up — the perfume was already made.'}
                </p>
              </div>
              {offerWarning && (
                <div className="mb-3 rounded-lg border border-warn/40 bg-warn/[0.06] px-3.5 py-3">
                  <p className="text-[14px] text-text">
                    This bill used <b className="font-semibold">{offerWarning}</b>. Reversing only some bottles can leave the
                    customer with a free bottle after returning the one they paid for.
                  </p>
                  <button onClick={() => setPicked(new Set(live.map((it) => it.id)))} className={`mt-2 h-11 w-full ${secondary}`}>
                    Reverse all {live.length} bottles instead
                  </button>
                </div>
              )}
              <div className="space-y-2">
                <button onClick={reverse} disabled={busy || !reason} className={`h-14 w-full ${danger}`}>
                  {busy ? 'Reversing…' : !reason ? 'Choose a reason' : `Reverse ${scope} · ${rupees(targetTotal)}`}
                </button>
                <button onClick={live.length > 1 ? () => { setReason(''); setStep('select'); } : cancel}
                  className={`h-12 w-full ${secondary}`}>
                  {live.length > 1 ? 'Back to choosing bottles' : 'Cancel'}
                </button>
              </div>
            </>
          )}
        </div>
      )}
    </>
  );

  if (variant === 'panel') {
    // Beside the table from 1360px; laid over it below that, so opening a bill
    // never squeezes the table into word-by-word wrapping.
    return (
      <aside
        aria-label={bill.bill_number ? `Bill ${bill.bill_number}` : 'Bill'}
        className="fixed inset-y-0 right-0 z-30 w-[400px] overflow-y-auto border-l border-line bg-surface px-5 py-6 min-[1360px]:static min-[1360px]:z-auto min-[1360px]:w-[380px] min-[1360px]:shrink-0"
      >
        {content}
      </aside>
    );
  }

  return (
    <div className="fixed inset-0 z-30 flex items-end bg-text/40" onClick={onClose}>
      <div
        role="dialog" aria-modal="true" aria-label={bill.bill_number ? `Bill ${bill.bill_number}` : 'Bill'}
        className="mx-auto max-h-[88dvh] w-full max-w-md overflow-y-auto rounded-t-xl border-t border-line bg-surface px-4 pb-6 pt-4 md:max-w-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        {content}
        <button onClick={onClose} className={`mt-4 h-12 w-full ${secondary}`}>Close</button>
      </div>
    </div>
  );
}
