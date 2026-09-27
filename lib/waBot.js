// FILE: oudane/lib/waBot.js
//
// The inbound bot: WHATSAPP_SPEC.md sections 6, 7 and 11. Buttons and lists do
// the work; typed text is matched directly where that is certain and otherwise
// read by Gemini (lib/gemini.js), which only classifies — every reply here is
// fixed wording with real prices and stock. Without a key, or when the model
// fails, the rule-based Phase 1 flow runs instead. Server-only — it uses the
// service-role client and the Meta access token.
//
// Policy rules from section 2 are enforced ahead of the state machine and
// cannot be reached around:
//   * if a customer asks whether they are talking to a person, answer honestly
//   * any request for a human hands off immediately and stops the bot replying
//   * a chat staff are handling gets no bot replies at all
// And two rules that keep customers from being stranded:
//   * two messages in a row the bot can't use go to a person (miss)
//   * a handoff says when a person will actually reply (lib/shopFacts.js hours)
//
// Ordering note: the spec lists "insert the message" before "load or create the
// conversation", but wa_messages.conversation_id is NOT NULL, so the
// conversation has to exist first. The dedupe still happens on the message
// insert, which is what matters.

import { randomUUID } from 'node:crypto';
import { getSupabaseAdmin } from './supabaseAdmin';
import { sendText, sendButtons, sendList, toLocalNumber } from './whatsapp';
import { understand } from './gemini.js';
import { FACTS, staffReplyWhen } from './shopFacts.js';
import { ADDS_MORE, AGREES, ASKS_IF_BOT, WANTS_HUMAN } from './waIntent.js';

// WhatsApp allows 10 list rows in total. The spec says "top 10 sellers, always
// append a row for typing a name", which is 11 and would be rejected by Meta.
// Nine sellers plus the hint row is the most that fits.
const MAX_LIST_ROWS = 10;
const TOP_SELLERS = MAX_LIST_ROWS - 1;


const norm = (s) => String(s || '').toLowerCase().replace(/\s+/g, ' ').trim();
const rupees = (n) => `₹${Number(n || 0).toLocaleString('en-IN')}`;

/* ------------------------------------------------------------- plumbing -- */

// What to store in wa_messages.body — a tap is logged by its label so the
// staff inbox reads as a conversation rather than a list of ids.
function readText(msg) {
  if (msg.type === 'text') return msg.text?.body ?? '';
  if (msg.type === 'interactive') {
    return msg.interactive?.list_reply?.title
        ?? msg.interactive?.button_reply?.title
        ?? '';
  }
  if (msg.type === 'button') return msg.button?.text ?? '';
  return `[${msg.type}]`;
}

async function loadOrCreateConversation(db, phone) {
  const { data: found } = await db
    .from('wa_conversations').select('*').eq('phone', phone).maybeSingle();
  if (found) return found;

  // phone is unique, so a concurrent insert loses the race and we re-read.
  const { data: made, error } = await db
    .from('wa_conversations').insert({ phone, state: 'idle' }).select().single();
  if (!error) return made;

  const { data: again } = await db
    .from('wa_conversations').select('*').eq('phone', phone).maybeSingle();
  if (again) return again;
  throw error;
}

async function setState(db, conv, state, stateData) {
  const patch = { state };
  if (stateData !== undefined) patch.state_data = stateData;
  await db.from('wa_conversations').update(patch).eq('id', conv.id);
  conv.state = state;
  if (stateData !== undefined) conv.state_data = stateData;
}

async function flagForStaff(db, conv) {
  await db.from('wa_conversations').update({ needs_attention: true }).eq('id', conv.id);
}

// Sends, then records the outbound message so the staff inbox shows both sides.
async function say(db, conv, send, logBody) {
  const res = await send();
  await db.from('wa_messages').insert({
    conversation_id: conv.id,
    direction: 'out',
    body: logBody,
    wa_message_id: res?.messages?.[0]?.id ?? null,
    payload: res ?? null,
  });
  await db.from('wa_conversations')
    .update({ last_outbound_at: new Date().toISOString() }).eq('id', conv.id);
  return res;
}

