// FILE: oudane/lib/offers.js
//
// Turns a cart into priced bottles. Pure: no Supabase, no React, so the rules
// that decide what a customer pays can be checked on their own
// (`node lib/offers.check.mjs`).
//
// Every bottle comes out with three things the sales row stores:
//   list_price  the normal price for that fragrance and size
//   price       what is charged
//   offer_id    the offer that lowered it, if any
// plus needsApproval when a hand-typed price goes below what the offer (or the
// normal price) would have charged. The database refuses a price below
// list_price that carries neither an offer nor the owner's approval.
//
// Rules, in order, per bottle:
//   1. A running special_price offer for that fragrance and size replaces the
//      normal price. It is automatic: it is the price this week.
//   2. The bill offer staff tapped (bill_percent or buy_x_get_y) applies to the
//      bottles rule 1 did not touch. Offers never stack.
//   3. A price typed by hand wins over both.

import { todayISO } from './shopTime.js';

export { todayISO };

export const isRunning = (o, today = todayISO()) =>
  o.active && o.starts_on <= today && (!o.ends_on || o.ends_on >= today);

const round = (n) => Math.round(n);

const rupeeText = (n) => `₹${Number(n).toLocaleString('en-IN')}`;

// The threshold reads as a condition on the end of the sentence, the way staff
// would say it: "10% off the bill, on bills of ₹2,000 or more".
const withMin = (text, o) =>
  (o.min_spend ? `${text}, on bills of ${rupeeText(o.min_spend)} or more` : text);

export function describeOffer(o, fragranceName) {
  if (o.kind === 'bill_percent') return withMin(`${Number(o.percent)}% off the bill`, o);
  if (o.kind === 'bill_amount') return withMin(`${rupeeText(o.amount)} off the bill`, o);
  if (o.kind === 'special_price') return `${fragranceName || 'Fragrance'} ${o.size_ml}ml at ${rupeeText(o.price)}`;
  const off = Number(o.percent) === 100 ? 'free' : `${Number(o.percent)}% off`;
  return withMin(`Buy ${o.buy_qty}, get ${o.get_qty} ${off}${fragranceName ? ` · ${fragranceName}` : ''}`, o);
}

// What the bill comes to before any bill offer — special prices included, since
// those are simply the price this week. This is what a minimum spend is judged
// against: measuring after the discount would let an offer pull the bill under
// its own threshold and switch itself off.
export function billSubtotal(lines, offers) {
  return lines.reduce((sum, l) => {
    const sp = offers.find((o) =>
      o.kind === 'special_price' && o.fragrance_id === l.fragranceId && Number(o.size_ml) === Number(l.size)
      && Number(o.price) < Number(l.listPrice));
    return sum + (sp ? Number(sp.price) : Number(l.listPrice)) * Number(l.qty);
  }, 0);
}

// Whether a bill offer's own condition is met. Staff see the reason when not.
export function offerBlocked(offer, lines, offers) {
  if (!offer) return null;
  const subtotal = billSubtotal(lines, offers);
  if (offer.min_spend && subtotal < Number(offer.min_spend)) {
    return `Needs ${rupeeText(offer.min_spend)} — bill is ${rupeeText(subtotal)}`;
  }
  // ₹200 off a ₹150 bill would be a bottle given away with no record of why.
  // The only ₹0 bottle in this shop is the Y in buy X get Y.
  if (offer.kind === 'bill_amount' && subtotal <= Number(offer.amount)) {
    return `Bill must be over ${rupeeText(offer.amount)} — it is ${rupeeText(subtotal)}`;
  }
  return null;
}

