// FILE: oudane/app/page.js  — REPLACE WHOLE FILE
//
// Bill screen. Target: phone + fragrance + payment + save in under 10 seconds.
//
// Contract with the database (migration 003):
//   * bill_number comes from rpc('next_bill_number'), called ONCE per bill and
//     written to every row in it.
//   * quantity N inserts N rows sharing one bill_id, so the oil trigger fires
//     once per bottle.
//   * payment_mode is 'cash' or 'upi' only, and is required.
//   * sales cannot be updated or deleted — a failed save must be retried, never
//     patched.
//
// Editing the UI: logic lives above `return (`; leave the state names alone.
// Everything below is layout — className strings are safe to change.

'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { supabase, cleanPhone, isValidPhone, DEFAULT_PRICES, SIZES } from '../lib/supabase';

const todayISO = () => new Date().toISOString().slice(0, 10);

export default function BillScreen() {
  const [fragrances, setFragrances] = useState([]);
  const [topIds, setTopIds] = useState([]);

  // customer
  const [phone, setPhone] = useState('');
  const [editingPhone, setEditingPhone] = useState(true);
  const [customer, setCustomer] = useState(null);
  const [lastBuy, setLastBuy] = useState(null);
  const [name, setName] = useState('');
  const [declined, setDeclined] = useState(false);

  // bill
  const [cart, setCart] = useState([]);
  const [query, setQuery] = useState('');
  const [paymentMode, setPaymentMode] = useState(null);   // no default, on purpose
  const [saleDate, setSaleDate] = useState(todayISO());
  const [showDate, setShowDate] = useState(false);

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

  // ---- customer lookup once ten digits are in ----------------------------
  useEffect(() => {
    if (!isValidPhone(phone)) { setCustomer(null); setLastBuy(null); return; }
    let cancelled = false;

    (async () => {
      const { data: c } = await supabase
        .from('customers').select('id,name').eq('phone', phone).maybeSingle();
      if (cancelled) return;
      setCustomer(c || null);
      if (c?.name) setName(c.name);
      setEditingPhone(false);          // collapse — the number will not change

      if (c) {
        const { data: s } = await supabase
          .from('v_sales_enriched')
          .select('fragrance_name,size_ml,sold_at')
          .eq('customer_id', c.id)
          .is('reverses_sale_id', null)
          .order('sold_at', { ascending: false })
          .limit(1).maybeSingle();
        if (!cancelled) setLastBuy(s || null);
      } else setLastBuy(null);
    })();

    return () => { cancelled = true; };
  }, [phone]);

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

  // Stepping to zero removes the line. No separate delete control — a small ×
  // beside the price is a mis-tap that wipes a line mid-sale.
  function setQty(key, qty) {
    setCart((prev) => qty <= 0 ? prev.filter((l) => l.key !== key)
                               : prev.map((l) => l.key === key ? { ...l, qty } : l));
  }

  function setPrice(key, price) {
    setCart((prev) => prev.map((l) => l.key === key ? { ...l, price } : l));
  }

  function resetAll() {
    setPhone(''); setEditingPhone(true); setCustomer(null); setLastBuy(null);
    setName(''); setDeclined(false); setCart([]); setQuery('');
    setPaymentMode(null); setSaleDate(todayISO()); setShowDate(false); setError('');
    phoneRef.current?.focus();
  }

  const canSave = bottles > 0 && paymentMode && (declined || isValidPhone(phone)) && !saving;

  // ---- save ---------------------------------------------------------------
  async function save() {
    if (!canSave) return;
    setSaving(true); setError('');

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

      const { error: saleErr } = await supabase.from('sales').insert(rows);
      if (saleErr) throw saleErr;

      setFlash(`Saved — bill #${bn}, ${bottles} bottle${bottles > 1 ? 's' : ''}, ₹${total}`);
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

  const results = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return fragrances.filter((f) => topIds.includes(f.id));
    return fragrances.filter((f) => f.name.toLowerCase().includes(q));
  }, [query, fragrances, topIds]);

  const phoneDone = isValidPhone(phone) && !editingPhone;

  // =========================================================================
  return (
    <div className="space-y-5">

      <header className="flex items-baseline justify-between">
        <h1 className="text-[22px] font-semibold tracking-tight">New sale</h1>
        <button onClick={() => supabase.auth.signOut()} className="text-[13px] text-muted">
          Sign out
        </button>
      </header>

      {flash && (
        <div className="rounded-lg border border-ok/30 bg-ok/10 px-4 py-3 text-[14px] font-medium text-ok">
          {flash}
        </div>
      )}

      {error && (
        <div className="rounded-lg border-2 border-warn bg-warn/10 px-4 py-4">
          <p className="mb-1 text-[15px] font-semibold text-warn">Not saved</p>
          <p className="mb-3 text-[13px] text-text">{error}</p>
          <button
            onClick={save}
            className="w-full rounded-lg bg-warn py-3 text-[15px] font-semibold text-white"
          >
            Try again
          </button>
        </div>
      )}

      {/* ---------------- customer ---------------------------------------- */}
      <section>
        {!phoneDone && !declined && (
          <>
            <label className="mb-2 block text-[11px] uppercase tracking-[0.14em] text-muted">
              Phone number
            </label>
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
              className="w-full rounded-lg border border-line bg-surface px-4 py-3.5 text-[32px] font-medium tabular-nums tracking-wide outline-none focus:border-accent"
            />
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
                  Last bought {lastBuy.fragrance_name} {lastBuy.size_ml}ml,{' '}
                  {new Date(lastBuy.sold_at).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' })}
                </span>
              )}
            </span>
            <span className="text-[12px] text-muted">edit</span>
          </button>
        )}

        {isValidPhone(phone) && !customer && !declined && (
          <input
            ref={nameRef}
            value={name} onChange={(e) => setName(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') { e.preventDefault(); searchRef.current?.focus(); }
            }}
            placeholder="Name (optional)"
            className="mt-3 w-full rounded-lg border border-line bg-surface px-4 py-3.5 text-base outline-none focus:border-accent"
          />
        )}

        <button
          onClick={() => { setDeclined(!declined); setPhone(''); setEditingPhone(true); }}
          className={`mt-3 text-[13px] ${declined ? 'font-medium text-accent-deep underline' : 'text-muted'}`}
        >
          {declined ? 'Customer declined — tap to add a number' : 'Customer declined to share'}
        </button>
      </section>

      {/* ---------------- bill lines --------------------------------------- */}
      {cart.length > 0 && (
        <section>
          <p className="mb-2 text-[11px] uppercase tracking-[0.14em] text-muted">In this bill</p>
          <div className="rounded-lg border border-line bg-surface">
            {cart.map((l, i) => (
              <div key={l.key} className={`p-3.5 ${i < cart.length - 1 ? 'border-b border-line' : ''}`}>
                <div className="mb-2.5 flex items-baseline justify-between">
                  <span className="text-[15px] font-medium">{l.name}</span>
                  <span className="flex items-baseline gap-1 text-[15px] font-medium tabular-nums">
                    ₹
                    <input
                      type="tel" inputMode="numeric" value={l.price}
                      onChange={(e) => setPrice(l.key, e.target.value.replace(/\D/g, ''))}
                      className="w-16 bg-transparent text-right outline-none"
                    />
                  </span>
                </div>
                <div className="flex items-center justify-between">
                  <div className="flex gap-1.5">
                    {SIZES.map((s) => (
                      <button
                        key={s} onClick={() => setSize(l.key, s)}
                        className={`rounded-md px-3.5 py-1.5 text-[13px] ${
                          l.size === s
                            ? 'bg-accent font-medium text-text'
                            : 'border border-line bg-paper text-muted'
                        }`}
                      >
                        {s}ml
                      </button>
                    ))}
                  </div>
                  <div className="flex items-center gap-0.5">
                    <button
                      onClick={() => setQty(l.key, l.qty - 1)}
                      className="h-8 w-9 rounded-md border border-line bg-paper text-[17px] leading-none"
                    >−</button>
                    <span className="w-9 text-center text-[15px] font-medium tabular-nums">{l.qty}</span>
                    <button
                      onClick={() => setQty(l.key, l.qty + 1)}
                      className="h-8 w-9 rounded-md border border-line bg-paper text-[17px] leading-none"
                    >+</button>
                  </div>
                </div>
              </div>
            ))}
          </div>
        </section>
      )}

      {/* ---------------- fragrance picker --------------------------------- */}
      <section>
        <input
          ref={searchRef}
          value={query} onChange={(e) => setQuery(e.target.value)}
          placeholder={`Search ${fragrances.length} fragrances`}
          className="mb-3 w-full rounded-lg border border-line bg-surface px-4 py-3.5 text-base outline-none focus:border-accent"
        />
        {!query && (
          <p className="mb-2 text-[11px] uppercase tracking-[0.14em] text-muted">Top sellers</p>
        )}
        <div className="grid grid-cols-2 gap-2">
          {results.map((f) => (
            <button
              key={f.id} onClick={() => addFragrance(f)}
              className="rounded-lg border border-line bg-surface px-3 py-3.5 text-left text-[15px] font-medium transition-colors active:bg-surface-2"
            >
              {f.name}
            </button>
          ))}
        </div>
        {query && results.length === 0 && (
          <p className="text-[14px] text-muted">No fragrance matches “{query}”.</p>
        )}
      </section>

      {/* ---------------- back-date ---------------------------------------- */}
      <section>
        {!showDate ? (
          <button onClick={() => setShowDate(true)} className="text-[13px] text-muted underline">
            Entering an older sale?
          </button>
        ) : (
          <div>
            <label className="mb-2 block text-[11px] uppercase tracking-[0.14em] text-muted">
              Sale date
            </label>
            <input
              type="date" value={saleDate} max={todayISO()}
              onChange={(e) => setSaleDate(e.target.value)}
              className="w-full rounded-lg border border-line bg-surface px-4 py-3 text-base outline-none focus:border-accent"
            />
          </div>
        )}
      </section>

      {/* ---------------- payment + save ----------------------------------- */}
      <div className="fixed inset-x-0 bottom-[45px] z-10 border-t border-line bg-surface px-4 pb-4 pt-3.5">
        <div className="mx-auto max-w-md md:max-w-2xl">
          <p className="mb-2 text-[11px] uppercase tracking-[0.14em] text-muted">Payment</p>
          <div className="mb-3 grid grid-cols-2 gap-2">
            {['cash', 'upi'].map((m) => (
              <button
                key={m} onClick={() => setPaymentMode(m)}
                className={`rounded-lg py-3 text-[15px] font-medium capitalize ${
                  paymentMode === m
                    ? 'bg-accent text-text'
                    : 'border border-line bg-paper text-text'
                }`}
              >
                {m === 'upi' ? 'UPI' : 'Cash'}
              </button>
            ))}
          </div>
          <button
            onClick={save} disabled={!canSave}
            className="w-full rounded-lg bg-accent py-4 text-[17px] font-semibold text-text tabular-nums disabled:bg-surface-2 disabled:text-muted"
          >
            {saving ? 'Saving…'
              : bottles === 0 ? 'Add a fragrance'
              : !declined && !isValidPhone(phone) ? 'Enter phone or tap “declined”'
              : !paymentMode ? `Select payment · ${bottles} bottle${bottles === 1 ? '' : 's'} · ₹${total}`
              : `Complete sale · ${bottles} bottle${bottles === 1 ? '' : 's'} · ₹${total}`}
          </button>
        </div>
      </div>

    </div>
  );
}
