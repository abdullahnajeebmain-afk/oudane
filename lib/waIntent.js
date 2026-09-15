// FILE: oudane/lib/waIntent.js
//
// The two policy phrases the bot recognises without a model call, so a handoff
// and an honest answer still work when Gemini is unavailable. Other languages
// and phrasings reach the same outcomes through lib/gemini.js.
//
// Order matters, and lib/waBot.js checks WANTS_HUMAN first: "can I talk to a
// real person?" is a request for a person; "are you a real person?" is a
// question about the bot.
//
// "person", "someone" and "human" on their own were false alarms ("a gift for
// someone", "enough for one person?"), so they count only after talk/speak/call.
// Checked by lib/waBot.check.mjs.

export const WANTS_HUMAN = new RegExp([
  String.raw`\b(agent|staff|manager|owner)\b`,
  String.raw`\b(talk|speak|chat|connect)\s+(to|with)\s+(a\s+|the\s+|an?\s+)?(real\s+)?(someone|somebody|person|people|human)\b`,
  String.raw`\bcall\s+me\b`,
  String.raw`\b(kisi|koi)\s+(insaan|aadmi|banda|person)?\s*(se|say)\s+baat\b`,
  String.raw`\b(insaan|aadmi|malik|bhai)\s+(se|say)\s+baat\b`,
].join('|'), 'i');

export const ASKS_IF_BOT = /\b(bot|robot|automated|machine)\b|\bare\s+you\s+(a\s+)?(human|real|person)\b|\breal\s+person\b/i;
