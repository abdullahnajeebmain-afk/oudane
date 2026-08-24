// FILE LOCATION: oudane/app/page.js
// REPLACE the whole file.
//
// Bill screen with multi-item support.
// A single-bottle sale takes the same taps as before: phone -> fragrance -> Complete.
// A multi-bottle sale adds one tap per extra bottle ("Add another bottle").
//
// EDITING THE UI: everything above the `return (` is logic — leave the state
// variable names alone. Everything below is layout; change className strings
// freely. Colours come from Tailwind (amber-500, stone-900 etc).

'use client';

import { useEffect, useRef, useState } from 'react';
import { supabase, cleanPhone, isValidPhone, DEFAULT_PRICES, SIZES } from '../lib/supabase';

export default function BillScreen() {
  const [fragrances, setFragrances] = useState([]);

  // customer
  const [phone, setPhone] = useState('');
  const [customer, setCustomer] = useState(null);
  const [lastBuy, setLastBuy] = useState(null);
  const [name, setName] = useState('');
  const [declined, setDeclined] = useState(false);

  // the bottle currently being picked
  const [fragranceId, setFragranceId] = useState(null);
  const [size, setSize] = useState(50);
  const [price, setPrice] = useState(DEFAULT_PRICES[50]);
  const [priceTouched, setPriceTouched] = useState(false);

  // bottles already added to this bill
  const [cart, setCart] = useState([]);

  const [saving, setSaving] = useState(false);
  const [flash, setFlash] = useState('');
  const [error, setError] = useState('');
  const phoneRef = useRef(null);

  const selected = fragrances.find((f) => f.id === fragranceId);
  const currentTotal = cart.reduce((s, i) => s + Number(i.price || 0), 0)
                     + (fragranceId ? Number(price || 0) : 0);
  const bottleCount = cart.length + (fragranceId ? 1 : 0);

  // ---- load fragrances once ------------------------------------------------
  useEffect(() => {
    supabase
      .from('fragrances')
      .select('id,name,price_50,price_100')
      .eq('active', true)
      .order('sort_order')
      .then(({ data, error }) => {
        if (error) setError(error.message);
        else setFragrances(data || []);
      });
  }, []);

  // ---- price follows fragrance + size unless staff typed their own ---------
  useEffect(() => {
    if (priceTouched) return;
    const p = selected?.[size === 50 ? 'price_50' : 'price_100'];
    setPrice(p ?? DEFAULT_PRICES[size]);
  }, [fragranceId, size, priceTouched, selected]);

  // ---- customer lookup as soon as 10 digits are in ------------------------
  useEffect(() => {
    if (!isValidPhone(phone)) {
      setCustomer(null);
      setLastBuy(null);
      return;
    }
    let cancelled = false;

    (async () => {
      const { data: c } = await supabase
        .from('customers').select('id,name').eq('phone', phone).maybeSingle();
      if (cancelled) return;
      setCustomer(c || null);
      if (c?.name) setName(c.name);

      if (c) {
        const { data: s } = await supabase
          .from('v_sales_enriched')
          .select('fragrance_name,size_ml,sold_at')
          .eq('customer_id', c.id)
          .order('sold_at', { ascending: false })
          .limit(1).maybeSingle();
        if (!cancelled) setLastBuy(s || null);
      } else {
        setLastBuy(null);
      }
    })();

    return () => { cancelled = true; };
  }, [phone]);

  // ---- cart ---------------------------------------------------------------
  function clearBottlePicker() {
    setFragranceId(null);
    setSize(50);
    setPrice(DEFAULT_PRICES[50]);
    setPriceTouched(false);
  }

  function addAnother() {
    if (!fragranceId) return;
    setCart([...cart, {
      key: Date.now(),
      fragranceId,
      name: selected?.name,
      size,
      price: Number(price || 0),
    }]);
    clearBottlePicker();
  }

  function removeLine(key) {
    setCart(cart.filter((i) => i.key !== key));
  }

  function resetAll() {
    setPhone(''); setCustomer(null); setLastBuy(null); setName('');
    setDeclined(false); setCart([]); clearBottlePicker(); setError('');
    phoneRef.current?.focus();
  }

  const canSave = bottleCount > 0 && (declined || isValidPhone(phone)) && !saving;

  // ---- save ---------------------------------------------------------------
  async function save() {
    if (!canSave) return;
    setSaving(true);
    setError('');

    // the bottle still sitting in the picker counts as part of this bill
    const items = [...cart];
    if (fragranceId) {
      items.push({ fragranceId, name: selected?.name, size, price: Number(price || 0) });
    }

    try {
      const { data: auth } = await supabase.auth.getUser();
      const staffId = auth?.user?.id ?? null;

      // 1. find or create the customer
      let customerId = null;
      if (!declined) {
        if (customer) {
          customerId = customer.id;
          if (name && name !== customer.name) {
            await supabase.from('customers').update({ name }).eq('id', customerId);
          }
        } else {
          const { data, error } = await supabase
            .from('customers').insert({ phone, name: name || null })
            .select('id').single();
          if (error) throw error;
          customerId = data.id;
        }
      }

      // 2. one row per bottle, all sharing a bill_id.
      //    The database trigger writes an oil movement for each row by itself.
      const billId = crypto.randomUUID();
      const rows = items.map((it) => ({
        customer_id: customerId,
        fragrance_id: it.fragranceId,
        size_ml: it.size,
        price: it.price,
        bill_id: billId,
        created_by: staffId,
      }));

      const { error: saleErr } = await supabase.from('sales').insert(rows);
      if (saleErr) throw saleErr;

      const total = items.reduce((s, i) => s + i.price, 0);
      setFlash(`Saved — ${items.length} bottle${items.length > 1 ? 's' : ''}, ₹${total}`);
      setTimeout(() => setFlash(''), 2500);
      resetAll();
    } catch (e) {
      setError(e.message || 'Could not save. Try again.');
    } finally {
      setSaving(false);
    }
  }

  // ==========================================================================
  return (
    <div className="space-y-5">
      <header className="flex items-baseline justify-between">
        <h1 className="text-2xl font-semibold tracking-tight text-amber-300">New sale</h1>
        <button onClick={() => supabase.auth.signOut()} className="text-xs text-stone-500">
          Sign out
        </button>
      </header>

      {flash && (
        <div className="rounded-lg border border-emerald-800 bg-emerald-950/60 px-4 py-3 text-emerald-300">
          {flash}
        </div>
      )}

      {/* ---------------- phone ------------------------------------------- */}
      <section>
        <label className="mb-2 block text-xs uppercase tracking-widest text-stone-500">
          Phone number
        </label>
        <input
          ref={phoneRef}
          type="tel"
          inputMode="numeric"
          autoComplete="off"
          autoFocus
          disabled={declined}
          value={phone}
          onChange={(e) => setPhone(cleanPhone(e.target.value))}
          placeholder="9876543210"
          className="w-full rounded-xl border-2 border-stone-700 bg-stone-900 px-4 py-4 text-3xl tracking-wider tabular-nums outline-none focus:border-amber-500 disabled:opacity-40"
        />

        {customer && (
          <div className="mt-3 rounded-xl border border-amber-800/60 bg-amber-950/40 px-4 py-3">
            <p className="font-semibold text-amber-200">{customer.name || 'Returning customer'}</p>
            {lastBuy && (
              <p className="mt-0.5 text-sm text-amber-100/70">
                Last bought {lastBuy.fragrance_name} {lastBuy.size_ml}ml on{' '}
                {new Date(lastBuy.sold_at).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' })}
              </p>
            )}
          </div>
        )}

        {isValidPhone(phone) && !customer && (
          <input
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="Name (optional)"
            className="mt-3 w-full rounded-lg border border-stone-700 bg-stone-900 px-4 py-3 outline-none focus:border-amber-500"
          />
        )}

        <button
          onClick={() => { setDeclined(!declined); setPhone(''); }}
          className={`mt-3 text-sm underline-offset-2 ${declined ? 'text-amber-400 underline' : 'text-stone-500'}`}
        >
          {declined ? 'Customer declined — tap to add a number' : 'Customer declined to share'}
        </button>
      </section>

      {/* ---------------- bottles already added --------------------------- */}
      {cart.length > 0 && (
        <section className="rounded-xl border border-stone-800 bg-stone-900/60">
          <p className="border-b border-stone-800 px-4 py-2 text-xs uppercase tracking-widest text-stone-500">
            In this bill
          </p>
          <ul className="divide-y divide-stone-800">
            {cart.map((i) => (
              <li key={i.key} className="flex items-center gap-3 px-4 py-3">
                <span className="flex-1 text-sm">
                  {i.name} <span className="text-stone-500">· {i.size}ml</span>
                </span>
                <span className="tabular-nums text-sm font-semibold">₹{i.price}</span>
                <button
                  onClick={() => removeLine(i.key)}
                  className="px-2 text-lg leading-none text-stone-500"
                  aria-label="Remove"
                >
                  ×
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}

      {/* ---------------- fragrance --------------------------------------- */}
      <section>
        <label className="mb-2 block text-xs uppercase tracking-widest text-stone-500">
          {cart.length > 0 ? 'Next bottle' : 'Fragrance'}
        </label>
        <div className="grid grid-cols-2 gap-2">
          {fragrances.map((f) => (
            <button
              key={f.id}
              onClick={() => { setFragranceId(f.id); setPriceTouched(false); }}
              className={`rounded-lg border px-3 py-4 text-left text-sm font-medium transition ${
                fragranceId === f.id
                  ? 'border-amber-500 bg-amber-500 text-stone-950'
                  : 'border-stone-700 bg-stone-900 text-stone-200'
              }`}
            >
              {f.name}
            </button>
          ))}
        </div>
        {fragrances.length === 0 && (
          <p className="text-sm text-stone-500">No fragrances yet. Add them in Supabase.</p>
        )}
      </section>

      {/* ---------------- size + price ------------------------------------ */}
      <section className="grid grid-cols-2 gap-3">
        <div>
          <label className="mb-2 block text-xs uppercase tracking-widest text-stone-500">Size</label>
          <div className="flex gap-2">
            {SIZES.map((s) => (
              <button
                key={s}
                onClick={() => { setSize(s); setPriceTouched(false); }}
                className={`flex-1 rounded-lg border py-4 font-semibold ${
                  size === s
                    ? 'border-amber-500 bg-amber-500 text-stone-950'
                    : 'border-stone-700 bg-stone-900 text-stone-200'
                }`}
              >
                {s}ml
              </button>
            ))}
          </div>
        </div>

        <div>
          <label className="mb-2 block text-xs uppercase tracking-widest text-stone-500">Price</label>
          <div className="flex items-center rounded-lg border border-stone-700 bg-stone-900 px-3">
            <span className="text-stone-500">₹</span>
            <input
              type="tel"
              inputMode="numeric"
              value={price}
              onChange={(e) => { setPriceTouched(true); setPrice(e.target.value.replace(/\D/g, '')); }}
              className="w-full bg-transparent px-2 py-4 text-lg font-semibold tabular-nums outline-none"
            />
          </div>
        </div>
      </section>

      <button
        onClick={addAnother}
        disabled={!fragranceId}
        className="w-full rounded-lg border border-stone-700 py-3 text-sm font-medium text-stone-300 disabled:opacity-30"
      >
        + Add another bottle
      </button>

      {error && (
        <p className="rounded-lg border border-red-900 bg-red-950/50 px-4 py-3 text-sm text-red-300">
          {error}
        </p>
      )}

      {/* ---------------- save -------------------------------------------- */}
      <div className="fixed inset-x-0 bottom-0 border-t border-stone-800 bg-stone-950/95 p-4 backdrop-blur">
        <div className="mx-auto max-w-md md:max-w-2xl">
          <button
            onClick={save}
            disabled={!canSave}
            className="w-full rounded-xl bg-amber-500 py-4 text-lg font-bold text-stone-950 disabled:bg-stone-800 disabled:text-stone-600"
          >
            {saving
              ? 'Saving…'
              : `Complete sale · ${bottleCount} bottle${bottleCount === 1 ? '' : 's'} · ₹${currentTotal}`}
          </button>
        </div>
      </div>
    </div>
  );
}