/* ----------------------------------------------------------- fragrances -- */

async function loadFragrances(db) {
  const { data } = await db.from('fragrances')
    .select('id,name,price_50,price_100,oil_pct').eq('active', true).order('name');
  return data || [];
}

// Ranked by real sales in the last 30 days, reversals excluded. Before there is
// any history every count is zero and the alphabetical tiebreak takes over, so
// a new shop still gets a sensible list.
async function rankBySales(db, list) {
  const since = new Date(Date.now() - 30 * 864e5).toISOString();
  const { data: recent } = await db.from('sales')
    .select('fragrance_id').gte('sold_at', since).is('reverses_sale_id', null);
  const n = {};
  (recent || []).forEach((r) => { n[r.fragrance_id] = (n[r.fragrance_id] || 0) + 1; });
  return [...list].sort((a, b) => (n[b.id] || 0) - (n[a.id] || 0) || a.name.localeCompare(b.name));
}

function priceFor(f, size) {
  return size === 50 ? f.price_50 : f.price_100;
}

// Availability is an oil question: enough oil for that size at that
// concentration. Never promise something that cannot be made.
async function canMake(db, fragrance, sizeMl) {
  const need = sizeMl * (Number(fragrance.oil_pct ?? 0) / 100);
  const { data } = await db.from('v_oil_status')
    .select('oil_ml').eq('id', fragrance.id).maybeSingle();
  if (!data) return { ok: false, need };
  return { ok: Number(data.oil_ml) >= need, need, have: Number(data.oil_ml) };
}

// Section 7, in order: exact, then contains, then ambiguous, then give up.
// Deliberately dumb — the inbox catches everything it misses.
function matchFragrance(list, text) {
  const q = norm(text);
  if (q.length < 2) return { kind: 'none' };

  const exact = list.filter((f) => norm(f.name) === q);
  if (exact.length === 1) return { kind: 'one', fragrance: exact[0] };

  const contains = list.filter((f) => norm(f.name).includes(q) || q.includes(norm(f.name)));
  if (contains.length === 1) return { kind: 'one', fragrance: contains[0] };
  if (contains.length > 1) return { kind: 'many', list: contains.slice(0, TOP_SELLERS) };
  return { kind: 'none' };
}

/* -------------------------------------------------------------- replies -- */

// `carry` is the bottles already agreed in this chat (see offerReserve's "Add
// another"): every step that rewrites state_data has to hand them on, or the
// basket empties halfway through.
async function offerFragrances(db, conv, bodyText, only, carry = []) {
  const all = only || await rankBySales(db, await loadFragrances(db));
  const rows = all.slice(0, TOP_SELLERS).map((f) => ({
    id: `frag_${f.id}`,
    title: f.name.slice(0, 24),
    description: `${rupees(f.price_50)} / ${rupees(f.price_100)}`.slice(0, 72),
  }));
  rows.push({ id: 'act_type', title: 'Something else', description: 'Type a fragrance name' });

  await say(db, conv,
    () => sendList(conv.phone, bodyText, 'See fragrances', [{ title: 'Fragrances', rows }]),
    bodyText);
  await setState(db, conv, 'awaiting_fragrance', { items: carry });
}

async function offerSizes(db, conv, fragrance, carry = []) {
  const body = `${fragrance.name} — which size?`;
  await say(db, conv, () => sendButtons(conv.phone, body, [
    { id: 'size_50', title: '50ml' },
    { id: 'size_100', title: '100ml' },
  ]), body);
  await setState(db, conv, 'awaiting_size', {
    fragrance_id: fragrance.id, fragrance_name: fragrance.name, items: carry,
  });
}

