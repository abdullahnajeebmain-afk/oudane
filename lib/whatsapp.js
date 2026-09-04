// FILE: oudane/lib/whatsapp.js
//
// Meta Cloud API send helpers and message builders. Server-only — it carries
// WHATSAPP_ACCESS_TOKEN, which must never reach the browser.
//
// Phone numbers: the database stores 10 digits (customers.phone), Meta wants
// the full 91-prefixed number. Convert at this boundary and nowhere else.
//
// The development access token expires every 24 hours. When it does Meta
// returns code 190 and send() throws saying so, rather than a bare 401.

const GRAPH_VERSION = 'v25.0';   // what the Meta dashboard's own sample uses

// WhatsApp's own limits. Breaking one gives an opaque 400 from Meta, so they
// are checked here where the message is built and the error can name the field.
const MAX_BUTTONS = 3;
const MAX_BUTTON_TITLE = 20;
const MAX_LIST_ROWS = 10;
const MAX_ROW_TITLE = 24;
const MAX_ROW_DESCRIPTION = 72;

if (typeof window !== 'undefined') {
  throw new Error(
    'lib/whatsapp.js was imported into browser code. It carries the Meta ' +
    'access token and must only be used inside app/api/**.'
  );
}

/* ------------------------------------------------------------- numbers --- */

// 10 digits in the database -> 91XXXXXXXXXX for Meta. Tolerates a number that
// already carries 91, a +, or spaces.
export function toWaNumber(phone) {
  const digits = String(phone || '').replace(/\D/g, '');
  const local = digits.slice(-10);
  if (local.length !== 10) {
    throw new Error(`Not a 10-digit Indian mobile number: "${phone}"`);
  }
  return `91${local}`;
}

// Meta's wa_id (91XXXXXXXXXX) -> the 10 digits customers.phone holds.
export function toLocalNumber(waId) {
  return String(waId || '').replace(/\D/g, '').slice(-10);
}

/* ---------------------------------------------------------------- send --- */

async function send(payload) {
  const phoneNumberId = process.env.WHATSAPP_PHONE_NUMBER_ID;
  const token = process.env.WHATSAPP_ACCESS_TOKEN;

  if (!phoneNumberId) throw new Error('WHATSAPP_PHONE_NUMBER_ID is not set in .env.local.');
  if (!token) throw new Error('WHATSAPP_ACCESS_TOKEN is not set in .env.local.');

  const url = `https://graph.facebook.com/${GRAPH_VERSION}/${phoneNumberId}/messages`;

  let res;
  try {
    res = await fetch(url, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ messaging_product: 'whatsapp', ...payload }),
    });
  } catch (e) {
    throw new Error(`Could not reach the Meta API: ${e.message}`);
  }

  const json = await res.json().catch(() => ({}));

  if (!res.ok) {
    const err = json.error || {};
    // The two failures that actually happen during development, named so they
    // do not cost an hour each.
    let hint = '';
    if (err.code === 190) {
      hint = ' — the access token has expired. Regenerate it in the Meta ' +
             'dashboard (Step 1, "Try it out") and update WHATSAPP_ACCESS_TOKEN, ' +
             'then restart next dev. Development tokens last 24 hours.';
    } else if (err.code === 131030) {
      hint = ' — this number is not on the test number\'s allowed list. Add it ' +
             'in the Meta dashboard under the recipient dropdown. The test ' +
             'number sends to at most 5 whitelisted recipients.';
    } else if (err.code === 131047 || err.code === 131051) {
      hint = ' — the 24-hour window is closed. Free-form text can only be sent ' +
             'within 24 hours of the customer\'s last inbound message. Either ' +
             'message the test number from that phone first, or send an ' +
             'approved template with sendTemplate().';
    } else if (err.code === 131026) {
      hint = ' — WhatsApp cannot deliver to this number. Check it is on ' +
             'WhatsApp and that the digits are right.';
    }
    throw new Error(
      `WhatsApp send failed (HTTP ${res.status}, code ${err.code ?? '?'}): ` +
      `${err.message || 'no message returned'}${hint}`
    );
  }

  return json;
}

