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

export const todayISO = () => new Date().toISOString().slice(0, 10);

export const isRunning = (o, today = todayISO()) =>
  o.active && o.starts_on <= today && (!o.ends_on || o.ends_on >= today);

const round = (n) => Math.round(n);

export function describeOffer(o, fragranceName) {
  if (o.kind === 'bill_percent') return `${Number(o.percent)}% off the bill`;
  if (o.kind === 'special_price') return `${fragranceName || 'Fragrance'} ${o.size_ml}ml at ₹${Number(o.price).toLocaleString('en-IN')}`;
  const off = Number(o.percent) === 100 ? 'free' : `${Number(o.percent)}% off`;
  return `Buy ${o.buy_qty}, get ${o.get_qty} ${off}${fragranceName ? ` · ${fragranceName}` : ''}`;
}

// lines: [{ key, fragranceId, size, qty, listPrice, manual }]
//   manual is null when untouched, otherwise the typed string ('' = blank).
// offers: running offers only. billOfferId: the tapped bill offer, or null.
export function priceBill(lines, offers, billOfferId) {
  const special = (l) => offers.find((o) =>
    o.kind === 'special_price' && o.fragrance_id === l.fragranceId && Number(o.size_ml) === Number(l.size)
    && Number(o.price) < Number(l.listPrice));
  const billOffer = offers.find((o) => o.id === billOfferId && o.kind !== 'special_price') || null;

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
