// Run: node lib/offers.check.mjs — fails loudly if a pricing rule breaks.
import assert from 'node:assert/strict';
import { priceBill, isRunning, offerBlocked, describeOffer } from './offers.js';
import { shopDate, shopDayStart } from './shopTime.js';

const line = (key, fragranceId, qty, listPrice, manual = null, size = 50) =>
  ({ key, fragranceId, size, qty, listPrice, manual });
const total = (rows) => rows.reduce((s, r) => s + r.price, 0);

const pct10 = { id: 'p10', kind: 'bill_percent', percent: 10, active: true, starts_on: '2026-01-01' };
const oudSpecial = { id: 'sp', kind: 'special_price', fragrance_id: 'oud', size_ml: 50, price: 500, active: true, starts_on: '2026-01-01' };
const b2g1half = { id: 'bx', kind: 'buy_x_get_y', buy_qty: 2, get_qty: 1, percent: 50, active: true, starts_on: '2026-01-01' };

// No offers: normal price, nothing to approve.
let r = priceBill([line('a', 'rose', 2, 650)], [], null);
assert.equal(total(r), 1300);
assert.ok(r.every((x) => x.offer_id === null && !x.needsApproval));

// Bill 10%: every bottle discounted and tagged.
r = priceBill([line('a', 'rose', 2, 650)], [pct10], 'p10');
assert.equal(total(r), 1170);
assert.ok(r.every((x) => x.offer_id === 'p10' && x.list_price === 650));

// Special price is automatic, and a bill offer does not stack on it.
r = priceBill([line('a', 'oud', 1, 650), line('b', 'rose', 1, 650)], [oudSpecial, pct10], 'p10');
assert.deepEqual(r.map((x) => [x.price, x.offer_id]), [[500, 'sp'], [585, 'p10']]);

// Buy 2 get 1 at 50%: the cheapest of the three is the discounted one.
r = priceBill([line('a', 'rose', 2, 950), line('b', 'musk', 1, 650)], [b2g1half], 'bx');
assert.equal(total(r), 950 + 950 + 325);
assert.equal(r.filter((x) => x.offer_id === 'bx').length, 1);

// Buy 2 get 1 with only two bottles: nothing discounted.
r = priceBill([line('a', 'rose', 2, 950)], [b2g1half], 'bx');
assert.equal(total(r), 1900);

// Hand-typed price below normal needs approval; above normal does not.
r = priceBill([line('a', 'rose', 1, 650, '600')], [], null);
assert.ok(r[0].needsApproval && r[0].price === 600);
r = priceBill([line('a', 'rose', 1, 650, '700')], [], null);
assert.ok(!r[0].needsApproval);

// Typed below the offer price needs approval too, and keeps the offer tag.
r = priceBill([line('a', 'rose', 1, 650, '550')], [pct10], 'p10');
assert.ok(r[0].needsApproval && r[0].offer_id === 'p10');

// Blank price is flagged, not charged as free silently.
r = priceBill([line('a', 'rose', 1, 650, '')], [], null);
assert.ok(r[0].blank);

// Buy 1 get 1 free: the second bottle is ₹0 and that is allowed.
const b1g1free = { id: 'bf', kind: 'buy_x_get_y', buy_qty: 1, get_qty: 1, percent: 100, active: true, starts_on: '2026-01-01' };
r = priceBill([line('a', 'rose', 2, 850)], [b1g1free], 'bf');
assert.deepEqual(r.map((x) => [x.price, x.zeroNotAllowed]), [[850, false], [0, false]]);

// Same, with the free bottle as its own line and 0 typed into it: still allowed, no approval.
r = priceBill([line('a', 'rose', 1, 850), line('b', 'rose', 1, 850, '0')], [b1g1free], 'bf');
assert.deepEqual(r.map((x) => [x.price, x.zeroNotAllowed, x.needsApproval]), [[850, false, false], [0, false, false]]);

// 0 typed on a bottle that is not the free one is refused.
r = priceBill([line('a', 'rose', 1, 850, '0'), line('b', 'rose', 1, 850)], [b1g1free], 'bf');
assert.ok(r[0].zeroNotAllowed);

// A half-price buy X get Y never makes a ₹0 bottle acceptable.
r = priceBill([line('a', 'rose', 1, 650, '0')], [], null);
assert.ok(r[0].zeroNotAllowed);

// Buy 1 get 1 pairs within a size only; any fragrances mix within a size.
r = priceBill([
  line('rose50', 'rose', 1, 650, null, 50), line('oud50', 'oud', 1, 850, null, 50),
  line('musk100', 'musk', 1, 950, null, 100), line('amber100', 'amber', 1, 1100, null, 100),
], [b1g1free], 'bf');
assert.equal(total(r), 850 + 1100);
assert.deepEqual(r.filter((x) => x.price === 0).map((x) => x.key).sort(), ['musk100', 'rose50']);

