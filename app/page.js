// FILE: oudane/app/page.js
//
// Bill screen. Target: phone + fragrance + payment + save in under 10 seconds.
//
// Two layouts, one set of logic. Under 1120px it is the single column a phone
// at the counter uses. At or above it, the three panes from the desktop
// mockup: fragrance picker, customer, bill. The pieces both layouts share
// (cart lines, fragrance grid, payment picker, the CTA) are built once above
// `return` and arranged twice below it.
//
// Contract with the database (migration 003):
//   * bill_number comes from rpc('next_bill_number'), called ONCE per bill and
//     written to every row in it.
//   * quantity N inserts N rows sharing one bill_id, so the oil trigger fires
//     once per bottle.
//   * payment_mode is 'cash' or 'upi' only, and is required.
//   * sales cannot be updated or deleted — a failed save must be retried, never
//     patched.

'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { supabase, cleanPhone, isValidPhone, DEFAULT_PRICES, SIZES } from '../lib/supabase';

const todayISO = () => new Date().toISOString().slice(0, 10);
const rupees = (n) => `₹${Number(n || 0).toLocaleString('en-IN')}`;
const shortDate = (d) =>
  new Date(d).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' });

export default function BillScreen() {
  const [fragrances, setFragrances] = useState([]);
  const [topIds, setTopIds] = useState([]);

  // customer
  const [phone, setPhone] = useState('');
  const [editingPhone, setEditingPhone] = useState(true);
  const [customer, setCustomer] = useState(null);
  const [history, setHistory] = useState([]);
  const [name, setName] = useState('');
  const [declined, setDeclined] = useState(false);

  // bill
  const [cart, setCart] = useState([]);
  const [query, setQuery] = useState('');
  const [paymentMode, setPaymentMode] = useState(null);   // no default, on purpose
  const [saleDate, setSaleDate] = useState(todayISO());
  const [showDate, setShowDate] = useState(false);

  // Set only when this screen was opened by "Bill it now" on Reservations.
  const [reservation, setReservation] = useState(null);
  const [resvWarn, setResvWarn] = useState('');

  const [saving, setSaving] = useState(false);
  const [flash, setFlash] = useState('');
  const [error, setError] = useState('');
  const phoneRef = useRef(null);
  const nameRef = useRef(null);
  const searchRef = useRef(null);

  const total = cart.reduce((s, l) => s + Number(l.price || 0) * l.qty, 0);
  const bottles = cart.reduce((s, l) => s + l.qty, 0);

  // ---- load fragrances, and rank the top six by real sales ----------------
  useEffect(() => {
    (async () => {
      const { data: frs, error: e1 } = await supabase
        .from('fragrances')
        .select('id,name,price_50,price_100')
        .eq('active', true)
        .order('name');
      if (e1) { setError(e1.message); return; }
      setFragrances(frs || []);

      // Counted client-side rather than in a view: ~100 rows a month, and it
      // saves a migration. Ranks by what actually sells, so it self-corrects.
      const since = new Date(Date.now() - 30 * 864e5).toISOString();
      const { data: recent } = await supabase
        .from('sales').select('fragrance_id').gte('sold_at', since);

      const counts = {};
      (recent || []).forEach((r) => { counts[r.fragrance_id] = (counts[r.fragrance_id] || 0) + 1; });
      const ranked = Object.keys(counts).sort((a, b) => counts[b] - counts[a]).slice(0, 6);
      // Cold start: no sales yet, so fall back to the first six alphabetically.
      setTopIds(ranked.length ? ranked : (frs || []).slice(0, 6).map((f) => f.id));
    })();
  }, []);

  // ---- arriving from "Bill it now" on the Reservations screen -------------
  // The link is /?reservation=..&phone=..&fragrance=..&size=.. — read once, on
  // arrival. Read from window.location rather than useSearchParams: this route
  // is prerendered, and that hook would force a Suspense boundary around the
  // whole screen for a value only wanted on mount. Waits for fragrances,
  // because the line needs the real name and price, then strips the query so a
  // mid-sale refresh cannot add the same line twice.
  const prefilled = useRef(false);
  useEffect(() => {
    if (prefilled.current || fragrances.length === 0) return;
    prefilled.current = true;

    const q = new URLSearchParams(window.location.search);
    const id = q.get('reservation');
    if (!id) return;

    const p = cleanPhone(q.get('phone') || '');
    if (isValidPhone(p)) setPhone(p);          // triggers the lookup below

    const size = Number(q.get('size')) === 100 ? 100 : 50;
    const fragranceId = q.get('fragrance');
    const f = fragrances.find((x) => x.id === fragranceId);

    // A deactivated fragrance still arms the reservation — the customer is
    // standing there; staff pick the line by hand.
    if (f) {
      setCart([{
        key: Date.now() + Math.random(),
        fragranceId: f.id, name: f.name,
        size, price: priceFor(f, size), qty: 1,
      }]);
    }
    setReservation({ id, fragranceId, size, name: f?.name || null });

    window.history.replaceState(null, '', window.location.pathname);
  }, [fragrances]);

  // ---- customer lookup once ten digits are in ----------------------------
  useEffect(() => {
    if (!isValidPhone(phone)) { setCustomer(null); setHistory([]); return; }
    let cancelled = false;

    (async () => {
      const { data: c } = await supabase
        .from('customers').select('id,name').eq('phone', phone).maybeSingle();
      if (cancelled) return;
      setCustomer(c || null);
      if (c?.name) setName(c.name);
      setEditingPhone(false);          // collapse — the number will not change

      if (c) {
        // The desktop pane shows what they have bought before, so this pulls
        // the history rather than only the last line. Reversed bottles are
        // dropped: they were never really sold, and counting them inflates
        // both the visit count and the lifetime total.
        const { data: s } = await supabase
          .from('v_sales_enriched')
          .select('id,fragrance_name,size_ml,sold_at,price,bill_id,was_reversed')
          .eq('customer_id', c.id)
          .is('reverses_sale_id', null)
          .order('sold_at', { ascending: false })
          .limit(50);
        if (!cancelled) setHistory((s || []).filter((r) => !r.was_reversed));
      } else setHistory([]);
    })();

    return () => { cancelled = true; };
  }, [phone]);

  const lastBuy = history[0] || null;
  const visits = useMemo(
    () => new Set(history.map((h) => h.bill_id || h.id)).size, [history]);
  const spend = useMemo(
    () => history.reduce((s, h) => s + Number(h.price || 0), 0), [history]);

  // ---- cart ---------------------------------------------------------------
  function priceFor(f, size) {
    return f?.[size === 50 ? 'price_50' : 'price_100'] ?? DEFAULT_PRICES[size];
  }

  // Every tap is its own line, so the same fragrance can sit in the bill at
  // two sizes. Multiples of one size are the quantity stepper's job.
  function addFragrance(f) {
    setQuery('');
    setCart((prev) => [...prev, {
      key: Date.now() + Math.random(),
      fragranceId: f.id, name: f.name,
      size: 50, price: priceFor(f, 50), qty: 1,
    }]);
  }

  function setSize(key, size) {
    setCart((prev) => prev.map((l) => {
      if (l.key !== key) return l;
      const f = fragrances.find((x) => x.id === l.fragranceId);
      return { ...l, size, price: priceFor(f, size) };
    }));
  }

  // Stepping to zero removes the line. No separate delete control — a small x
  // beside the price is a mis-tap that wipes a line mid-sale.
  function setQty(key, qty) {
    setCart((prev) => qty <= 0 ? prev.filter((l) => l.key !== key)
                               : prev.map((l) => l.key === key ? { ...l, qty } : l));
  }

  function setPrice(key, price) {
    setCart((prev) => prev.map((l) => l.key === key ? { ...l, price } : l));
  }

  function resetAll() {
    setPhone(''); setEditingPhone(true); setCustomer(null); setHistory([]);
    setName(''); setDeclined(false); setCart([]); setQuery('');
    setPaymentMode(null); setSaleDate(todayISO()); setShowDate(false); setError('');
    setReservation(null);
    phoneRef.current?.focus();
  }

  const canSave = bottles > 0 && paymentMode && (declined || isValidPhone(phone)) && !saving;

  // ---- save ---------------------------------------------------------------
  async function save() {
    if (!canSave) return;
    setSaving(true); setError(''); setResvWarn('');

    try {
      const { data: auth } = await supabase.auth.getUser();
      const staffId = auth?.user?.id ?? null;

      let customerId = null;
      if (!declined) {
        if (customer) {
          customerId = customer.id;
          if (name && name !== customer.name) {
            await supabase.from('customers').update({ name }).eq('id', customerId);
          }
        } else {
          const { data, error } = await supabase
            .from('customers').insert({ phone, name: name || null }).select('id').single();
          if (error) throw error;
          customerId = data.id;
        }
      }

      // one bill number for the whole bill
      const { data: bn, error: bnErr } = await supabase.rpc('next_bill_number');
      if (bnErr) throw bnErr;

      const billId = crypto.randomUUID();
      const soldAt = saleDate === todayISO()
        ? new Date().toISOString()
        : new Date(`${saleDate}T12:00:00`).toISOString();

      // quantity N becomes N rows: the oil trigger fires once per bottle
      const rows = [];
      cart.forEach((l) => {
        for (let i = 0; i < l.qty; i++) {
          rows.push({
            customer_id: customerId,
            fragrance_id: l.fragranceId,
            size_ml: l.size,
            price: Number(l.price),
            bill_id: billId,
            bill_number: bn,
            payment_mode: paymentMode,
            sold_at: soldAt,
            created_by: staffId,
          });
        }
      });

      const { data: saved, error: saleErr } = await supabase
        .from('sales').insert(rows).select('id,fragrance_id,size_ml');
      if (saleErr) throw saleErr;

      // Past this line the sale is committed and cannot be undone, so nothing
      // below may throw into the catch — its "Try again" would bill it twice.
      let collected = '';
      if (reservation) {
        try {
          // Point sale_id at the bottle actually reserved, not just the first
          // row: the bill may hold several fragrances.
          const match = (saved || []).find(
            (r) => r.fragrance_id === reservation.fragranceId && r.size_ml === reservation.size
          ) || (saved || [])[0];

          const { error: rErr } = await supabase.from('reservations')
            .update({ status: 'collected', sale_id: match?.id ?? null })
            .eq('id', reservation.id);
          if (rErr) throw rErr;
          collected = ' · reservation collected';
        } catch (e) {
          // The sale stands. Only the link failed, and it is fixable later —
          // say so without offering a retry that would re-insert the bill.
          setResvWarn(
            `Sale saved, but the reservation stayed open — ${e.message || 'update failed'}. `
            + 'Close it on the Reservations screen.'
          );
        }
      }

      setFlash(`Saved — bill #${bn}, ${bottles} bottle${bottles > 1 ? 's' : ''}, ${rupees(total)}${collected}`);
      setTimeout(() => setFlash(''), 3000);
      resetAll();
    } catch (e) {
      // Sales cannot be edited, so a failure must be retried, never patched.
      // The cart is deliberately left intact.
      setError(e.message || 'Could not save.');
    } finally {
      setSaving(false);
    }
  }

  const searching = query.trim().length > 0;
  const matches = useMemo(() => {
    const q = query.trim().toLowerCase();
    return q ? fragrances.filter((f) => f.name.toLowerCase().includes(q)) : [];
  }, [query, fragrances]);
  const topList = useMemo(
    () => fragrances.filter((f) => topIds.includes(f.id)), [fragrances, topIds]);
  const restList = useMemo(
    () => fragrances.filter((f) => !topIds.includes(f.id)), [fragrances, topIds]);

  const phoneDone = isValidPhone(phone) && !editingPhone;

  /* ---- pieces both layouts use ------------------------------------------ */

  const phoneInput = (big) => (
    <input
      ref={phoneRef} type="tel" inputMode="numeric" autoComplete="off" autoFocus
      value={phone}
      onChange={(e) => setPhone(cleanPhone(e.target.value))}
      onKeyDown={(e) => {
        if (e.key === 'Enter' && isValidPhone(phone)) {
          e.preventDefault();
          setEditingPhone(false);
          (customer ? searchRef : nameRef).current?.focus();
        }
      }}
      placeholder="9876543210"
      className={`w-full rounded-lg border border-line bg-surface px-4 py-3.5 font-medium tabular-nums tracking-wide outline-none focus:border-accent ${
        big ? 'text-[32px]' : 'text-[27px]'
      }`}
    />
  );

  const nameInput = (
    <input
      ref={nameRef}
      value={name} onChange={(e) => setName(e.target.value)}
      onKeyDown={(e) => {
        if (e.key === 'Enter') { e.preventDefault(); searchRef.current?.focus(); }
      }}
      placeholder="Name (optional)"
      className="mt-3 w-full rounded-lg border border-line bg-surface px-4 py-3.5 text-base outline-none focus:border-accent"
    />
  );

  const declineToggle = (
    <button
      onClick={() => { setDeclined(!declined); setPhone(''); setEditingPhone(true); }}
      className={`text-[13px] underline ${declined ? 'font-medium text-accent-deep' : 'text-muted'}`}
    >
      {declined ? 'Customer declined — tap to add a number' : 'Customer declined to share'}
    </button>
  );

  const searchInput = (
    <input
      ref={searchRef}
      value={query} onChange={(e) => setQuery(e.target.value)}
      placeholder={`Search ${fragrances.length} fragrances`}
      className="w-full rounded-lg border border-line bg-surface px-4 py-3.5 text-base outline-none focus:border-accent"
    />
  );

  const paymentPicker = (
    <div className="grid grid-cols-2 gap-2">
      {['cash', 'upi'].map((m) => (
        <button
          key={m} onClick={() => setPaymentMode(m)}
          className={`rounded-lg py-3 text-[15px] transition-colors ${
            paymentMode === m
              ? 'border border-accent bg-accent font-semibold text-text'
              : 'border border-line bg-paper font-medium text-text hover:bg-surface-2'
          }`}
        >
          {m === 'upi' ? 'UPI' : 'Cash'}
        </button>
      ))}
    </div>
  );

  // The label names whatever is still missing, so a disabled button never
  // looks broken.
  const ctaLabel = saving ? 'Saving…'
    : bottles === 0 ? 'Add a fragrance'
    : !declined && !isValidPhone(phone) ? 'Enter phone or tap declined'
    : !paymentMode ? 'Select payment'
    : 'Complete sale';

  const completeButton = (withTotal) => (
    <button
      onClick={save} disabled={!canSave}
      className="w-full rounded-lg bg-accent py-4 text-[16px] font-semibold tabular-nums text-text transition-colors disabled:bg-surface-2 disabled:text-muted"
    >
      {withTotal && canSave
        ? `Complete sale · ${bottles} bottle${bottles === 1 ? '' : 's'} · ${rupees(total)}`
        : ctaLabel}
    </button>
  );

  const flashBox = flash ? (
    <div className="rounded-lg border border-ok/30 bg-ok/10 px-4 py-3 text-[14px] font-medium text-ok">
      {flash}
    </div>
  ) : null;

  // Tells staff this bill is attached to a reservation, and gives them a way
  // out: if the customer changes their mind and buys something else, marking
  // that reservation collected would be a lie.
  const reservationBanner = reservation ? (
    <div className="flex items-start justify-between gap-3 rounded-lg border border-accent-line bg-accent-tint px-4 py-3">
      <span className="text-[13px] text-text">
        {reservation.name
          ? <>Reserved: <b className="font-semibold">{reservation.name} {reservation.size}ml</b></>
          : 'Billing a reservation'}
        <span className="mt-0.5 block text-[12px] text-muted">
          Completing this sale marks it collected.
        </span>
      </span>
      <button
        onClick={() => setReservation(null)}
        className="shrink-0 pt-0.5 text-[12px] text-muted underline"
      >
        Not this sale
      </button>
    </div>
  ) : null;

  // Deliberately not the error box: that one offers "Try again", and the sale
  // it would retry has already gone in.
  const resvWarnBox = resvWarn ? (
    <div className="rounded-lg border border-warn/40 bg-warn/[0.06] px-4 py-3 text-[13px] text-warn">
      {resvWarn}
    </div>
  ) : null;

  const errorBox = error ? (
    <div className="rounded-lg border-2 border-warn bg-warn/10 px-4 py-4">
      <p className="mb-1 text-[15px] font-semibold text-warn">Not saved</p>
      <p className="mb-3 text-[13px] text-text">{error}</p>
      <button onClick={save} className="w-full rounded-lg bg-warn py-3 text-[15px] font-semibold text-white">
        Try again
      </button>
    </div>
  ) : null;

  const backDate = !showDate ? (
    <button onClick={() => setShowDate(true)} className="text-[13px] text-muted underline">
      Entering an older sale?
    </button>
  ) : (
    <div>
      <p className="mb-2 text-[11px] uppercase tracking-[0.14em] text-muted">Sale date</p>
      <input
        type="date" value={saleDate} max={todayISO()}
        onChange={(e) => setSaleDate(e.target.value)}
        className="w-full rounded-lg border border-line bg-surface px-4 py-3 text-base outline-none focus:border-accent"
      />
    </div>
  );

  const fragGrid = (list, cols) => (
    <div className={`grid gap-2 ${cols === 3 ? 'grid-cols-3' : 'grid-cols-2'}`}>
      {list.map((f) => (
        <button
          key={f.id} onClick={() => addFragrance(f)}
          className="rounded-lg border border-line bg-surface px-3 py-3.5 text-left text-[15px] font-medium transition-colors hover:border-accent active:bg-surface-2"
        >
          {f.name}
        </button>
      ))}
    </div>
  );

  const cartLines = cart.map((l, i) => (
    <div key={l.key} className={`p-3.5 ${i < cart.length - 1 ? 'border-b border-line' : ''}`}>
      <div className="mb-2.5 flex items-baseline justify-between gap-2">
        <span className="text-[15px] font-medium">{l.name}</span>
        <span className="flex items-baseline gap-1 text-[15px] font-medium tabular-nums">
          {l.qty > 1 && (
            <span className="mr-1 text-[12px] font-normal text-muted">
              ×{l.qty} = {rupees(Number(l.price || 0) * l.qty)}
            </span>
          )}
          ₹
          <input
            type="tel" inputMode="numeric" value={l.price}
            onChange={(e) => setPrice(l.key, e.target.value.replace(/\D/g, ''))}
            className="w-14 bg-transparent text-right outline-none"
          />
        </span>
      </div>
      <div className="flex items-center justify-between">
        <div className="flex gap-1.5">
          {SIZES.map((s) => (
            <button
              key={s} onClick={() => setSize(l.key, s)}
              className={`rounded-md px-3.5 py-1.5 text-[13px] transition-colors ${
                l.size === s
                  ? 'border border-accent bg-accent font-medium text-text'
                  : 'border border-line bg-paper text-muted hover:bg-surface-2'
              }`}
            >
              {s}ml
            </button>
          ))}
        </div>
        <div className="flex items-center gap-0.5">
          <button
            onClick={() => setQty(l.key, l.qty - 1)}
            className="h-8 w-9 rounded-md border border-line bg-paper text-[17px] leading-none transition-colors hover:bg-surface-2"
          >
            −
          </button>
          <span className="w-9 text-center text-[15px] font-medium tabular-nums">{l.qty}</span>
          <button
            onClick={() => setQty(l.key, l.qty + 1)}
            className="h-8 w-9 rounded-md border border-line bg-paper text-[17px] leading-none transition-colors hover:bg-surface-2"
          >
            +
          </button>
        </div>
      </div>
    </div>
  ));

  const historyRows = history.slice(0, 6).map((h) => (
    <div key={h.id} className="flex items-baseline justify-between border-b border-line px-[18px] py-2.5">
      <span>
        <span className="block text-[14px] font-medium">{h.fragrance_name}</span>
        <span className="block text-[12px] tabular-nums text-muted">
          {h.size_ml}ml · {shortDate(h.sold_at)}
        </span>
      </span>
      <span className="text-[13px] tabular-nums text-muted">{rupees(h.price)}</span>
    </div>
  ));

  // =========================================================================
  return (
    <>
      {/* ================= phone: single column ========================== */}
      <div className="space-y-5 desk:hidden">
        <header className="flex items-baseline justify-between">
          <h1 className="text-[22px] font-semibold tracking-tight">New sale</h1>
          <button onClick={() => supabase.auth.signOut()} className="text-[13px] text-muted">
            Sign out
          </button>
        </header>

        {flashBox}
        {errorBox}
        {resvWarnBox}
        {reservationBanner}

        <section>
          {!phoneDone && !declined && (
            <>
              <label className="mb-2 block text-[11px] uppercase tracking-[0.14em] text-muted">
                Phone number
              </label>
              {phoneInput(true)}
            </>
          )}

          {phoneDone && (
            <button
              onClick={() => setEditingPhone(true)}
              className="flex w-full items-center justify-between rounded-lg border border-accent-line bg-accent-tint px-4 py-3 text-left"
            >
              <span>
                <span className="text-[15px] font-semibold text-accent-deep">
                  {customer?.name || name || 'New customer'}
                </span>
                <span className="text-[14px] tabular-nums text-muted"> · {phone}</span>
                {lastBuy && (
                  <span className="mt-0.5 block text-[12px] text-muted">
                    Last bought {lastBuy.fragrance_name} {lastBuy.size_ml}ml, {shortDate(lastBuy.sold_at)}
                  </span>
                )}
              </span>
              <span className="text-[12px] text-muted">edit</span>
            </button>
          )}

          {isValidPhone(phone) && !customer && !declined && nameInput}

          <div className="mt-3">{declineToggle}</div>
        </section>

        {cart.length > 0 && (
          <section>
            <p className="mb-2 text-[11px] uppercase tracking-[0.14em] text-muted">In this bill</p>
            <div className="rounded-lg border border-line bg-surface">{cartLines}</div>
          </section>
        )}

        <section>
          <div className="mb-3">{searchInput}</div>
          {!searching && (
            <p className="mb-2 text-[11px] uppercase tracking-[0.14em] text-muted">Top sellers</p>
          )}
          {fragGrid(searching ? matches : topList, 2)}
          {searching && matches.length === 0 && (
            <p className="text-[14px] text-muted">No fragrance matches that.</p>
          )}
        </section>

        <section>{backDate}</section>

        <div className="fixed inset-x-0 bottom-[45px] z-10 border-t border-line bg-surface px-4 pb-4 pt-3.5">
          <div className="mx-auto max-w-md md:max-w-2xl">
            <p className="mb-2 text-[11px] uppercase tracking-[0.14em] text-muted">Payment</p>
            <div className="mb-3">{paymentPicker}</div>
            {completeButton(true)}
          </div>
        </div>
      </div>

      {/* ================= desktop: three panes ========================== */}
      <div className="hidden h-screen desk:flex">

        {/* --- fragrance picker --- */}
        <div className="min-w-0 flex-1 overflow-y-auto p-6">
          <div className="mb-4">{searchInput}</div>

          {searching ? (
            <>
              <p className="mb-2.5 text-[11px] uppercase tracking-[0.14em] text-muted">Matches</p>
              {fragGrid(matches, 3)}
              {matches.length === 0 && (
                <p className="text-[14px] text-muted">No fragrance matches that.</p>
              )}
            </>
          ) : (
            <>
              <p className="mb-2.5 text-[11px] uppercase tracking-[0.14em] text-muted">Top sellers</p>
              <div className="mb-5">{fragGrid(topList, 3)}</div>
              {restList.length > 0 && (
                <>
                  <p className="mb-2.5 text-[11px] uppercase tracking-[0.14em] text-muted">
                    All fragrances
                  </p>
                  {fragGrid(restList, 3)}
                </>
              )}
            </>
          )}
        </div>

        {/* --- customer --- */}
        <div className="w-[308px] shrink-0 overflow-y-auto border-l border-line py-6">
          <div className="px-[18px]">
            <p className="text-[11px] uppercase tracking-[0.14em] text-muted">Customer</p>

            {phoneDone ? (
              <button
                onClick={() => setEditingPhone(true)}
                className="my-2 w-full rounded-lg border border-accent-line bg-accent-tint p-3.5 text-left"
              >
                <span className="block text-[27px] font-medium tabular-nums tracking-[0.02em]">
                  {phone}
                </span>
                <span className="mt-1 block text-[15px] font-semibold text-accent-deep">
                  {customer?.name || name || 'New customer'}
                </span>
              </button>
            ) : (
              !declined && <div className="my-2">{phoneInput(false)}</div>
            )}

            {isValidPhone(phone) && !customer && !declined && nameInput}

            <div className="mt-2.5">{declineToggle}</div>
          </div>

          {history.length > 0 && (
            <>
              <p className="mb-2 mt-6 px-[18px] text-[11px] uppercase tracking-[0.14em] text-muted">
                Bought before
              </p>
              <div className="border-t border-line">{historyRows}</div>
              <p className="px-[18px] py-3 text-[12px] tabular-nums text-muted">
                {visits} visit{visits === 1 ? '' : 's'} · {rupees(spend)} total
              </p>
            </>
          )}

          {phoneDone && history.length === 0 && (
            <p className="mt-6 px-[18px] text-[13px] text-muted">First time here.</p>
          )}

          <div className="mt-6 px-[18px]">{backDate}</div>
        </div>

        {/* --- bill --- */}
        <div className="flex w-[392px] shrink-0 flex-col border-l border-line bg-surface">
          <div className="flex items-baseline justify-between border-b border-line px-[18px] pb-3.5 pt-6">
            <span className="text-[17px] font-semibold">This bill</span>
            <span className="text-[13px] tabular-nums text-muted">
              {bottles > 0 ? `${bottles} bottle${bottles === 1 ? '' : 's'}` : 'empty'}
            </span>
          </div>

          <div className="min-h-0 flex-1 overflow-y-auto">
            {reservationBanner && <div className="p-3.5 pb-0">{reservationBanner}</div>}
            {cart.length > 0 ? cartLines : (
              <p className="px-[18px] py-8 text-center text-[14px] text-muted">
                Tap a fragrance to start.
              </p>
            )}
          </div>

          <div className="border-t border-line px-[18px] pb-5 pt-4">
            {(flashBox || errorBox || resvWarnBox) && (
              <div className="mb-3 space-y-2">{flashBox}{errorBox}{resvWarnBox}</div>
            )}

            <div className="mb-3.5 flex items-baseline justify-between">
              <span className="text-[14px] text-muted">
                {bottles} bottle{bottles === 1 ? '' : 's'}
              </span>
              <span className="text-[27px] font-semibold tabular-nums">{rupees(total)}</span>
            </div>

            <p className="mb-2 text-[11px] uppercase tracking-[0.14em] text-muted">Payment</p>
            <div className="mb-3">{paymentPicker}</div>
            {completeButton(false)}
          </div>
        </div>
      </div>
    </>
  );
}
