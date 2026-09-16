# OUDANE — WhatsApp bot build spec

Build this when the Meta setup is done. Migration 006 is already applied, so
the tables and views described here exist.

Build in two phases. **Phase 1 is buttons only and must work end to end before
Phase 2 starts.** The AI is an enhancement, never a dependency.

---

## 1. What this is for

A customer messages the shop. The bot answers what's available and at what
price, and lets them reserve it for pickup. Every person who messages has their
number captured automatically — which is the point. The bill screen depends on
staff remembering to ask; this does not.

**A reservation is not a sale.** No stock moves. Staff ring it on the bill
screen when the customer actually turns up. `reservations.sale_id` links the two
so conversion is measurable.

## 2. Policy constraints — these are not optional

Meta banned general-purpose AI chatbots on the Business Platform from 15 Jan
2026. Bots for structured business tasks — product questions, orders, support —
are explicitly permitted. Staying compliant means:

- **The bot only handles perfume enquiries.** If a message is off-topic, it does
  not answer — it routes to the inbox.
- **If a customer asks whether they are talking to a person, answer truthfully.**
  Hardcode this. Detect "is this a bot", "are you human", "real person" and
  reply plainly that it is automated and staff can take over.
- **A human handoff is always available.** Any message containing "human",
  "agent", "person", "staff" sets `needs_attention = true` immediately.

**The 24-hour window.** Free-form replies are only allowed within 24 hours of the
customer's last inbound message. Outside it, only approved templates. The
`v_wa_inbox.window_open` column already computes this — the inbox must check it
before offering staff a reply box.

## 3. Environment variables

In `.env.local` and later in Vercel. **None get a `NEXT_PUBLIC_` prefix** — that
would ship them to the browser.

```
WHATSAPP_PHONE_NUMBER_ID=1273226112542163
WHATSAPP_BUSINESS_ACCOUNT_ID=28116073228003262
WHATSAPP_ACCESS_TOKEN=         # regenerate in the Meta dashboard; lasts 24h
WHATSAPP_VERIFY_TOKEN=         # any string you invent; Meta echoes it back
SUPABASE_SERVICE_ROLE_KEY=     # Supabase -> Settings -> API
GEMINI_API_KEY=                # Phase 2 only — use a paid-tier key (free tier may use prompts to improve Google's products)
GEMINI_MODEL=                  # optional; defaults to gemini-3.5-flash-lite, retries on gemini-flash-lite-latest
```

**Meta app:** OUDANE-CRM, portfolio AutomatedSolutions (unverified).
**Test number:** +1 555 674 9819 — sends to a maximum of 5 whitelisted
recipients, which is enough to demo with the owner's own phone.

The access token expires every 24 hours during development. Regenerate it in
the dashboard under Step 1. Try it out. A permanent System User token comes
later, once a real number is in play.

The service role key bypasses RLS. The webhook needs it because Meta is not
logged in as any user. It must only ever be used inside `app/api/**` — never in
a client component.

## 4. Files to create

```
lib/whatsapp.js            send helpers + message builders
lib/supabaseAdmin.js       service-role client, server-only
app/api/whatsapp/route.js  GET verify + POST receive
app/inbox/page.js          staff inbox
app/reservations/page.js   staff reservation list
```

Add **Inbox** and **Reservations** to `components/Nav.js`.

## 5. The webhook

### GET — Meta's one-time verification

Meta calls the URL once with `hub.mode`, `hub.verify_token`, `hub.challenge`.
Return the challenge as **plain text** if the token matches, else 403.

### POST — every incoming message

Order matters:

