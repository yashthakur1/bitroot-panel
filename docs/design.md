# BitPanel design guideline

One design for the panel and its website (bitpanel.bitroot.in). The rules are
in code: the colours, fonts and radii in `tailwind.config.ts`, the brand layer
in `src/app/globals.css`. This page says what they are and why. Change the
rule here and in code together.

## Brand

| Token | Value | Use |
|---|---|---|
| Accent | `#0e70ff` (`accent-600`; `accent-400` `#4a97ff` on dark) | Links, the primary action, the active state, focus |
| Ember | `#ff7a2f` (`ember-500`) | Only at the hot end of a burn gradient. Never for text or a control |
| Navy | `#05080f` (`gray-950`), cards `#0b1120` (`gray-900`) | Dark surfaces |
| Neutrals | zinc: `gray-50` … `gray-600` | Text, lines and light surfaces |
| Success | `#10b981` | Live, online, done |

The logo is the server mark in `src/components/logo.tsx` (`public/brand/icon.svg`
on the website). In the top bar it is accent blue.

## Type

- **Funnel Display**, light (300–400): page titles and big headings, with
  tight tracking (about −0.02em).
- **Geist**: everything else. 14–16 px for body text.
- **Geist Mono**: code, logs, hostnames, ports, versions, commit hashes, and
  small uppercase labels (sidebar group titles, eyebrows).

## Shape

**Corners are small.** The scale is fixed in `tailwind.config.ts`:

| Class | Radius | Use |
|---|---|---|
| `rounded-sm` | 2 px | Tags, badges, keyboard keys |
| `rounded` / `rounded-md` | 3 px | Buttons, inputs, chips, pills |
| `rounded-lg` | 4 px | Menu items, small cards |
| `rounded-xl` | 5 px | Cards, panels, dialogs |
| `rounded-2xl` | 6 px | Large surfaces (empty states, the login card) |
| `rounded-full` | circle | **Only** true circles: status dots, avatars, spinners |

Do not use arbitrary radii (`rounded-[30px]`). Do not make a text pill with
`rounded-full`.

## Depth: bevels, not glows

- **No coloured or gradient shadows.** A shadow is neutral (black at low
  alpha) or it is not there. No blue glow under a button, a card or the active
  sidebar item. No blurred gradient "edge-light" behind a card.
- **Filled buttons have a bevel:** a light top edge and a darker bottom edge,
  so they read as keys. `globals.css` applies `--bp-bevel` to every `<button>`
  or `<a>` that sets its own background (`bg-…`, not only `hover:bg-…`), and
  `--bp-bevel-soft` to light ones (`bg-white`, `bg-gray-50`, `bg-gray-100`).
  Use `.bp-bevel` / `.bp-bevel-soft` for anything else that is pressable.
- **Inputs are inset:** `--bp-inset`, a 1–2 px inner shadow.
- **The active item** (for example the sidebar) is a raised surface: a soft
  bevel and a 1 px ring. No marker bar, no glow.
- **Focus** is a solid ring in the accent colour (`ring-accent-…`, or the 4 px
  ring on the login fields). A focus ring is allowed; it is not a glow.

## Surfaces and texture

- **Burn**: a gradient from navy through accent blue to ember. It is used for
  the 2 px line across the top of the app (`.bp-burnline`), and as a soft glow
  *inside* a large surface (the empty states). Never under or around a
  surface.
- **Grain**: `.bp-grain` lays fine noise over a gradient. It does not set
  `position`; the element must already be positioned.
- **Grid**: `.bp-backdrop` is a faint drafting grid behind the top of each
  page. The website uses the same grid in its hero.
- **Artwork** comes from bit-graphics (the login horizon, the website's glass
  core and horizons). Keep it in `public/images` as webp.

## Motion

- Short and purposeful: 150–450 ms, ease `cubic-bezier(0.2, 0.8, 0.2, 1)`;
  a spring (`0.34, 1.56, 0.64, 1`) only for small things that pop.
- Pages rise in when opened (`.bp-page`). Accent buttons get a light sweep on
  hover and press in on click (`scale(0.97)`). Live things pulse (`.bp-live`).
- Hover can move things by 1–2 px. Never more.
- Everything stops under `prefers-reduced-motion`.

## Light and dark

Every screen works in both. Check both before a release. The login screen is
always dark.
