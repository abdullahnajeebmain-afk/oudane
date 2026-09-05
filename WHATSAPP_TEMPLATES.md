# OUDANE — message templates to submit to Meta

Five templates. Submit all of them once; each one then works for every customer
forever, because the `{{n}}` slots are filled in per send.

**Where:** Meta dashboard → WhatsApp Manager → Message Templates → Create template.

**For every one of these:**

- Language: **English** (`en`)
- Header: **none**
- Footer: **none**
- Buttons: **none**

Header, footer and buttons are all optional, and every one you add is another
thing the reviewer can reject. Get the plain versions approved first; buttons can
be added later as a new version.

Meta requires a **sample value for each variable** before it will let you submit.
They are listed under each template — type them into the "Add sample content"
boxes exactly as shown.

---

## Why the categories differ

Category is not a label you choose freely — Meta checks the content against it,
and getting it wrong means rejection or silent reclassification to the dearer
rate.

| Category | Rate per message | What qualifies |
|---|---|---|
| Utility | ₹0.1150 | Follow-up on something **the customer started** |
| Marketing | ₹0.8631 | Anything that sets out to sell |

That is a 7.5× difference, which is why `reservation_followup` is worth keeping
strictly Utility. The customer asked us to set a bottle aside; messaging them
about that specific thing is a transaction follow-up. Adding one promotional
line — "and check out our new arrivals" — pushes it to Marketing.

The other four are asking for a sale. They are Marketing, and trying to pass
them off as Utility is how accounts get their templates rejected in batches.

---

## 1. `reservation_followup` — **UTILITY**

The only one that is genuinely required. A confirmed reservation nobody
collected is the warmest lead in the system: they chose a specific fragrance and
a specific size and said yes. By the time it is clear they are not coming — three
or four days — the 24-hour window has closed, so free text is blocked and only
this will send.

**Name**
```
reservation_followup
```

**Body**
```
Hi {{1}}, we set aside your {{2}} in {{3}} but have not seen you at the shop yet. It is still available if you would like it. Reply to this message and we will keep it ready for you.
```

**Sample values**

| Slot | Meaning | Sample to enter |
|---|---|---|
| `{{1}}` | Customer first name | `Rahul` |
| `{{2}}` | Fragrance name | `Oud Muattar` |
| `{{3}}` | Size | `100ml` |

**Send it once.** A second chase about an abandoned reservation is where blocks
come from, and blocks damage the number's quality rating. Sending it also closes
the reservation — it is a parting message, not a hold. If they reply, that is a
fresh inbound message, the window reopens, and staff can talk freely.

---

## 2. `festival_gifting` — **MARKETING**

The Diwali push. Written with the occasion as a variable so the same template
works for Eid or any other festival rather than needing a fresh approval.

**Name**
```
festival_gifting
```

**Body**
```
Hi {{1}}, {{2}} is coming up and attar makes a gift people remember. Our {{3}} is ready in both 50ml and 100ml at OUDANE. Reply to this message and we will set one aside for you.
```

**Sample values**

| Slot | Meaning | Sample to enter |
|---|---|---|
| `{{1}}` | Customer first name | `Rahul` |
| `{{2}}` | Occasion | `Diwali` |
| `{{3}}` | Fragrance name | `Amber Noir` |

---

## 3. `bottle_finishing` — **MARKETING**

For customers whose last bottle should be running low. This is what
`v_due_to_buy` was built to identify.

**Name**
```
bottle_finishing
```

**Body**
```
Hi {{1}}, it has been about {{2}} since you took home your {{3}}. If it is running low we can have a fresh bottle ready for you. Reply to this message and we will prepare it.
```

**Sample values**

| Slot | Meaning | Sample to enter |
|---|---|---|
| `{{1}}` | Customer first name | `Rahul` |
| `{{2}}` | Time since purchase | `two months` |
| `{{3}}` | Fragrance and size | `Oud Muattar 50ml` |

---

## 4. `new_arrival` — **MARKETING**

**Name**
```
new_arrival
```

**Body**
```
Hi {{1}}, we have just added {{2}} to the shelf at OUDANE. It is available in 50ml and 100ml. Reply to this message if you would like to try it on your next visit.
```

**Sample values**

| Slot | Meaning | Sample to enter |
|---|---|---|
| `{{1}}` | Customer first name | `Rahul` |
| `{{2}}` | Fragrance name | `Rose Taifi` |

---

## 5. `enquiry_followup` — **MARKETING**

For people who asked about something and walked out without buying.

**Name**
```
enquiry_followup
```

**Body**
```
Hi {{1}}, you asked about {{2}} at OUDANE recently but did not take one home. It is still available in 50ml and 100ml if you would like it. Reply to this message and we will keep it ready.
```

**Sample values**

| Slot | Meaning | Sample to enter |
|---|---|---|
| `{{1}}` | Customer first name | `Rahul` |
| `{{2}}` | Fragrance name | `Musk Abiyad` |

---

## Things that get templates rejected

All five above already avoid these. Worth knowing before editing any of them.

- **A variable at the very start or the very end of the body.** Every template
  here opens with `Hi ` and closes on a full word, deliberately.
- **Missing sample values.** Meta will not accept a submission without them.
- **ALL CAPS**, or more than a token amount of emoji. There is no emoji in any of
  these, which also matches DESIGN.md's rule for the rest of the app.
- **Vague filler** — "Hello {{1}}, we have an update for you" reads as a pretext
  and gets refused. Every template here names the actual fragrance.
- **Claiming Utility for content that sells.** Only number 1 is Utility.

## After approval

Approval is per template and can take minutes or hours. A rejected template can
be edited and resubmitted; it does not count against the account.

Once approved, the name is what the code sends — `sendTemplate(phone,
'reservation_followup', 'en', components)`. The name must match exactly,
including underscores.
