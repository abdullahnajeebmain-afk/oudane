// FILE: oudane/scripts/simulate-bot/fake-whatsapp.js
//
// Stand-in for lib/whatsapp.js during a simulation: records what the bot would
// send and sends nothing, so no Meta token, no test number and no real phone
// are involved. Same exports as the real module.

export const outbox = [];
let n = 0;
const ok = () => ({ messages: [{ id: `wamid.SIMOUT${Date.now()}${++n}` }] });

export const toLocalNumber = (waId) => String(waId).replace(/\D/g, '').slice(-10);
export const toWaNumber = (phone) => `91${String(phone).replace(/\D/g, '').slice(-10)}`;

export async function sendText(to, body) {
  outbox.push({ kind: 'text', body });
  return ok();
}

export async function sendButtons(to, body, buttons) {
  outbox.push({ kind: 'buttons', body, options: buttons.map((b) => `${b.title} [${b.id}]`) });
  return ok();
}

export async function sendList(to, body, label, sections) {
  outbox.push({
    kind: 'list', body,
    options: sections.flatMap((s) => s.rows.map((r) => r.title)),
  });
  return ok();
}

export async function sendTemplate(to, name) {
  outbox.push({ kind: 'template', body: `[template: ${name}]` });
  return ok();
}
