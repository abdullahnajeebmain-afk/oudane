// FILE: oudane/app/offers/page.js
//
// Offers the owner sets up: percent off the bill, a special price on one
// fragrance and size, or buy X get Y. The bill screen applies them; the pricing
// rules live in lib/offers.js.
//
// Owner-only writes, matching offers_write in migration 011. Staff can open the
// page and see what is running, so they can tell a customer.
//
// Offers are ended, never deleted: past sales point at them, and the Sales
// screen reports what each one gave away.

'use client';

import { useEffect, useId, useMemo, useState } from 'react';
import { supabase, DEFAULT_PRICES, SIZES } from '../../lib/supabase';
import { describeOffer, isRunning, todayISO } from '../../lib/offers';

const label = 'mb-2 block text-[11px] font-medium uppercase tracking-[0.14em] text-muted';
const input =
  'w-full rounded-lg border border-line bg-surface px-4 py-3 text-base outline-none transition-colors focus:border-accent';
const secondary =
  'rounded-lg border border-line bg-surface text-[15px] font-medium text-text transition-colors hover:bg-surface-2';
const primary =
  'rounded-lg bg-accent text-[16px] font-semibold text-text transition-colors disabled:bg-surface-2 disabled:text-muted';
const toggle = (on) =>
  `rounded-lg border text-[15px] transition-colors ${
    on ? 'border-text bg-text font-semibold text-paper' : 'border-line bg-surface font-medium text-text hover:bg-surface-2'
  }`;

const KINDS = [
  ['bill_percent', '% off the bill'],
  ['special_price', 'Special price'],
  ['buy_x_get_y', 'Buy X get Y'],
];

const shortDate = (d) =>
  new Date(`${d}T12:00:00`).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' });

function plainError(e) {
  const msg = e?.message || '';
  if (/fetch|network/i.test(msg) || !navigator.onLine) return 'No internet connection — nothing was saved. Try again.';
  if (/row-level security|violates/i.test(msg)) return 'Not saved — only the owner can create or end offers.';
  return `Not saved (${msg || 'unknown error'}). Try again.`;
}

export default function OffersPage() {
  const [offers, setOffers] = useState([]);
  const [fragrances, setFragrances] = useState([]);
  const [isOwner, setIsOwner] = useState(false);
  const [status, setStatus] = useState('loading');
  const [adding, setAdding] = useState(false);
  const [notice, setNotice] = useState('');

  async function load() {
    const [{ data: offs, error }, { data: frs }] = await Promise.all([
      supabase.from('offers').select('*').order('starts_on', { ascending: false }),
      supabase.from('fragrances').select('id,name,price_50,price_100').eq('active', true).order('name'),
    ]);
    if (error) { setStatus('failed'); return; }
    setOffers(offs || []);
    setFragrances(frs || []);
    setStatus('ready');
  }

  useEffect(() => {
    load();
    (async () => {
      const { data: sess } = await supabase.auth.getSession();
      const uid = sess?.session?.user?.id;
      if (!uid) return;
      const { data: st } = await supabase.from('staff').select('is_owner').eq('id', uid).maybeSingle();
      setIsOwner(!!st?.is_owner);
    })();
  }, []);

  const today = todayISO();
  const groups = useMemo(() => ({
    running: offers.filter((o) => isRunning(o, today)),
    upcoming: offers.filter((o) => o.active && o.starts_on > today),
    ended: offers.filter((o) => !o.active || (o.ends_on && o.ends_on < today)).slice(0, 10),
  }), [offers, today]);

  const nameOf = (id) => fragrances.find((f) => f.id === id)?.name;

  if (adding) {
    return (
      <Shell>
        <AddOffer
          fragrances={fragrances}
          onCancel={() => setAdding(false)}
          onSaved={(name) => { setAdding(false); setNotice(`${name} saved.`); load(); }}
        />
      </Shell>
    );
  }

  return (
    <Shell>
      <header className="flex items-center justify-between gap-3">
        <h1 className="text-[22px] font-semibold tracking-tight desk:tracking-[-0.02em]">Offers</h1>
        {isOwner && (
          <button onClick={() => { setNotice(''); setAdding(true); }} className={`h-12 shrink-0 px-4 ${secondary}`}>
            New offer
          </button>
        )}
      </header>

      {notice && (
        <p role="status" className="rounded-lg border border-ok/30 bg-ok/10 px-4 py-3 text-[14px] font-medium text-ok">{notice}</p>
      )}

      {status === 'loading' && (
        <p className="rounded-xl border border-line bg-surface p-6 text-center text-[15px] text-muted" role="status">Loading offers…</p>
      )}
      {status === 'failed' && (
        <div className="rounded-xl border-2 border-warn bg-warn/10 p-4" role="alert">
          <p className="text-[15px] font-semibold text-warn">Couldn’t load offers</p>
          <button onClick={() => { setStatus('loading'); load(); }} className={`mt-3 h-12 w-full ${secondary}`}>Retry</button>
        </div>
      )}

      {status === 'ready' && (
        <>
          <OfferList title="Running now" list={groups.running} nameOf={nameOf} canEnd={isOwner} onChanged={load}
            empty={isOwner ? 'No offer is running. Bills are at normal prices.' : 'No offer is running today.'} />
          {groups.upcoming.length > 0 && (
            <OfferList title="Starting later" list={groups.upcoming} nameOf={nameOf} canEnd={isOwner} onChanged={load} />
          )}
          {groups.ended.length > 0 && (
            <OfferList title="Ended" list={groups.ended} nameOf={nameOf} ended />
          )}
          {!isOwner && (
            <p className="text-[13px] text-muted">Offers are set by the owner. Running ones appear on the bill.</p>
          )}
        </>
      )}
    </Shell>
  );
}

