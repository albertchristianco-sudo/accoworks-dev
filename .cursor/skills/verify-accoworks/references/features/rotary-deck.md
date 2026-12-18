# Rotary talk deck

`/rotary-talk/` is an unlisted (noindex, nofollow) 26-slide deck, "Less Busywork, More Business", served as static files from `public/rotary-talk/` (`index.html`, `assets/deck.js`, `assets/deck.css`). One slide shows at a time. A bottom bar has "Keyboard help", "Previous slide", the counter ("N / 26") and "Next slide", plus a progress bar. Keys, taps on the left or right third, and sideways swipes on phones step through the slides, and `#N` in the URL opens slide N.

## Sub-features

- `keys` steps with ArrowRight/ArrowDown/PageDown/Space and back with ArrowLeft/ArrowUp/PageUp/Shift+Space; Home and End jump to the ends; F toggles fullscreen. On the video slide, Space plays or pauses instead.
- `buttons` are `#btn-next` ("Next slide") and `#btn-prev` ("Previous slide"); `#counter` reads "N / 26".
- `help` opens the `#help` dialog from "Keyboard help" or `?`/`h`; Escape or "Close" shuts it and returns focus.
- `hash` opens `#N` on load, and each step sets `location.hash`, so browser back and forward walk the slides.
- `tap` steps on a click in the left or right third, except on links, buttons, video and other controls (`NO_NAV` in `deck.js`).
- `swipe` (62988a3) uses touch events on phones: a sideways swipe of at least 50px, mostly horizontal and under 1s, steps (left = next). Touches within 20px of a screen edge, vertical swipes and anything while pinch-zoomed do not. Pens and other non-touch pointers fall back to pointer events.

## How to get to it (user POV)

- Open a shared link to `/rotary-talk/` (it is not linked from the site).
- Open `/rotary-talk/#N` to start at slide N.

## Driving it with control-app

Preconditions:

- Baseline preconditions from the README hold.

- **Open.** Run `control-app drive rotary-deck`. Step `open-deck` checks robots `noindex`, 26 `.slide` elements and the counter "1 / 26". See `rotary-deck-title-desktop.png`.
- **Keys.** Step `keys` presses ArrowRight (expects "2 / 26" and hash `#2`), End ("26 / 26") and Home ("1 / 26").
- **Buttons.** Step `buttons` clicks "Next slide" then "Previous slide" and expects 2 then 1.
- **Help.** Step `help` clicks "Keyboard help", expects a visible dialog, presses Escape and expects it hidden.
- **Deep link.** Step `deep-link` opens `/rotary-talk/#5` and expects "5 / 26". See `rotary-deck-slide5-desktop.png`.
- **Swipe (mobile).** Run `control-app drive rotary-deck --viewport mobile`. Step `swipe` sends real touch events through CDP (`Input.dispatchTouchEvent`): a left swipe gives "6 / 26", a right swipe returns to "5 / 26". Step `no-swipe` sends a vertical swipe and a swipe that starts 8px from the left edge; neither changes the slide.

## Gotchas

- Only `father-shop.jpg` is committed under `assets/img/`. The other photo slides keep their labeled placeholder, and loading slides 5 to 7 logs `404 /rotary-talk/assets/img/warehouse-gate.jpg`. That 404 is expected noise for this drive, not a new finding.
- Steps are immediate (no lock), so the drive reads the counter right after each key; a swipe needs about 500ms for the touch sequence to finish.
- Playwright's `touchscreen.tap` sends only a tap. A swipe needs `touchStart`/`touchMove`/`touchEnd` through CDP, which is what the drive uses.
- The deck exposes `window.__deck` (`go`, `index`, `total`) for tests. The drive does not use it, so it proves the user path, not the hook.
- `data-embed-url` is empty and the MP4 is local, so the deck makes no third-party request; `blocked` must stay `[]`.
