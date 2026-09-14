// FILE: oudane/app/page.js
//
// Bill screen. Target: phone + fragrance + payment + save in under 10 seconds.
//
// Two layouts, one set of logic. Under 1120px it is the single column a phone
// at the counter uses. At or above it, the three panes from the desktop
// mockup: fragrance picker, customer, bill. The pieces both layouts share
// (cart lines, fragrance grid, pay buttons) are built once above `return` and
// arranged twice below it.
//
// Both layouts are mounted at once and one is hidden with CSS, so refs would
// point at whichever copy rendered last. Focus goes through `focusVisible`,
// which picks the copy that is actually on screen.
//
// Contract with the database (migration 003):
//   * bill_number comes from rpc('next_bill_number'), called ONCE per bill and
//     written to every row in it.
//   * quantity N inserts N rows sharing one bill_id, so the oil trigger fires
//     once per bottle.
//   * payment_mode is 'cash' or 'upi' only, and is required. There is no
//     default: the sale is saved by tapping "Paid cash" or "Paid UPI".
//   * sales cannot be updated or deleted — a failed save must be retried, never
//     patched.

'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { supabase, cleanPhone, isValidPhone, DEFAULT_PRICES, SIZES } from '../lib/supabase';
import { priceBill, isRunning, describeOffer } from '../lib/offers';

import { todayISO, shopNoon } from '../lib/shopTime';
const rupees = (n) => `₹${Number(n || 0).toLocaleString('en-IN')}`;
const shortDate = (d) =>
  new Date(d).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' });

// v2: cart lines carry listPrice + manual instead of a single price (offers).
const DRAFT_KEY = 'oudane.billDraft.v2';

const focusVisible = (name) =>
  [...document.querySelectorAll(`[data-focus="${name}"]`)].find((el) => el.offsetParent)?.focus();
const isDesk = () => window.matchMedia('(min-width: 1120px)').matches;

const label = 'mb-2 block text-[11px] uppercase tracking-[0.14em] text-muted';
const field =
  'w-full rounded-lg border border-line bg-surface px-4 py-3.5 text-base outline-none transition-colors focus:border-accent';
const secondary =
  'rounded-lg border border-line bg-surface text-[15px] font-medium text-text transition-colors hover:bg-surface-2';

// Staff read this with a customer waiting: say what happened and what to do.
function saveErrorText(e) {
  const msg = e?.message || '';
  if (!navigator.onLine || /fetch|network/i.test(msg)) {
    return 'No internet connection. The bill is kept — tap Paid again when you are back online.';
  }
  return `Could not save (${msg || 'unknown error'}). The bill is kept — tap Paid again.`;
}