1. **Return 200 immediately, then finish the work with `after()`.** Meta retries
   if the response is slow, and a model call takes seconds. Acknowledge first,
   process after.

   Do **not** start the work without awaiting it and then return. On Vercel the
   function is torn down once the response is sent, so a detached promise is
   killed part-way through and the customer silently gets no reply. It works
   under `next dev`, because that process stays alive, so the bug only shows up
   once deployed. Use `after` from `next/server`, which keeps the invocation
   alive until the callback finishes:

   ```js
   import { after } from 'next/server';

   export async function POST(req) {
     const body = await req.json();
     after(() => handleMessage(body));   // runs after the 200 is sent
     return new Response('OK', { status: 200 });
   }
   ```

   `after` runs inside the route's max duration. The button flow is fast enough
   for the default; when the Phase 2 classifier lands, raise it with the
   `maxDuration` route segment export.

2. Extract `entry[0].changes[0].value.messages[0]`. Ignore `statuses` payloads —
   those are delivery receipts, not messages.
3. Normalise the sender's number to **10 digits** (strip the `91` country code)
   so it matches `customers.phone`.
4. Insert into `wa_messages`. **A duplicate `wa_message_id` means Meta retried —
   stop processing, it has already been handled.** Retries can be genuinely
   concurrent, so let the unique constraint on `wa_message_id` decide the winner:
   insert first and bail out on a duplicate-key error, rather than selecting to
   check and then inserting. A select-then-insert races, and the customer gets
   two replies.
5. Set `last_inbound_at = now()` on the conversation.

   Note the real order: `wa_messages.conversation_id` is NOT NULL, so the
   conversation has to be loaded or created **before** step 4, not after it.
   The dedupe still happens on the message insert, which is the part that
   matters. `wa_conversations.phone` is unique, so a concurrent create loses
   the race and the loser re-reads.
6. Run the state machine below.
7. Send the reply, and record it in `wa_messages` with `direction = 'out'`.

## 6. State machine

Held in `wa_conversations.state`, with details in `state_data` (jsonb).

| State | Incoming | Action | Next state |
|---|---|---|---|
| `idle` | anything | Greeting + interactive list of top 10 sellers | `awaiting_fragrance` |
| `awaiting_fragrance` | list reply | Store `fragrance_id`; send 50ml / 100ml buttons | `awaiting_size` |
| `awaiting_fragrance` | free text | Match by name (see §7) | `awaiting_size` or inbox |
| `awaiting_size` | button reply | Look up price + stock; send availability + `Reserve` / `Something else` | `awaiting_confirm` |
| `awaiting_confirm` | `Reserve` | Create reservation, confirm, tell them to visit | `idle` |
| `awaiting_confirm` | `Something else` | Back to the list | `awaiting_fragrance` |
| any | "human", "agent", "person" | `needs_attention = true`, tell them staff will reply | `idle` |
| any | "is this a bot" etc. | Truthful reply, offer handoff | unchanged |

**Top nine sellers** ranks by sales in the last 30 days, same logic as the bill
screen. Before there is history, fall back to alphabetical.

Always append a row reading **"Something else"** so the other fragrances are
reachable. WhatsApp caps a list at **10 rows in total**, so it is nine sellers
plus that row — ten sellers plus a hint row is eleven and Meta rejects the
whole message.

**Availability** comes from `v_oil_status`: enough oil for that size at that
fragrance's `oil_pct`. If not, say so and offer alternatives — never say yes to
something that cannot be made.

## 7. Matching typed text (Phase 1)

No AI yet. In order:

1. Exact match on fragrance name, case- and space-insensitive
2. `contains` match — "oud" matches "Oud Muattar"
3. Several matches → send them as a list to choose from
4. No match → `needs_attention = true`, reply that staff will get back to them

That is deliberately dumb and it is fine. The inbox catches everything it misses.

## 8. Message shapes

Endpoint: `POST https://graph.facebook.com/v25.0/{PHONE_NUMBER_ID}/messages`
Header: `Authorization: Bearer {ACCESS_TOKEN}`

**v25.0** is what the Meta dashboard's own sample uses. Do not downgrade it.

**Text**
```json
{ "messaging_product": "whatsapp", "to": "919876543210",
  "type": "text", "text": { "body": "..." } }
```

