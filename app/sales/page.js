// FILE: oudane/app/sales/page.js
//
// One screen, split by role.
//   Staff: bills for the chosen range, read-only, may flag a bill for the owner.
//   Owner: the same list plus figures, reversal, flag resolution and CSV export.
//
// Two layouts. Under 1120px: stacked tiles and a list of bills, with the detail
// arriving as a bottom sheet. At or above it: the mockup's six tiles, a dense
// table, and the detail as a side panel that stays open while you work down the
// list. BillSheet renders both — same logic, different chrome.
//
// Sales are insert-and-read only (migration 003). Nothing here edits a sale.
// A correction inserts a NEW row with a NEGATIVE price referencing the original
// — the trigger sees reverses_sale_id and puts the oil back by itself.
//
// No charts: at 3-4 bottles a day a trend line shows noise, and the owner would
// read meaning into randomness. Counts only.

'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { supabase } from '../../lib/supabase';

const RANGES = [['today', 'Today'], ['7', '7 days'], ['30', '30 days']];
// Staff look back a week — enough to find a bill a customer returns with.
// A display limit, not a security one: sales stay readable under RLS.
const STAFF_RANGES = RANGES.slice(0, 2);
// Staff pick a rough label — the owner opens the bill either way, so
// "wrong fragrance" and "wrong size" were two buttons doing one job.
const FLAG_REASONS = [
  ['wrong_item', 'Wrong item'],
  ['wrong_price', 'Wrong price'],
  ['returned', 'Customer returned'],
  ['not_made', 'Billed by mistake'],
  ['other', 'Other'],
];

// The owner records the precise reason, independent of what staff chose.
// returnsOil is the whole point: once a perfume is mixed and bottled the oil
// cannot go back in the container. Only a sale that was never prepared returns
// it. 'other' defaults to false — under-counting stock is the safer failure,
// because running out mid-sale costs a customer.
const REVERSAL_REASONS = [
  ['wrong_fragrance', 'Wrong fragrance', false],
  ['wrong_size',      'Wrong size',      false],
  ['wrong_price',     'Wrong price',     false],
  ['returned',        'Customer returned', false],
  ['not_made',        'Billed by mistake — not made yet', true],
  ['other',           'Other',           false],
];
// Labels for any stored flag reason, including older ones staff can no longer pick.
const REASON_LABEL = Object.fromEntries([...REVERSAL_REASONS, ...FLAG_REASONS].map(([k, l]) => [k, l]));
const rupees = (n) => `₹${Number(n || 0).toLocaleString('en-IN')}`;
const clock = (d) =>
  new Date(d).toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit' });
const stamp = (d) =>
  new Date(d).toLocaleString('en-IN', {
    day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit',
  });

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