export default function BillScreen() {
  const [fragrances, setFragrances] = useState([]);
  const [topIds, setTopIds] = useState([]);

  // customer
  const [phone, setPhone] = useState('');
  const [editingPhone, setEditingPhone] = useState(true);
  const [customer, setCustomer] = useState(null);
  // The number `customer` was looked up for. Until it matches `phone`, the
  // customer on screen belongs to a previous number and the sale can't be paid.
  const [lookedUp, setLookedUp] = useState('');
  const [history, setHistory] = useState([]);
  const [name, setName] = useState('');
  const [declined, setDeclined] = useState(false);

  // bill
  const [cart, setCart] = useState([]);
  const [query, setQuery] = useState('');
  const [saleDate, setSaleDate] = useState(todayISO());
  const [showDate, setShowDate] = useState(false);

  // Set only when this screen was opened by "Bill it now" on Reservations.
  const [reservation, setReservation] = useState(null);
  const [resvWarn, setResvWarn] = useState('');

  const [saving, setSaving] = useState(null);   // 'cash' | 'upi' while saving
  const [flash, setFlash] = useState('');
  const [error, setError] = useState('');

  // Offers running today, the bill offer staff tapped, and whether a price typed
  // below normal has the owner's approval. The owner billing needs no tap.
  const [offers, setOffers] = useState([]);
  const [billOfferId, setBillOfferId] = useState(null);
  const [approved, setApproved] = useState(false);
  const [isOwner, setIsOwner] = useState(false);

  // Every bottle priced by lib/offers.js — the one place the rules live.
  const priced = useMemo(() => priceBill(cart, offers, billOfferId), [cart, offers, billOfferId]);
  const total = priced.reduce((s, r) => s + (r.blank ? 0 : r.price), 0);
  const listTotal = priced.reduce((s, r) => s + r.list_price, 0);
  const bottles = priced.length;
  const needsApproval = priced.some((r) => r.needsApproval);

  // Both copies of the phone input exist; autoFocus would land on the hidden one.
  useEffect(() => { focusVisible('phone'); }, []);

  // ---- load fragrances, and rank the top six by real sales ----------------
  useEffect(() => {
    (async () => {
      const { data: frs, error: e1 } = await supabase
        .from('fragrances')
        .select('id,name,price_50,price_100')
        .eq('active', true)
        .order('name');
      if (e1) { setError(`Could not load fragrances (${e1.message}). Reload the page.`); return; }
      setFragrances(frs || []);

      // Offers fail soft: without them the bill still works at normal prices.
      const [{ data: offs }, { data: sess }] = await Promise.all([
        supabase.from('offers').select('*').eq('active', true),
        supabase.auth.getSession(),
      ]);
      setOffers((offs || []).filter((o) => isRunning(o)));
      const uid = sess?.session?.user?.id;
      if (uid) {
        const { data: st } = await supabase.from('staff').select('is_owner').eq('id', uid).maybeSingle();
        setIsOwner(!!st?.is_owner);
      }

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
        size, listPrice: priceFor(f, size), manual: null, qty: 1,
      }]);
    }
    setReservation({ id, fragranceId, size, name: f?.name || null });

    window.history.replaceState(null, '', window.location.pathname);
  }, [fragrances]);

  // ---- draft: a bill in progress survives leaving the screen --------------
  // The tab bar sits right under the pay buttons, and a mis-tap on it used to
  // unmount this screen and throw away the number and cart with the customer
  // still standing there. Session storage, so it lives as long as the tab and
  // AuthGate clears it on sign-out. A reservation link in the URL still wins:
  // its prefill runs later and replaces the cart.
  const [draftReady, setDraftReady] = useState(false);
  useEffect(() => {
    try {
      const d = JSON.parse(sessionStorage.getItem(DRAFT_KEY) || 'null');
      if (d) {
        setPhone(d.phone || ''); setName(d.name || ''); setDeclined(!!d.declined);
        setCart(d.cart || []); setReservation(d.reservation || null);
        setBillOfferId(d.billOfferId || null);
        if (d.saleDate && d.saleDate !== todayISO()) { setSaleDate(d.saleDate); setShowDate(true); }
      }
    } catch { /* storage blocked or corrupt: start clean */ }
    setDraftReady(true);
  }, []);

  useEffect(() => {
    if (!draftReady) return;
    const empty = !phone && !declined && cart.length === 0 && !reservation && saleDate === todayISO();
    try {
      if (empty) sessionStorage.removeItem(DRAFT_KEY);
      else sessionStorage.setItem(DRAFT_KEY, JSON.stringify({ phone, name, declined, cart, reservation, saleDate, billOfferId }));
    } catch {}
  }, [draftReady, phone, name, declined, cart, reservation, saleDate, billOfferId]);

  // ---- customer lookup once ten digits are in ----------------------------
  // Waits for typing to pause. cleanPhone keeps the last ten digits so a pasted
  // +91 number works, which means someone typing "91…" passes through a valid
  // but wrong ten digits on the way; collapsing on that would lock it in.
  useEffect(() => {
    if (!isValidPhone(phone)) { setCustomer(null); setHistory([]); return; }
    let cancelled = false;

    const timer = setTimeout(async () => {
      const { data: c } = await supabase
        .from('customers').select('id,name').eq('phone', phone).maybeSingle();
      if (cancelled) return;
      setCustomer(c || null);
      setLookedUp(phone);
      if (c?.name) setName(c.name);
      setEditingPhone(false);          // collapse — the number will not change

      // New customer: the name opens every broadcast, so ask for it now.
      // Returning on a phone: let the keyboard close so the grid is visible.
      if (!c) setTimeout(() => focusVisible('name'));
      else if (isDesk()) setTimeout(() => focusVisible('search'));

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
    }, 450);

    return () => { cancelled = true; clearTimeout(timer); };
  }, [phone]);

  function changePhone(raw) {
    const next = cleanPhone(raw);
    if (next === phone) return;
    // A name belongs to a number. Without this, editing A's number into B's
    // writes A's name onto B.
    setName('');
    setFlash('');
    setPhone(next);
  }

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
    setFlash('');
    setCart((prev) => [...prev, {
      key: Date.now() + Math.random(),
      fragranceId: f.id, name: f.name,
      size: 50, listPrice: priceFor(f, 50), manual: null, qty: 1,
    }]);
  }

  // A new size is a new normal price, so any hand-typed price is dropped.
  function setSize(key, size) {
    setCart((prev) => prev.map((l) => {
      if (l.key !== key) return l;
      const f = fragrances.find((x) => x.id === l.fragranceId);
      return { ...l, size, listPrice: priceFor(f, size), manual: null };
    }));
  }

  // Stepping to zero removes the line. No separate delete control — a small x
  // beside the price is a mis-tap that wipes a line mid-sale.
  function setQty(key, qty) {
    setCart((prev) => qty <= 0 ? prev.filter((l) => l.key !== key)
                               : prev.map((l) => l.key === key ? { ...l, qty } : l));
  }

  // Any change to a typed price withdraws an earlier approval: the owner said
  // yes to a price, not to whatever gets typed next.
  function setPrice(key, typed) {
    setApproved(false);
    setCart((prev) => prev.map((l) => l.key === key ? { ...l, manual: typed } : l));
  }

  function resetAll() {
    setPhone(''); setEditingPhone(true); setCustomer(null); setLookedUp(''); setHistory([]);
    setName(''); setDeclined(false); setCart([]); setQuery('');
    setSaleDate(todayISO()); setShowDate(false); setError('');
    setReservation(null); setBillOfferId(null); setApproved(false);
    setTimeout(() => focusVisible('phone'));
  }

  // A blank or ₹0 price would record a free bottle nobody can edit later — the
  // one exception is the free bottle of a "buy X get Y free" offer.
  const hasBlank = priced.some((r) => r.blank);
  const hasZero = priced.some((r) => r.zeroNotAllowed);
  const pricesOk = !hasBlank && !hasZero;
  const phoneReady = isValidPhone(phone) && lookedUp === phone;
  const approvalOk = !needsApproval || approved || isOwner;
  const canSave = bottles > 0 && pricesOk && approvalOk && (declined || phoneReady) && !saving;

  // Names whatever is still missing, so disabled pay buttons never look broken.
  const blocker = bottles === 0 ? 'Tap a fragrance to start'
    : !declined && !isValidPhone(phone) ? 'Enter the phone number, or tap "No number"'
    : !declined && !phoneReady ? 'Checking the number…'
    : hasBlank ? 'A line has no price'
    : hasZero ? '₹0 is only allowed for the free bottle of a Buy X get Y offer'
    : !approvalOk ? 'A price is below normal — confirm the owner approved it'
    : '';

  const billOffers = offers.filter((o) => o.kind !== 'special_price');
  const fragranceName = (id) => fragrances.find((f) => f.id === id)?.name;

  // ---- save ---------------------------------------------------------------
  async function save(paymentMode) {
    if (!canSave) return;
    setSaving(paymentMode); setError(''); setResvWarn(''); setFlash('');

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
            .from('customers').insert({ phone, name: name || null }).select('id,name').single();
          if (error) throw error;
          customerId = data.id;
          // If a later step fails, the retry must reuse this row: phone is
          // unique, so inserting it again would fail on every retry.
          setCustomer(data);
        }
      }

      // one bill number for the whole bill
      const { data: bn, error: bnErr } = await supabase.rpc('next_bill_number');
      if (bnErr) throw bnErr;

      const billId = crypto.randomUUID();
      // A back-dated sale lands at midday in the shop on that date, whatever
      // timezone the phone is set to.
      const soldAt = saleDate === todayISO() ? new Date().toISOString() : shopNoon(saleDate);

      // One row per bottle (the oil trigger fires once each), priced by
      // lib/offers.js. list_price and offer_id or price_reason explain any
      // discount; the database refuses a lowered price that has neither.
      const rows = priced.map((r) => {
        const l = cart.find((x) => x.key === r.key);
        return {
          customer_id: customerId,
          fragrance_id: l.fragranceId,
          size_ml: l.size,
          price: r.price,
          list_price: r.list_price,
          offer_id: r.offer_id,
          price_reason: r.needsApproval ? 'owner_approved' : null,
          bill_id: billId,
          bill_number: bn,
          payment_mode: paymentMode,
          sold_at: soldAt,
          created_by: staffId,
        };
      });

      const { data: saved, error: saleErr } = await supabase
        .from('sales').insert(rows).select('id,fragrance_id,size_ml');
      if (saleErr) throw saleErr;

      // Past this line the sale is committed and cannot be undone, so nothing
      // below may throw into the catch — its retry would bill it twice.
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

      // Stays until the next sale starts: the bill number is often copied into
      // the notebook or read out, and three seconds is not long enough.
      setFlash(`Saved — bill #${bn} · ${bottles} bottle${bottles > 1 ? 's' : ''} · `
        + `${rupees(total)} ${paymentMode === 'upi' ? 'UPI' : 'cash'}${collected}`);
      resetAll();
    } catch (e) {
      // Sales cannot be edited, so a failure must be retried, never patched.
      // The cart is deliberately left intact.
      setError(saveErrorText(e));
    } finally {
      setSaving(null);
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

  const phoneDone = phoneReady && !editingPhone;

  /* ---- pieces both layouts use ------------------------------------------ */

  // +91 is drawn, not typed, so staff don't add it themselves.
  const phoneInput = (big) => (
    // Prefix, number and placeholder share one font size so they sit on one line.
    <div className={`flex items-center rounded-lg border border-line bg-surface transition-colors focus-within:border-accent-deep ${
      big ? 'text-[32px]' : 'text-[27px]'
    }`}>
      <span className="pl-4 pr-2 font-medium tabular-nums text-muted">+91</span>
      <input
        data-focus="phone" type="tel" inputMode="numeric" autoComplete="off"
        aria-label="Customer phone number"
        value={phone}
        onChange={(e) => changePhone(e.target.value)}
        // Re-collapses after "Change" when the number was left as it was; a
        // changed number collapses itself once its lookup lands.
        onBlur={() => { if (phoneReady) setEditingPhone(false); }}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && phoneReady) {
            e.preventDefault();
            setEditingPhone(false);
            setTimeout(() => focusVisible(customer ? 'search' : 'name'));
          }
        }}
        placeholder="10 digits"
        className="min-w-0 flex-1 bg-transparent py-3.5 pr-4 font-medium tabular-nums tracking-wide outline-none placeholder:font-normal placeholder:tracking-normal"
      />
    </div>
  );

  const nameInput = (
    <input
      data-focus="name"
      value={name} onChange={(e) => setName(e.target.value)}
      onKeyDown={(e) => {
        if (e.key === 'Enter') { e.preventDefault(); focusVisible('search'); }
      }}
      aria-label="Customer name"
      placeholder="Name (optional, used in messages)"
      className={`mt-3 ${field}`}
    />
  );

  // A real button, and it no longer wipes the number: a mis-tap after typing
  // ten digits used to destroy them.
  const declineToggle = (
    <button
      onClick={() => setDeclined(!declined)}
      aria-pressed={declined}
      className={`min-h-12 w-full whitespace-nowrap px-3 py-2 text-[14px]! ${secondary} ${declined ? 'border-text' : ''}`}
    >
      {declined ? 'No number — tap to add one' : 'No number — customer won’t share'}
    </button>
  );

  const searchInput = (
    <input
      data-focus="search"
      value={query} onChange={(e) => setQuery(e.target.value)}
      aria-label="Search fragrances"
      placeholder={`Search ${fragrances.length} fragrances`}
      className={field}
    />
  );

  // One tap saves. Two brass buttons, nothing else on screen is brass, and no
  // default: the choice is the confirmation.
  const payButtons = (
    <div className="grid grid-cols-2 gap-3">
      {['cash', 'upi'].map((m) => (
        <button
          key={m} onClick={() => save(m)} disabled={!canSave}
          className="h-14 rounded-lg bg-accent text-[17px] font-semibold text-text transition-colors disabled:bg-surface-2 disabled:text-muted"
        >
          {saving === m ? 'Saving…' : `Paid ${m === 'upi' ? 'UPI' : 'cash'}`}
        </button>
      ))}
    </div>
  );

  const billSummary = (
    <>
      {/* Staff only: the owner billing is the approval. The tap is recorded on
          every lowered bottle as price_reason = owner_approved, with the staff
          member's name on the sale. */}
      {needsApproval && !isOwner && (
        <button
          onClick={() => setApproved(!approved)} aria-pressed={approved}
          className={`mb-3 min-h-12 w-full rounded-lg border px-4 py-2 text-left text-[14px] font-medium transition-colors ${
            approved ? 'border-text bg-surface-2 text-text' : 'border-warn/50 bg-warn/[0.06] text-warn'
          }`}
        >
          {approved
            ? 'Owner approved the lowered price — tap to undo'
            : 'A price is below normal. Tap to confirm the owner approved it'}
        </button>
      )}
      <div className="mb-3 flex items-baseline justify-between gap-3">
        <span className={`text-[14px] ${blocker && bottles > 0 ? 'font-medium text-text' : 'text-muted'}`}>
          {blocker || `${bottles} bottle${bottles === 1 ? '' : 's'}${declined ? ' · no number' : ''}`
            + (listTotal > total ? ` · ${rupees(listTotal - total)} off` : '')
            + (saleDate !== todayISO() ? ` · dated ${shortDate(`${saleDate}T12:00:00`)}` : '')}
        </span>
        <span className="text-[24px] font-semibold tabular-nums">{rupees(total)}</span>
      </div>
    </>
  );

  // Bill offers running today. One at a time: tapping another swaps it, tapping
  // the chosen one removes it. Special prices need no tap — they are the price.
  const offerPicker = billOffers.length > 0 && cart.length > 0 ? (
    <section>
      <p className={label}>Offers today</p>
      <div className="flex flex-wrap gap-2">
        {billOffers.map((o) => {
          const on = billOfferId === o.id;
          return (
            <button
              key={o.id} aria-pressed={on}
              onClick={() => { setBillOfferId(on ? null : o.id); setApproved(false); }}
              className={`min-h-12 rounded-lg border px-4 py-2 text-left transition-colors ${
                on ? 'border-text bg-text text-paper' : 'border-line bg-surface text-text hover:bg-surface-2'
              }`}
            >
              <span className="block text-[15px] font-semibold">{o.name}</span>
              <span className={`block text-[13px] ${on ? 'text-paper/80' : 'text-muted'}`}>
                {describeOffer(o, o.fragrance_id ? fragranceName(o.fragrance_id) : null)}
              </span>
            </button>
          );
        })}
      </div>
    </section>
  ) : null;

  // Tells staff this bill is attached to a reservation, and gives them a way
  // out: if the customer changes their mind and buys something else, marking
  // that reservation collected would be a lie.
  const reservationBanner = reservation ? (
    <div className="flex items-center justify-between gap-3 rounded-lg border border-accent-line bg-accent-tint px-4 py-3">
      <span className="text-[14px] text-text">
        {reservation.name
          ? <>Reserved: <b className="font-semibold">{reservation.name} {reservation.size}ml</b></>
          : 'Billing a reservation'}
        <span className="mt-0.5 block text-[13px] text-muted">
          Paying for this bill marks it collected.
        </span>
      </span>
      <button onClick={() => setReservation(null)} className={`h-12 shrink-0 px-3 ${secondary}`}>
        Not this sale
      </button>
    </div>
  ) : null;

  // Messages live beside the pay buttons, where the eye and thumb already are.
  // The reservation warning is deliberately separate from the error: the sale it
  // describes has already gone in, so it must not read as "tap Paid again".
  const messages = (flash || error || resvWarn) ? (
    <div className="mb-3 space-y-2" role="status" aria-live="polite">
      {error && (
        <div className="rounded-lg border-2 border-warn bg-warn/10 px-4 py-3" role="alert">
          <p className="text-[15px] font-semibold text-warn">Not saved</p>
          <p className="mt-0.5 text-[13px] text-text">{error}</p>
        </div>
      )}
      {flash && (
        <p className="rounded-lg border border-ok/30 bg-ok/10 px-4 py-3 text-[14px] font-medium tabular-nums text-ok">
          {flash}
        </p>
      )}
      {resvWarn && (
        <p className="rounded-lg border border-warn/40 bg-warn/[0.06] px-4 py-3 text-[13px] text-warn">
          {resvWarn}
        </p>
      )}
    </div>
  ) : null;

  const backDate = !showDate ? (
    <button onClick={() => setShowDate(true)} className={`h-12 w-full px-4 ${secondary}`}>
      Entering an older sale?
    </button>
  ) : (
    <div>
      <label className={label} htmlFor="sale-date">Sale date</label>
      <div className="flex gap-2">
        <input
          id="sale-date" type="date" value={saleDate} max={todayISO()}
          onChange={(e) => setSaleDate(e.target.value)}
          className={`min-w-0 flex-1 ${field}`}
        />
        {/* The way back: an accidental tap must not leave a sale back-dated. */}
        <button
          onClick={() => { setSaleDate(todayISO()); setShowDate(false); }}
          className={`h-[52px] shrink-0 px-4 ${secondary}`}
        >
          Today’s sale
        </button>
      </div>
      {saleDate !== todayISO() && (
        <p className="mt-2 text-[13px] font-medium text-accent-deep">
          This bill will be saved as {shortDate(`${saleDate}T12:00:00`)}.
        </p>
      )}
    </div>
  );

  const fragGrid = (list, desk) => (
    <div className={`grid gap-2 ${desk ? 'grid-cols-[repeat(auto-fill,minmax(150px,1fr))]' : 'grid-cols-2'}`}>
      {list.map((f) => (
        <button
          key={f.id} onClick={() => addFragrance(f)}
          className="min-h-12 rounded-lg border border-line bg-surface px-3 py-3.5 text-left text-[15px] font-medium transition-colors hover:border-accent active:bg-surface-2"
        >
          {f.name}
        </button>
      ))}
    </div>
  );

  const offerName = (id) => offers.find((o) => o.id === id)?.name;

  const cartLines = cart.map((l, i) => {
    const rows = priced.filter((r) => r.key === l.key);
    const unit = l.manual ?? String(rows[0]?.price ?? l.listPrice);
    const lineTotal = rows.reduce((s, r) => s + (r.blank ? 0 : r.price), 0);
    const lowered = rows.some((r) => !r.blank && r.price < r.list_price);
    const mixed = new Set(rows.map((r) => r.price)).size > 1;   // buy X get Y inside one line
    const tag = rows.find((r) => r.offer_id)?.offer_id;
    const bad = rows.some((r) => r.blank || r.zeroNotAllowed);
    return (
    <div key={l.key} className={`p-3.5 ${i < cart.length - 1 ? 'border-b border-line' : ''}`}>
      <div className="mb-3 flex items-center justify-between gap-3">
        <span className="min-w-0 text-[16px] font-medium">
          {l.name}
          {/* The normal price stays visible, struck, whenever this line is cheaper. */}
          {lowered && (
            <span className="block text-[13px] font-normal tabular-nums text-muted">
              <s>{rupees(l.listPrice)}</s>
              {tag ? <span className="text-accent-deep"> · {offerName(tag)}</span>
                : rows.some((r) => r.needsApproval) ? <span className="text-warn"> · typed below normal</span> : null}
            </span>
          )}
          {(l.qty > 1 || mixed) && (
            <span className="block text-[13px] font-normal tabular-nums text-muted">
              {mixed
                ? `${rows.map((r) => rupees(r.price)).join(' + ')} = ${rupees(lineTotal)}`
                : `${l.qty} × ${rupees(rows[0]?.price)} = ${rupees(lineTotal)}`}
            </span>
          )}
        </span>
        {/* Bordered so it reads as editable; red when empty so it can't slip through. */}
        <label className={`flex h-12 shrink-0 items-center rounded-lg border bg-surface pl-3 text-[16px] font-medium tabular-nums transition-colors focus-within:border-accent-deep ${
          bad ? 'border-warn' : 'border-line'
        }`}>
          <span className="text-muted">₹</span>
          <input
            type="tel" inputMode="numeric" value={unit}
            aria-label={`Price for one ${l.name} ${l.size}ml`}
            onChange={(e) => setPrice(l.key, e.target.value.replace(/\D/g, ''))}
            className="w-[4.5rem] bg-transparent py-3 pl-1 pr-3 outline-none"
          />
        </label>
      </div>
      <div className="flex items-center justify-between gap-2">
        <div className="flex gap-2">
          {SIZES.map((s) => (
            <button
              key={s} onClick={() => setSize(l.key, s)} aria-pressed={l.size === s}
              className={`h-12 rounded-lg border px-4 text-[15px] tabular-nums transition-colors ${
                l.size === s
                  ? 'border-text bg-text font-semibold text-paper'
                  : 'border-line bg-surface font-medium text-text hover:bg-surface-2'
              }`}
            >
              {s}ml
            </button>
          ))}
        </div>
        <div className="flex items-center">
          <button
            onClick={() => setQty(l.key, l.qty - 1)}
            aria-label={l.qty === 1 ? `Remove ${l.name} from the bill` : `One fewer ${l.name}`}
            className={`h-12 w-12 text-[20px] leading-none ${secondary}`}
          >
            −
          </button>
          <span className="w-10 text-center text-[16px] font-semibold tabular-nums" aria-live="polite">
            {l.qty}
          </span>
          <button
            onClick={() => setQty(l.key, l.qty + 1)}
            aria-label={`One more ${l.name}`}
            className={`h-12 w-12 text-[20px] leading-none ${secondary}`}
          >
            +
          </button>
        </div>
      </div>
    </div>
    );
  });

  const historyRows = history.slice(0, 6).map((h) => (
    <div key={h.id} className="flex items-baseline justify-between border-b border-line px-[18px] py-2.5">
      <span>
        <span className="block text-[14px] font-medium">{h.fragrance_name}</span>
        <span className="block text-[13px] tabular-nums text-muted">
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
      {/* Order follows the sale: number, fragrance, what's in the bill, pay.
          The bill sits below the picker so adding a line never moves the grid
          under the thumb. */}
      {/* At least a screen tall (less the layout's 20px top and 56px bottom
          padding) so a short bill still puts the pay panel at the thumb. */}
      <div className="flex min-h-[calc(100dvh-84px)] flex-col gap-5 desk:hidden">
        <h1 className="text-[22px] font-semibold tracking-tight">Bill</h1>

        {reservationBanner}

        <section className="space-y-3">
          {!phoneDone && !declined && (
            <div>
              <p className={label}>Phone number</p>
              {phoneInput(true)}
            </div>
          )}

          {phoneDone && !declined && (
            <button
              onClick={() => { setEditingPhone(true); setTimeout(() => focusVisible('phone')); }}
              aria-label={`Change phone number ${phone}`}
              className="flex min-h-12 w-full items-center justify-between gap-3 rounded-lg border border-accent-line bg-accent-tint px-4 py-3 text-left"
            >
              <span className="min-w-0">
                <span className="text-[16px] font-semibold text-accent-deep">
                  {customer?.name || name || 'New customer'}
                </span>
                <span className="text-[14px] tabular-nums text-muted"> · {phone}</span>
                {lastBuy && (
                  <span className="mt-0.5 block text-[13px] text-muted">
                    Last bought {lastBuy.fragrance_name} {lastBuy.size_ml}ml, {shortDate(lastBuy.sold_at)}
                  </span>
                )}
              </span>
              <span className="shrink-0 text-[14px] font-medium text-text">Change</span>
            </button>
          )}

          {isValidPhone(phone) && !customer && !declined && phoneDone && nameInput}

          {declineToggle}
        </section>

        <section>
          <div className="mb-3">{searchInput}</div>
          {!searching && <p className={label}>Top sellers</p>}
          {fragGrid(searching ? matches : topList, false)}
          {searching && matches.length === 0 && (
            <p className="text-[14px] text-muted">No fragrance matches that.</p>
          )}
        </section>

        {offerPicker}

        {cart.length > 0 && (
          <section>
            <p className={label}>In this bill</p>
            <div className="rounded-xl border border-line bg-surface">{cartLines}</div>
          </section>
        )}

        <section>{backDate}</section>

        {/* Sticky, not fixed: it keeps its own space at the end of the column,
            so nothing can end up hidden underneath it. */}
        <div className="sticky bottom-[calc(var(--tabbar-h)+env(safe-area-inset-bottom))] z-10 -mx-4 mt-auto border-t border-line bg-surface px-4 pb-4 pt-3">
          {messages}
          {bottles > 0 ? (
            <>
              {billSummary}
              {payButtons}
            </>
          ) : (
            !messages && <p className="py-1 text-center text-[14px] text-muted">{blocker}</p>
          )}
        </div>
      </div>

      {/* ================= desktop: three panes ========================== */}
      <div className="hidden h-screen desk:flex">

        {/* --- fragrance picker --- */}
        <div className="min-w-0 flex-1 overflow-y-auto p-6">
          <h1 className="sr-only">Bill</h1>
          <div className="mb-4">{searchInput}</div>

          {searching ? (
            <>
              <p className={label}>Matches</p>
              {fragGrid(matches, true)}
              {matches.length === 0 && (
                <p className="text-[14px] text-muted">No fragrance matches that.</p>
              )}
            </>
          ) : (
            <>
              <p className={label}>Top sellers</p>
              <div className="mb-5">{fragGrid(topList, true)}</div>
              {restList.length > 0 && (
                <>
                  <p className={label}>All fragrances</p>
                  {fragGrid(restList, true)}
                </>
              )}
            </>
          )}
        </div>

        {/* --- customer --- */}
        <div className="w-[308px] shrink-0 overflow-y-auto border-l border-line py-6">
          <div className="space-y-2.5 px-[18px]">
            <p className="text-[11px] uppercase tracking-[0.14em] text-muted">Customer</p>

            {phoneDone && !declined ? (
              <button
                onClick={() => { setEditingPhone(true); setTimeout(() => focusVisible('phone')); }}
                aria-label={`Change phone number ${phone}`}
                className="w-full rounded-lg border border-accent-line bg-accent-tint p-3.5 text-left"
              >
                <span className="flex items-baseline justify-between gap-2">
                  <span className="text-[27px] font-medium tabular-nums tracking-[0.02em]">{phone}</span>
                  <span className="text-[13px] font-medium text-text">Change</span>
                </span>
                <span className="mt-1 block text-[15px] font-semibold text-accent-deep">
                  {customer?.name || name || 'New customer'}
                </span>
              </button>
            ) : (
              !declined && phoneInput(false)
            )}

            {isValidPhone(phone) && !customer && !declined && phoneDone && nameInput}

            {declineToggle}
          </div>

          {history.length > 0 && !declined && (
            <>
              <p className="mb-2 mt-6 px-[18px] text-[11px] uppercase tracking-[0.14em] text-muted">
                Bought before
              </p>
              <div className="border-t border-line">{historyRows}</div>
              <p className="px-[18px] py-3 text-[13px] tabular-nums text-muted">
                {visits} visit{visits === 1 ? '' : 's'} · {rupees(spend)} total
              </p>
            </>
          )}

          {phoneDone && !declined && history.length === 0 && (
            <p className="mt-6 px-[18px] text-[13px] text-muted">First time here.</p>
          )}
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
            {offerPicker && <div className="p-3.5 pb-1">{offerPicker}</div>}
            {cart.length > 0 ? cartLines : (
              <p className="px-[18px] py-8 text-center text-[14px] text-muted">
                Tap a fragrance to start.
              </p>
            )}
            <div className="p-[18px]">{backDate}</div>
          </div>

          <div className="border-t border-line px-[18px] pb-5 pt-4">
            {messages}
            {billSummary}
            {payButtons}
          </div>
        </div>
      </div>
    </>
  );
}
