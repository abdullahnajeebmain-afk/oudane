# OUDANE — design system

Applies to every screen. Read this before changing any UI.

## What this is

A counter instrument, not a website. Staff use the bill screen in under ten
seconds with a customer standing in front of them. The owner glances at the
dashboard between sales. Nothing on screen should ask to be admired.

Reference points: Square POS (target size, legibility), Linear (dark UI density
and type), Stripe Dashboard (numbers that read instantly). None of those look
designed. That is the goal.

## Palette

Light, because the shop is bright. Dark screens reflect ambient light and get
harder to read in daylight, not easier — dark mode only wins in dim rooms.
Square and Toast are both light for this reason.

Warm rather than clinical: the product is attar, not software.

| Token | Hex | Use |
|---|---|---|
| `paper` | `#FAF7F2` | Page background. Warm off-white, never `#FFF`. |
| `surface` | `#FFFFFF` | Cards, inputs, fragrance buttons. Pure white on warm paper gives elevation with no shadow. |
| `surface-2` | `#F2ECE2` | Pressed and hover states. |
| `line` | `#E2D9CB` | All borders. 1px. |
| `text` | `#1A1613` | Primary text. Warm near-black, never `#000`. |
| `muted` | `#6E6459` | Labels, secondary text, placeholders. |
| `accent` | `#D9A441` | Button fills and selected state. Brass, not Tailwind amber. Always carries `text`, never white. |
| `accent-deep` | `#8A5F0F` | Accent used as *text* — the returning-customer name. `accent` alone is too light on white. |
| `accent-tint` | `#FCF3E2` | Returning-customer card background. Border `#E8D3A6`. |
| `ok` | `#2F6B3F` | Save confirmation, send buttons. |
| `warn` | `#A83A32` | Errors. Muted, not alarm red. |

All pairs clear 4.5:1; text pairs clear 5.5:1.

**One accent, used sparingly.** If more than two things on a screen are brass,
none of them read as the action.

## Type

**Inter**, one family, everything. Tighter than most, so headings take
`-0.02em` tracking and buttons sit at weight 600.

Inter's numerals are **not tabular by default**. Every number that can change —
prices, quantities, phone numbers, counts — needs `tabular-nums` or digits
shift width as they update.

| Element | Size | Weight | Notes |
|---|---|---|---|
| Phone input | 32px | 500 | The hero. Must read at arm's length. `tabular-nums`, `tracking-wide`. |
| Screen title | 22px | 600 | `tracking-tight`. |
| Dashboard figure | 30px | 600 | `tabular-nums`. |
| Body, buttons | 16px | 500 | Never below 16px on an input — iOS zooms otherwise. |
| Primary button | 18px | 700 | |
| Section label | 11px | 500 | Uppercase, `tracking-[0.14em]`, `muted`. |
| Helper text | 13px | 400 | `muted`. |

Every number that can change — prices, quantities, phone numbers, counts — gets
`tabular-nums` so digits don't shift width as they update.

## Space and size

- Screen padding: `px-4` (16px)
- Between sections: `space-y-5` (20px)
- Inside a card: `p-4`
- Grid gaps: `gap-2` (8px)
- **Minimum interactive height: 48px** (`py-3.5` or `h-12`). Not 44 — a counter
  needs margin for a mis-tap with a customer waiting.
- Primary action button: 56px tall, full width, fixed to the bottom.

## Components

**Radius:** `rounded-lg` (8px) for controls, `rounded-xl` (12px) for cards.
Nothing rounder — large radii read as a consumer app, not a tool.

**Buttons.** Selected/primary: `accent` fill, `ink` text, no border.
Unselected: `surface` fill, `line` border, `text`.
Disabled: `surface` fill, `muted` text, no border.

**Inputs.** `surface` fill, `line` border, `accent-deep` border on focus. No focus
ring on top of the border change — one signal is enough. Not `accent`: brass on
white is ~2.2:1, under the 3:1 a focus indicator needs. Enforced globally in
`globals.css`.

**No shadows.** Elevation comes from white cards sitting on warm paper, plus a
1px border. Shadows on a light UI read as generic Bootstrap.

**No icons in v1.** They cost time to source and get wrong. Text labels are
faster to read at a glance anyway. Never emoji.

## Motion

120ms on state change (`transition-colors`). Nothing else.

No entrance animations, no skeleton shimmer, no page transitions. A tool that
animates on load feels slow, because it is.

## Do not

These are the tells that make software look AI-generated. None of them appear
in this project:

- Purple, violet, or blue-to-purple gradients
- Gradients of any kind
- Glassmorphism, backdrop blur as decoration
- `rounded-2xl` or larger on controls
- Emoji used as icons
- Centred layouts on utility screens
- Marketing-page whitespace on a tool
- Pure white `#FFF` backgrounds or pure black `#000` text
- More than one accent colour
- Drop shadows on dark backgrounds

## Screen-specific

**Bill.** Phone input is the largest element and autofocused. Once ten valid
digits are in, it **collapses to a single line** (name · number · Change) — the
number will not change, and holding 180px for it costs the search field.

Tapping a fragrance adds it straight to the bill as a line carrying its own size
toggle, quantity stepper and price. There is no pending-selection state and no
separate size/price section.

Fragrance picking is **search field above, top six below**. Top six ranks by
actual sales in the last 30 days, not a maintained sort column — it self-corrects
as tastes shift, and falls back to alphabetical before there is sale history.
Typing replaces the grid with matches. No categories: they mean classifying 40
fragrances at setup and staff learning which bucket things live in.

Quantity is one row per bottle in the database, sharing a `bill_id` — qty 3
inserts three rows so the oil trigger fires three times. Stepping to zero removes
the line; there is no separate delete control, because a 24px × next to the price
is a mis-tap that deletes a line mid-sale.

On phone the order follows the sale: number, fragrance picker, then the bill
lines **below** the picker, so adding a line never moves the grid under the
thumb.

Payment is the save. Two brass buttons, **Paid cash** and **Paid UPI**, with no
default — the choice is the confirmation, and there is no separate Complete
button. Total, bottle count and whatever is still missing sit directly above
them in a panel that is `sticky`, not `fixed`, so it keeps its own space and
never hides the end of the page. Save errors, the saved confirmation and the
bill number appear in that panel, where the thumb already is. They're the only
brass on the screen; selected sizes use `text` fill with `paper` text.

**Broadcast.** Recipient count is the biggest number on screen — it's the
argument for the whole product. Send buttons are `ok` green, not accent, so
they're distinguishable when tapping through sixty of them quickly. On desktop
(`md:`) rows become a dense table; on phone they stay as cards.

**Dashboard.** Four figures, `tabular-nums`, label above value. Recovered
revenue gets `accent`; everything else is `text`. No charts in v1 — at 3–4 sales
a day a chart shows noise.

**Low stock.** Days, not millilitres. "12 days left" is a decision; "180 ml" is
homework. Millilitres go beside it in 13px `muted`, labelled estimated.