async function offerReserve(db, conv, fragrance, sizeMl, carry = []) {
  const price = priceFor(fragrance, sizeMl);
  const made = await canMake(db, fragrance, sizeMl);

  if (!made.ok) {
    const body = `Sorry — we cannot prepare ${fragrance.name} ${sizeMl}ml right now. `
               + 'Would you like to choose something else?';
    await say(db, conv, () => sendText(conv.phone, body), body);
    await offerFragrances(db, conv, 'Here is what we have:');
    return;
  }

  // Customers often want a second bottle as a gift, so the basket is offered
  // before they confirm rather than making them start the chat again.
  const running = carry.length
    ? `${carry.map(lineOf).join(', ')}, plus ${fragrance.name} ${sizeMl}ml — ${rupees(totalOf([...carry, { price }]))} in all.`
    : `${fragrance.name} ${sizeMl}ml — ${rupees(price)}. Available now.`;
  await say(db, conv, () => sendButtons(conv.phone, running, [
    { id: 'act_reserve', title: carry.length ? 'Reserve all' : 'Reserve it' },
    { id: 'act_add', title: 'Add another' },
    { id: 'act_other', title: 'Something else' },
  ]), running);
  await setState(db, conv, 'awaiting_confirm', {
    fragrance_id: fragrance.id, fragrance_name: fragrance.name,
    size_ml: sizeMl, price, items: carry,
  });
}

const lineOf = (it) => `${it.fragrance_name} ${it.size_ml}ml`;
const totalOf = (items) => items.reduce((sum, it) => sum + Number(it.price || 0), 0);

// Everything agreed so far: the bottles already added, then the one on screen.
const basketOf = (sd) => [
  ...(sd.items || []),
  ...(sd.fragrance_id ? [{
    fragrance_id: sd.fragrance_id, fragrance_name: sd.fragrance_name,
    size_ml: sd.size_ml, price: sd.price,
  }] : []),
];

// A reservation is not a sale. No stock moves — staff ring it at the counter
// when the customer turns up, and reservations.sale_id links the two.
// The number is the point of the whole product, so a reservation creates the
// customer record if one does not exist yet — otherwise the person who reserved
// on WhatsApp is not on the list the shop can sell to. consent stays false:
// messaging the shop is not agreeing to marketing, and the bill screen asks.
async function customerFor(db, phone) {
  const { data: found } = await db.from('customers').select('id').eq('phone', phone).maybeSingle();
  if (found) return found.id;

  const { data: made, error } = await db.from('customers').insert({ phone }).select('id').single();
  if (!error) return made.id;

  // phone is unique: a concurrent insert wins the race and we re-read.
  const { data: again } = await db.from('customers').select('id').eq('phone', phone).maybeSingle();
  return again?.id ?? null;
}

async function createReservation(db, conv, data) {
  const items = basketOf(data);
  if (!items.length) return handoff(db, conv, 'Something went wrong saving that');
  const customerId = await customerFor(db, conv.phone);
  // Ties the chat to the customer record as well, so the inbox and any later
  // screen can follow it without matching on the number.
  if (customerId && !conv.customer_id) {
    await db.from('wa_conversations').update({ customer_id: customerId }).eq('id', conv.id);
    conv.customer_id = customerId;
  }

  // Bottles reserved together share a group_id, so the shop serves them as one
  // collection (migration 015). A single bottle keeps it null.
  const groupId = items.length > 1 ? randomUUID() : null;
  const { error } = await db.from('reservations').insert(items.map((it) => ({
    customer_id: customerId,
    phone: conv.phone,
    fragrance_id: it.fragrance_id,
    size_ml: it.size_ml,
    group_id: groupId,
    status: 'requested',
    source: 'whatsapp',
  })));

  if (error) return handoff(db, conv, 'Something went wrong saving that');

  const body = `Reserved: ${items.map(lineOf).join(', ')} — ${rupees(totalOf(items))}. `
             + 'Come by the shop and we will have it ready. Nothing to pay now.';
  await say(db, conv, () => sendText(conv.phone, body), body);
  await setState(db, conv, 'idle', {});
}