**Buttons** — maximum 3, title maximum 20 characters
```json
{ "messaging_product": "whatsapp", "to": "919876543210",
  "type": "interactive",
  "interactive": {
    "type": "button",
    "body": { "text": "Which size?" },
    "action": { "buttons": [
      { "type": "reply", "reply": { "id": "size_50",  "title": "50ml" } },
      { "type": "reply", "reply": { "id": "size_100", "title": "100ml" } }
    ]}
  }}
```

**List** — maximum 10 rows total across all sections
```json
{ "messaging_product": "whatsapp", "to": "919876543210",
  "type": "interactive",
  "interactive": {
    "type": "list",
    "body": { "text": "Which fragrance are you looking for?" },
    "action": {
      "button": "See fragrances",
      "sections": [{ "title": "Popular", "rows": [
        { "id": "frag_<uuid>", "title": "Oud Muattar", "description": "₹650 / ₹950" }
      ]}]
    }
  }}
```

Replies arrive as `messages[0].interactive.list_reply.id` or
`.button_reply.id`. Those ids are how the state machine knows what was tapped —
prefix them (`frag_`, `size_`, `act_`) so they are unambiguous.

Note the **`to` field uses the full 91-prefixed number**, while the database
stores 10 digits. Convert at the boundary.

## 9. Inbox screen

Reads `v_wa_inbox`. Conversations with `needs_attention` first.

- List: name or number, last message, time, an unread marker
- Thread: all `wa_messages` for that conversation, in and out styled differently
- Reply box — **disabled when `window_open` is false**, with a line explaining
  that the 24-hour window has closed and only a template can be sent
- "Hand back to bot" clears `needs_attention` (offered in the header, and beside
  the reply box straight after a staff reply)

Sending a reply posts a text message and inserts a `wa_messages` row with
`direction = 'out'`.

**Built 15 Sept 2026** (`app/inbox/page.js`, migrations 017–018), with these
additions:

- While `needs_attention` is set the bot does not reply. It takes the chat back
  on "Hand back to bot", or by itself once the last staff reply is over 24 hours
  old — a forgotten button must not silence a customer for good.
- A reservation creates the customer record if the number is not one yet
  (`consent` false: messaging the shop is not agreeing to marketing), and links
  the conversation to it.
- Outgoing rows record `sent_by` / `sent_by_name` (staff via the send route,
  "Broadcast" via the broadcast route, null = bot), shown on each bubble.
- `v_wa_inbox.awaiting_staff`: flagged and the customer spoke after the last
  staff reply. Drives sort order and the tab badge; flagged-but-replied chats
  read "Replied". The list previews `last_customer_message`.
- Outside the window: a Call button, and the `reservation_followup` template
  (with a confirm) when the number has an open reservation.
- Quick-reply chips fill the box, never send; their text is a placeholder until
  the shop's real timings and address arrive.

## 9b. Message templates to submit early

Templates need Meta approval before they can be sent. Approval takes minutes to
hours and **first-attempt rejections are common**, so submit these during the
build rather than on the day they are needed.

### `reservation_followup` — Utility

The only template that is genuinely required. A confirmed reservation nobody
collected is the warmest lead in the system: they chose a specific fragrance and
a specific size and said yes. But by the time it is clear they are not coming —
three or four days — the 24-hour window has closed, so free text is blocked and
only a template will send.

```
Hi {{1}}, we set aside your {{2}} in {{3}} but haven't seen you at the shop.
It's still available if you would like it — just reply and we will keep it ready.
```

`{{1}}` first name · `{{2}}` fragrance · `{{3}}` size.

**Submit as Utility, not Marketing.** Utility is ₹0.1150 against ₹0.8631 — a
7.5× difference — and a follow-up about a transaction the customer initiated
qualifies. Adding anything promotional ("check out our new arrivals") gets it
reclassified or rejected. Mention only what they reserved.

**Send once.** A second message about an abandoned reservation is where blocks
come from, and blocks damage the number's quality rating. Sending it also
**closes** the reservation — it is a parting message, not a hold. If they reply,
that is a fresh inbound message, which reopens the window and lets staff talk
freely.