function Shell({ children }) {
  return (
    <div className="desk:h-screen desk:overflow-y-auto desk:p-6">
      <div className="space-y-5 desk:max-w-2xl">{children}</div>
    </div>
  );
}

function OfferList({ title, list, nameOf, canEnd, onChanged, ended, empty }) {
  return (
    <section>
      <p className={label}>{title}{list.length > 0 ? ` · ${list.length}` : ''}</p>
      {list.length === 0 ? (
        <p className="rounded-xl border border-line bg-surface p-4 text-[14px] text-muted">{empty}</p>
      ) : (
        <div className="divide-y divide-line rounded-xl border border-line bg-surface">
          {list.map((o) => (
            <OfferRow key={o.id} offer={o} nameOf={nameOf} canEnd={canEnd} onChanged={onChanged} ended={ended} />
          ))}
        </div>
      )}
    </section>
  );
}

function OfferRow({ offer: o, nameOf, canEnd, onChanged, ended }) {
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');

  async function end() {
    setBusy(true); setErr('');
    const { data, error } = await supabase.from('offers').update({ active: false }).eq('id', o.id).select('id');
    setBusy(false);
    if (error || !data?.length) { setErr(error ? plainError(error) : 'Not saved — only the owner can end an offer.'); return; }
    onChanged();
  }

  const dates = `${shortDate(o.starts_on)} – ${o.ends_on ? shortDate(o.ends_on) : 'no end date'}`;

  return (
    <div className="p-4">
      <p className={`text-[16px] font-semibold ${ended ? 'text-muted' : ''}`}>{o.name}</p>
      <p className="text-[14px] text-text">{describeOffer(o, o.fragrance_id ? nameOf(o.fragrance_id) : null)}</p>
      <p className="text-[13px] tabular-nums text-muted">{!o.active ? `Ended early · ${dates}` : dates}</p>
      {err && <p className="mt-2 text-[13px] text-warn" role="alert">{err}</p>}
      {canEnd && !ended && (
        confirming ? (
          <div className="mt-3 grid grid-cols-2 gap-2">
            <button onClick={() => setConfirming(false)} className={`h-12 ${secondary}`}>Keep it</button>
            <button onClick={end} disabled={busy}
              className="h-12 rounded-lg bg-warn text-[15px] font-semibold text-paper transition-colors disabled:opacity-60">
              {busy ? 'Saving…' : 'End now'}
            </button>
          </div>
        ) : (
          <button onClick={() => setConfirming(true)} className={`mt-3 h-11 px-4 ${secondary}`}>End offer</button>
        )
      )}
    </div>
  );
}