export default function SalesPage() {
  const [isOwner, setIsOwner] = useState(false);
  const [dash, setDash] = useState(null);
  const [rows, setRows] = useState([]);
  const [flags, setFlags] = useState([]);
  const [fragranceCount, setFragranceCount] = useState(0);
  const [range, setRange] = useState('today');
  const [onlyFlagged, setOnlyFlagged] = useState(false);
  const [open, setOpen] = useState(null);        // bill being viewed
  const [showTop, setShowTop] = useState(false);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    setLoading(true);
    const { data: auth } = await supabase.auth.getUser();
    let owner = false;
    if (auth?.user) {
      const { data: st } = await supabase
        .from('staff').select('is_owner').eq('id', auth.user.id).maybeSingle();
      owner = !!st?.is_owner;
      setIsOwner(owner);
    }

    const since = new Date();
    if (range === 'today') since.setHours(0, 0, 0, 0);
    else since.setDate(since.getDate() - Number(!owner && range === '30' ? '7' : range));

    const [salesRes, dashRes, flagRes, fragRes] = await Promise.all([
      supabase.from('v_sales_enriched').select('*')
        .gte('sold_at', since.toISOString()).order('sold_at', { ascending: false }),
      owner ? supabase.from('v_dashboard').select('*').single() : Promise.resolve({ data: null }),
      owner ? supabase.from('v_open_flags').select('*') : Promise.resolve({ data: [] }),
      supabase.from('fragrances').select('id', { count: 'exact', head: true }).eq('active', true),
    ]);

    if (salesRes.error) setError(salesRes.error.message);
    setRows(salesRes.data || []);
    if (dashRes?.data) setDash(dashRes.data);
    setFlags(flagRes?.data || []);
    setFragranceCount(fragRes?.count ?? 0);
    setLoading(false);
  }, [range]);

  useEffect(() => { load(); }, [load]);

  // Rows come back one per bottle; group them into bills for display.
  const bills = useMemo(() => {
    const map = new Map();
    rows.forEach((r) => {
      const key = r.bill_id || r.id;
      if (!map.has(key)) {
        map.set(key, {
          key, bill_number: r.bill_number, sold_at: r.sold_at,
          payment_mode: r.payment_mode,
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
  }, [rows]);

  const shownBills = onlyFlagged ? bills.filter((b) => b.flagged) : bills;

  // Ranked by bottles sold in the visible range. Reversals excluded.
  const topFragrances = useMemo(() => {
    const c = {};
    rows.filter((r) => !r.is_reversal && !r.was_reversed)
        .forEach((r) => { c[r.fragrance_name] = (c[r.fragrance_name] || 0) + 1; });
    return Object.entries(c).sort((a, b) => b[1] - a[1]);
  }, [rows]);

  const soldBottles = topFragrances.reduce((s, [, n]) => s + n, 0);

  // What discounts cost in the visible range: offers, and prices the owner
  // approved below normal. Only bottles still standing count. A bottle typed
  // below its offer price counts as owner-approved, not as the offer.
  const discounts = useMemo(() => {
    const byOffer = {};
    let offers = 0, approved = 0, approvedBottles = 0;
    rows.filter((r) => !r.is_reversal && !r.was_reversed
      && r.list_price != null && Number(r.price) < Number(r.list_price))
      .forEach((r) => {
        const off = Number(r.list_price) - Number(r.price);
        if (r.price_reason) { approved += off; approvedBottles += 1; }
        else if (r.offer_name) { offers += off; byOffer[r.offer_name] = (byOffer[r.offer_name] || 0) + off; }
      });
    return { offers, approved, approvedBottles, byOffer: Object.entries(byOffer).sort((a, b) => b[1] - a[1]) };
  }, [rows]);

  // Averages are over the VISIBLE RANGE, not today, because a single day's
  // average at 3-4 bills is noise. The tile says which range it covers.
  const average = useMemo(() => {
    if (!bills.length) return null;
    const revenue = bills.reduce((s, b) => s + b.total, 0);
    const bottles = bills.reduce((s, b) => s + b.bottles, 0);
    return {
      bill: Math.round(revenue / bills.length),
      bottles: (bottles / bills.length).toFixed(1),
    };
  }, [bills]);

  function exportCsv() {
    const head = ['Bill', 'Date', 'Customer', 'Phone', 'Fragrance', 'Size ml', 'Price', 'Normal price', 'Offer', 'Price note', 'Payment', 'Reversal'];
    const q = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
    const lines = rows.map((r) => [
      r.bill_number, new Date(r.sold_at).toLocaleString('en-IN'),
      r.customer_name, r.customer_phone, r.fragrance_name,
      r.size_ml, r.price, r.list_price, r.offer_name,
      r.price_reason === 'owner_approved' ? 'owner approved' : '',
      r.payment_mode, r.is_reversal ? 'yes' : '',
    ].map(q).join(','));
    const blob = new Blob([[head.map(q).join(','), ...lines].join('\n')], { type: 'text/csv' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `oudane-sales-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(a.href);
  }

  const ranges = isOwner ? RANGES : STAFF_RANGES;
  const rangeLabel = RANGES.find(([k]) => k === range)[1].toLowerCase();

  /* ---- pieces both layouts use ------------------------------------------ */

  const errorBox = error ? (
    <p className="rounded-lg border border-warn bg-warn/10 px-4 py-3 text-[14px] text-warn">{error}</p>
  ) : null;

  const flagBar = (isOwner && dash?.flags_open > 0) ? (
    <button
      onClick={() => setOnlyFlagged(!onlyFlagged)}
      className="flex w-full items-center justify-between rounded-lg border border-warn/40 bg-warn/10 px-4 py-3"
    >
      <span className="text-[15px] font-semibold text-warn">
        {dash.flags_open} bill{dash.flags_open > 1 ? 's' : ''} flagged for review
      </span>
      <span className="text-[13px] text-warn">{onlyFlagged ? 'show all' : 'view'}</span>
    </button>
  ) : null;

  const discountBox = isOwner && (discounts.offers > 0 || discounts.approved > 0) ? (
    <div className="rounded-lg border border-line bg-surface p-3.5">
      <p className="mb-1.5 text-[11px] font-medium uppercase tracking-[0.14em] text-muted">
        Discounts · {rangeLabel}
      </p>
      {discounts.offers > 0 && (
        <p className="text-[15px] tabular-nums">
          <span className="font-semibold">{rupees(discounts.offers)}</span> in offers
          <span className="block text-[13px] text-muted">
            {discounts.byOffer.map(([n, v]) => `${n} ${rupees(v)}`).join(' · ')}
          </span>
        </p>
      )}
      {discounts.approved > 0 && (
        <p className={`text-[15px] tabular-nums ${discounts.offers > 0 ? 'mt-2' : ''}`}>
          <span className="font-semibold">{rupees(discounts.approved)}</span> in owner-approved prices
          <span className="block text-[13px] text-muted">
            {discounts.approvedBottles} bottle{discounts.approvedBottles === 1 ? '' : 's'} typed below normal
          </span>
        </p>
      )}
    </div>
  ) : null;

  const topSellerTile = (
    <button
      onClick={() => setShowTop(true)}
      className="flex flex-col justify-between rounded-lg border border-accent bg-surface p-3.5 text-left transition-colors hover:bg-accent-tint"
    >
      <div>
        <div className="mb-1 flex items-center justify-between">
          <span className="text-[11px] uppercase tracking-[0.14em] text-muted">Top seller</span>
          <span className="text-[15px] leading-none text-accent-deep">›</span>
        </div>
        <p className="text-[17px] font-semibold leading-tight">
          {topFragrances[0]?.[0] ?? '—'}
        </p>
      </div>
      <p className="mt-1 text-[12px] tabular-nums text-muted">
        {topFragrances[0] ? `${topFragrances[0][1]} sold · see all` : 'no sales yet'}
      </p>
    </button>
  );

  // =========================================================================
  return (
    <>
      {/* ================= phone: stacked ================================ */}
      <div className="space-y-4 desk:hidden">
        <header className="flex items-baseline justify-between">
          <h1 className="text-[22px] font-semibold tracking-tight">Sales</h1>
          {isOwner && rows.length > 0 && (
            <button onClick={exportCsv} className="text-[14px] font-medium text-accent-deep">
              Export CSV
            </button>
          )}
        </header>

        {errorBox}

        {isOwner && dash && (
          <>
            <div className="grid grid-cols-2 gap-2">
              <Tile label="Revenue today" value={rupees(dash.revenue_today)}
                    sub={`${rupees(dash.revenue_month)} this month`} accent />
              <Tile label="Bottles today" value={dash.bottles_today}
                    sub={`${dash.bottles_month} this month`} />
              <Tile label="Cash today" value={rupees(dash.cash_today)} />
              <Tile label="UPI today" value={rupees(dash.upi_today)} />
              {/* The capture ratio lives here rather than as its own percentage
                  tile — concrete numbers read better at this volume, and it is
                  still the early warning that staff have stopped asking. */}
              <Tile label="Customers" value={dash.customers_total}
                    sub={dash.capture_rate_30d === null
                      ? 'no sales yet'
                      : `${dash.capture_rate_30d}% of sales, 30 days`} />
              {topSellerTile}
            </div>
            {flagBar}
          </>
        )}

        <div
          className="grid gap-1 rounded-lg bg-surface-2 p-1"
          style={{ gridTemplateColumns: `repeat(${ranges.length}, minmax(0, 1fr))` }}
        >
          {ranges.map(([k, label]) => (
            <button
              key={k} onClick={() => { setRange(k); setOnlyFlagged(false); }}
              className={`rounded-md py-2.5 text-[14px] ${
                range === k ? 'border border-line bg-surface font-semibold' : 'font-medium text-muted'
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        {discountBox}

        <div className="rounded-lg border border-line bg-surface">
          {loading && <p className="p-5 text-center text-[14px] text-muted">Loading…</p>}
          {!loading && shownBills.length === 0 && (
            <p className="p-5 text-center text-[14px] text-muted">
              {onlyFlagged ? 'No flagged bills in this period.' : 'No sales in this period.'}
            </p>
          )}
          {shownBills.map((b, i) => (
            <button
              key={b.key} onClick={() => setOpen(b)}
              className={`flex w-full items-center justify-between p-3.5 text-left ${
                i < shownBills.length - 1 ? 'border-b border-line' : ''
              }`}
            >
              <span>
                <span className="text-[15px] font-medium">
                  {b.customer_name || b.customer_phone || 'Walk-in'}
                </span>
                {b.flagged && (
                  <span className="ml-2 rounded bg-warn/15 px-1.5 py-0.5 text-[11px] font-medium text-warn">
                    flagged
                  </span>
                )}
                <span className="mt-0.5 block text-[12px] tabular-nums text-muted">
                  #{b.bill_number} · {b.bottles} bottle{b.bottles === 1 ? '' : 's'} ·{' '}
                  {b.payment_mode?.toUpperCase()} · {stamp(b.sold_at)}
                </span>
              </span>
              <span className={`text-[15px] font-semibold tabular-nums ${b.hasReversal ? 'text-muted' : ''}`}>
                {rupees(b.total)}
              </span>
            </button>
          ))}
        </div>

        {open && (
          <BillSheet
            bill={open} isOwner={isOwner} variant="sheet"
            flag={flags.find((f) => open.items.some((it) => it.id === f.sale_id))}
            onClose={() => setOpen(null)}
            onChanged={() => { setOpen(null); load(); }}
          />
        )}
      </div>

      {/* ================= desktop: table + side panel =================== */}
      <div className="hidden h-screen desk:flex">
        <div className="min-w-0 flex-1 overflow-y-auto p-6">
          <div className="mb-4 flex items-center justify-between">
            <h1 className="text-[23px] font-semibold tracking-[-0.02em]">Sales</h1>
            {isOwner && rows.length > 0 && (
              <button
                onClick={exportCsv}
                className="rounded-lg border border-line bg-surface px-4 py-2.5 text-[14px] font-semibold transition-colors hover:border-accent hover:bg-surface-2"
              >
                Export CSV
              </button>
            )}
          </div>

          {errorBox && <div className="mb-4">{errorBox}</div>}

          {isOwner && dash && (
            <>
              <div className="mb-2.5 grid grid-cols-3 gap-2.5">
                <Tile label="Revenue today" value={rupees(dash.revenue_today)}
                      sub={`${rupees(dash.revenue_month)} this month`} accent />
                <Tile label="Bottles today" value={dash.bottles_today}
                      sub={`${dash.bottles_month} this month`} />
                <Tile
                  label="Cash / UPI today"
                  value={<>
                    {rupees(dash.cash_today)}
                    <span className="font-medium text-muted"> / </span>
                    {rupees(dash.upi_today)}
                  </>}
                  sub="drawer should match the cash figure"
                />
              </div>
              <div className="mb-4 grid grid-cols-3 gap-2.5">
                <Tile label="Customers" value={dash.customers_total}
                      sub={dash.capture_rate_30d === null
                        ? 'no sales yet'
                        : `${dash.capture_rate_30d}% of sales captured, 30 days`} />
                {topSellerTile}
                <Tile
                  label="Average bill"
                  value={average ? rupees(average.bill) : '—'}
                  sub={average ? `${average.bottles} bottles per bill · ${rangeLabel}` : 'no sales yet'}
                />
              </div>
              {flagBar && <div className="mb-4">{flagBar}</div>}
            </>
          )}

          <div className="mb-3.5 inline-grid grid-flow-col gap-1 rounded-lg bg-surface-2 p-1">
            {ranges.map(([k, label]) => (
              <button
                key={k} onClick={() => { setRange(k); setOnlyFlagged(false); }}
                className={`rounded-md px-6 py-2.5 text-[14px] transition-colors ${
                  range === k
                    ? 'border border-line bg-surface font-semibold'
                    : 'font-medium text-muted hover:text-text'
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          {discountBox && <div className="mb-3.5 max-w-xl">{discountBox}</div>}

          <div className="overflow-hidden rounded-lg border border-line bg-surface">
            {loading && <p className="p-6 text-center text-[14px] text-muted">Loading…</p>}
            {!loading && shownBills.length === 0 && (
              <p className="p-6 text-center text-[14px] text-muted">
                {onlyFlagged ? 'No flagged bills in this period.' : 'No sales in this period.'}
              </p>
            )}
            {!loading && shownBills.length > 0 && (
              <table className="w-full border-collapse">
                <thead>
                  <tr>
                    {['Customer', 'Bill', 'Items', 'Payment', 'Time'].map((h) => (
                      <th key={h} className="border-b border-line bg-paper px-3.5 py-2.5 text-left text-[11px] font-medium uppercase tracking-[0.14em] text-muted">
                        {h}
                      </th>
                    ))}
                    <th className="border-b border-line bg-paper px-3.5 py-2.5 text-right text-[11px] font-medium uppercase tracking-[0.14em] text-muted">
                      Total
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {shownBills.map((b) => {
                    const selected = open?.key === b.key;
                    return (
                      <tr
                        key={b.key} onClick={() => setOpen(b)}
                        className={`cursor-pointer border-b border-line last:border-b-0 ${
                          selected ? 'bg-accent-tint' : 'hover:bg-surface-2'
                        }`}
                      >
                        <td className="w-[26%] px-3.5 py-3 text-[15px] font-medium">
                          {b.customer_name || b.customer_phone || 'Walk-in'}
                          {b.flagged && (
                            <span className="ml-2 rounded bg-warn/15 px-1.5 py-0.5 text-[11px] font-semibold text-warn">
                              flagged
                            </span>
                          )}
                        </td>
                        <td className="px-3.5 py-3 text-[15px] tabular-nums text-muted">
                          #{b.bill_number}
                        </td>
                        <td className="w-[30%] px-3.5 py-3 text-[14px] text-muted">
                          {itemsSummary(b.items).map((it, n, arr) => (
                            <span key={it.label} className={it.reversed ? 'line-through' : ''}>
                              {it.label}{n < arr.length - 1 ? ', ' : ''}
                            </span>
                          ))}
                        </td>
                        <td className="px-3.5 py-3">
                          <span className="rounded border border-line px-1.5 py-0.5 text-[12px] font-medium text-muted">
                            {b.payment_mode?.toUpperCase()}
                          </span>
                        </td>
                        <td className="px-3.5 py-3 text-[14px] tabular-nums text-muted">
                          {clock(b.sold_at)}
                        </td>
                        <td className={`px-3.5 py-3 text-right text-[15px] font-semibold tabular-nums ${
                          b.hasReversal ? 'text-muted' : ''
                        }`}>
                          {rupees(b.total)}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            )}
          </div>
        </div>

        {open && (
          <BillSheet
            bill={open} isOwner={isOwner} variant="panel"
            flag={flags.find((f) => open.items.some((it) => it.id === f.sale_id))}
            onClose={() => setOpen(null)}
            onChanged={() => { setOpen(null); load(); }}
          />
        )}
      </div>

      {showTop && (
        <TopFragrances
          list={topFragrances} sold={soldBottles}
          fragranceCount={fragranceCount}
          rangeLabel={rangeLabel}
          onClose={() => setShowTop(false)}
        />
      )}
    </>
  );
}

function Tile({ label, value, sub, accent }) {
  return (
    <div className="rounded-lg border border-line bg-surface p-3.5">
      <p className="mb-1 text-[11px] uppercase tracking-[0.14em] text-muted">{label}</p>
      <p className={`text-[24px] font-semibold tabular-nums ${accent ? 'text-accent-deep' : ''}`}>{value}</p>
      {sub && <p className="mt-0.5 text-[12px] tabular-nums text-muted">{sub}</p>}
    </div>
  );
}

/* -------------------------------------------------------- top fragrances */
function TopFragrances({ list, sold, fragranceCount, rangeLabel, onClose }) {
  const max = list[0]?.[1] || 1;
  const dead = Math.max(0, fragranceCount - list.length);

  return (
    <div className="fixed inset-0 z-30 flex items-end bg-text/40 desk:items-center desk:justify-center" onClick={onClose}>
      <div
        className="mx-auto max-h-[85vh] w-full max-w-md overflow-y-auto rounded-t-2xl border-t border-line bg-surface px-4 pb-6 pt-3 md:max-w-2xl desk:max-w-lg desk:rounded-xl desk:border desk:px-5 desk:pt-5"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="mx-auto mb-4 h-1 w-9 rounded-full bg-line desk:hidden" />

        <div className="mb-1 flex items-baseline justify-between">
          <span className="text-[19px] font-semibold">What&apos;s selling</span>
          <span className="text-[13px] text-muted">{rangeLabel}</span>
        </div>
        <p className="mb-5 text-[13px] tabular-nums text-muted">
          {sold} bottle{sold === 1 ? '' : 's'} across {list.length} fragrance{list.length === 1 ? '' : 's'}
        </p>

        {list.length === 0 ? (
          <p className="py-6 text-center text-[14px] text-muted">Nothing sold in this period.</p>
        ) : (
          <div className="mb-4 rounded-lg border border-line">
            {list.map(([name, n], i) => (
              <div key={name} className={`flex items-center gap-3 px-3.5 py-3 ${
                i < list.length - 1 ? 'border-b border-line' : ''}`}>
                <span className={`w-4 text-[13px] font-semibold tabular-nums ${
                  i === 0 ? 'text-accent-deep' : 'text-muted'}`}>{i + 1}</span>
                <span className="flex-1 text-[15px] font-medium">{name}</span>
                <span className="h-1.5 w-[90px] overflow-hidden rounded-full bg-surface-2">
                  <span className="block h-full rounded-full bg-accent"
                        style={{ width: `${Math.round((n / max) * 100)}%` }} />
                </span>
                <span className="w-6 text-right text-[14px] font-semibold tabular-nums">{n}</span>
              </div>
            ))}
          </div>
        )}

        {/* Dead stock is money on a shelf, and nothing else in the app says so. */}
        {dead > 0 && (
          <p className="mb-4 rounded-lg border border-line bg-paper px-3.5 py-3 text-[13px] text-muted">
            <span className="font-semibold text-text">{dead} fragrance{dead === 1 ? '' : 's'}</span>{' '}
            sold nothing in this period.
          </p>
        )}

        <button onClick={onClose} className="w-full py-2 text-[14px] text-muted">Close</button>
      </div>
    </div>
  );
}

/* ------------------------------------------------------------- bill sheet */
// variant 'sheet' is the phone's bottom sheet; 'panel' is the desktop side
// column. Only the chrome differs — everything inside is built once.
function BillSheet({ bill, isOwner, flag, onClose, onChanged, variant = 'sheet' }) {
  const [action, setAction] = useState(null);   // null | 'flag' | 'reverse' | 'dismiss'
  const [target, setTarget] = useState(null);   // which bottles a reversal covers
  const [reason, setReason] = useState('');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');

  useEffect(() => {
    const onKey = (e) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const live = bill.items.filter((it) => !it.is_reversal && !it.was_reversed);

  // Show one row per bottle. A reversal's negative row is folded into its
  // original line (struck through, with the reason). The row is only kept on
  // its own when the original sale is outside the visible range.
  const originalIds = new Set(bill.items.filter((it) => !it.is_reversal).map((it) => it.id));
  const displayItems = bill.items.filter(
    (it) => !it.is_reversal || !originalIds.has(it.reverses_sale_id)
  );

  async function submitFlag() {
    if (!reason) return;
    setBusy(true); setErr('');
    const { data: auth } = await supabase.auth.getUser();
    // Flags live in their own table — sales cannot be updated.
    const { error } = await supabase.from('sale_flags').insert({
      sale_id: bill.items[0].id,
      flagged_by: auth?.user?.id ?? null,
      reason, note: note || null,
    });
    setBusy(false);
    if (!error) { onChanged(); return; }
    setErr(
      error.code === '23505' || error.message.includes('duplicate') ? 'This bill is already flagged.'
      : /fetch|network/i.test(error.message) ? 'No internet connection — the flag was not sent. Try again.'
      : `The flag was not sent (${error.message}). Try again, or tell the owner directly.`
    );
  }

  async function resolveFlag(userId) {
    if (!flag) return;
    await supabase.from('sale_flags')
      .update({ resolved_at: new Date().toISOString(), resolved_by: userId })
      .eq('id', flag.id);
  }

  async function dismiss() {
    setBusy(true); setErr('');
    const { data: auth } = await supabase.auth.getUser();
    await resolveFlag(auth?.user?.id ?? null);
    setBusy(false);
    onChanged();
  }

  // `items` is either one bottle or every live bottle in the bill.
  async function reverse(items) {
    setBusy(true); setErr('');
    const { data: auth } = await supabase.auth.getUser();
    const returnsOil = (REVERSAL_REASONS.find(([k]) => k === reason) || [])[2] === true;
    // NEGATIVE price is what makes revenue net out. size_ml stays positive.
    // returns_oil decides whether the trigger writes an oil movement at all.
    const toInsert = items.map((it) => ({
      customer_id: it.customer_id,
      fragrance_id: it.fragrance_id,
      size_ml: it.size_ml,
      price: -Number(it.price),
      bill_id: it.bill_id,
      bill_number: it.bill_number,
      payment_mode: it.payment_mode,
      // Mirrors the price: negative, so list and charged totals both net out.
      list_price: it.list_price == null ? null : -Number(it.list_price),
      offer_id: it.offer_id ?? null,
      price_reason: it.price_reason ?? null,
      reverses_sale_id: it.id,
      reversal_reason: reason || 'other',
      returns_oil: returnsOil,
      created_by: auth?.user?.id ?? null,
    }));
    if (toInsert.length === 0) { setBusy(false); setErr('Nothing left to reverse.'); return; }

    const { error } = await supabase.from('sales').insert(toInsert);
    if (error) { setErr(error.message); setBusy(false); return; }

    // Reversing settles the flag. Without this the counter still reads "1
    // flagged" after the fix, and the owner does the work twice.
    await resolveFlag(auth?.user?.id ?? null);
    setBusy(false);
    onChanged();
  }

  const content = (
    <>
      <div className="mb-1 flex items-baseline justify-between gap-3">
        <span className="text-[19px] font-semibold tabular-nums">Bill #{bill.bill_number}</span>
        <span className="flex items-baseline gap-3">
          <span className="text-[17px] font-semibold tabular-nums">{rupees(bill.total)}</span>
          {variant === 'panel' && (
            <button
              onClick={onClose}
              className="h-10 rounded-lg border border-line bg-surface px-3 text-[14px] font-medium transition-colors hover:bg-surface-2"
            >
              Close
            </button>
          )}
        </span>
      </div>
      <p className="mb-5 text-[13px] text-muted">
        {bill.customer_name || 'Walk-in'}
        {bill.customer_phone && <span className="tabular-nums"> · {bill.customer_phone}</span>}
        {' · '}{bill.payment_mode?.toUpperCase()}
        {' · '}{stamp(bill.sold_at)}
      </p>

      {/* The flag goes above the items: it is why the owner opened this. */}
      {flag && (
        <div className="mb-4 rounded-lg border border-warn/35 bg-warn/[0.07] px-3.5 py-3">
          <p className="mb-1.5 text-[11px] uppercase tracking-[0.14em] text-warn">
            Flagged by {flag.flagged_by_name || 'staff'} · {stamp(flag.created_at)}
          </p>
          <p className="text-[15px] font-semibold">{REASON_LABEL[flag.reason] || flag.reason.replace(/_/g, ' ')}</p>
          {flag.note && <p className="mt-0.5 text-[14px] leading-snug text-muted">&ldquo;{flag.note}&rdquo;</p>}
        </div>
      )}

      {err && <p className="mb-3 text-[13px] text-warn">{err}</p>}

      <p className="mb-2 text-[11px] uppercase tracking-[0.14em] text-muted">Items</p>
      <div className="mb-5 rounded-lg border border-line">
        {displayItems.map((it, i) => {
          const dead = it.is_reversal || it.was_reversed;
          const rev = it.was_reversed
            ? bill.items.find((r) => r.is_reversal && r.reverses_sale_id === it.id)
            : null;
          const reversalReason = it.is_reversal ? it.reversal_reason : rev?.reversal_reason;
          return (
            <div key={it.id} className={`flex items-center justify-between gap-2 p-3 ${
              i < displayItems.length - 1 ? 'border-b border-line' : ''}`}>
              <span className={`flex-1 text-[15px] ${dead ? 'text-muted line-through' : ''}`}>
                {it.fragrance_name} <span className="text-muted">· {it.size_ml}ml</span>
                {!it.is_reversal && it.list_price != null && Number(it.price) < Number(it.list_price) && (
                  <span className="block text-[13px] tabular-nums text-muted no-underline">
                    <s>{rupees(it.list_price)}</s>
                    {it.price_reason === 'owner_approved'
                      ? <span className="text-warn"> · owner approved</span>
                      : it.offer_name ? <span className="text-accent-deep"> · {it.offer_name}</span> : null}
                  </span>
                )}
                {dead && reversalReason && (
                  <span className="ml-2 text-[12px] text-warn no-underline">
                    reversed: {reversalReason.replace(/_/g, ' ')}
                  </span>
                )}
              </span>
              <span className="text-[15px] font-medium tabular-nums">{rupees(it.price)}</span>
              {/* Per-item reversal: three bottles with one wrong size should
                  not mean cancelling and re-ringing the other two. */}
              {isOwner && !dead && !action && (
                <button
                  onClick={() => { setTarget([it]); setAction('reverse'); }}
                  className="rounded-md border border-warn/40 bg-warn/[0.06] px-2.5 py-1.5 text-[12px] font-semibold text-warn transition-colors hover:bg-warn/10"
                >
                  reverse
                </button>
              )}
            </div>
          );
        })}
      </div>

      {/* ---- idle: what can be done from here ---- */}
      {!action && (
        <>
          {!isOwner && !bill.flagged && (
            <button onClick={() => setAction('flag')}
              className="w-full rounded-lg border border-line py-3 text-[15px] font-medium">
              Flag this bill for the owner
            </button>
          )}
          {!isOwner && bill.flagged && (
            <p className="rounded-lg border border-warn/40 bg-warn/10 py-3 text-center text-[14px] font-medium text-warn">
              Already flagged for review
            </p>
          )}

          {isOwner && (
            <>
              <p className="mb-2 text-[11px] uppercase tracking-[0.14em] text-muted">
                {flag ? 'Decide' : 'Actions'}
              </p>
              {live.length > 1 && (
                <button onClick={() => { setTarget(live); setAction('reverse'); }}
                  className="mb-2 w-full rounded-lg border border-warn/40 bg-warn/[0.06] py-3.5 text-center transition-colors hover:bg-warn/10">
                  <span className="block text-[15px] font-semibold text-warn">
                    Reverse the whole bill
                  </span>
                  <span className="mt-0.5 block text-[12px] text-muted">
                    All {live.length} bottles. Use the row buttons for just one.
                  </span>
                </button>
              )}
              {flag && (
                <button onClick={() => setAction('dismiss')}
                  className="w-full rounded-lg border border-line bg-surface py-3.5 text-center transition-colors hover:bg-surface-2">
                  <span className="block text-[15px] font-semibold">Dismiss — the bill is correct</span>
                  <span className="mt-0.5 block text-[12px] text-muted">
                    Clears the flag. Nothing else changes.
                  </span>
                </button>
              )}
              {live.length === 0 && !flag && (
                <p className="py-2 text-center text-[14px] text-muted">
                  This bill has already been reversed.
                </p>
              )}
            </>
          )}
        </>
      )}

      {/* ---- confirm ---- */}
      {action === 'dismiss' && (
        <>
          <p className="mb-3 text-[14px] leading-snug">
            The flag will be cleared and the bill left exactly as it is.
          </p>
          <button onClick={dismiss} disabled={busy}
            className="mb-2 w-full rounded-lg bg-accent py-3.5 text-[16px] font-semibold text-text disabled:opacity-50">
            {busy ? 'Saving…' : 'Dismiss the flag'}
          </button>
          <button onClick={() => setAction(null)} className="w-full py-2 text-[14px] text-muted">
            Cancel
          </button>
        </>
      )}

      {(action === 'flag' || action === 'reverse') && (
        <>
          <p className="mb-2 text-[11px] uppercase tracking-[0.14em] text-muted">
            {action === 'flag' ? 'What is wrong?' : 'Reason for reversal'}
          </p>
          <div className="mb-3 grid grid-cols-2 gap-2">
            {(action === 'flag' ? FLAG_REASONS : REVERSAL_REASONS).map(([k, label]) => (
              <button key={k} onClick={() => setReason(k)}
                className={`rounded-lg px-2 py-3 text-[14px] font-medium transition-colors ${
                  reason === k ? 'bg-accent text-text' : 'border border-line bg-paper hover:bg-surface-2'
                }`}>
                {label}
              </button>
            ))}
          </div>

          {action === 'flag' && (
            <input
              value={note} onChange={(e) => setNote(e.target.value)}
              placeholder="Note (optional)"
              className="mb-3 w-full rounded-lg border border-line bg-paper px-4 py-3 text-base outline-none focus:border-accent"
            />
          )}

          {action === 'reverse' && target && (
            <p className="mb-2 text-[13px] font-medium">
              Reversing {target.length === 1
                ? `${target[0].fragrance_name} ${target[0].size_ml}ml`
                : `all ${target.length} bottles`}
            </p>
          )}

          {/* Spell out which way the oil goes — it is the one consequence
              that is not obvious from the reason itself. */}
          <p className="mb-3 text-[12px] text-muted">
            {action === 'flag'
              ? 'Recorded with your name. The bill itself is not changed.'
              : reason
                ? ((REVERSAL_REASONS.find(([k]) => k === reason) || [])[2]
                    ? 'The money comes off and the oil goes back to stock.'
                    : 'The money comes off. The oil stays used up — the perfume was already made.')
                : 'Pick a reason. It decides whether the oil goes back to stock.'}
          </p>

          <button
            onClick={() => action === 'flag' ? submitFlag() : reverse(target || live)}
            disabled={busy || !reason}
            className="mb-2 w-full rounded-lg bg-accent py-3.5 text-[16px] font-semibold text-text disabled:bg-surface-2 disabled:text-muted"
          >
            {busy ? 'Saving…' : action === 'flag' ? 'Flag it' : 'Reverse the bill'}
          </button>
          <button onClick={() => { setAction(null); setReason(''); }}
            className="w-full py-2 text-[14px] text-muted">
            Cancel
          </button>
        </>
      )}
    </>
  );

  if (variant === 'panel') {
    return (
      <div className="w-[372px] shrink-0 overflow-y-auto border-l border-line bg-surface px-5 py-6">
        {content}
      </div>
    );
  }

  // A real Close as well as tap-outside: when Flag is the only button, someone
  // who just wants out may press it.
  return (
    <div className="fixed inset-0 z-30 flex items-end bg-text/40" onClick={onClose}>
      <div
        role="dialog" aria-modal="true" aria-label={`Bill ${bill.bill_number}`}
        className="mx-auto max-h-[85vh] w-full max-w-md overflow-y-auto rounded-t-xl border-t border-line bg-surface px-4 pb-6 pt-4 md:max-w-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        {content}
        <button
          onClick={onClose}
          className="mt-4 h-12 w-full rounded-lg border border-line bg-surface text-[15px] font-medium transition-colors hover:bg-surface-2"
        >
          Close
        </button>
      </div>
    </div>
  );
}