/* -------------------------------------------------------- state machine -- */

// Handing a chat to a person: flag it for the inbox and tell the customer when
// someone will actually be there (lib/shopFacts.js hours).
async function handoff(db, conv, lead) {
  await flagForStaff(db, conv);
  const body = `${lead} — ${staffReplyWhen()}.`;
  await say(db, conv, () => sendText(conv.phone, body), body);
  await setState(db, conv, 'idle', {});
}

// Two strikes. The first message the bot can't use gets an apology and the
// current step again; the second in a row goes to a person. Before this the bot
// could re-send the same menu forever to a customer who wanted something else.
// Any step that moves forward rewrites state_data, which clears the count.
async function miss(db, conv, list) {
  const sd = conv.state_data || {};
  const misses = (sd.misses || 0) + 1;
  if (misses >= 2) return handoff(db, conv, 'Sorry, I could not help with that');

  const sorry = 'Sorry, I didn’t catch that.';
  await say(db, conv, () => sendText(conv.phone, sorry), sorry);
  const f = list.find((x) => x.id === sd.fragrance_id);
  if (conv.state === 'awaiting_confirm' && f && sd.size_ml) await offerReserve(db, conv, f, sd.size_ml);
  else if (conv.state === 'awaiting_size' && f) await offerSizes(db, conv, f);
  else await offerFragrances(db, conv, 'Pick a fragrance below, or reply "staff" to talk to a person.');
  await db.from('wa_conversations')
    .update({ state_data: { ...(conv.state_data || {}), misses } }).eq('id', conv.id);
}

async function answerHonestly(db, conv) {
  const body = 'You are talking to an automated assistant. I can check fragrances, '
             + 'prices and availability. Reply "staff" any time and a person will take over.';
  await say(db, conv, () => sendText(conv.phone, body), body);
}

// The fragrance a broadcast put in front of this customer in the last day, if
// any. Named once per broadcast (festival, new arrival, enquiry follow-up) or
// per recipient (bottle finishing names what they bought), so both are checked
// against the catalogue and only a confident single match counts.
const BROADCAST_WINDOW_MS = 24 * 3600 * 1000;

async function broadcastLead(db, conv, list) {
  const { data } = await db.from('broadcast_recipients')
    .select('variables, sent_at, broadcasts(settings)')
    .eq('phone', conv.phone).eq('status', 'sent')
    .gt('sent_at', new Date(Date.now() - BROADCAST_WINDOW_MS).toISOString())
    .order('sent_at', { ascending: false }).limit(1).maybeSingle();
  if (!data) return null;

  const named = [data.broadcasts?.settings?.fragrance, ...(data.variables || [])].filter(Boolean);
  for (const candidate of named) {
    const m = matchFragrance(list, String(candidate));
    if (m.kind === 'one') return { fragrance: m.fragrance };
  }
  // A broadcast went out but named something we can't tie to a bottle — the
  // owner wrote a fragrance that isn't in the catalogue, or a festival message
  // with no fragrance at all. Still a yes: ask which one, never a thank-you.
  return { fragrance: null };
}