function Field({ label: text, children, hint }) {
  const id = useId();
  return (
    <div>
      <label htmlFor={id} className={label}>{text}</label>
      {children(id)}
      {hint && <p className="mt-1.5 text-[13px] text-muted">{hint}</p>}
    </div>
  );
}

function AddOffer({ fragrances, onCancel, onSaved }) {
  const [kind, setKind] = useState('bill_percent');
  const [name, setName] = useState('');
  const [percent, setPercent] = useState('10');
  const [fragranceId, setFragranceId] = useState('');
  const [size, setSize] = useState(50);
  const [price, setPrice] = useState('');
  const [buyQty, setBuyQty] = useState('2');
  const [getQty, setGetQty] = useState('1');
  const [startsOn, setStartsOn] = useState(todayISO());
  const [endsOn, setEndsOn] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');

  const f = fragrances.find((x) => x.id === fragranceId);
  const normal = f ? (f[size === 50 ? 'price_50' : 'price_100'] ?? DEFAULT_PRICES[size]) : null;
  const pct = Number(percent);
  const num = (v) => /^\d+$/.test(v) && Number(v) > 0;

  // Says what is missing, so a disabled Save never looks broken.
  const problem =
    !name.trim() ? 'Give the offer a name customers will recognise'
    : kind !== 'special_price' && !(pct > 0 && pct <= 100) ? 'Percent must be between 1 and 100'
    : kind === 'special_price' && !fragranceId ? 'Choose the fragrance'
    : kind === 'special_price' && !num(price) ? 'Enter the special price'
    : kind === 'special_price' && normal && Number(price) >= Number(normal) ? `Special price must be below the normal ₹${Number(normal).toLocaleString('en-IN')}`
    : kind === 'buy_x_get_y' && !(num(buyQty) && num(getQty)) ? 'Enter how many to buy and how many they get'
    : endsOn && endsOn < startsOn ? 'The end date is before the start date'
    : '';

  async function save() {
    if (problem) return;
    setBusy(true); setErr('');
    const { data: sess } = await supabase.auth.getSession();
    const row = {
      name: name.trim(), kind, starts_on: startsOn, ends_on: endsOn || null,
      created_by: sess?.session?.user?.id ?? null,
      ...(kind === 'bill_percent' && { percent: pct }),
      ...(kind === 'special_price' && { fragrance_id: fragranceId, size_ml: size, price: Number(price) }),
      ...(kind === 'buy_x_get_y' && {
        percent: pct, buy_qty: Number(buyQty), get_qty: Number(getQty), fragrance_id: fragranceId || null,
      }),
    };
    const { error } = await supabase.from('offers').insert(row);
    setBusy(false);
    if (error) { setErr(plainError(error)); return; }
    onSaved(row.name);
  }

  const preview = problem ? null : describeOffer(
    { kind, percent: pct, size_ml: size, price: Number(price), buy_qty: Number(buyQty), get_qty: Number(getQty) },
    f?.name,
  );

  return (
    <>
      <header className="flex items-center justify-between gap-3">
        <h1 className="text-[22px] font-semibold tracking-tight">New offer</h1>
        <button onClick={onCancel} className={`h-12 px-5 ${secondary}`}>Cancel</button>
      </header>

      <section>
        <p className={label}>Kind of offer</p>
        <div className="grid grid-cols-3 gap-2">
          {KINDS.map(([k, t]) => (
            <button key={k} onClick={() => setKind(k)} aria-pressed={kind === k}
              className={`min-h-12 px-2 py-2 text-[14px] leading-tight ${toggle(kind === k)}`}>
              {t}
            </button>
          ))}
        </div>
      </section>

      <Field label="Name">
        {(id) => (
          <input id={id} value={name} onChange={(e) => setName(e.target.value)}
            placeholder="e.g. Diwali 10%" className={input} />
        )}
      </Field>

      {kind === 'bill_percent' && (
        <Field label="Percent off every bottle" hint="Staff tap this offer on the bill to apply it.">
          {(id) => <Suffixed id={id} value={percent} onChange={setPercent} suffix="%" />}
        </Field>
      )}

      {kind === 'special_price' && (
        <>
          <Field label="Fragrance">
            {(id) => (
              <select id={id} value={fragranceId} onChange={(e) => setFragranceId(e.target.value)} className={input}>
                <option value="">Choose…</option>
                {fragrances.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
              </select>
            )}
          </Field>
          <section>
            <p className={label}>Size</p>
            <div className="flex gap-2">
              {SIZES.map((s) => (
                <button key={s} onClick={() => setSize(s)} aria-pressed={size === s}
                  className={`h-12 px-5 tabular-nums ${toggle(size === s)}`}>{s}ml</button>
              ))}
            </div>
          </section>
          <Field
            label="Special price"
            hint={normal ? `Normal price ₹${Number(normal).toLocaleString('en-IN')}. Applies on the bill automatically — no tap.` : 'Applies on the bill automatically — no tap.'}
          >
            {(id) => <Suffixed id={id} value={price} onChange={setPrice} prefix="₹" />}
          </Field>
        </>
      )}

      {kind === 'buy_x_get_y' && (
        <>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Customer buys">{(id) => <Suffixed id={id} value={buyQty} onChange={setBuyQty} suffix="bottles" />}</Field>
            <Field label="And gets">{(id) => <Suffixed id={id} value={getQty} onChange={setGetQty} suffix="more" />}</Field>
          </div>
          <section>
            <p className={label}>At</p>
            <div className="grid grid-cols-3 gap-2">
              {[['50', '50% off'], ['100', 'Free']].map(([v, t]) => (
                <button key={v} onClick={() => setPercent(v)} aria-pressed={percent === v}
                  className={`h-12 ${toggle(percent === v)}`}>{t}</button>
              ))}
              <Suffixed value={['50', '100'].includes(percent) ? '' : percent} onChange={setPercent} suffix="%" placeholder="Other" />
            </div>
          </section>
          <Field label="Which fragrances" hint="The cheapest bottles in each group are the discounted ones. Special-price bottles are left out.">
            {(id) => (
              <select id={id} value={fragranceId} onChange={(e) => setFragranceId(e.target.value)} className={input}>
                <option value="">Any fragrance</option>
                {fragrances.map((x) => <option key={x.id} value={x.id}>{x.name} only</option>)}
              </select>
            )}
          </Field>
        </>
      )}

      <div className="grid grid-cols-2 gap-3">
        <Field label="Starts">
          {(id) => <input id={id} type="date" value={startsOn} onChange={(e) => setStartsOn(e.target.value)} className={input} />}
        </Field>
        <Field label="Ends (optional)">
          {(id) => <input id={id} type="date" value={endsOn} min={startsOn} onChange={(e) => setEndsOn(e.target.value)} className={input} />}
        </Field>
      </div>

      {err && <p role="alert" className="rounded-lg border border-warn bg-warn/10 px-4 py-3 text-[14px] text-warn">{err}</p>}

      <div>
        <p className={`mb-2 text-[14px] ${problem ? 'font-medium text-text' : 'text-muted'}`}>
          {problem || `Customers get: ${preview}`}
        </p>
        <button onClick={save} disabled={busy || !!problem} className={`h-14 w-full ${primary}`}>
          {busy ? 'Saving…' : 'Save offer'}
        </button>
      </div>
    </>
  );
}

function Suffixed({ id, value, onChange, prefix, suffix, placeholder }) {
  return (
    <div className="flex h-12 items-center rounded-lg border border-line bg-surface transition-colors focus-within:border-accent-deep">
      {prefix && <span className="pl-4 text-[15px] text-muted">{prefix}</span>}
      <input
        id={id} type="tel" inputMode="numeric" value={value} placeholder={placeholder}
        aria-label={placeholder}
        onChange={(e) => onChange(e.target.value.replace(/\D/g, ''))}
        className={`min-w-0 flex-1 bg-transparent py-3 text-base tabular-nums outline-none ${prefix ? 'pl-1' : 'pl-4'} ${suffix ? 'pr-1' : 'pr-4'}`}
      />
      {suffix && <span className="pr-4 text-[15px] text-muted">{suffix}</span>}
    </div>
  );
}
