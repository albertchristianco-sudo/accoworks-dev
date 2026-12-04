# Rotary HYROX PFT report deck

`/slides/rotary-pft/` is an unlisted (`noindex`, without `nofollow`) report deck: the HYROX PFT charity event by CrossFit Subtero with the Rotary Club of Cebu and the Rotary Club of Cebu Port Centre. It is plain static files in `public/slides/rotary-pft/` (`index.html`, `assets/` with self-hosted Barlow fonts, photos and logos, plus `rotary-hyrox-pft-report.pdf`), copied to `dist/` as is. It uses neither site layout and nothing on the site links to it. It has 9 slides on a fixed 1920x1080 stage scaled to fit the window. There are no buttons, no live counter and no progress bar; slides 2 and 4-9 print a static `0N / 09` in their footer. It makes no third-party requests.

## Sub-features

- `pft-open` shows slide 1 "Title" with h1 "HYROX PFT". The document title is fixed. A load without a hash does not write one.
- `pft-step` moves one slide with ArrowRight/ArrowDown/PageDown/Space/Enter and ArrowLeft/ArrowUp/PageUp/Backspace. Home/End jump to slides 1/9. A click anywhere moves: the left 25% goes back, anything else goes forward. Steps stop at both ends. There is no swipe handling beyond the click.
- `pft-hash` replaces the hash with `#N` on every step (no history entries). The hash is read only on page load: `#N` opens slide N, clamped to 9. Changing the hash in an open tab does nothing.
- `pft-raised` is slide 8 "What we raised": an SVG chart (`svg.chart[role=img]`) and a ledger whose "Total expenses" row reads 49,570.
- `pft-scale` scales `#stage` by `min(width/1920, height/1080)` and rescales on resize.
- `pft-hint` shows "← → or click to move · F for full screen" only on hover. F toggles fullscreen.
- `pft-pdf` is the report PDF at `/slides/rotary-pft/rotary-hyrox-pft-report.pdf` (about 4 MB). Nothing links to it, not even the deck.

## How to get to it (user POV)

- Open the URL directly (it is shared by hand). There is no link from the site.

## Driving it with control-app

Preconditions:

- Baseline preconditions from the README hold.
- `control-app routes` lists `/slides/rotary-pft/` with `noindex: true`.

- **Open the deck.** Run `control-app drive rotary-pft`. Step `open-deck` checks robots `noindex`, 9 slides, slide 1 active with h1 "HYROX PFT" and no hash. `rotary-pft-title-desktop.png` shows it.
- **Keys.** Step `keys` presses ArrowRight (slide 2 "What is HYROX", hash `#2`), End (slide 9 "Thank you"), Home (1), Enter (2) and Backspace (1).
- **Click.** Step `click` clicks at 80% of the width (slide 2), then at 10% (slide 1).
- **Deep link.** Step `deep-link` loads `#8` fresh and expects "What we raised" with the chart and the "Total expenses" row. `rotary-pft-raised-<viewport>.png` shows it. Two ArrowRight presses then stop at slide 9, hash `#9`.
- **Scale.** Step `scale` reads the `#stage` transform and expects `min(width/1920, height/1080)`. On mobile that is about 0.203.
- **PDF.** Step `report-pdf` requests the PDF from the local preview and expects 200 `application/pdf`. Nothing is opened or downloaded in the page.
- Run the same with `--viewport mobile`.

## Gotchas

- Slides cross-fade for 0.45s whether or not reduced motion is on. Check `.slide.active` rather than visibility, and wait about 600ms before a screenshot after a step (the drive does).
- Inactive slides are only `opacity: 0; visibility: hidden`, not `inert` or `aria-hidden`.
- A click anywhere, including on images, moves the deck. A drive click aimed at something else will step it.
- The deck has no `hashchange` listener, so the drive reloads for deep links. A same-document `goto` to `#8` leaves slide 1 showing.
- `window.__go(n)` (zero-based) is a test hook. Drives use keys and clicks instead.
- The PDF has no link anywhere. The `report-pdf` step only proves it is served.