/* ------------------------------------------------------------ messages --- */

export function sendText(to, body) {
  return send({
    to: toWaNumber(to),
    type: 'text',
    text: { body: String(body) },
  });
}

// buttons: [{ id, title }] — at most 3, titles at most 20 characters.
export function sendButtons(to, bodyText, buttons) {
  if (!Array.isArray(buttons) || buttons.length === 0) {
    throw new Error('sendButtons needs at least one button.');
  }
  if (buttons.length > MAX_BUTTONS) {
    throw new Error(`WhatsApp allows at most ${MAX_BUTTONS} buttons, got ${buttons.length}.`);
  }
  buttons.forEach((b) => {
    if (!b.id || !b.title) throw new Error('Every button needs an id and a title.');
    if (b.title.length > MAX_BUTTON_TITLE) {
      throw new Error(`Button title "${b.title}" is over ${MAX_BUTTON_TITLE} characters.`);
    }
  });

  return send({
    to: toWaNumber(to),
    type: 'interactive',
    interactive: {
      type: 'button',
      body: { text: String(bodyText) },
      action: {
        buttons: buttons.map((b) => ({
          type: 'reply',
          reply: { id: b.id, title: b.title },
        })),
      },
    },
  });
}

// sections: [{ title, rows: [{ id, title, description }] }]
// At most 10 rows in total across every section — that is why the fragrance
// list is a top 10 and not all 40.
export function sendList(to, bodyText, buttonLabel, sections) {
  if (!Array.isArray(sections) || sections.length === 0) {
    throw new Error('sendList needs at least one section.');
  }

  const rowCount = sections.reduce((n, s) => n + (s.rows?.length || 0), 0);
  if (rowCount === 0) throw new Error('sendList needs at least one row.');
  if (rowCount > MAX_LIST_ROWS) {
    throw new Error(`WhatsApp allows at most ${MAX_LIST_ROWS} list rows in total, got ${rowCount}.`);
  }

  sections.forEach((s) => (s.rows || []).forEach((r) => {
    if (!r.id || !r.title) throw new Error('Every list row needs an id and a title.');
    if (r.title.length > MAX_ROW_TITLE) {
      throw new Error(`List row title "${r.title}" is over ${MAX_ROW_TITLE} characters.`);
    }
    if (r.description && r.description.length > MAX_ROW_DESCRIPTION) {
      throw new Error(`List row description for "${r.title}" is over ${MAX_ROW_DESCRIPTION} characters.`);
    }
  }));

  return send({
    to: toWaNumber(to),
    type: 'interactive',
    interactive: {
      type: 'list',
      body: { text: String(bodyText) },
      action: {
        button: String(buttonLabel),
        sections: sections.map((s) => ({
          title: s.title,
          rows: (s.rows || []).map((r) => ({
            id: r.id,
            title: r.title,
            ...(r.description ? { description: r.description } : {}),
          })),
        })),
      },
    },
  });
}

// Templates are the only message type deliverable OUTSIDE the 24-hour window,
// which makes them the only thing that works from a cold start — nobody has
// messaged the shop yet. Every new WhatsApp Business Account has `hello_world`
// pre-approved, so it is the send to use when proving delivery works.
//
// Broadcasts (spec section 12) go out this way too: the festival and
// bottle-finishing messages are templates, because the recipients will be well
// outside their window.
export function sendTemplate(to, name, languageCode = 'en_US', components) {
  if (!name) throw new Error('sendTemplate needs a template name.');

  return send({
    to: toWaNumber(to),
    type: 'template',
    template: {
      name,
      language: { code: languageCode },
      ...(components ? { components } : {}),
    },
  });
}