// One 50ml and one 100ml: no pair, nothing free.
r = priceBill([line('a', 'rose', 1, 650, null, 50), line('b', 'oud', 1, 950, null, 100)], [b1g1free], 'bf');
assert.equal(total(r), 1600);

// Three 50ml and one 100ml: one free 50ml, the odd 50ml and the lone 100ml pay.
r = priceBill([line('a', 'rose', 3, 650, null, 50), line('b', 'oud', 1, 950, null, 100)], [b1g1free], 'bf');
assert.equal(total(r), 650 * 2 + 950);

// Shop time: 12:28 am in Kalaburagi on 14 Sept is 13 Sept in UTC, but today in the shop.
assert.equal(shopDate(new Date('2026-09-13T18:58:00Z')), '2026-09-14');
assert.equal(shopDayStart('2026-09-14'), '2026-09-13T18:30:00.000Z');

// Running window.
assert.ok(isRunning({ active: true, starts_on: '2026-09-01', ends_on: '2026-09-30' }, '2026-09-14'));
assert.ok(!isRunning({ active: true, starts_on: '2026-09-15' }, '2026-09-14'));
assert.ok(!isRunning({ active: false, starts_on: '2026-09-01' }, '2026-09-14'));


// ---- minimum spend ---------------------------------------------------------
// The threshold is judged on normal prices, before the offer, so a discount can
// never pull the bill under its own minimum and switch itself off.
{
  const tenOff = { id: 'o1', kind: 'bill_percent', percent: 10, min_spend: 2000, active: true, starts_on: '2026-01-01' };
  const line = (key, listPrice, qty) => ({ key, fragranceId: 'f1', size: 50, qty, listPrice, manual: null });

  const under = [line('a', 950, 1)];
  assert.match(offerBlocked(tenOff, under, [tenOff]), /Needs ₹2,000/);
  assert.equal(priceBill(under, [tenOff], 'o1')[0].price, 950, 'under the minimum pays full price');

  const over = [line('a', 950, 3)];               // ₹2,850
  assert.equal(offerBlocked(tenOff, over, [tenOff]), null);
  assert.equal(priceBill(over, [tenOff], 'o1')[0].price, 855, '10% off once the bill qualifies');

  // ₹2,100 of normal price discounted to ₹1,890 stays discounted.
  const edge = [line('a', 700, 3)];
  assert.equal(offerBlocked(tenOff, edge, [tenOff]), null);
  assert.equal(priceBill(edge, [tenOff], 'o1')[0].price, 630);

  // No minimum behaves exactly as before.
  const always = { ...tenOff, min_spend: null };
  assert.equal(offerBlocked(always, under, [always]), null);
  assert.equal(priceBill(under, [always], 'o1')[0].price, 855);

  assert.match(describeOffer(tenOff), /on bills of ₹2,000 or more/);
}

// ---- a flat rupee discount -------------------------------------------------
// Split in proportion to price, and the split must add up to the discount
// exactly — the bill total and the sale rows come from the same numbers.
{
  const flat = { id: 'f', kind: 'bill_amount', amount: 200, active: true, starts_on: '2026-01-01' };
  const line = (key, listPrice, qty, fragranceId = 'f1') => ({ key, fragranceId, size: 50, qty, listPrice, manual: null });

  const mixed = [line('a', 950, 1), line('b', 650, 1)];      // ₹1,600
  const priced = priceBill(mixed, [flat], 'f');
  const total = priced.reduce((s, b) => s + b.price, 0);
  assert.equal(total, 1400, 'exactly ₹200 comes off the bill');
  assert.ok((950 - priced[0].price) > (650 - priced[1].price), 'the dearer bottle takes more of the discount');
  assert.ok(priced.every((b) => b.offer_id === 'f'), 'every discounted bottle records the offer');

  // Three bottles at an awkward price: the split still lands on the rupee.
  const threes = [line('a', 333, 3)];
  const sum = priceBill(threes, [flat], 'f').reduce((s, b) => s + b.price, 0);
  assert.equal(sum, 999 - 200, 'rounding drift never leaks into the total');

  // A discount as big as the bill would give bottles away.
  const tiny = [line('a', 150, 1)];
  assert.match(offerBlocked(flat, tiny, [flat]), /must be over ₹200/);
  assert.equal(priceBill(tiny, [flat], 'f')[0].price, 150, 'blocked offers change nothing');

  assert.match(describeOffer(flat), /₹200 off the bill/);
  assert.match(describeOffer({ ...flat, min_spend: 2000 }), /₹200 off the bill, on bills of ₹2,000 or more/);
}

console.log('offers: all checks passed');
