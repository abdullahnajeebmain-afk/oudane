// FILE: oudane/lib/shopTime.js
//
// "Today" is today in the shop. The server and the database run in UTC, and a
// sale rung at 12:30 am in Kalaburagi is still yesterday in UTC — which put
// early bills on the wrong day in the Sales tiles, back-dating and offer dates.
// Every client-side "today" goes through here; v_dashboard does the same in SQL
// (migration 013).

export const SHOP_TZ = 'Asia/Kolkata';

// YYYY-MM-DD for the shop's calendar day containing `d`.
const dateFmt = new Intl.DateTimeFormat('en-CA', { timeZone: SHOP_TZ, year: 'numeric', month: '2-digit', day: '2-digit' });
export const shopDate = (d = new Date()) => dateFmt.format(d);

export const todayISO = () => shopDate();

// The instant the shop's day `dateISO` began, as an ISO timestamp for queries.
// India has no daylight saving, so the offset is fixed.
export const shopDayStart = (dateISO = todayISO()) => new Date(`${dateISO}T00:00:00+05:30`).toISOString();

// Midday in the shop on `dateISO` — used when a back-dated sale has no time.
export const shopNoon = (dateISO) => new Date(`${dateISO}T12:00:00+05:30`).toISOString();