async function route(db, conv, msg) {
  const text = readText(msg);
  const tapped = msg.interactive?.list_reply?.id || msg.interactive?.button_reply?.id || null;

  // ---- handed to staff ----------------------------------------------------
  // Once a chat is flagged, a person owns it: the bot stays silent so it never
  // sends its menu into a conversation staff are having. A staff reply from the
  // inbox flags the chat too (recordOutbound). The message is already saved, so
  // the inbox shows it; even "are you a bot?" is left to the person.
  //
  // A forgotten "Mark handled" must not silence the bot forever, so the chat
  // goes back to the bot once staff's last reply is over 24 hours old — by then
  // the window that reply opened has closed and the conversation is over.
  if (conv.needs_attention) {
    const { data: lastStaff } = await db.from('wa_messages')
      .select('created_at').eq('conversation_id', conv.id).eq('direction', 'out')
      .not('sent_by', 'is', null).order('created_at', { ascending: false }).limit(1).maybeSingle();
    const over = lastStaff && Date.now() - new Date(lastStaff.created_at) > 24 * 3600 * 1000;
    if (!over) return;
    await db.from('wa_conversations').update({ needs_attention: false }).eq('id', conv.id);
    conv.needs_attention = false;
  }

  // ---- policy, before anything else, at any state -------------------------
  // English phrasings are caught here without a model call; other languages
  // reach the same two outcomes through Gemini's asks_if_bot / wants_human.
  if (!tapped && WANTS_HUMAN.test(text)) return handoff(db, conv, 'No problem');
  if (!tapped && ASKS_IF_BOT.test(text)) return answerHonestly(db, conv);

  // Anything that is not text or a tap (photo, voice note, location) goes to a
  // person rather than being guessed at.
  if (msg.type !== 'text' && msg.type !== 'interactive' && msg.type !== 'button') {
    return handoff(db, conv, 'Thanks, we have received that');
  }

  const list = await loadFragrances(db);
  const sd = conv.state_data || {};
  const current = list.find((x) => x.id === sd.fragrance_id) || null;

  if (tapped) return routeTap(db, conv, tapped, list, sd);

  // ---- typed text ---------------------------------------------------------
  // Certain answers first, free and instant: an exact or unique name while
  // choosing, a size number while sizing. The model only for everything else.
  if (conv.state === 'idle' || conv.state === 'awaiting_fragrance') {
    const m = matchFragrance(list, text);
    if (m.kind === 'one') return offerSizes(db, conv, m.fragrance, sd.items || []);
  }
  if (conv.state === 'awaiting_size' && current) {
    if (/\b100\b/.test(text)) return offerReserve(db, conv, current, 100, sd.items || []);
    if (/\b50\b/.test(text)) return offerReserve(db, conv, current, 50, sd.items || []);
  }
  // Typed instead of tapped: "add one more", "kuch aur bhi".
  if (conv.state === 'awaiting_confirm' && sd.fragrance_id && ADDS_MORE.test(text)) {
    const basket = basketOf(sd);
    return offerFragrances(db, conv, `${lineOf(basket[basket.length - 1])} added. Which one next?`, undefined, basket);
  }

  // "Sure" means nothing on its own, but a broadcast has just asked them to
  // reply about one named fragrance — so agreement is a yes to that bottle, and
  // the reply that costs the shop a sale is a thank-you note. Only from idle:
  // mid-flow the state already knows what they agreed to.
  if (conv.state === 'idle' && AGREES.test(text)) {
    const lead = await broadcastLead(db, conv, list);
    if (lead?.fragrance) return offerSizes(db, conv, lead.fragrance);
    if (lead) return offerFragrances(db, conv, 'Happy to set one aside — which fragrance would you like?');
  }

  const u = await understand({ text, state: conv.state, current: current?.name, fragrances: list });
  if (u) return routeUnderstood(db, conv, u, list, current);
  return routeByRules(db, conv, text, list, current);
}