Rejection causes to avoid: variables at the very start or end of the message,
missing sample values, ALL CAPS, heavy emoji, or vague filler content.

## 10. Reservations screen

Reads `v_reservations`.

- Filter: Open (`requested` + `confirmed`) / All
- Row: customer, fragrance, size, when, `can_make` warning if there is not
  enough oil
- Actions: Confirm · Bill it now · Cancel
- Cancelling asks **why**: out of stock, didn't collect, customer cancelled,
  entered by mistake. The reason picks the message, and the message is shown and
  editable before sending. "Entered by mistake" sends nothing. "Didn't collect"
  uses the `reservation_followup` template above, because the window will have
  closed by then.
- **"Bill it now" is how a reservation becomes a sale.** It opens the bill screen
  with the customer and the item already added; staff confirm payment as normal.
  Completing that sale sets `reservations.status = 'collected'` and writes
  `reservations.sale_id`, which is what makes conversion measurable. There is no
  separate "mark collected" action — a reservation that produced no sale was
  never collected.

## 11. Phase 2 — the classifier

Only after Phase 1 works end to end.

**The model never writes to the customer.** It receives the message plus the
list of fragrance names and returns JSON:

```json
{ "fragrance_id": "abc-123" | null, "size": 50 | 100 | null, "clear": true }
```

Your code then looks up the real price and real stock and composes the reply.
The model cannot state a price, so it cannot get one wrong. The worst it can do
is pick the wrong fragrance — and the customer sees the name and corrects it.

Where it fits: step 4 of §7. Direct matching first, model only when that fails,
inbox when the model is unsure.

If the model errors, times out, or is rate-limited, **fall back to the button
list**. Never leave the customer waiting.

Prompt must state: classify perfume enquiries only, return JSON only, return
`clear: false` for anything not about buying perfume. That scope line is what
keeps it a sales bot rather than a general assistant.

**Built 15 Sept 2026, widened** (`lib/gemini.js`, `lib/shopFacts.js`,
`lib/waIntent.js`; check: `node lib/waBot.check.mjs`). The model classifies the
whole message, in any language, into `intent` (pick_fragrance, pick_size,
reserve, see_menu, shop_question, wants_human, asks_if_bot, closing, unclear)
plus `fragrance_id`, `size_ml`, `faq_key` and `confident`. It still never writes
to the customer: shop questions are answered only from `FACTS` (null answer →
staff), prices and stock from the database. Output is sanitised to known ids,
sizes and keys. Direct name and size matches skip the model.

Rules added alongside, which apply with or without the model:
- **Two strikes:** two messages in a row the bot can't use hand off to staff.
- **Staff reply pauses the bot** for that chat (released by Mark handled or 24h).
- **Handoff wording follows shop hours** (`HOURS`, placeholder 10 am–9 pm).
- English "wants a person" phrases no longer fire on "someone"/"person" alone;
  common Hindi/Urdu phrasings are matched without the model.

## 12. Testing without a real customer

Meta's test number sends to whitelisted recipients only — add your own number in
the app dashboard. Message the test number from your phone and the whole flow
runs for real.

Locally the webhook needs a public URL. Either deploy to Vercel and point Meta
at `https://<project>.vercel.app/api/whatsapp`, or use a tunnel for development.
Vercel is simpler and you need the deployment anyway.

## 13. Order of work

1. `lib/supabaseAdmin.js` + `lib/whatsapp.js` — send a hardcoded "hello" to your
   own phone. Nothing else matters until this works.
2. Webhook GET verification — Meta must accept the URL.
3. Webhook POST — log inbound messages to `wa_messages`, reply with fixed text.
4. State machine — the full button flow.
5. Inbox screen.
6. Reservations screen.
7. Phase 2 classifier.

Step 1 is the one that surfaces token and permission problems. Do not build the
state machine before a message has actually landed on your phone.
