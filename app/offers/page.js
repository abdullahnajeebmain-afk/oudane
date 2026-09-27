// FILE: oudane/app/offers/page.js
//
// Offers the owner sets up: percent off the bill, a special price on one
// fragrance and size, or buy X get Y. The bill screen applies them; the pricing
// rules live in lib/offers.js.
//
// Owner-only writes, matching offers_write in migration 011. Staff can open the
// page and see what is running, so they can tell a customer.
//
// Offers are ended, never deleted once used: past sales point at them, and the
// Sales screen reports what each one gave away.
//
// Built from components/ui.js (direction A). A row opens the offer; ending,
// restarting and deleting live inside it, not repeated on every row.

'use client';

import { useEffect, useMemo, useState } from 'react';
import { supabase, DEFAULT_PRICES, SIZES } from '../../lib/supabase';
import { describeOffer, isRunning, todayISO } from '../../lib/offers';
import {
  Badge, Banner, Button, Choice, EmptyState, Field, List, ListRow, PageHeader,
  SectionHeader, Select, TextInput,
} from '../../components/ui';
import { IconPlus } from '../../components/icons';

const KINDS = [
  ['bill_percent', '% off the bill', 'Every bottle in the bill'],
  ['bill_amount', '₹ off the bill', 'A flat amount off the total'],
  ['special_price', 'Special price', 'One fragrance and size'],
  ['buy_x_get_y', 'Buy X get Y', 'Pairs bottles of the same size'],
];

const shortDate = (d) =>
  new Date(`${d}T12:00:00`).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' });
