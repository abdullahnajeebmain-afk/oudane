# OUDANE — customer capture and WhatsApp CRM for a perfume counter

A point-of-sale and WhatsApp CRM built for a small made-to-order attar (perfume
oil) shop in India. The billing screen exists to capture phone numbers; the
WhatsApp bot and broadcasts turn those numbers into repeat sales.

Built solo as a product pitch to a local shop: Next.js, Supabase and the Meta
WhatsApp Cloud API, used end to end on a real phone.

---

## What it does

**At the counter**
- **Bill** — phone number first, a fragrance grid ranked by actual sales, cart
  lines with their own size, quantity and price. Paying *is* the save: two
  buttons, cash or UPI, no separate "complete". Asks WhatsApp consent explicitly,
  captures walk-ins who don't buy, and offers a customer's open reservation as
  soon as their number is typed.
- **Inventory** — oil levels estimated from sales rather than counted, restocks,
  loss reports, low-stock warnings.
- **Sales** — daily cash/UPI close, bill history, staff flags, owner-only
  corrections, CSV export.
- **Offers** — the owner builds their own: % off, ₹ off, special price, buy X get
  Y, each with an optional minimum bill and date range.

**On WhatsApp**
- **Inbound bot** — takes a customer from "do you have X?" to a reservation with
  no staff involved: fragrance, size, price, reserve, add another bottle. Hands
  over to staff on request or after two misunderstandings, stays quiet while
  staff are talking, and takes the chat back after 24 hours.
- **Inbox** — staff see every conversation, reply inside WhatsApp's 24-hour
  window, and hand chats back to the bot.
- **Broadcasts** — approved templates to consenting customers only, sent in
  resumable batches inside Meta's daily limit, with revenue tracked per send.

---

## Engineering decisions worth reading

**Sales are append-only.** Row-level security allows INSERT and SELECT on
`sales` for everyone, including the owner. There is no void and no edit: a
correction is a new row with a negative price pointing at the original, and a
trigger returns the oil to stock only when the perfume was never made. "Ring the
sale, take the cash, void it" is the easiest counter theft there is, so the
database makes it impossible rather than the UI making it awkward.

**The AI classifies; code replies.** Meta prohibits open-ended AI chatbots on
WhatsApp, and a model should never invent a price or promise a service. Gemini
returns a structured intent (`lib/gemini.js`), its output is sanitised against
the real catalogue, and every reply is fixed text with real prices
(`lib/waBot.js`). Plain rules run first, so the bot still works when the model
is down.

**Offer pricing is a pure function with checks.** `lib/offers.js` turns a cart
into priced bottles with no database or React. `npm run check` covers the edge
cases that cost money: a ₹200 discount split across bottles in proportion to
price that always sums to exactly ₹200, a minimum spend judged *before* the
discount so an offer can't price itself out of qualifying, and buy-X-get-Y
pairing only bottles of the same size.

**Broadcast revenue is graded, not claimed.** "Bought within 7 days of a
message" over-credits: regulars who were coming anyway get counted. Following
how Klaviyo and similar tools attribute, each sale takes the strongest signal it
has — *replied then bought*, *read then bought within 48 hours*, or merely
*reached them that week* — using WhatsApp's read receipts
(`migrations/023_broadcast_attribution_tiers.sql`). The screen states plainly
that buying after a message isn't proof the message caused it.

**Consent is asked, never assumed.** `customers.consent` defaults to false;
only an explicit yes on the bill screen reaches a broadcast.

**Webhooks do their work in `after()`.** The WhatsApp route answers Meta at once
and runs the bot afterwards, which survives a serverless function being torn
down. Raw payloads are kept for 90 days in a table no browser session can read,
so a disputed message can be checked against what Meta actually sent.

---

## Stack

| | |
|---|---|
| App | Next.js 16 (App Router), React 19, JavaScript |
| Styling | Tailwind CSS v4 with design tokens (`app/globals.css`, `DESIGN.md`) |
| Data | Supabase Postgres — row-level security, views, triggers |
| Messaging | Meta WhatsApp Cloud API (direct, no BSP) |
| AI | Google Gemini, intent classification only |

---

## Running it

```bash
npm install
npm run dev
```

Needs a `.env.local` with:

```
NEXT_PUBLIC_SUPABASE_URL=
NEXT_PUBLIC_SUPABASE_ANON_KEY=
SUPABASE_SERVICE_ROLE_KEY=
WHATSAPP_PHONE_NUMBER_ID=
WHATSAPP_ACCESS_TOKEN=
WHATSAPP_VERIFY_TOKEN=
WHATSAPP_BUSINESS_ACCOUNT_ID=
GEMINI_API_KEY=
```

Migrations 007 onward are in `migrations/`; the base schema (staff, customers,
fragrances, sales, oil movements) was created before the repo started tracking
migrations.

**Checks and simulation**

```bash
npm run check                          # pricing and bot rules, no network
npm run simulate:bot -- basket         # scripted chats through the real bot,
                                       # with WhatsApp sends faked
```

The simulation runs real conversations — Hinglish, a jailbreak attempt, an
unstocked designer fragrance, a two-bottle reservation — against the real
database and model, then deletes what it created.

---

## Layout

```
app/                 screens and API routes
  api/whatsapp/      webhook, sending, broadcasts
  api/login, forgot  username sign-in and password reset
components/          shared UI and navigation
lib/                 bot, intent rules, offer pricing, WhatsApp client
migrations/          schema changes from 007 on
scripts/simulate-bot conversation simulator
Mockups/             design explorations
```
