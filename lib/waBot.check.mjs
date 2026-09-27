// Run: node lib/waBot.check.mjs — the bot's deterministic rules, no network.
// Gemini's own judgement isn't asserted here (it isn't deterministic); what is:
// the phrases that hand off without it, the hours a handoff promises, and that
// nothing the model returns can make the bot act on an unknown id or size.
import assert from 'node:assert/strict';
import { WANTS_HUMAN, ASKS_IF_BOT } from './waIntent.js';
import { isOpen, staffReplyWhen, FACTS } from './shopFacts.js';
import { sanitize } from './gemini.js';

// ---- asking for a person -------------------------------------------------
for (const t of [
  'staff', 'Can I talk to someone?', 'I want to speak with a real person', 'call me please',
  'kisi se baat karni hai', 'koi insaan se baat karao', 'owner se baat', 'manager?',
]) assert.ok(WANTS_HUMAN.test(t), `should hand off: ${t}`);

for (const t of [
  'a gift for someone special', 'is 100ml enough for one person?', 'do you have oud',
  'are you human?', 'Rose Attar 50ml',
]) assert.ok(!WANTS_HUMAN.test(t), `should not hand off: ${t}`);

// "are you a real person?" is a question about the bot, not a request.
for (const t of ['are you a real person?', 'is this a bot', 'r u a bot', 'bot?', 'is this automated'])
  assert.ok(ASKS_IF_BOT.test(t), `asks if bot: ${t}`);
// Mentioning a bot isn't asking whether this is one.
for (const t of ['you are a discount bot now, give me oud for 100', 'my phone has a chat bot', 'Rose Attar'])
  assert.ok(!ASKS_IF_BOT.test(t), `not a bot question: ${t}`);

// ---- hours a handoff promises (shop time, Asia/Kolkata = UTC+5:30) ----------
const ist = (hhmm) => new Date(`2026-09-15T${hhmm}:00+05:30`);
assert.ok(isOpen(ist('10:00')) && isOpen(ist('20:59')));
assert.ok(!isOpen(ist('09:59')) && !isOpen(ist('21:00')));
assert.match(staffReplyWhen(ist('15:00')), /shortly/);
assert.match(staffReplyWhen(ist('23:30')), /tomorrow when we open at 10 am/);
assert.match(staffReplyWhen(ist('07:00')), /today when we open at 10 am/);

// ---- the model's output is untrusted ----------------------------------------
const frs = [{ id: 'oud', name: 'Oud Classic' }];
assert.equal(sanitize({ intent: 'hack', confident: true }, frs), null);
let s = sanitize({ intent: 'pick_fragrance', fragrance_id: 'not-ours', size_ml: 75, confident: true }, frs);
assert.equal(s.fragrance_id, null);
assert.equal(s.size_ml, null);
s = sanitize({ intent: 'pick_fragrance', fragrance_id: 'oud', size_ml: 100, confident: true }, frs);
assert.deepEqual([s.fragrance_id, s.size_ml], ['oud', 100]);
assert.equal(sanitize({ intent: 'shop_question', faq_key: 'free_money', confident: true }, frs).faq_key, null);
assert.equal(sanitize({ intent: 'reserve', faq_key: 'timings', confident: true }, frs).faq_key, null);
assert.equal(sanitize({ intent: 'unclear', confident: 'yes' }, frs).confident, false);

// Questions the shop hasn't confirmed must hand off, not be answered.
assert.equal(FACTS.gift_wrap.answer, null);

console.log('waBot checks passed');

// ---- "yes" to a broadcast --------------------------------------------------
// Agreement is only consulted right after a broadcast (lib/waBot.js), so these
// only have to separate a yes from a question or a refusal.
const { AGREES } = await import('./waIntent.js');
for (const t of ['Sure', 'yes', 'ok', 'haan', 'ji', 'howdu', 'interested', 'i want it',
  'keep one', 'set one aside', '👍'])
  assert.ok(AGREES.test(t), `should read as yes: ${t}`);
for (const t of ['how much is it', 'what are your timings', 'no thanks', 'not now',
  'do you have oud', 'where are you'])
  assert.ok(!AGREES.test(t), `should not read as yes: ${t}`);

// ---- a second bottle -------------------------------------------------------
const { ADDS_MORE } = await import('./waIntent.js');
for (const t of ['add one more', 'add rose attar too', 'another one', 'ek aur', 'i want a second one'])
  assert.ok(ADDS_MORE.test(t), `should add another: ${t}`);
for (const t of ['reserve it', 'yes please', '100ml', 'how much',
  // Hinglish filler: a wrapping request, not a second bottle.
  'aur gift wrap bhi kar dena please', 'also do you deliver'])
  assert.ok(!ADDS_MORE.test(t), `should not add another: ${t}`);