const addDays = (iso, n) => {
  const d = new Date(`${iso}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};

// How long an ended offer stays listed before it drops off on its own.
const ENDED_DAYS = 30;
// The day an ended offer ended: when it was ended early, else its end date.
const endedOn = (o) => (!o.active ? (o.ended_at || '').slice(0, 10) || o.ends_on : o.ends_on);

function plainError(e) {
  const msg = e?.message || '';
  if (/fetch|network/i.test(msg) || !navigator.onLine) return 'No internet connection — nothing was saved. Try again.';
  if (/row-level security|violates/i.test(msg)) return 'Only the owner can change offers.';
  return `Something went wrong (${msg || 'unknown error'}). Try again.`;
}

// Offers that compete for the same bill. Staff can apply one bill offer at a
// time, and a fragrance can carry one special price — two running together
// means somebody is guessing which applies.
function overlaps(running, nameOf) {
  const out = [];
  const bill = running.filter((o) => o.kind !== 'special_price');
  if (bill.length > 1) {
    out.push(`${bill.length} bill offers are running (${bill.map((o) => o.name).join(', ')}). Staff can apply only one to a bill.`);
  }
  const bySlot = {};
  running.filter((o) => o.kind === 'special_price').forEach((o) => {
    (bySlot[`${o.fragrance_id}|${o.size_ml}`] ||= []).push(o);
  });
  Object.values(bySlot).filter((l) => l.length > 1).forEach((l) => {
    out.push(`${nameOf(l[0].fragrance_id) || 'A fragrance'} ${l[0].size_ml}ml has ${l.length} special prices running. The lowest applies.`);
  });
  return out;
}

export default function OffersPage() {
  const [offers, setOffers] = useState([]);
  const [fragrances, setFragrances] = useState([]);
  const [isOwner, setIsOwner] = useState(false);
  const [status, setStatus] = useState('loading');
  // null = the list; otherwise { offer, mode: 'new' | 'edit' | 'restart' }.
  const [editing, setEditing] = useState(null);
  const [notice, setNotice] = useState('');
  // Offers a sale already points at: these can be removed from the list, never deleted.
  const [usedIds, setUsedIds] = useState(new Set());

  async function load() {
    const [{ data: offs, error }, { data: frs }, { data: used }] = await Promise.all([
      supabase.from('offers').select('*').order('starts_on', { ascending: false }),
      supabase.from('fragrances').select('id,name,price_50,price_100').eq('active', true).order('name'),
      supabase.from('sales').select('offer_id').not('offer_id', 'is', null),
    ]);
    if (error) { setStatus('failed'); return; }
    setOffers(offs || []);
    setFragrances(frs || []);
    setUsedIds(new Set((used || []).map((r) => r.offer_id)));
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
  const nameOf = (id) => fragrances.find((f) => f.id === id)?.name;
  const groups = useMemo(() => ({
    running: offers.filter((o) => isRunning(o, today)),
    upcoming: offers.filter((o) => o.active && o.starts_on > today),
    // An ended offer stays listed for 30 days after it ended, then drops off
    // on its own. Removed ones (hidden) never show.
    ended: offers
      .filter((o) => !o.hidden && (!o.active || (o.ends_on && o.ends_on < today)))
      .filter((o) => { const d = endedOn(o); return !d || d >= addDays(today, -ENDED_DAYS); })
      .sort((a, b) => (endedOn(b) || '').localeCompare(endedOn(a) || '')),
  }), [offers, today]);
  const conflicts = useMemo(() => overlaps(groups.running, nameOf), [groups.running, fragrances]);

  const open = (offer, mode) => { setNotice(''); setEditing({ offer, mode }); };

  if (editing) {
    const { offer, mode } = editing;
    return (
      <Shell>
        <OfferForm
          key={`${mode}-${offer?.id || 'new'}`}
          initial={offer} mode={mode} fragrances={fragrances}
          canManage={isOwner} used={offer ? usedIds.has(offer.id) : false}
          onCancel={() => setEditing(null)}
          onDone={(message) => { setEditing(null); setNotice(message); load(); }}
        />
      </Shell>
    );
  }

  const row = (o, state) => {
    const describe = describeOffer(o, o.fragrance_id ? nameOf(o.fragrance_id) : null);
    const when = state === 'ended'
      ? `Ended ${endedOn(o) ? shortDate(endedOn(o)) : ''}`
      : state === 'upcoming'
        ? `Starts ${shortDate(o.starts_on)}${o.ends_on ? ` · until ${shortDate(o.ends_on)}` : ''}`
        : o.ends_on ? `Until ${shortDate(o.ends_on)}` : 'No end date';
    return (
      <ListRow
        key={o.id}
        title={o.name}
        // Two lines: what the offer is, then when. One line cut off the end date.
        subtitle={<>{describe}<br />{when}</>}
        trailing={
          state === 'running' ? <Badge tone="success">Running</Badge>
            : state === 'upcoming' ? <Badge tone="info">Scheduled</Badge>
            : <Badge>Ended</Badge>
        }
        onClick={isOwner ? () => open(o, state === 'ended' ? 'restart' : 'edit') : undefined}
      />
    );
  };

  return (
    <Shell>
      <PageHeader
        title="Offers"
        back={isOwner ? '/more' : undefined} backLabel="Back to More" backPhoneOnly
        actions={isOwner && <Button tone="primary" icon={IconPlus} onClick={() => open(null, 'new')}>New offer</Button>}
      />

      {notice && <Banner tone="success" title={notice} />}

      {status === 'loading' && <p role="status" className="py-8 text-center text-body-sm text-fg-muted">Loading offers…</p>}
      {status === 'failed' && (
        <Banner tone="critical" title="Couldn’t load offers"
          action={<Button size="sm" onClick={() => { setStatus('loading'); load(); }}>Retry</Button>}>
          Check the connection and try again.
        </Banner>
      )}

      {status === 'ready' && (
        <>
          {isOwner && conflicts.length > 0 && (
            <Banner tone="warning" title="Offers overlap">
              <ul className="space-y-0.5">{conflicts.map((c) => <li key={c}>{c}</li>)}</ul>
            </Banner>
          )}

          <section>
            <SectionHeader title="Running" count={groups.running.length || null} />
            {groups.running.length === 0 ? (
              <div className="rounded-card border border-border bg-card">
                <EmptyState
                  title="No offer is running"
                  action={isOwner && <Button tone="secondary" icon={IconPlus} onClick={() => open(null, 'new')}>New offer</Button>}
                >
                  Bills are at normal prices.
                </EmptyState>
              </div>
            ) : (
              <List>{groups.running.map((o) => row(o, 'running'))}</List>
            )}
          </section>

          {groups.upcoming.length > 0 && (
            <section>
              <SectionHeader title="Scheduled" count={groups.upcoming.length} />
              <List>{groups.upcoming.map((o) => row(o, 'upcoming'))}</List>
            </section>
          )}

          {groups.ended.length > 0 && (
            <section>
              <SectionHeader title="Ended" count={groups.ended.length} />
              <List>{groups.ended.map((o) => row(o, 'ended'))}</List>
              <p className="mt-2 text-small text-fg-muted">Ended offers are listed for {ENDED_DAYS} days.</p>
            </section>
          )}

          {!isOwner && <p className="text-small text-fg-muted">Offers are set by the owner.</p>}
        </>
      )}
    </Shell>
  );
}

function Shell({ children }) {
  return (
    <div className="desk:h-screen desk:overflow-y-auto desk:p-6">
      <div className="space-y-5 desk:mx-auto desk:max-w-5xl desk:*:max-w-3xl">{children}</div>
    </div>
  );
}

// New offer when `initial` is null, otherwise edits that offer. Everything can
// change: sales already billed stored the price they were charged, so only
// future bills use the new terms. mode 'restart' is an edit of an ended offer
// that starts today with no end date (both changeable) and runs again on save.
// Ending, deleting and removing sit at the foot of this form, not on list rows.
function OfferForm({ initial, mode = initial ? 'edit' : 'new', fragrances, canManage, used, onCancel, onDone }) {
  const restart = mode === 'restart';
  const str = (v, fallback) => (v === null || v === undefined ? fallback : String(Number(v)));
  const [kind, setKind] = useState(initial?.kind || 'bill_percent');
  const [name, setName] = useState(initial?.name || '');
  const [percent, setPercent] = useState(str(initial?.percent, '10'));
  const [amount, setAmount] = useState(str(initial?.amount, ''));
  const [fragranceId, setFragranceId] = useState(initial?.fragrance_id || '');
  const [size, setSize] = useState(Number(initial?.size_ml) || 50);
  const [price, setPrice] = useState(str(initial?.price, ''));
  const [buyQty, setBuyQty] = useState(str(initial?.buy_qty, '2'));
  const [getQty, setGetQty] = useState(str(initial?.get_qty, '1'));
  const [minSpend, setMinSpend] = useState(str(initial?.min_spend, ''));
  const [startsOn, setStartsOn] = useState((!restart && initial?.starts_on) || todayISO());
  const [endsOn, setEndsOn] = useState((!restart && initial?.ends_on) || '');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [tried, setTried] = useState(false);          // show problems only after a save attempt
  const [confirming, setConfirming] = useState(null); // null | 'end' | 'remove'

  // The form opens at the top, whatever the list was scrolled to.
  useEffect(() => { window.scrollTo(0, 0); document.querySelector('.desk\\:overflow-y-auto')?.scrollTo(0, 0); }, []);

  const f = fragrances.find((x) => x.id === fragranceId);
  const normal = f ? (f[size === 50 ? 'price_50' : 'price_100'] ?? DEFAULT_PRICES[size]) : null;
  const pct = Number(percent);
  const num = (v) => /^\d+$/.test(v) && Number(v) > 0;

  const errors = {
    name: !name.trim() ? 'Enter a name customers will recognise.' : '',
    percent: kind !== 'special_price' && kind !== 'bill_amount' && !(pct > 0 && pct <= 100) ? 'Enter a percent between 1 and 100.' : '',
    amount: kind === 'bill_amount' && !num(amount) ? 'Enter the amount to take off.'
      : kind === 'bill_amount' && minSpend.trim() && Number(amount) >= Number(minSpend)
        ? 'The discount must be less than the minimum bill.' : '',
    fragrance: kind === 'special_price' && !fragranceId ? 'Choose the fragrance.' : '',
    price: kind === 'special_price' && !num(price) ? 'Enter the special price.'
      : kind === 'special_price' && normal && Number(price) >= Number(normal)
        ? `Must be below the normal ₹${Number(normal).toLocaleString('en-IN')}.` : '',
    qty: kind === 'buy_x_get_y' && !(num(buyQty) && num(getQty)) ? 'Enter both quantities.' : '',
    dates: endsOn && endsOn < startsOn ? 'The end date is before the start date.' : '',
    minSpend: minSpend.trim() && !num(minSpend) ? 'Enter a whole rupee amount, or leave it empty.' : '',
  };
  const hasErrors = Object.values(errors).some(Boolean);
  const show = (key) => (tried ? errors[key] : '');

  async function save() {
    setTried(true);
    if (hasErrors) return;
    setBusy(true); setErr('');
    // Every term column is written, null where the kind doesn't use it, so an
    // edit that changes the kind can't leave the old kind's values behind.
    const row = {
      name: name.trim(), kind, starts_on: startsOn, ends_on: endsOn || null,
      percent: kind === 'special_price' || kind === 'bill_amount' ? null : pct,
      amount: kind === 'bill_amount' ? Number(amount) : null,
      fragrance_id: kind === 'bill_percent' || kind === 'bill_amount' ? null : (fragranceId || null),
      size_ml: kind === 'special_price' ? size : null,
      price: kind === 'special_price' ? Number(price) : null,
      buy_qty: kind === 'buy_x_get_y' ? Number(buyQty) : null,
      get_qty: kind === 'buy_x_get_y' ? Number(getQty) : null,
      // A special price is the price of that bottle, so a bill threshold
      // would make the shelf price depend on the rest of the basket.
      min_spend: kind === 'special_price' || !minSpend.trim() ? null : Number(minSpend),
      ...(restart && { active: true, hidden: false, ended_at: null }),
    };
    let error;
    if (initial) {
      // .select() so a policy that matches no rows reads as a failure.
      const res = await supabase.from('offers').update(row).eq('id', initial.id).select('id');
      error = res.error || (!res.data?.length && { message: 'violates row-level security' });
    } else {
      const { data: sess } = await supabase.auth.getSession();
      ({ error } = await supabase.from('offers').insert({ ...row, created_by: sess?.session?.user?.id ?? null }));
    }
    setBusy(false);
    if (error) { setErr(plainError(error)); return; }
    onDone(`${row.name} ${restart ? 'restarted' : initial ? 'updated' : 'saved'}.`);
  }

  async function end() {
    setBusy(true); setErr('');
    const { data, error } = await supabase.from('offers')
      .update({ active: false, ended_at: new Date().toISOString() }).eq('id', initial.id).select('id');
    setBusy(false);
    if (error || !data?.length) { setErr(plainError(error || { message: 'violates' })); return; }
    onDone(`${initial.name} ended.`);
  }

  // A sale that used this offer must keep pointing at it, so a used offer is
  // only hidden. If a sale used it since the list loaded, the delete is refused
  // by the foreign key and it is hidden instead.
  async function remove() {
    setBusy(true); setErr('');
    if (!used) {
      const { data, error } = await supabase.from('offers').delete().eq('id', initial.id).select('id');
      if (!error && data?.length) { setBusy(false); onDone(`${initial.name} deleted.`); return; }
      if (error && !/foreign key|violates/i.test(error.message)) { setBusy(false); setErr(plainError(error)); return; }
    }
    const { data, error } = await supabase.from('offers').update({ hidden: true }).eq('id', initial.id).select('id');
    setBusy(false);
    if (error || !data?.length) { setErr(plainError(error || { message: 'violates' })); return; }
    onDone(`${initial.name} removed from the list.`);
  }

  const preview = describeOffer(
    {
      kind, percent: pct, size_ml: size, price: Number(price),
      buy_qty: Number(buyQty), get_qty: Number(getQty), amount: Number(amount),
      min_spend: kind === 'special_price' || !minSpend.trim() ? null : Number(minSpend),
    },
    f?.name,
  );
  const title = restart ? 'Restart offer' : initial ? 'Edit offer' : 'New offer';
  const numeric = (setter) => (e) => setter(e.target.value.replace(/\D/g, ''));

  return (
    <>
      <PageHeader title={title} back={onCancel} backLabel="Back to offers"
        subtitle={initial ? 'Changes apply to new bills. Past bills keep their prices.' : undefined} />

      {err && <Banner tone="critical" title="Not saved">{err}</Banner>}

      <div className="space-y-5 rounded-card border border-border bg-card p-4 desk:p-5">
        <Field label="Kind of offer">
          {() => (
            <div className="grid grid-cols-1 gap-2 desk:grid-cols-3">
              {KINDS.map(([k, t, d]) => (
                <Choice key={k} selected={kind === k} onClick={() => setKind(k)} description={d}>{t}</Choice>
              ))}
            </div>
          )}
        </Field>

        <Field label="Name" error={show('name')}>
          {(p) => <TextInput {...p} value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Diwali 10%" />}
        </Field>

        {kind === 'bill_percent' && (
          <Field label="Percent off every bottle" error={show('percent')} help="Staff choose this offer on the bill.">
            {(p) => <TextInput {...p} inputMode="numeric" value={percent} onChange={numeric(setPercent)} suffix="%" className="desk:max-w-48" />}
          </Field>
        )}

        {kind === 'bill_amount' && (
          <Field label="Amount off the bill" error={show('amount')} help="Split across the bottles in proportion to their price.">
            {(p) => <TextInput {...p} inputMode="numeric" prefix="₹" value={amount} onChange={numeric(setAmount)} placeholder="200" className="desk:max-w-48" />}
          </Field>
        )}

        {kind === 'special_price' && (
          <>
            <Field label="Fragrance" error={show('fragrance')}>
              {(p) => (
                <Select {...p} value={fragranceId} onChange={(e) => setFragranceId(e.target.value)}>
                  <option value="">Choose a fragrance</option>
                  {fragrances.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
                </Select>
              )}
            </Field>
            <Field label="Size">
              {() => (
                <div className="grid grid-cols-2 gap-2 desk:max-w-sm">
                  {SIZES.map((s) => <Choice key={s} selected={size === s} onClick={() => setSize(s)}>{s} ml</Choice>)}
                </div>
              )}
            </Field>
            <Field label="Special price" error={show('price')}
              help={normal ? `Normal price ₹${Number(normal).toLocaleString('en-IN')}. Applied automatically.` : 'Applied automatically.'}>
              {(p) => <TextInput {...p} inputMode="numeric" value={price} onChange={numeric(setPrice)} prefix="₹" className="desk:max-w-48" />}
            </Field>
          </>
        )}

        {kind === 'buy_x_get_y' && (
          <>
            <div className="grid grid-cols-2 gap-3 desk:max-w-md">
              <Field label="Customer buys" error={show('qty')}>
                {(p) => <TextInput {...p} inputMode="numeric" value={buyQty} onChange={numeric(setBuyQty)} suffix="bottles" />}
              </Field>
              <Field label="And gets">
                {(p) => <TextInput {...p} inputMode="numeric" value={getQty} onChange={numeric(setGetQty)} suffix="more" />}
              </Field>
            </div>
            <Field label="Discount on those bottles" error={show('percent')}>
              {() => (
                <div className="grid grid-cols-3 gap-2 desk:max-w-md">
                  <Choice selected={percent === '100'} onClick={() => setPercent('100')}>Free</Choice>
                  <Choice selected={percent === '50'} onClick={() => setPercent('50')}>50% off</Choice>
                  <TextInput aria-label="Other percent" inputMode="numeric" placeholder="Other"
                    value={['50', '100'].includes(percent) ? '' : percent} onChange={numeric(setPercent)} suffix="%" />
                </div>
              )}
            </Field>
            <Field label="Fragrances" help="Bottles pair only with the same size. The cheapest in each pair is discounted.">
              {(p) => (
                <Select {...p} value={fragranceId} onChange={(e) => setFragranceId(e.target.value)}>
                  <option value="">Any fragrance</option>
                  {fragrances.map((x) => <option key={x.id} value={x.id}>{x.name} only</option>)}
                </Select>
              )}
            </Field>
          </>
        )}

        {kind !== 'special_price' && (
          <Field
            label="Minimum bill" optional error={show('minSpend')}
            help="Leave empty to apply to any bill. Checked before the discount, on normal prices."
          >
            {(p) => (
              <TextInput
                {...p} inputMode="numeric" prefix="₹" value={minSpend} onChange={numeric(setMinSpend)}
                placeholder="2000" className="desk:max-w-48"
              />
            )}
          </Field>
        )}

        <div className="grid grid-cols-2 gap-3 desk:max-w-md">
          <Field label="Starts">
            {(p) => <TextInput {...p} type="date" lang="en-IN" value={startsOn} onChange={(e) => setStartsOn(e.target.value)} />}
          </Field>
          <Field label="Ends" optional error={show('dates')}>
            {(p) => <TextInput {...p} type="date" lang="en-IN" value={endsOn} min={startsOn} onChange={(e) => setEndsOn(e.target.value)} />}
          </Field>
        </div>
      </div>

      {/* Ending and deleting belong to one offer, so they live here — once. */}
      {canManage && initial && (
        <section className="rounded-card border border-border bg-card p-4">
          {!confirming ? (
            <div className="flex flex-wrap items-center justify-between gap-3">
              <p className="text-body-sm text-fg-secondary">
                {restart
                  ? used ? 'Used on past bills, so it can only be removed from the list.' : 'Never used on a bill.'
                  : 'Stop this offer applying to new bills.'}
              </p>
              <Button tone="destructive-soft" onClick={() => setConfirming(restart ? 'remove' : 'end')}>
                {restart ? (used ? 'Remove from list' : 'Delete offer') : 'End offer'}
              </Button>
            </div>
          ) : (
            <div className="space-y-3">
              <p className="text-body-sm text-fg">
                {confirming === 'end'
                  ? `End ${initial.name} now? It stops applying to new bills straight away.`
                  : used
                    ? `Remove ${initial.name} from the list? Past bills keep showing its name.`
                    : `Delete ${initial.name}? This can’t be undone.`}
              </p>
              <div className="flex justify-end gap-2">
                <Button tone="secondary" onClick={() => setConfirming(null)}>Keep it</Button>
                <Button tone="destructive" disabled={busy} onClick={confirming === 'end' ? end : remove}>
                  {busy ? 'Saving…' : confirming === 'end' ? 'End now' : used ? 'Remove' : 'Delete'}
                </Button>
              </div>
            </div>
          )}
        </section>
      )}

      {/* Sticky on the phone so Save is never under the tab bar; inline on desktop. */}
      <div className="sticky bottom-[calc(var(--tabbar-h)+env(safe-area-inset-bottom))] z-10 -mx-4 border-t border-border bg-card px-4 py-3 desk:static desk:mx-0 desk:rounded-card desk:border desk:p-4">
        <div className="flex flex-col gap-2 desk:flex-row desk:items-center desk:gap-3">
          <p className="min-w-0 flex-1 truncate text-body-sm text-fg-secondary">
            {hasErrors && tried ? <span className="text-critical-fg">Fix the highlighted fields</span> : <>Customers get: <span className="font-medium text-fg">{preview}</span></>}
          </p>
          <span className="hidden desk:block"><Button tone="secondary" onClick={onCancel}>Cancel</Button></span>
          <Button tone="primary" block className="desk:w-auto" disabled={busy} onClick={save}>
            {busy ? 'Saving…' : restart ? 'Restart offer' : initial ? 'Save changes' : 'Save offer'}
          </Button>
        </div>
      </div>
    </>
  );
}