// Buttons and list rows carry ids, so a tap never needs interpreting.
async function routeTap(db, conv, tapped, list, sd) {
  const current = list.find((x) => x.id === sd.fragrance_id);
  const carry = sd.items || [];
  if (tapped === 'act_type') {
    const body = 'Type the name of the fragrance you are looking for.';
    await say(db, conv, () => sendText(conv.phone, body), body);
    return setState(db, conv, 'awaiting_fragrance', { items: carry });
  }
  if (tapped.startsWith('frag_')) {
    const f = list.find((x) => x.id === tapped.slice(5));
    if (f) return offerSizes(db, conv, f, carry);
  }
  if ((tapped === 'size_50' || tapped === 'size_100') && current) {
    return offerReserve(db, conv, current, tapped === 'size_50' ? 50 : 100, carry);
  }
  if (tapped === 'act_reserve' && conv.state === 'awaiting_confirm' && sd.fragrance_id) {
    return createReservation(db, conv, sd);
  }
  // The bottle on screen joins the basket, and they pick the next one.
  if (tapped === 'act_add' && conv.state === 'awaiting_confirm' && sd.fragrance_id) {
    const basket = basketOf(sd);
    return offerFragrances(db, conv, `${lineOf(basket[basket.length - 1])} added. Which one next?`, undefined, basket);
  }
  // act_other, or a stale button from an earlier step.
  return offerFragrances(db, conv, 'Which fragrance are you looking for?', undefined, carry);
}

// A fragrance we don't sell. A made-to-order shop gets asked for designer names
// all day, so this is an ordinary answer, not a failure: say no, show what we
// have, and let staff see the demand on the Inbox.
async function notStocked(db, conv) {
  const body = 'Sorry, we do not have that one. Here is what we make:';
  await offerFragrances(db, conv, body, undefined, (conv.state_data || {}).items || []);
}

// Gemini's reading of a typed message, acted on with fixed wording and real
// prices. Anything unsure counts as a miss.
async function routeUnderstood(db, conv, u, list, current) {
  const named = list.find((x) => x.id === u.fragrance_id) || null;
  const sd = conv.state_data || {};

  if (u.intent === 'wants_human') return handoff(db, conv, 'No problem');
  if (u.intent === 'asks_if_bot') return answerHonestly(db, conv);
  if (!u.confident || u.intent === 'unclear') return miss(db, conv, list);

  switch (u.intent) {
    case 'pick_fragrance':
      // Asked for clearly, but we don't sell it. Saying so and showing the
      // shelf is the honest answer; "I didn't catch that" reads as broken and
      // leaves them thinking we might have it.
      if (!named) return notStocked(db, conv);
      return u.size_ml ? offerReserve(db, conv, named, u.size_ml, sd.items || []) : offerSizes(db, conv, named, sd.items || []);

    case 'pick_size': {
      const f = named || current;
      if (f && u.size_ml) return offerReserve(db, conv, f, u.size_ml, sd.items || []);
      if (f) return offerSizes(db, conv, f, sd.items || []);
      return offerFragrances(db, conv, 'Which fragrance would you like?');
    }

    case 'reserve':
      if (conv.state === 'awaiting_confirm' && sd.fragrance_id && sd.size_ml) return createReservation(db, conv, sd);
      if (named && u.size_ml) return offerReserve(db, conv, named, u.size_ml, sd.items || []);
      if (named || current) return offerSizes(db, conv, named || current, sd.items || []);
      return offerFragrances(db, conv, 'Which fragrance would you like us to keep for you?');

    case 'see_menu':
      return offerFragrances(db, conv, conv.state === 'idle'
        ? 'Welcome to OUDANE. Which fragrance are you looking for?'
        : 'Here is what we have:');

    case 'shop_question': {
      const fact = FACTS[u.faq_key];
      // A question the facts sheet can't answer goes to a person, never a guess.
      if (!fact?.answer) return handoff(db, conv, 'Let me check that for you');
      await say(db, conv, () => sendText(conv.phone, fact.answer), fact.answer);
      return;                                   // step unchanged: they can carry on
    }

    case 'closing': {
      // "I'll come on the weekend" while a price is on screen is a sale about to
      // walk away: offer to keep the bottle aside rather than just saying bye.
      if (conv.state === 'awaiting_confirm' && current && sd.size_ml) {
        const body = `See you then! Shall we keep ${current.name} ${sd.size_ml}ml aside so it is ready when you come?`;
        await say(db, conv, () => sendButtons(conv.phone, body, [
          { id: 'act_reserve', title: 'Reserve it' },
          { id: 'act_other', title: 'Something else' },
        ]), body);
        return;                                 // still awaiting_confirm
      }
      const body = 'Thank you! Message us here any time.';
      await say(db, conv, () => sendText(conv.phone, body), body);
      return setState(db, conv, 'idle', {});
    }

    default:
      return miss(db, conv, list);
  }
}

