// FILE: oudane/app/sales/page.js
//
// One screen, split by role.
//   Staff: bills for Today or 7 days, read-only, may flag a bill for the owner.
//   Owner: today's figures and the cash close, then the same list for a chosen
//          range with discounts, flags and corrections, plus CSV export.
//
// Two zones, same order on both layouts: Today (one card, fixed to today) and
// Bills (range, flagged, search, range figures, the list). Every box is the
// shared Card from components/ui.js so edges, corners and padding agree. Under 1120px the bill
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

import { useEffect, useMemo, useRef, useState } from 'react';
import { supabase, DEFAULT_PRICES, SIZES } from '../../lib/supabase';
import { shopDate, shopDayStart, todayISO } from '../../lib/shopTime';
import {
  Badge, Banner, Button, Card, Choice, EmptyState, Field, IconButton, List, ListRow, PageHeader,
  Segmented, Select, Sheet, Stat, TextInput,
} from '../../components/ui';
import { IconCheck, IconChevron, IconClose, IconSearch } from '../../components/icons';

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
// These three are billing mistakes, so they correct rather than only reverse:
// the wrong line comes off with its oil returned (that perfume was never used)
// and the right bottle goes on the same bill, taking its own oil.
const FIX_OF = { wrong_price: 'price', wrong_size: 'size', wrong_fragrance: 'fragrance' };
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
  const [broadcastSales, setBroadcastSales] = useState([]);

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

    const [salesRes, dashRes, flagRes, fragRes, bcRes] = await Promise.all([
      supabase.from('v_sales_enriched').select('*').gte('sold_at', since).order('sold_at', { ascending: false }),
      owner ? supabase.from('v_dashboard').select('*').single() : Promise.resolve({ data: null }),
      supabase.from('v_open_flags').select('*'),
      supabase.from('fragrances').select('id', { count: 'exact', head: true }).eq('active', true),
      // Sales credited to a broadcast (migration 016). Owner-only under RLS.
      owner ? supabase.from('v_broadcast_sales').select('sale_id,customer_id,price,tier').gte('sold_at', since) : Promise.resolve({ data: [] }),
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
    setBroadcastSales(bcRes?.data || []);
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
    <Button onClick={exportCsv}>Export CSV</Button>
  );

  const failedBox = status === 'failed' ? (
    <Banner tone="critical" title="Couldn’t load sales" action={<Button size="sm" onClick={() => load()}>Retry</Button>}>
      {loadError}
    </Banner>
  ) : null;

  // ---- Today zone: one card, fixed to today whatever the range below ----
  // Revenue leads; Cash and UPI are the close. Tapping either filters the list.
  const todayCard = isOwner && status === 'ready' ? (
    <Card as="section" aria-labelledby="today-h" className="desk:grid desk:grid-cols-2 desk:items-center desk:gap-4">
      <div className="desk:pr-2">
        <h2 id="today-h" className="text-small font-medium text-fg-secondary">Today</h2>
        <p className="mt-0.5 font-display text-display font-semibold tabular-nums tracking-[-0.02em]">{rupees(close.revenue)}</p>
        <p className="text-small tabular-nums text-fg-muted">
          {close.bottles} bottle{close.bottles === 1 ? '' : 's'} · {close.todays.length} bill{close.todays.length === 1 ? '' : 's'}
          {dash && ` · ${rupees(dash.revenue_month)} this month`}
        </p>
      </div>
      <div className="mt-4 grid grid-cols-2 gap-3 border-t border-border pt-4 desk:mt-0 desk:border-t-0 desk:pt-0">
        {[['cash', 'Cash', 'In the drawer'], ['upi', 'UPI', 'To the account']].map(([mode, title, note]) => {
          const on = modeFilter === mode;
          return (
            <button
              key={mode} type="button" onClick={() => pickMode(mode)} aria-pressed={on}
              className={`rounded-control border px-3 py-2.5 text-left transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-fg ${
                on ? 'border-brand bg-pressed shadow-[inset_0_0_0_1px_var(--color-brand)]' : 'border-border-input bg-card hover:bg-hover active:bg-pressed'
              }`}
            >
              <span className="flex items-baseline justify-between gap-2 text-small">
                <span className="font-medium text-fg-secondary">{title}</span>
                <span className={`tabular-nums ${on ? 'text-fg-secondary' : 'text-fg-muted'}`}>
                  {close[mode].list.length} bill{close[mode].list.length === 1 ? '' : 's'}
                </span>
              </span>
              <span className="block font-display text-title font-semibold tabular-nums">{rupees(close[mode].total)}</span>
              <span className={`block truncate text-small ${on ? 'font-medium text-brand-fg' : 'text-fg-muted'}`}>{on ? 'Shown below' : note}</span>
            </button>
          );
        })}
      </div>
    </Card>
  ) : null;

  // Only when it needs acting on. A healthy rate is not news.
  const captureWarning = isOwner && captureLow ? (
    <Banner tone="warning" title={`Only ${dash.capture_rate_30d}% of sales had a phone number`}>
      Last 30 days. Ask every customer for their number.
    </Banner>
  ) : null;

  // ---- Bills zone ----
  const rangePicker = isOwner !== null && (
    <Segmented
      label="Range" className="w-full"
      value={!modeFilter && !onlyFlagged ? range : null}
      onChange={(k) => { setRange(k); setOnlyFlagged(false); setModeFilter(null); }}
      options={ranges}
    />
  );

  const flaggedToggle = openFlagsCount > 0 && (isOwner || flaggedBills.length > 0) ? (
    <Button
      tone={onlyFlagged ? 'primary' : 'destructive-soft'} aria-pressed={onlyFlagged} className="shrink-0"
      onClick={() => { setModeFilter(null); setOnlyFlagged(!onlyFlagged); }}
    >
      Flagged · {openFlagsCount}
    </Button>
  ) : null;

  const searchBox = (
    <TextInput
      prefix={<IconSearch size={18} />} type="tel" inputMode="numeric" value={search}
      onChange={(e) => setSearch(e.target.value.replace(/\D/g, ''))}
      aria-label="Find a bill by bill number or phone" placeholder="Bill number or phone"
    />
  );

  // Range figures on the same card as everything else. They follow the range
  // picker above them and are hidden while a filter is on.
  // Two numbers, not one: everything bought after a message, and the part that
  // replied first. The second is the one that isn't just a regular who was
  // coming anyway (migration 023).
  const broadcastTotal = {
    revenue: broadcastSales.reduce((s, r) => s + Number(r.price), 0),
    buyers: new Set(broadcastSales.map((r) => r.customer_id)).size,
    replied: broadcastSales.filter((r) => r.tier === 'replied').reduce((s, r) => s + Number(r.price), 0),
  };

  const rangeCards = isOwner && status === 'ready' && !onlyFlagged && !modeFilter && rows.length > 0 ? (
    <div className="grid grid-cols-2 gap-3 desk:grid-cols-4">
      {/* First, and the only brand-tinted card: money the broadcasts brought back.
          Tinted only when there is some — yellow on ₹0 points at nothing. */}
      <Card className={broadcastTotal.revenue > 0 ? 'border-brand/40! bg-brand-subtle!' : ''}>
        <Stat
          label="Bought after a message"
          value={rupees(broadcastTotal.revenue)}
          detail={broadcastTotal.revenue > 0
            ? `${rupees(broadcastTotal.replied)} of it replied first`
            : 'Within 7 days of a broadcast'}
        />
      </Card>
      <Card
        as="button" type="button" onClick={() => setShowTop(true)}
        className="text-left transition-colors hover:bg-hover active:bg-pressed focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-fg"
      >
        <span className="flex items-center justify-between gap-2">
          <span className="text-small font-medium text-fg-secondary">Top seller</span>
          <span className="flex items-center text-small font-semibold text-fg">All<IconChevron size={16} /></span>
        </span>
        {/* Body size on a title-height line: names run long, figures don't. */}
        <span className="mt-0.5 block truncate text-body font-semibold leading-7">{topFragrances[0]?.[0] ?? '—'}</span>
        <span className="block text-small tabular-nums text-fg-muted">{topFragrances[0] ? `${topFragrances[0][1]} sold` : 'Nothing sold'}</span>
      </Card>
      <Card>
        <Stat label="Average bill" value={average ? rupees(average.bill) : '—'}
          detail={average ? `${average.bottles} bottles per bill` : 'No sales yet'} />
      </Card>
      <Card>
        <Stat
          label="Discounts"
          value={discounts.offers + discounts.approved > 0 ? `${rupees(discounts.offers + discounts.approved)} off` : 'None'}
          detail={discounts.offers + discounts.approved > 0
            ? [
                discounts.offerBottles && `${discounts.offerBottles} by offers`,
                discounts.approvedBottles && `${discounts.approvedBottles} owner-approved`,
              ].filter(Boolean).join(' · ')
            : 'No bottles discounted'}
        />
      </Card>
    </div>
  ) : null;

  // Says what the list is showing when it is not simply the chosen range.
  const listNote = onlyFlagged ? `Flagged bills, any date · ${shownBills.length}`
    : modeFilter ? `Today’s ${modeFilter === 'upi' ? 'UPI' : 'cash'} bills · ${rupees(close[modeFilter].total)}`
    : null;

  const listHeader = listNote ? (
    <div className="flex min-h-10 items-center justify-between gap-3">
      <p className="text-body-sm font-semibold tabular-nums">{listNote}</p>
      <Button size="sm" tone="quiet" icon={IconClose} onClick={() => { setOnlyFlagged(false); setModeFilter(null); }}>
        Clear filter
      </Button>
    </div>
  ) : null;

  const emptyState = (
    <Card padded={false}>
      {status === 'loading'
        ? <p role="status" className="py-10 text-center text-body-sm text-fg-muted">Loading sales…</p>
        : <EmptyState title={q ? `No bill matches “${q}”`
            : onlyFlagged ? 'No flagged bills'
            : modeFilter ? `No ${modeFilter === 'upi' ? 'UPI' : 'cash'} bills today`
            : 'No sales in this period'}>
            {q ? 'Search looks through the range shown above.' : null}
          </EmptyState>}
    </Card>
  );
  const showList = status === 'ready' && shownBills.length > 0;
  const when = (b) => (range === 'today' && !onlyFlagged ? clock(b.sold_at) : stamp(b.sold_at));
  const payLabel = (b) => (b.payment_mode === 'upi' ? 'UPI' : b.payment_mode === 'cash' ? 'Cash' : '');

  const phoneRows = !showList ? (status === 'failed' ? null : emptyState) : (
    <List>
      {shownBills.map((b) => (
        <ListRow
          key={b.key} onClick={() => setOpenKey(b.key)}
          // Bill number first: it is what a returning customer holds.
          title={<span className="tabular-nums">{b.bill_number ? `#${b.bill_number} · ` : ''}{customerLabel(b)}</span>}
          subtitle={[payLabel(b), when(b), itemsSummary(b.items).map((it) => it.reversed ? `${it.label} (reversed)` : it.label).join(', ')].filter(Boolean).join(' · ')}
          trailing={
            <span className="flex flex-col items-end gap-1">
              <span className={`text-body-sm font-semibold tabular-nums ${b.hasReversal ? 'text-fg-muted' : ''}`}>{rupees(b.total)}</span>
              {b.flagged ? <Badge tone="critical">Flagged</Badge> : b.hasReversal ? <Badge>Corrected</Badge> : null}
            </span>
          }
        />
      ))}
    </List>
  );

  const th = 'px-4 py-2.5 text-left text-small font-medium text-fg-secondary';

  const deskTable = !showList ? (status === 'failed' ? null : emptyState) : (
    <Card padded={false} className="overflow-x-auto">
      <table className="w-full table-fixed border-collapse">
        <thead>
          <tr className="border-b border-border bg-subtle/60">
            <th className={`${th} w-[10%]`}>Bill</th>
            <th className={`${th} w-[20%]`}>Customer</th>
            <th className={th}>Items</th>
            <th className={`${th} w-[9%]`}>Payment</th>
            <th className={`${th} w-[16%]`}>Time</th>
            <th className={`${th} w-[12%] text-right`}>Total</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-border">
          {shownBills.map((b) => {
            const selected = openKey === b.key;
            const summary = itemsSummary(b.items);
            return (
              <tr
                key={b.key} onClick={() => setOpenKey(b.key)}
                className={`cursor-pointer transition-colors ${selected ? 'bg-pressed' : 'hover:bg-hover active:bg-pressed'}`}
              >
                <td className="px-4 py-3 text-body-sm tabular-nums">
                  {/* A real button so the bill opens from the keyboard too. */}
                  <button
                    type="button" onClick={(e) => { e.stopPropagation(); setOpenKey(b.key); }} aria-expanded={selected}
                    className="font-medium underline-offset-4 outline-none focus-visible:underline"
                  >
                    {b.bill_number ? `#${b.bill_number}` : 'Bill'}
                  </button>
                </td>
                <td className="px-4 py-3 text-body-sm">
                  <span className="flex min-w-0 items-center gap-2">
                    <span className="truncate">{customerLabel(b)}</span>
                    {b.flagged && <Badge tone="critical">Flagged</Badge>}
                  </span>
                </td>
                <td className="truncate px-4 py-3 text-body-sm text-fg-secondary" title={summary.map((it) => it.label).join(', ')}>
                  {summary.map((it, n, arr) => (
                    <span key={`${n}-${it.label}`} className={it.reversed ? 'text-fg-muted line-through' : ''}>
                      {it.label}{n < arr.length - 1 ? ', ' : ''}
                    </span>
                  ))}
                </td>
                <td className="px-4 py-3 text-body-sm text-fg-secondary">{payLabel(b) || '—'}</td>
                <td className="whitespace-nowrap px-4 py-3 text-body-sm tabular-nums text-fg-muted">{when(b)}</td>
                <td className={`whitespace-nowrap px-4 py-3 text-right text-body-sm font-semibold tabular-nums ${b.hasReversal ? 'text-fg-muted' : ''}`}>
                  {rupees(b.total)}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </Card>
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
        <PageHeader title="Sales" />

        {failedBox}
        {todayCard}
        {captureWarning}

        <section aria-label="Bills" className="space-y-3">
          {rangePicker}
          {/* Flagged sits beside search, not the range tabs: the owner's three
              ranges need the full width or the labels run under the button. */}
          <div className="flex gap-2">
            <div className="min-w-0 flex-1">{searchBox}</div>
            {flaggedToggle}
          </div>
          {rangeCards}
          {listHeader}
          {phoneRows}
          {exportButton && <div className="[&>a]:w-full [&>button]:w-full">{exportButton}</div>}
        </section>

        {billSheet('sheet')}
      </div>

      {/* ================= desktop: table + side panel =================== */}
      <div className="hidden h-screen desk:flex">
        <div className="min-w-0 flex-1 overflow-y-auto p-6">
          <div className="mx-auto max-w-5xl space-y-5">
            <PageHeader title="Sales" actions={exportButton} />

            {failedBox}
            {todayCard}
            {captureWarning}

            <section aria-label="Bills" className="space-y-3">
              <div className="flex flex-wrap items-center gap-2">
                <div className="w-[320px]">{rangePicker}</div>
                {flaggedToggle}
                <div className="min-w-[240px] flex-1">{searchBox}</div>
              </div>
              {rangeCards}
              {listHeader}
              {deskTable}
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

/* -------------------------------------------------------- top fragrances */
function TopFragrances({ list, sold, fragranceCount, rangeLabel, onClose }) {
  const max = list[0]?.[1] || 1;
  const dead = Math.max(0, fragranceCount - list.length);

  return (
    <Sheet title="What’s selling" onClose={onClose}>
      <p className="mb-4 text-small tabular-nums text-fg-muted">
        {sold} bottle{sold === 1 ? '' : 's'} across {list.length} fragrance{list.length === 1 ? '' : 's'} · {rangeLabel}
      </p>

      {list.length === 0 ? (
        <EmptyState title="Nothing sold in this period" />
      ) : (
        <ol className="mb-4 divide-y divide-border rounded-card border border-border">
          {list.map(([name, n], i) => (
            <li key={name} className="flex items-center gap-3 px-4 py-3">
              <span className="w-5 text-small font-semibold tabular-nums text-fg-muted">{i + 1}</span>
              <span className="min-w-0 flex-1 truncate text-body-sm font-medium">{name}</span>
              <span className="h-1.5 w-20 overflow-hidden rounded-full bg-subtle" aria-hidden="true">
                <span className="block h-full rounded-full bg-brand" style={{ width: `${Math.round((n / max) * 100)}%` }} />
              </span>
              <span className="w-7 text-right text-body-sm font-semibold tabular-nums">{n}</span>
            </li>
          ))}
        </ol>
      )}

      {/* Dead stock is money on a shelf, and nothing else in the app says so. */}
      {dead > 0 && (
        <Banner tone="info" title={`${dead} fragrance${dead === 1 ? '' : 's'} sold nothing in this period`} />
      )}
    </Sheet>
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
  // The corrected bottle, for a wrong price, size or fragrance.
  const [fragrances, setFragrances] = useState([]);
  const [fixFragrance, setFixFragrance] = useState('');
  const [fixSize, setFixSize] = useState(50);
  const [fixPrice, setFixPrice] = useState('');

  // The Sheet listens for Escape itself; the desktop panel needs its own.
  const closeRef = useRef(onClose);
  useEffect(() => { closeRef.current = onClose; });
  useEffect(() => {
    if (variant !== 'panel') return undefined;
    const onKey = (e) => { if (e.key === 'Escape') closeRef.current(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [variant]);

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

  const fix = FIX_OF[reason] || null;
  const fixing = fix && target.length === 1 ? target[0] : null;
  const fixingOrTarget = target.length === 1 ? target[0] : null;
  const listPriceOf = (fragranceId, size) => {
    const f = fragrances.find((x) => x.id === fragranceId);
    if (!f && fixingOrTarget?.fragrance_id === fragranceId && fixingOrTarget?.size_ml === size && fixingOrTarget.list_price != null) {
      return Number(fixingOrTarget.list_price);   // before the catalogue has loaded
    }
    return Number(f?.[size === 50 ? 'price_50' : 'price_100'] ?? DEFAULT_PRICES[size]);
  };
  // The bill's offer carries over: a bottle sold at 15% off is corrected at 15%
  // off, a free bottle stays free. The owner can still type another price.
  const offerPriceOf = (fragranceId, size) => {
    const list = listPriceOf(fragranceId, size);
    const it = fixingOrTarget;
    if (!it?.offer_id || !(Number(it.list_price) > 0)) return list;
    return Math.round(list * Number(it.price) / Number(it.list_price));
  };
  const newPrice = Number(fixPrice) || 0;
  // A free bottle under buy-one-get-one is a real price of ₹0.
  const priceMissing = fixPrice === '' || (newPrice <= 0 && !fixing?.offer_id);
  const difference = fixing ? newPrice - Number(fixing.price) : 0;
  const unchanged = fixing && fixFragrance === fixing.fragrance_id && fixSize === fixing.size_ml && difference === 0;

  function pickReason(k) {
    setReason(k);
    if (!FIX_OF[k] || target.length !== 1) return;
    const it = target[0];
    setFixFragrance(it.fragrance_id);
    setFixSize(it.size_ml);
    setFixPrice(k === 'wrong_price' ? '' : String(offerPriceOf(it.fragrance_id, it.size_ml)));
    if (!fragrances.length) {
      supabase.from('fragrances').select('id,name,price_50,price_100').eq('active', true).order('name')
        .then(({ data }) => setFragrances(data || []));
    }
  }

  // A new size or fragrance starts at its price under the bill's offer; the owner can change it.
  function changeFix(fragranceId, size) {
    setFixFragrance(fragranceId); setFixSize(size);
    setFixPrice(String(offerPriceOf(fragranceId, size)));
  }

  async function correct() {
    if (!fixing || priceMissing) return;
    setBusy(true); setErr('');
    const { data: sess } = await supabase.auth.getSession();
    const userId = sess?.session?.user?.id ?? null;
    const it = fixing;
    const listPrice = listPriceOf(fixFragrance, fixSize);
    // One insert, so the old line never comes off without the new one going on.
    const { error } = await supabase.from('sales').insert([
      {
        customer_id: it.customer_id, fragrance_id: it.fragrance_id, size_ml: it.size_ml,
        price: -Number(it.price),
        bill_id: it.bill_id, bill_number: it.bill_number, payment_mode: it.payment_mode,
        list_price: it.list_price == null ? null : -Number(it.list_price),
        offer_id: it.offer_id ?? null, price_reason: it.price_reason ?? null,
        reverses_sale_id: it.id, reversal_reason: reason, returns_oil: true, created_by: userId,
      },
      {
        customer_id: it.customer_id, fragrance_id: fixFragrance, size_ml: fixSize, price: newPrice,
        bill_id: it.bill_id, bill_number: it.bill_number, payment_mode: it.payment_mode,
        // Below the list price is the bill's offer when it had one, else the owner's call.
        list_price: listPrice,
        price_reason: newPrice < listPrice && !it.offer_id ? 'owner_approved' : null,
        // A two-row insert sends every column for both rows, so a column only the
        // reversal names would arrive here as null rather than its default.
        offer_id: newPrice < listPrice ? it.offer_id ?? null : null, reverses_sale_id: null, reversal_reason: null, returns_oil: false,
        created_by: userId,
      },
    ]);
    if (error) { setBusy(false); setErr(plainError(error, 'nothing was changed')); return; }
    const flagError = await resolveFlag(userId);
    setBusy(false);
    const pay = it.payment_mode === 'upi' ? 'UPI' : 'cash';
    setDone(`Corrected. ${difference < 0 ? `Give back ${rupees(-difference)} ${pay}.` : difference > 0 ? `Collect ${rupees(difference)} ${pay}.` : 'No money changes hands.'}`
      + (flagError ? ' The flag is still open — clear it with Dismiss.' : ''));
    setStep('done');
    onChanged();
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

  const title = bill.bill_number ? `Bill #${bill.bill_number}` : 'Bill';
  const payText = bill.payment_mode === 'upi' ? 'UPI' : 'cash';

  const content = (
    <div className="space-y-4">
      <div className="flex items-baseline justify-between gap-3">
        <p className="min-w-0 text-small text-fg-muted">
          {customerLine}{bill.payment_mode && ` · ${bill.payment_mode.toUpperCase()}`} · {stamp(bill.sold_at)}
        </p>
        <p className="shrink-0 font-display text-title font-semibold tabular-nums">{rupees(bill.total)}</p>
      </div>

      {/* The flag goes above the items: it is why the owner opened this. */}
      {flag && (
        <Banner tone="warning" title={REASON_LABEL[flag.reason] || flag.reason.replace(/_/g, ' ')}>
          <span className="text-fg-secondary">Flagged by {flag.flagged_by_name || 'staff'} · {stamp(flag.created_at)}</span>
          {flag.note && <span className="mt-0.5 block">“{flag.note}”</span>}
        </Banner>
      )}

      {err && <Banner tone="critical" title="Not saved">{err}</Banner>}
      {step === 'done' && <Banner tone="success" title={done} />}

      <div>
        <p className="mb-1.5 text-body-sm font-semibold">{step === 'select' ? 'Choose the bottles to correct' : 'Items'}</p>
        <ul className="divide-y divide-border border-y border-border">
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
                  <span className={`block text-body-sm ${reversed ? 'text-fg-muted line-through' : ''}`}>
                    {it.fragrance_name} <span className="text-fg-muted">· {it.size_ml} ml</span>
                  </span>
                  {discounted && (
                    <span className="block text-small tabular-nums text-fg-muted">
                      <s>{rupees(it.list_price)}</s>
                      {it.price_reason === 'owner_approved'
                        ? <span className="text-warning-fg"> · owner approved</span>
                        : it.offer_name ? <span className="text-brand-fg"> · {it.offer_name}</span> : null}
                    </span>
                  )}
                  {reversed && why && (
                    <span className="block text-small font-medium text-critical-fg">Reversed: {REASON_LABEL[why] || why}</span>
                  )}
                </span>
                <span className={`shrink-0 text-body-sm font-medium tabular-nums ${reversed ? 'text-fg-muted line-through' : ''}`}>
                  {rupees(it.price)}
                </span>
              </>
            );

            return (
              <li key={it.id}>
                {selectable ? (
                  <button
                    type="button" onClick={() => togglePick(it.id)} aria-pressed={on}
                    className={`flex min-h-12 w-full items-center gap-3 px-2 py-2.5 text-left transition-colors ${on ? 'bg-critical-bg' : 'hover:bg-hover active:bg-pressed'}`}
                  >
                    <span aria-hidden="true" className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-[4px] border-2 ${
                      on ? 'border-critical-solid bg-critical-solid text-on-primary' : 'border-border-input bg-card'
                    }`}>
                      {on && <IconCheck size={14} />}
                    </span>
                    {body}
                  </button>
                ) : (
                  <div className={`flex items-center gap-3 px-2 py-2.5 ${step === 'reason' && picked.has(it.id) ? 'bg-critical-bg' : ''}`}>{body}</div>
                )}
              </li>
            );
          })}
        </ul>
      </div>

      {/* ---- idle ---- */}
      {(step === 'idle' || step === 'done') && (
        <div className="space-y-2">
          {isOwner === false && !bill.flagged && step === 'idle' && (
            <Button block onClick={() => { setReason(''); setStep('flag'); }}>Flag for the owner</Button>
          )}
          {isOwner === false && bill.flagged && !flag && (
            <Banner tone="info" title="Flagged for the owner to review" />
          )}

          {isOwner && flag && (
            <>
              <Button block onClick={() => { setErr(''); setStep('dismiss'); }}>Dismiss flag</Button>
            </>
          )}
          {isOwner && live.length > 0 && (
            <>
              <Button tone="destructive-soft" block onClick={startCorrection}>Correct this bill</Button>
              <p className="text-center text-small text-fg-muted">
                Fix a wrong price, size or fragrance, or take a bottle off.
              </p>
            </>
          )}
          {isOwner && live.length === 0 && (
            <p className="py-2 text-center text-body-sm text-fg-muted">Every bottle on this bill has been reversed.</p>
          )}
        </div>
      )}

      {/* ---- choose bottles ---- */}
      {step === 'select' && (
        <div className="space-y-2">
          <Button tone="quiet" block onClick={() => setPicked(new Set(picked.size === live.length ? [] : live.map((it) => it.id)))}>
            {picked.size === live.length ? 'Clear selection' : `Select all ${live.length}`}
          </Button>
          <Button tone="destructive" block onClick={() => setStep('reason')} disabled={target.length === 0}>
            {target.length === 0 ? 'Choose bottles' : `Next · ${scope} · ${rupees(targetTotal)}`}
          </Button>
          <Button block onClick={cancel}>Cancel</Button>
        </div>
      )}

      {/* ---- dismiss ---- */}
      {step === 'dismiss' && (
        <div className="space-y-3">
          <p className="text-body-sm">The flag is cleared and the bill stays exactly as it is.</p>
          <div className="grid grid-cols-2 gap-2">
            <Button block onClick={cancel}>Cancel</Button>
            <Button tone="primary" block onClick={dismiss} disabled={busy}>{busy ? 'Saving…' : 'Dismiss flag'}</Button>
          </div>
        </div>
      )}

      {/* ---- flag (staff) ---- */}
      {step === 'flag' && (
        <div className="space-y-4">
          <Field label="What’s wrong?">
            {() => (
              <div className="grid gap-2">
                {FLAG_REASONS.map(([k, text, hint]) => (
                  <Choice key={k} selected={reason === k} onClick={() => setReason(k)} description={hint}>{text}</Choice>
                ))}
              </div>
            )}
          </Field>
          <Field label="Note" optional={reason !== 'other'} help={reason === 'wrong_price' || reason === 'wrong_item' ? 'Write what it should have been, e.g. ₹650 or 100 ml. Recorded with your name.' : 'Recorded with your name. The bill itself isn’t changed.'}>
            {(p) => <TextInput {...p} value={note} onChange={(e) => setNote(e.target.value)} placeholder={reason === 'other' ? 'What happened?' : ''} />}
          </Field>
          <div className="grid grid-cols-2 gap-2">
            <Button block onClick={cancel}>Cancel</Button>
            <Button tone="primary" block onClick={submitFlag} disabled={busy || !reason || (reason === 'other' && !note.trim())}>
              {busy ? 'Sending…' : 'Send flag'}
            </Button>
          </div>
        </div>
      )}

      {/* ---- reason (owner) ---- */}
      {step === 'reason' && (
        <div className="space-y-4">
          <Field label="What went wrong?">
            {() => (
              <div className="grid grid-cols-2 gap-2">
                {REVERSAL_REASONS.map(([k, text]) => (
                  <Choice key={k} selected={reason === k} onClick={() => pickReason(k)}>{text}</Choice>
                ))}
              </div>
            )}
          </Field>

          {fix && target.length > 1 && (
            <Banner tone="warning" title="Correct one bottle at a time">
              Go back and choose only the bottle that was billed wrong.
            </Banner>
          )}

          {fixing && (
            <div className="space-y-3">
              {fix === 'fragrance' && (
                <Field label="Correct fragrance">
                  {(p) => (
                    <Select {...p} value={fixFragrance} onChange={(e) => changeFix(e.target.value, fixSize)}>
                      {!fragrances.some((f) => f.id === fixFragrance) && <option value={fixFragrance}>{fixing.fragrance_name}</option>}
                      {fragrances.map((f) => <option key={f.id} value={f.id}>{f.name}</option>)}
                    </Select>
                  )}
                </Field>
              )}
              {fix === 'size' && (
                <Field label="Correct size">
                  {() => (
                    <Segmented
                      label="Correct size" tone="neutral" className="w-full" value={fixSize}
                      onChange={(s) => changeFix(fixFragrance, s)} options={SIZES.map((s) => [s, `${s} ml`])}
                    />
                  )}
                </Field>
              )}
              <Field label={fix === 'price' ? 'Correct price' : 'Price'}>
                {(p) => (
                  <TextInput
                    {...p} prefix="₹" type="tel" inputMode="numeric" value={fixPrice} autoFocus={fix === 'price'}
                    onChange={(e) => setFixPrice(e.target.value.replace(/\D/g, ''))}
                  />
                )}
              </Field>
            </div>
          )}

          {fixing ? (
            <div className="rounded-control bg-subtle p-3 text-body-sm">
              <p className="font-medium tabular-nums">
                {unchanged ? 'Choose what it should have been.' : priceMissing ? 'Type the price the customer should have paid.'
                  : difference < 0 ? `Give back ${rupees(-difference)} ${payText}`
                    : difference > 0 ? `Collect ${rupees(difference)} ${payText}`
                      : 'No money changes hands'}
              </p>
              <p className="mt-0.5 text-small text-fg-secondary">
                {fix === 'price' ? 'Stock doesn’t change.' : 'The wrong line’s oil goes back; the right bottle uses its own.'}
              </p>
            </div>
          ) : !fix && (
            // Spell out where the money and the oil go — the two consequences
            // that are not obvious from the reason itself.
            <div className="rounded-control bg-subtle p-3 text-body-sm">
            <p className="font-medium tabular-nums">{rupees(targetTotal)} comes off today’s {payText}</p>
            <p className="mt-0.5 text-small text-fg-secondary">
              {!reason ? 'The reason decides whether the oil goes back to stock.'
                : (REVERSAL_REASONS.find(([k]) => k === reason) || [])[2]
                  ? 'The oil goes back to stock — the perfume was never made.'
                  : 'The oil stays used — the perfume was already made.'}
            </p>
          </div>
          )}

          {offerWarning && (
            <Banner
              tone="warning" title={`This bill used ${offerWarning}`}
              action={<Button size="sm" onClick={() => setPicked(new Set(live.map((it) => it.id)))}>Reverse all {live.length} bottles</Button>}
            >
              Reversing only some bottles can leave the customer with a free bottle after returning the one they paid for.
            </Banner>
          )}

          <div className="space-y-2">
            {fix ? (
              <Button tone="primary" size="lg" block onClick={correct} disabled={busy || !fixing || priceMissing || unchanged}>
                {busy ? 'Correcting…' : fixing ? `Correct · ${rupees(fixing.price)} → ${rupees(newPrice)}` : 'Correct'}
              </Button>
            ) : (
              <Button tone="destructive" size="lg" block onClick={reverse} disabled={busy || !reason}>
                {busy ? 'Reversing…' : `Reverse ${scope} · ${rupees(targetTotal)}`}
              </Button>
            )}
            <Button block onClick={live.length > 1 ? () => { setReason(''); setStep('select'); } : cancel}>
              {live.length > 1 ? 'Back' : 'Cancel'}
            </Button>
          </div>
        </div>
      )}
    </div>
  );

  if (variant === 'panel') {
    // Beside the table from 1360px; laid over it below that, so opening a bill
    // never squeezes the table into word-by-word wrapping.
    return (
      <aside
        aria-label={title}
        className="fixed inset-y-0 right-0 z-30 flex w-[400px] flex-col border-l border-border bg-card shadow-overlay min-[1360px]:static min-[1360px]:z-auto min-[1360px]:w-[380px] min-[1360px]:shrink-0 min-[1360px]:shadow-none"
      >
        <div className="flex min-h-[72px] items-center gap-2 border-b border-border pl-5 pr-3">
          <h2 className="min-w-0 flex-1 truncate text-title font-semibold tabular-nums">{title}</h2>
          <IconButton icon={IconClose} label="Close" onClick={onClose} />
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto px-5 py-5">{content}</div>
      </aside>
    );
  }

  return <Sheet title={title} onClose={onClose}>{content}</Sheet>;
}