// lines: [{ key, fragranceId, size, qty, listPrice, manual }]
//   manual is null when untouched, otherwise the typed string ('' = blank).
// offers: running offers only. billOfferId: the tapped bill offer, or null.
export function priceBill(lines, offers, billOfferId) {
  const special = (l) => offers.find((o) =>
    o.kind === 'special_price' && o.fragrance_id === l.fragranceId && Number(o.size_ml) === Number(l.size)
    && Number(o.price) < Number(l.listPrice));
  const tapped = offers.find((o) => o.id === billOfferId && o.kind !== 'special_price') || null;
  // A bill under the offer's minimum prices as if no offer were chosen, so
  // removing a bottle can never leave a discount standing that no longer
  // qualifies. The bill screen greys the offer out for the same reason.
  const billOffer = tapped && !offerBlocked(tapped, lines, offers) ? tapped : null;

  // Expand to bottles with their rule-1/rule-2 base price.
  const bottles = [];
  lines.forEach((l) => {
    const sp = special(l);
    for (let i = 0; i < l.qty; i++) {
      bottles.push({
        key: l.key, size: Number(l.size), listPrice: Number(l.listPrice),
        base: sp ? Number(sp.price) : Number(l.listPrice),
        offerId: sp ? sp.id : null,
        eligible: !sp && (!billOffer?.fragrance_id || billOffer.fragrance_id === l.fragranceId)
          && (!billOffer?.size_ml || Number(billOffer.size_ml) === Number(l.size)),
      });
    }
  });

  if (billOffer?.kind === 'bill_percent') {
    bottles.forEach((b) => {
      if (!b.eligible) return;
      b.base = round(b.listPrice * (1 - Number(billOffer.percent) / 100));
      b.offerId = billOffer.id;
    });
  }

  if (billOffer?.kind === 'bill_amount') {
    // Spread across the eligible bottles in proportion to what they cost, so a
    // ₹200 discount takes more off a ₹950 bottle than a ₹650 one. The last
    // bottle absorbs the rounding, so the bottles always add up to exactly the
    // discount — otherwise the bill total and the sale rows disagree by a rupee.
    const eligible = bottles.filter((b) => b.eligible);
    const base = eligible.reduce((sum, b) => sum + b.base, 0);
    if (base > 0) {
      const off = Math.min(Number(billOffer.amount), base);
      let taken = 0;
      eligible.forEach((b, i) => {
        const share = i === eligible.length - 1 ? off - taken : round(off * (b.base / base));
        taken += share;
        b.base -= share;
        b.offerId = billOffer.id;
      });
    }
  }

  if (billOffer?.kind === 'buy_x_get_y') {
    // Bottles only group with bottles of the same size — a 50ml never makes a
    // 100ml free — but any fragrances mix within a size. Each size is grouped
    // on its own, so 2 × 50ml and 2 × 100ml on Buy 1 Get 1 give one free of
    // each. Within a group the cheapest Y bottles are the discounted ones:
    // priciest first, so they pay full.
    const group = Number(billOffer.buy_qty) + Number(billOffer.get_qty);
    const bySize = {};
    bottles.filter((b) => b.eligible).forEach((b) => { (bySize[b.size] ||= []).push(b); });
    Object.values(bySize).forEach((sameSize) => {
      sameSize.sort((a, b) => b.listPrice - a.listPrice);
      const fullGroups = Math.floor(sameSize.length / group) * group;
      sameSize.forEach((b, i) => {
        if (i >= fullGroups || i % group < Number(billOffer.buy_qty)) return;
        b.base = round(b.listPrice * (1 - Number(billOffer.percent) / 100));
        b.offerId = billOffer.id;
        // The only way a bottle may be ₹0: it is the free one in a buy X get Y.
        b.free = Number(billOffer.percent) === 100;
      });
    });
  }

  // Rule 3, and the approval flag.
  return bottles.map((b) => {
    const line = lines.find((l) => l.key === b.key);
    const typed = line.manual !== null && line.manual !== undefined;
    const price = typed ? Number(line.manual) : b.base;
    return {
      key: b.key,
      list_price: b.listPrice,
      price,
      offer_id: b.offerId,
      blank: typed && line.manual === '',
      needsApproval: typed && line.manual !== '' && price < b.base,
      // ₹0 is a valid price only for a free bottle; anywhere else it is a
      // bottle given away with no record of why, and the bill must refuse it.
      zeroNotAllowed: !(typed && line.manual === '') && price <= 0 && !b.free,
    };
  });
}
