// FILE: oudane/lib/shopFacts.js
//
// What the WhatsApp bot may say about the shop itself, and when a person is
// around to take over. The only source for either: Gemini picks a key from
// FACTS, it never writes the answer.
//
// PLACEHOLDERS, like the restock presets and default prices: wrong until the
// shop confirms them at onboarding. An answer of null means "we don't know" —
// the bot hands that question to staff instead of guessing.

export const SHOP_TZ = 'Asia/Kolkata';
export const HOURS = { open: 10, close: 21 };   // 10 am to 9 pm, every day

const hourLabel = (h) => `${((h + 11) % 12) + 1} ${h < 12 ? 'am' : 'pm'}`;

export const FACTS = {
  timings:   { about: 'opening hours, when the shop is open or closed',
               answer: `We are open every day from ${hourLabel(HOURS.open)} to ${hourLabel(HOURS.close)}.` },
  location:  { about: 'where the shop is, address, directions, map',
               answer: 'We are on Station Road, next to the main market, Kalaburagi.' },
  payment:   { about: 'how to pay: cash, UPI, cards',
               answer: 'We take cash and UPI at the shop. Nothing to pay in advance for a reservation.' },
  sizes:     { about: 'which bottle sizes exist',
               answer: 'Every fragrance comes in 50ml and 100ml bottles.' },
  made_to_order: { about: 'whether perfumes are made fresh / how long it takes',
               answer: 'Each bottle is prepared for you at the shop — it is ready while you wait.' },
  delivery:  { about: 'home delivery, shipping, courier', answer: null },
  gift_wrap: { about: 'gift boxes, gift wrapping, packaging for gifts', answer: null },
  engraving: { about: 'engraving or personalising a bottle', answer: null },
  discounts: { about: 'offers, discounts, bulk prices', answer: null },
};

// The shop hour right now, in the shop's own time zone.
export function shopHour(now = new Date()) {
  return Number(new Intl.DateTimeFormat('en-GB', { hour: 'numeric', hourCycle: 'h23', timeZone: SHOP_TZ }).format(now));
}

export const isOpen = (now = new Date()) => {
  const h = shopHour(now);
  return h >= HOURS.open && h < HOURS.close;
};

// What a handoff promises. During hours, "shortly"; outside them, the real
// opening time, because "shortly" at 11 pm is a broken promise.
export function staffReplyWhen(now = new Date()) {
  if (isOpen(now)) return 'one of our staff will reply here shortly';
  const h = shopHour(now);
  return `our staff will reply ${h < HOURS.open ? 'today' : 'tomorrow'} when we open at ${hourLabel(HOURS.open)}`;
}
