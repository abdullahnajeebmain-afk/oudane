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
import { priceBill, isRunning, describeOffer, offerBlocked } from '../lib/offers';
import { todayISO, shopNoon } from '../lib/shopTime';
import {
  Banner, Button, Choice, EmptyState, Field, PageHeader, SectionHeader, Segmented, TextInput,
} from '../components/ui';
import { IconSearch } from '../components/icons';

const rupees = (n) => `₹${Number(n || 0).toLocaleString('en-IN')}`;
const shortDate = (d) =>
  new Date(d).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' });
const phoneText = (p) => (p && p.length === 10 ? `${p.slice(0, 5)} ${p.slice(5)}` : p || '');

// Three top sellers, then up to six more; anything past nine is found by
// search. Six in one grid crowded the picker on a phone.
const TOP_SELLERS = 3;
const MORE_FRAGRANCES = 6;

// v2: cart lines carry listPrice + manual instead of a single price (offers).
const DRAFT_KEY = 'oudane.billDraft.v2';

const focusVisible = (name) =>
  [...document.querySelectorAll(`[data-focus="${name}"]`)].find((el) => el.offsetParent)?.focus();
const isDesk = () => window.matchMedia('(min-width: 1120px)').matches;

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
  const [rankIds, setRankIds] = useState([]);   // best sellers first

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
  // Marketing consent. Asked, never assumed: WhatsApp's policy and India's DPDP
  // Act both want an affirmative yes, so a new customer starts at "not asked".
  // Returning customers show what they said last time.
  const [consent, setConsent] = useState(false);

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

  // ---- load fragrances, and rank the top three by real sales --------------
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
      const ranked = Object.keys(counts).sort((a, b) => counts[b] - counts[a]);
      // Anything unsold follows alphabetically, which is also the cold start.
      setRankIds([...ranked, ...(frs || []).map((f) => f.id).filter((id) => !counts[id])]);
    })();
  }, []);

  // ---- arriving from "Bill it now" on the Reservations screen -------------
  // The link is /?reservations=id,id&phone=.. — read once, on arrival. One
  // reservation can hold several bottles, so the rows are fetched rather than
  // squeezed into the URL. Read from window.location rather than
  // useSearchParams: this route is prerendered, and that hook would force a
  // Suspense boundary around the whole screen for a value only wanted on mount.
  // Waits for fragrances, because the lines need real names and prices, then
  // strips the query so a mid-sale refresh cannot add the same lines twice.
  const prefilled = useRef(false);
  useEffect(() => {
    if (prefilled.current || fragrances.length === 0) return;
    prefilled.current = true;

    const q = new URLSearchParams(window.location.search);
    const ids = (q.get('reservations') || '').split(',').filter(Boolean);
    if (!ids.length) return;
    window.history.replaceState(null, '', window.location.pathname);

    const p = cleanPhone(q.get('phone') || '');
    if (isValidPhone(p)) setPhone(p);          // triggers the lookup below

    (async () => {
      const { data, error: rErr } = await supabase
        .from('reservations').select('id,fragrance_id,size_ml').in('id', ids);
      if (rErr || !data?.length) { setError('Could not load the reservation. Add the bottles by hand.'); return; }
      attachReservation(data, { replace: true });
    })();
  }, [fragrances]);

  // Reserved bottles become bill lines, and the bill remembers which rows to
  // mark collected when it is paid. `replace` is for arriving from "Bill it
  // now"; picking one up at the counter adds to whatever is already in the bill.
  function attachReservation(rows, { replace = false } = {}) {
    const items = rows.map((r) => ({
      id: r.id, fragranceId: r.fragrance_id, size: r.size_ml,
      name: fragrances.find((x) => x.id === r.fragrance_id)?.name || null,
    }));

    // Same fragrance and size reserved twice becomes one line of quantity 2.
    // A deactivated fragrance still arms the reservation — the customer is
    // standing there; staff add that line by hand.
    const lines = [];
    items.forEach((it) => {
      const f = fragrances.find((x) => x.id === it.fragranceId);
      if (!f) return;
      const same = lines.find((l) => l.fragranceId === f.id && l.size === it.size);
      if (same) same.qty += 1;
      else lines.push({ key: Date.now() + Math.random(), fragranceId: f.id, name: f.name, size: it.size, listPrice: priceFor(f, it.size), manual: null, qty: 1 });
    });
    setCart((prev) => (replace ? lines : [...prev, ...lines]));
    setReservation({ items });
    setResvOffer(null);
  }

  // ---- a reservation found by the number typed at the counter -------------
  // The customer who reserved usually just walks in. Once their number is
  // looked up, any open reservation is offered in one tap, so nobody has to
  // leave the bill for the Reservations screen.
  const [resvOffer, setResvOffer] = useState(null);   // reservation rows, or null
  // "Not now" or "Not this sale" for a number means don't ask again for it.
  const [resvDismissed, setResvDismissed] = useState('');
  useEffect(() => {
    setResvOffer(null);
    if (!isValidPhone(phone) || lookedUp !== phone || reservation || resvDismissed === phone || fragrances.length === 0) return;
    let cancelled = false;
    supabase.from('reservations').select('id,fragrance_id,size_ml')
      .eq('phone', phone).in('status', ['requested', 'confirmed']).order('created_at')
      .then(({ data }) => { if (!cancelled && data?.length) setResvOffer(data); });
    return () => { cancelled = true; };
  }, [phone, lookedUp, reservation, resvDismissed, fragrances]);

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
        setPhone(d.phone || ''); setName(d.name || ''); setDeclined(!!d.declined); setConsent(!!d.consent);
        // A draft from before multi-bottle reservations has no items; drop the link.
        setCart(d.cart || []); setReservation(d.reservation?.items ? d.reservation : null);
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
      else sessionStorage.setItem(DRAFT_KEY, JSON.stringify({ phone, name, declined, consent, cart, reservation, saleDate, billOfferId }));
    } catch {}
  }, [draftReady, phone, name, declined, consent, cart, reservation, saleDate, billOfferId]);

  // ---- customer lookup once ten digits are in ----------------------------
  // Waits for typing to pause. cleanPhone keeps the last ten digits so a pasted
  // +91 number works, which means someone typing "91…" passes through a valid
  // but wrong ten digits on the way; collapsing on that would lock it in.
  useEffect(() => {
    if (!isValidPhone(phone)) { setCustomer(null); setHistory([]); return; }
    let cancelled = false;

    const timer = setTimeout(async () => {
      const { data: c } = await supabase
        .from('customers').select('id,name,consent').eq('phone', phone).maybeSingle();
      if (cancelled) return;
      setCustomer(c || null);
      setLookedUp(phone);
      if (c?.name) setName(c.name);
      // A new number keeps whatever was tapped (changePhone clears it), so a
      // restored draft doesn't lose a yes the customer already gave.
      if (c) setConsent(!!c.consent);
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
    setConsent(false);   // so is a yes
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
    setName(''); setDeclined(false); setConsent(false); setCart([]); setQuery('');
    setSaleDate(todayISO()); setShowDate(false); setError('');
    setReservation(null); setResvDismissed(''); setBillOfferId(null); setApproved(false);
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
    : !declined && !isValidPhone(phone) ? 'Enter the number, or mark that they won’t share it'
    : !declined && !phoneReady ? 'Checking the number…'
    : hasBlank ? 'A line has no price'
    : hasZero ? '₹0 is only allowed for the free bottle of a Buy X get Y offer'
    : !approvalOk ? 'A price is below normal — confirm the owner approved it'
    : '';

  const billOffers = offers.filter((o) => o.kind !== 'special_price');
  const fragranceName = (id) => fragrances.find((f) => f.id === id)?.name;

  // ---- save ---------------------------------------------------------------
  // The customer row behind the number on screen: created, or brought up to
  // date with the name and consent answer. Shared by a sale and a visit.
  async function saveCustomer() {
    if (customer) {
      const patch = {};
      if (name && name !== customer.name) patch.name = name;
      if (consent !== !!customer.consent) {
        patch.consent = consent;
        patch.consent_updated_at = new Date().toISOString();
      }
      if (Object.keys(patch).length) {
        await supabase.from('customers').update(patch).eq('id', customer.id);
      }
      return customer.id;
    }
    // The answer is stamped either way: a recorded "no" is as useful as a yes.
    const { data, error } = await supabase.from('customers')
      .insert({ phone, name: name || null, consent, consent_updated_at: new Date().toISOString() })
      .select('id,name,consent').single();
    if (error) throw error;
    // If a later step fails, the retry must reuse this row: phone is unique, so
    // inserting it again would fail on every retry.
    setCustomer(data);
    return data.id;
  }

  // Someone who tried perfumes and left. Their number is the whole point of the
  // app, so it is kept without a sale: a customer row plus a dated visit in
  // `enquiries` (no fragrance — the shop chose number and name only). They land
  // in the "Never bought" broadcast audience, and v_enquiries marks them
  // converted if they buy later. Anything in the bill is discarded.
  async function saveVisit() {
    if (!phoneReady || declined || saving) return;
    setSaving('visit'); setError(''); setResvWarn(''); setFlash('');
    try {
      const { data: auth } = await supabase.auth.getUser();
      const customerId = await saveCustomer();
      const { error: eErr } = await supabase.from('enquiries')
        .insert({ customer_id: customerId, created_by: auth?.user?.id ?? null });
      if (eErr) throw eErr;
      setFlash(`Saved ${name || customer?.name || phoneText(phone)} · no sale`);
      resetAll();
    } catch (e) {
      setError(/fetch|network/i.test(e?.message || '') || !navigator.onLine
        ? 'No internet connection. The number is kept — tap Didn’t buy again when you are back online.'
        : `Could not save (${e?.message || 'unknown error'}). Tap Didn’t buy again.`);
    } finally {
      setSaving(null);
    }
  }

  async function save(paymentMode) {
    if (!canSave) return;
    setSaving(paymentMode); setError(''); setResvWarn(''); setFlash('');

    try {
      const { data: auth } = await supabase.auth.getUser();
      const staffId = auth?.user?.id ?? null;

      const customerId = declined ? null : await saveCustomer();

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
          // Each reserved bottle points at the sale row for that same bottle,
          // and no two point at one row. A bottle swapped for something else at
          // the counter still closes, linked to nothing.
          const free = [...(saved || [])];
          for (const it of reservation.items) {
            const i = free.findIndex((r) => r.fragrance_id === it.fragranceId && r.size_ml === it.size);
            const match = i >= 0 ? free.splice(i, 1)[0] : null;
            const { error: rErr } = await supabase.from('reservations')
              .update({ status: 'collected', sale_id: match?.id ?? null })
              .eq('id', it.id);
            if (rErr) throw rErr;
          }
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
  // Ranked ids can include a fragrance deactivated since it sold, so map
  // through the active list rather than slicing ids.
  const ordered = useMemo(
    () => rankIds.map((id) => fragrances.find((f) => f.id === id)).filter(Boolean), [fragrances, rankIds]);
  const topList = ordered.slice(0, TOP_SELLERS);
  const moreList = ordered.slice(TOP_SELLERS, TOP_SELLERS + MORE_FRAGRANCES);
  const unshown = Math.max(0, fragrances.length - TOP_SELLERS - MORE_FRAGRANCES);

  const phoneDone = phoneReady && !editingPhone;

  /* ---- pieces both layouts use ------------------------------------------ */

  const changeNumber = () => { setEditingPhone(true); setTimeout(() => focusVisible('phone')); };

  // +91 is drawn, not typed, so staff don't add it themselves. The hero of the
  // screen: larger than any other control, readable at arm's length.
  const phoneInput = (big) => (
    <div className={`flex items-center rounded-control border border-border-input bg-card transition-colors focus-within:border-brand-fg focus-within:outline-2 focus-within:outline-brand/30 ${
      big ? 'h-16 text-[30px]' : 'h-14 text-[24px]'
    }`}>
      <span className="pl-4 pr-2 font-medium tabular-nums text-fg-muted">+91</span>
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
        className="h-full min-w-0 flex-1 bg-transparent pr-4 font-medium tabular-nums tracking-wide text-fg outline-none placeholder:font-normal placeholder:tracking-normal placeholder:text-fg-muted"
      />
    </div>
  );

  const nameInput = (
    <Field label="Name" optional help="Used to greet them in messages.">
      {(p) => (
        <TextInput
          {...p} data-focus="name" value={name} onChange={(e) => setName(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); focusVisible('search'); } }}
          autoComplete="off"
        />
      )}
    </Field>
  );

  // Never blocks the sale: a customer who says no still buys. Only a yes puts
  // them in a broadcast (v_broadcast_audience filters on consent).
  const consentToggle = (
    <Choice
      selected={consent} onClick={() => setConsent(!consent)} className="w-full"
      description={consent ? 'They said yes · tap to undo' : 'Ask: “Can we WhatsApp you offers?”'}
    >
      OK to send offers on WhatsApp
    </Choice>
  );

  // A toggle, and it no longer wipes the number: a mis-tap after typing ten
  // digits used to destroy them.
  const declineToggle = (
    <Choice
      selected={declined} onClick={() => setDeclined(!declined)} className="w-full"
      description={declined ? 'Tap to add a number' : undefined}
    >
      Customer won’t share a number
    </Choice>
  );

  const searchInput = (
    <TextInput
      data-focus="search" prefix={<IconSearch size={18} />}
      value={query} onChange={(e) => setQuery(e.target.value)}
      aria-label="Search fragrances" placeholder={`Search ${fragrances.length} fragrances`}
    />
  );

  // One tap saves. No default: the choice is the confirmation.
  // Only with a real number: a visit without one records nothing worth keeping.
  const visitButton = phoneReady && !declined && (
    <Button tone={bottles > 0 ? 'quiet' : 'secondary'} block className={bottles > 0 ? 'mt-2' : ''} onClick={saveVisit} disabled={!!saving}>
      {saving === 'visit' ? 'Saving…' : 'Didn’t buy · save number'}
    </Button>
  );

  const payButtons = (
    <div className="grid grid-cols-2 gap-3">
      {['cash', 'upi'].map((m) => (
        <Button key={m} tone="primary" size="lg" block onClick={() => save(m)} disabled={!canSave}>
          {saving === m ? 'Saving…' : `Paid ${m === 'upi' ? 'UPI' : 'cash'}`}
        </Button>
      ))}
    </div>
  );

  const billSummary = (
    <>
      {/* Staff only: the owner billing is the approval. The tap is recorded on
          every lowered bottle as price_reason = owner_approved, with the staff
          member's name on the sale. */}
      {needsApproval && !isOwner && (
        <Choice
          selected={approved} onClick={() => setApproved(!approved)}
          className={`mb-3 w-full ${approved ? '' : 'border-warning-border! bg-warning-bg!'}`}
          description={approved ? 'Tap to undo' : 'Tap once the owner has said yes'}
        >
          {approved ? 'Owner approved the lower price' : 'Price below normal — needs owner approval'}
        </Choice>
      )}
      <div className="mb-3 flex items-end justify-between gap-3">
        <span className={`min-w-0 text-body-sm ${blocker && bottles > 0 ? 'font-medium text-fg' : 'text-fg-muted'}`}>
          {blocker || `${bottles} bottle${bottles === 1 ? '' : 's'}${declined ? ' · no number' : ''}`
            + (listTotal > total ? ` · ${rupees(listTotal - total)} off` : '')
            + (saleDate !== todayISO() ? ` · dated ${shortDate(`${saleDate}T12:00:00`)}` : '')}
        </span>
        <span className="font-display text-display font-semibold tabular-nums tracking-[-0.02em]">{rupees(total)}</span>
      </div>
    </>
  );

  // Bill offers running today. One at a time: tapping another swaps it, tapping
  // the chosen one removes it. Special prices need no tap — they are the price.
  const offerPicker = billOffers.length > 0 && cart.length > 0 ? (
    <section>
      <SectionHeader title="Offers today" />
      <div className="grid gap-2">
        {billOffers.map((o) => {
          const on = billOfferId === o.id;
          // An offer with a minimum stays visible but unusable until the bill
          // reaches it: hiding it looks like the offer does not exist, and the
          // customer is standing there being told about it.
          const blocked = offerBlocked(o, cart, offers);
          return (
            <Choice
              key={o.id} selected={on && !blocked} disabled={!!blocked}
              onClick={() => { if (!blocked) { setBillOfferId(on ? null : o.id); setApproved(false); } }}
              description={blocked || describeOffer(o, o.fragrance_id ? fragranceName(o.fragrance_id) : null)}
            >
              {o.name}
            </Choice>
          );
        })}
      </div>
    </section>
  ) : null;

  // Tells staff this bill is attached to a reservation, and gives them a way
  // out: if the customer changes their mind and buys something else, marking
  // that reservation collected would be a lie.
  const reservationBanner = reservation ? (
    <Banner
      tone="info"
      title={reservation.items.length === 1 && reservation.items[0].name
        ? `Reserved: ${reservation.items[0].name} ${reservation.items[0].size} ml`
        : `Reserved: ${reservation.items.length} bottles`}
      action={<Button size="sm" onClick={() => { setReservation(null); setResvDismissed(phone); }}>Not this sale</Button>}
    >
      {reservation.items.length > 1 && (
        <span className="block">{reservation.items.map((it) => `${it.name || 'Fragrance'} ${it.size} ml`).join(', ')}</span>
      )}
      Paying for this bill marks it collected.
    </Banner>
  ) : resvOffer ? (
    <Banner
      tone="info"
      title={resvOffer.length === 1 ? 'This customer has a reservation' : `This customer has ${resvOffer.length} reserved bottles`}
      action={
        <span className="flex flex-wrap gap-2">
          <Button size="sm" tone="primary" onClick={() => attachReservation(resvOffer)}>Add to bill</Button>
          <Button size="sm" tone="quiet" onClick={() => { setResvOffer(null); setResvDismissed(phone); }}>Not now</Button>
        </span>
      }
    >
      {resvOffer.map((r) => `${fragranceName(r.fragrance_id) || 'Fragrance'} ${r.size_ml} ml`).join(', ')}
    </Banner>
  ) : null;

  // Messages live beside the pay buttons, where the eye and thumb already are.
  // The reservation warning is deliberately separate from the error: the sale it
  // describes has already gone in, so it must not read as "tap Paid again".
  const messages = (flash || error || resvWarn) ? (
    <div className="mb-3 space-y-2" aria-live="polite">
      {error && <Banner tone="critical" title="Not saved">{error}</Banner>}
      {flash && <Banner tone="success" title={<span className="tabular-nums">{flash}</span>} />}
      {resvWarn && <Banner tone="warning" title="Reservation still open">{resvWarn}</Banner>}
    </div>
  ) : null;

  const backDate = !showDate ? (
    <Button tone="quiet" block onClick={() => setShowDate(true)}>Back-date this sale</Button>
  ) : (
    <Field
      label="Sale date"
      help={saleDate !== todayISO() ? `This bill will be saved as ${shortDate(`${saleDate}T12:00:00`)}.` : 'Pick the day the sale happened.'}
    >
      {(p) => (
        <div className="flex gap-2">
          <TextInput {...p} type="date" value={saleDate} max={todayISO()}
            onChange={(e) => setSaleDate(e.target.value)} className="min-w-0 flex-1" />
          {/* The way back: an accidental tap must not leave a sale back-dated. */}
          <Button onClick={() => { setSaleDate(todayISO()); setShowDate(false); }}>Today</Button>
        </div>
      )}
    </Field>
  );

  // Phone top sellers sit in one row of three; search results use two columns.
  const fragGrid = (list, desk, row) => (
    <div className={`grid gap-2 ${desk ? 'grid-cols-[repeat(auto-fill,minmax(160px,1fr))]' : row ? 'grid-cols-3' : 'grid-cols-2'}`}>
      {list.map((f) => (
        <button
          key={f.id} type="button" onClick={() => addFragrance(f)}
          className={`min-h-12 rounded-control border border-border bg-card py-2.5 text-left font-medium text-fg transition-colors hover:border-border-input hover:bg-hover active:bg-pressed focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-fg desk:min-h-11 desk:px-3 desk:text-body-sm ${
            row ? 'px-2.5 text-body-sm leading-tight' : 'px-3 text-body'
          }`}
        >
          {f.name}
        </button>
      ))}
    </div>
  );

  const moreSection = (desk) => moreList.length > 0 && (
    <div className="mt-5">
      <SectionHeader title="All fragrances" />
      {fragGrid(moreList, desk, !desk)}
      {unshown > 0 && <p className="mt-2 text-small text-fg-muted">Search to find the other {unshown}.</p>}
    </div>
  );

  const offerName = (id) => offers.find((o) => o.id === id)?.name;

  const stepBtn = 'flex h-12 w-12 items-center justify-center text-title text-fg-secondary transition-colors hover:bg-hover active:bg-pressed hover:text-fg focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-brand-fg desk:h-10 desk:w-10';

  const cartLines = cart.map((l) => {
    const rows = priced.filter((r) => r.key === l.key);
    const unit = l.manual ?? String(rows[0]?.price ?? l.listPrice);
    const lineTotal = rows.reduce((s, r) => s + (r.blank ? 0 : r.price), 0);
    const lowered = rows.some((r) => !r.blank && r.price < r.list_price);
    const mixed = new Set(rows.map((r) => r.price)).size > 1;   // buy X get Y inside one line
    const tag = rows.find((r) => r.offer_id)?.offer_id;
    const bad = rows.some((r) => r.blank || r.zeroNotAllowed);
    return (
      <div key={l.key} className="space-y-3 p-4">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0 pt-1">
            <p className="text-body font-medium">{l.name}</p>
            {/* The normal price stays visible, struck, whenever this line is cheaper. */}
            {lowered && (
              <p className="text-small tabular-nums text-fg-muted">
                <s>{rupees(l.listPrice)}</s>
                {tag ? <span className="text-brand-fg"> · {offerName(tag)}</span>
                  : rows.some((r) => r.needsApproval) ? <span className="text-warning-fg"> · typed below normal</span> : null}
              </p>
            )}
            {(l.qty > 1 || mixed) && (
              <p className="text-small tabular-nums text-fg-muted">
                {mixed
                  ? `${rows.map((r) => rupees(r.price)).join(' + ')} = ${rupees(lineTotal)}`
                  : `${l.qty} × ${rupees(rows[0]?.price)} = ${rupees(lineTotal)}`}
              </p>
            )}
          </div>
          {/* Bordered so it reads as editable; red when empty so it can't slip through. */}
          <TextInput
            prefix="₹" invalid={bad} className="w-28 shrink-0 font-medium"
            type="tel" inputMode="numeric" value={unit}
            aria-label={`Price for one ${l.name} ${l.size}ml`}
            onChange={(e) => setPrice(l.key, e.target.value.replace(/\D/g, ''))}
          />
        </div>
        <div className="flex items-center justify-between gap-2">
          <Segmented
            tone="neutral" label={`Size of ${l.name}`} value={l.size} onChange={(s) => setSize(l.key, s)}
            options={SIZES.map((s) => [s, `${s} ml`])}
          />
          <div className="flex items-center overflow-hidden rounded-control border border-border-input bg-card">
            <button
              type="button" onClick={() => setQty(l.key, l.qty - 1)} className={stepBtn}
              aria-label={l.qty === 1 ? `Remove ${l.name} from the bill` : `One fewer ${l.name}`}
            >
              −
            </button>
            <span className="w-8 text-center text-body font-semibold tabular-nums" aria-live="polite">{l.qty}</span>
            <button type="button" onClick={() => setQty(l.key, l.qty + 1)} className={stepBtn} aria-label={`One more ${l.name}`}>
              +
            </button>
          </div>
        </div>
      </div>
    );
  });

  const historyRows = history.slice(0, 6).map((h) => (
    <li key={h.id} className="flex items-baseline justify-between gap-3 px-5 py-2.5">
      <span className="min-w-0">
        <span className="block truncate text-body-sm font-medium">{h.fragrance_name}</span>
        <span className="block text-small tabular-nums text-fg-muted">{h.size_ml} ml · {shortDate(h.sold_at)}</span>
      </span>
      <span className="text-small tabular-nums text-fg-secondary">{rupees(h.price)}</span>
    </li>
  ));

  // =========================================================================
  return (
    <>
      {/* ================= phone: single column ========================== */}
      {/* Order follows the sale: number, fragrance, what's in the bill, pay.
          The bill sits below the picker so adding a line never moves the grid
          under the thumb. */}
      {/* At least a screen tall (less the layout's 20px top and 64px bottom
          padding) so a short bill still puts the pay panel at the thumb. */}
      <div className="flex min-h-[calc(100dvh-84px)] flex-col gap-5 desk:hidden">
        <PageHeader title="Bill" />

        {reservationBanner}

        <section className="space-y-3">
          {!phoneDone && !declined && (
            <div>
              <p className="mb-1.5 text-body-sm font-medium">Phone number</p>
              {phoneInput(true)}
            </div>
          )}

          {phoneDone && !declined && (
            <button
              type="button" onClick={changeNumber} aria-label={`Change phone number ${phone}`}
              className="flex min-h-14 w-full items-center gap-3 rounded-card border border-brand/40 bg-brand-subtle px-4 py-3 text-left focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-fg"
            >
              <span className="min-w-0 flex-1">
                <span className="block truncate text-body font-semibold text-brand-fg">
                  {customer?.name || name || 'New customer'}
                </span>
                {/* The number on its own line, never cut off: it is what staff read back. */}
                <span className="block text-small text-fg-secondary">
                  <span className="whitespace-nowrap tabular-nums">{phoneText(phone)}</span>
                  {lastBuy && <> · Last bought {lastBuy.fragrance_name} {lastBuy.size_ml} ml, {shortDate(lastBuy.sold_at)}</>}
                </span>
              </span>
              <span className="shrink-0 text-body-sm font-semibold text-fg">Change</span>
            </button>
          )}

          {isValidPhone(phone) && !customer && !declined && phoneDone && nameInput}
            {phoneDone && !declined && consentToggle}

          {declineToggle}
        </section>

        <section>
          <div className="mb-3">{searchInput}</div>
          {!searching && <SectionHeader title="Top sellers" />}
          {fragGrid(searching ? matches : topList, false, !searching)}
          {searching && matches.length === 0 && (
            <p className="py-2 text-body-sm text-fg-muted">No fragrance matches “{query.trim()}”.</p>
          )}
          {!searching && moreSection(false)}
        </section>

        {offerPicker}

        {cart.length > 0 && (
          <section>
            <SectionHeader title="In this bill" count={bottles} />
            <div className="divide-y divide-border rounded-card border border-border bg-card">{cartLines}</div>
          </section>
        )}

        <section>{backDate}</section>

        {/* Sticky, not fixed: it keeps its own space at the end of the column,
            so nothing can end up hidden underneath it. */}
        <div className="sticky bottom-[calc(var(--tabbar-h)+env(safe-area-inset-bottom))] z-10 -mx-4 mt-auto border-t border-border bg-card px-4 pb-4 pt-3">
          {messages}
          {bottles > 0 ? (
            <>
              {billSummary}
              {payButtons}
              {visitButton}
            </>
          ) : visitButton || (
            !messages && <p className="py-1 text-center text-body-sm text-fg-muted">{blocker}</p>
          )}
        </div>
      </div>

      {/* ================= desktop: three panes ========================== */}
      <div className="hidden h-screen desk:flex">

        {/* --- fragrance picker --- */}
        <div className="min-w-0 flex-1 overflow-y-auto p-6">
          <div className="mb-4"><PageHeader title="Bill" /></div>
          <div className="mb-5">{searchInput}</div>

          {searching ? (
            <>
              <SectionHeader title="Matches" count={matches.length} />
              {fragGrid(matches, true)}
              {matches.length === 0 && (
                <p className="py-2 text-body-sm text-fg-muted">No fragrance matches “{query.trim()}”.</p>
              )}
            </>
          ) : (
            <>
              <SectionHeader title="Top sellers" />
              {fragGrid(topList, true)}
              {moreSection(true)}
            </>
          )}
        </div>

        {/* --- customer --- */}
        <div className="w-[308px] shrink-0 overflow-y-auto border-l border-border py-6">
          <div className="space-y-3 px-5">
            <SectionHeader title="Customer" />

            {phoneDone && !declined ? (
              <button
                type="button" onClick={changeNumber} aria-label={`Change phone number ${phone}`}
                className="w-full rounded-card border border-brand/40 bg-brand-subtle p-3.5 text-left focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-fg"
              >
                <span className="flex items-baseline justify-between gap-2">
                  <span className="font-display text-title font-semibold tabular-nums">{phoneText(phone)}</span>
                  <span className="text-small font-semibold text-fg">Change</span>
                </span>
                <span className="mt-0.5 block truncate text-body-sm font-semibold text-brand-fg">
                  {customer?.name || name || 'New customer'}
                </span>
              </button>
            ) : (
              !declined && phoneInput(false)
            )}

            {isValidPhone(phone) && !customer && !declined && phoneDone && nameInput}
            {phoneDone && !declined && consentToggle}

            {declineToggle}
          </div>

          {history.length > 0 && !declined && (
            <div className="mt-6">
              <div className="px-5"><SectionHeader title="Bought before" /></div>
              <ul className="divide-y divide-border border-y border-border">{historyRows}</ul>
              <p className="px-5 py-3 text-small tabular-nums text-fg-muted">
                {visits} visit{visits === 1 ? '' : 's'} · {rupees(spend)} total
              </p>
            </div>
          )}

          {phoneDone && !declined && history.length === 0 && (
            <p className="mt-6 px-5 text-small text-fg-muted">First visit — no purchases yet.</p>
          )}
        </div>

        {/* --- bill --- */}
        <div className="flex w-[400px] shrink-0 flex-col border-l border-border bg-card">
          <div className="flex min-h-[72px] items-end justify-between border-b border-border px-5 pb-3.5">
            <span className="text-title font-semibold">This bill</span>
            <span className="text-small tabular-nums text-fg-muted">
              {bottles > 0 ? `${bottles} bottle${bottles === 1 ? '' : 's'}` : 'Empty'}
            </span>
          </div>

          <div className="min-h-0 flex-1 overflow-y-auto">
            {reservationBanner && <div className="p-4 pb-0">{reservationBanner}</div>}
            {offerPicker && <div className="p-4 pb-1">{offerPicker}</div>}
            {cart.length > 0 ? (
              <div className="divide-y divide-border border-b border-border">{cartLines}</div>
            ) : (
              <EmptyState title="No bottles yet">Tap a fragrance on the left to add it.</EmptyState>
            )}
            <div className="p-4">{backDate}</div>
          </div>

          <div className="border-t border-border px-5 pb-5 pt-4">
            {messages}
            {billSummary}
            {payButtons}
            {visitButton}
          </div>
        </div>
      </div>
    </>
  );
}
