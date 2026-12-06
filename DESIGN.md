# Design System

## Current system: apple-motion

A product-page style personal site: one large object per screen, near-white and
true black grounds, almost no colour. Ported from the approved concept
(`concept-previews/apple-motion` on branch `concepts/apple-motion`). The
Sunday edition and the earlier cobalt system it replaced are in git history.

Every page uses `src/layouts/SiteLayout.astro` and `src/styles/site.css`. The
Power pages keep their page styles in their own files and the Character Forge
is a standalone file, both on the same tokens.

- Palette. Tokens in `src/styles/site.css`:
  - `--paper` `#F5F5F7`: light sections. Also the `theme-color`, which the
    layout reads from this token.
  - `--black` `#000000`: dark sections.
  - `--ink` `#111113`: text on light.
  - `--white` `#FFFFFF`: cards and tiles on Paper.
  - `--graphite` `#161618`: cards on Black.
  - `--slate` `#6B6B72`, on black `--slate-on-black` `#A3A3AB`: dates, status
    lines, list detail.
  - `--blue` `#0B62E4` (Mactan blue), pressed `--blue-press` `#0950BE`, on
    black `--blue-on-black` `#5AA2FF`: actions and links, and one fill: the
    Power project card.
  - `--error` `#B3261E`: form and status errors.
  Sections alternate grounds with `.s-light` and `.s-dark`, which set the
  per-ground roles `--fg`, `--muted`, `--card`, `--accent`, `--soft` and
  `--soft-hover`. Components use the roles, not the raw colours. A section
  over black adds `data-nav="dark"` so the nav flips with it. No glows, no
  shadows, and one gradient: the neutral scrim behind the name line on the
  hero photo. Cards are separated from their ground by tone only.
  Tests assert the token values and the contrast pairs.
- Radius: 36px media, 28px cards, 18px small tiles and inputs, full pill for
  buttons (28, 24 and 16 on phones).
- Type: one family, Inter variable with the optical size axis, self hosted
  from `public/fonts/` (SIL OFL 1.1). Weight 600 for headings with tracking
  from -0.03em to -0.065em, 400 to 500 for text. Sentence case everywhere. No
  caps labels, no monospace, no eyebrows. Use `tabular-nums` where numbers
  line up.
- Layout: `.wrap` is the container (`--max` 1240px, `--gutter`). An inner
  page's first block starts at `--page-top` so it clears the fixed nav.
- Home scenes, in order: pinned hero (the photo shrinks from full-bleed into
  a card while the headline arrives), the Power strip and the next race line,
  the statement lit word by word, facts set as numerals, the projects row
  that travels sideways while pinned, the Field Notes bento, About with a
  sticky photo, contact and the closing name.
- Motion: the base stylesheet is the final, static page. Motion is opted into
  through classes on `<html>`: `motion sda` (CSS scroll-driven animations, set
  by an inline script in the head), `motion scrub` (the vanilla JS fallback in
  `src/scripts/site-motion.js`, which writes progress into custom properties),
  and `anim` (section entrances). None is set under
  `prefers-reduced-motion: reduce`, so reduced motion and no JavaScript get the
  static page: no pin travel, no scrubbing, no counters, no entrances. Only
  `transform` and `opacity` animate, plus `clip-path` on the hero photo. No
  GSAP, no Lenis, nothing hijacks the wheel or touch scrolling. On phones the
  projects row is a native sideways scroll-snap row.
- Inner pages reuse the same parts: the About and contact sections are the
  `/about/` and `/contact/` pages, `/projects/` shows the home cards in a
  grid, Field Notes are tiles with a CSS-only label filter (radio inputs and
  `:has()`), a post is one 720px reading column.
- Power: calm two-column ask and answer, the schedule as a dark list, the
  source notes last. All data wiring is unchanged.
- Copy: sentence case for UI text and headings (published post titles stay as
  written). No em or en dashes, arrows, emoji or middle dots. Plain wording,
  no selling language. Ac is not described as an "operator".

## Components

- Nav: floating frosted bar that condenses on scroll, four section links and
  the Power button. On phones the links move into a `details` menu that opens
  without JavaScript. Visible focus, 44px touch targets, skip link.
- Buttons: `.btn` (soft tone fill), `.btn-accent` (blue, the one primary
  action), `.btn-white` (on the blue card). Text links use `.link`.
- Project card (`.pcard`): text on tone, linked only when a verified public
  destination exists. Private work is labelled and stays unlinked.
- Tile (`.tile`): Field Note title, summary, then date and label in the
  bottom corners.
- Reaction control: loading, success, failure, and announced count changes.
- Footer: address, four links, copyright.

## Imagery

Use Ac's real photography. Serve AVIF and WebP with `srcset` sized for
retina, explicit `width` and `height`, and honest `sizes`. The hero photo is
the only image with `fetchpriority="high"` and home preloads it; everything
below the fold loads lazily.

## Anti-patterns

No gradient text, sparkles, decorative terminal command pills, glass cards,
nested cards, glow-heavy hover states, hover affordances on static content,
scroll hijacking or preloaders. Do not reintroduce `GooeyTextMorph`,
`TypewriterText`, TechText or React Bits.
