// FILE: oudane/lib/templates.js
//
// The four broadcast templates, mirroring WHATSAPP_TEMPLATES.md.
//
// `body` here is a COPY of what was submitted to Meta, kept only so the screen
// can show a preview. Meta holds the approved wording, and an approved template
// cannot be reworded — only its {{n}} slots are filled per send. If a template
// is ever edited and resubmitted, change it here too or the preview will lie
// about what the customer receives.
//
// reservation_followup is absent on purpose: it belongs to one reservation and
// is sent from the Reservations screen, never to a list.

// Slots are positional — Meta fills {{1}} from the first parameter, and
// rejects a count that does not match the approved template.
//
//   per: 'broadcast'  — the owner types it once, everyone gets the same value
//   per: 'recipient'  — resolved per person when the list is built
export const BROADCAST_TEMPLATES = [
  {
    name: 'festival_gifting',
    label: 'Festival gifting',
    category: 'marketing',
    blurb: 'The Diwali push. Occasion is a variable, so the same template works for Eid.',
    body: 'Hi {{1}}, {{2}} is coming up and attar makes a gift people remember. Our {{3}} is ready in both 50ml and 100ml at OUDANE. Reply to this message and we will set one aside for you.',
    slots: [
      { key: 'first_name', per: 'recipient', label: 'Customer first name' },
      { key: 'occasion',   per: 'broadcast', label: 'Occasion',            placeholder: 'Diwali' },
      { key: 'fragrance',  per: 'broadcast', label: 'Fragrance to feature', placeholder: 'Amber Noir' },
    ],
  },
  {
    name: 'bottle_finishing',
    label: 'Bottle finishing',
    category: 'marketing',
    blurb: 'For customers whose last bottle should be running low.',
    body: 'Hi {{1}}, it has been about {{2}} since you took home your {{3}}. If it is running low we can have a fresh bottle ready for you. Reply to this message and we will prepare it.',
    slots: [
      { key: 'first_name', per: 'recipient', label: 'Customer first name' },
      { key: 'time_since', per: 'recipient', label: 'Time since their purchase' },
      { key: 'last_item',  per: 'recipient', label: 'What they bought' },
    ],
    // Both of its slots come from a past sale, so someone who has never bought
    // cannot be messaged with it at all.
    requiresPurchase: true,
  },
  {
    name: 'new_arrival',
    label: 'New arrival',
    category: 'marketing',
    blurb: 'Something new on the shelf.',
    body: 'Hi {{1}}, we have just added {{2}} to the shelf at OUDANE. It is available in 50ml and 100ml. Reply to this message if you would like to try it on your next visit.',
    slots: [
      { key: 'first_name', per: 'recipient', label: 'Customer first name' },
      { key: 'fragrance',  per: 'broadcast', label: 'The new fragrance', placeholder: 'Rose Taifi' },
    ],
  },
  {
    name: 'enquiry_followup',
    label: 'Enquiry follow-up',
    category: 'marketing',
    blurb: 'People who asked about something and walked out without buying.',
    body: 'Hi {{1}}, you asked about {{2}} at OUDANE recently but did not take one home. It is still available in 50ml and 100ml if you would like it. Reply to this message and we will keep it ready.',
    slots: [
      { key: 'first_name', per: 'recipient', label: 'Customer first name' },
      { key: 'fragrance',  per: 'broadcast', label: 'What they asked about', placeholder: 'Musk Abiyad' },
    ],
  },
];

export const templateByName = (name) =>
  BROADCAST_TEMPLATES.find((t) => t.name === name) || null;

// Meta rejects an empty string for a body parameter, and two of the five
// customers in the database today have no name. "Hi there," is a normal way to
// open a message; dropping 40% of the list to avoid it is not.
export function firstName(name) {
  const first = (name || '').trim().split(/\s+/)[0];
  return first || 'there';
}

// {{2}} of bottle_finishing. Rounded deliberately — "about two months" is how a
// shopkeeper talks, and the exact day count would only invite a correction.
export function humanGap(days) {
  if (days == null) return 'a while';
  if (days < 14) return `${Math.max(1, days)} days`;
  if (days < 31) return days < 21 ? 'two weeks' : 'three weeks';
  const months = Math.round(days / 30);
  if (months <= 1) return 'a month';
  const words = ['', 'one', 'two', 'three', 'four', 'five', 'six'];
  return `${words[months] || months} months`;
}

// Resolves one recipient's positional parameters. Used when the list is built,
// never at send time — see the comment on broadcast_recipients.variables.
export function resolveVariables(template, person, shared) {
  return template.slots.map((slot) => {
    switch (slot.key) {
      case 'first_name':
        return firstName(person.name);
      case 'time_since':
        return humanGap(person.days_since_purchase);
      case 'last_item':
        return `${person.last_fragrance || 'your attar'} ${person.last_size_ml || 50}ml`;
      default:
        return (shared?.[slot.key] || '').trim();
    }
  });
}

// The preview the owner reads before committing to ~170 messages.
export function fillBody(template, variables) {
  return template.body.replace(/\{\{(\d+)\}\}/g, (_, n) => variables[Number(n) - 1] ?? `{{${n}}}`);
}