// Without Gemini (no key, or it failed): the Phase 1 behaviour, with two strikes
// instead of repeating the same step forever.
async function routeByRules(db, conv, text, list, current) {
  const sd = conv.state_data || {};
  switch (conv.state) {
    case 'awaiting_fragrance': {
      const m = matchFragrance(list, text);
      if (m.kind === 'many') return offerFragrances(db, conv, 'Which one did you mean?', m.list);
      // A name we don't carry, asked at the step where a name is what we asked
      // for. Same honest answer as the model path, without a model.
      if (/^[a-z][a-z\s'&.-]{2,40}$/i.test(text.trim())) return notStocked(db, conv);
      return miss(db, conv, list);
    }
    case 'awaiting_size':
      return miss(db, conv, list);
    case 'awaiting_confirm':
      if (/\b(yes|reserve|book|ok|okay|haan|han|ha)\b/i.test(text) && sd.fragrance_id && sd.size_ml) {
        return createReservation(db, conv, sd);
      }
      return miss(db, conv, list);
    default:
      return offerFragrances(db, conv, 'Welcome to OUDANE. Which fragrance are you looking for?');
  }
}

/* ----------------------------------------------------------------- entry -- */

export async function handleInbound(value) {
  const msg = value?.messages?.[0];
  if (!msg) return;                          // statuses payload, not a message

  const db = getSupabaseAdmin();
  const phone = toLocalNumber(msg.from);
  // wa_conversations.phone has a CHECK for Indian mobile format; anything else
  // would fail the insert, so drop it rather than throw inside after().
  if (!/^[6-9]\d{9}$/.test(phone)) return;

  const conv = await loadOrCreateConversation(db, phone);

  // Dedupe. Meta retries can be genuinely concurrent, so the unique index on
  // wa_message_id settles the winner — a select-then-insert races and the
  // customer gets two replies.
  const { error: dupe } = await db.from('wa_messages').insert({
    conversation_id: conv.id,
    direction: 'in',
    body: readText(msg),
    wa_message_id: msg.id,
    payload: msg,
  });
  if (dupe) {
    if (dupe.code === '23505') return;        // already handled
    throw dupe;
  }

  await db.from('wa_conversations')
    .update({ last_inbound_at: new Date().toISOString() }).eq('id', conv.id);

  await route(db, conv, msg);
}

/* ---------------------------------------------------------- staff sends -- */

// Used by the authenticated send route so a message staff send by hand lands in
// the same thread as the bot's. Without this the inbox would show a customer
// asking a question and no sign of the reply that was actually sent.
// `sender` is { id, name } for a staff member, { name: 'Broadcast' } for a
// broadcast row; the bot's own messages (say) leave both null.
export async function recordOutbound(phone, body, res, sender = {}) {
  const db = getSupabaseAdmin();
  const conv = await loadOrCreateConversation(db, phone);
  await db.from('wa_messages').insert({
    conversation_id: conv.id,
    direction: 'out',
    body,
    sent_by: sender.id ?? null,
    sent_by_name: sender.name ?? null,
    wa_message_id: res?.messages?.[0]?.id ?? null,
    payload: res ?? null,
  });
  // A person just wrote to this customer, so the customer's answer is for that
  // person, not for the bot's menu. The bot takes back over on "Mark handled"
  // or 24 hours after this reply (route). Broadcasts don't count.
  const patch = { last_outbound_at: new Date().toISOString() };
  if (sender.id) patch.needs_attention = true;
  await db.from('wa_conversations').update(patch).eq('id', conv.id);
  return conv;
}
