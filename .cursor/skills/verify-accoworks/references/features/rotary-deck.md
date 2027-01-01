# Rotary talk deck

`/rotary-talk/` is an unlisted (noindex, nofollow) 22-slide deck, "Practical AI for business owners", for the Rotary Club of Cebu talk on January 7, 2027. It is static files in `public/rotary-talk/` (`index.html`, `assets/deck.js`, `assets/deck.css`, `assets/notes.js`, a bundled Anime.js) and needs no internet. One slide shows at a time on a 1920x1080 stage scaled to the window. Most slides have click builds: Next shows the next build, then moves to the next slide. The corner shows a dot per build and the counter ("N / 22").

## Sub-features

- `keys` go forward with ArrowRight/ArrowDown/PageDown/Space and back with ArrowLeft/ArrowUp/PageUp/Shift+Space. Going back into a slide shows all its builds. Home and End open the first and last slide with no builds shown. F toggles full screen.
- `buttons` are the screen edges `#next` ("Next") and `#prev` ("Previous"). On a portrait phone the slide sits on top, with its title and the buttons Back, Next, Script and All slides (`#folio`) below.
- `notes` opens the speaker notes from N or Script; "Press next" cues are marked done as builds show. Escape, N or Close shuts them.
- `overview` opens the "All slides" dialog from G or All slides: 22 thumbnails from `assets/thumbs/`. A pick opens that slide with no builds shown; Escape or G closes it.
- `hash` opens `#slide-N` or `#N` with the slide's resting build (`data-rest`, else all builds) and `#slide-N/B` at build B. Each step rewrites the hash to `#slide-N` without a history entry, so browser Back leaves the deck.
- `video` is the local Suzy clip on slide 10. Space or P plays and pauses it, and the first Next plays it instead of advancing.
- `metrics` roll five numbers when motion is allowed: the ticket clock (slide 13, 10:00 to 00:00), issues fixed (8), the card limit (14), steps behind (18) and 24 agents (20). While rolling, one hidden `.metric-value` carries the value for screen readers and the `.digit` columns are `aria-hidden`; the original text returns at the end.
- `exits` keep the Suzy clip and the CrossFit answer (slide 21) visible with their content while they fade out.
- `wipe` on slide 9 lets a pointer drag the gold divider between the slop wall and the Flame & Finish ad.
- `swipe` steps on a mostly horizontal touch of more than 45px (left = next, right = back).

## How to get to it (user POV)

- Open a shared link to `/rotary-talk/` (it is not linked from the site).
- Open `/rotary-talk/#slide-N` to start at slide N.
- Ac can also open `index.html` from disk for the talk.

## Driving it with control-app

Preconditions:

- Baseline preconditions from the README hold.

- **Open.** Run `control-app drive rotary-deck`. Step `open-deck` checks robots `noindex`, 22 slides and the counter "1 / 22". See `rotary-deck-title-desktop.png`. Steps report position as `<slide>/<builds shown>`.
- **Keys and buttons.** Step `keys` expects `1/1`, `2/0` with `#slide-2`, `1/1`, 22 and `1/0`. Step `buttons` expects `1/1` then `1/0`, using the screen edges on desktop and the buttons under the slide on mobile.
- **Notes and overview.** Step `notes` opens the notes, sees a cue marked done after one build and closes them. Step `overview` checks that 22 thumbnails load, picks slide 7 and closes with Escape. See `rotary-deck-overview-desktop.png` and `rotary-deck-proof-screens-desktop.png`.
- **Deep links.** Step `deep-link` expects `#slide-8` at `8/3`, `#slide-8/1` at `8/1` and `#5` on slide 5. See `rotary-deck-slide8-desktop.png`.
- **Media.** Step `images` decodes every slide image. Step `video` plays and pauses the clip with Space.
- **Motion.** Steps `metrics-roll`, `exit-visible` and `skip-ahead` turn motion on. They check each rolling number and its final text, sample every frame of the two exits, and press Next 12 times quickly to check that interrupted builds settle. `rotary-deck-clock-rolling-desktop.png` shows the clock mid-roll.
- **Swipe (mobile).** Run `control-app drive rotary-deck --viewport mobile`. Step `swipe` sends real touch events through CDP: up changes nothing, left goes forward. Step `swipe-back` swipes right and currently fails (see Gotchas).

## Gotchas

- **Known app bug, found 2027-01-02:** on a phone, a right swipe goes back one step and then also triggers Chrome's back gesture, so the visitor leaves the deck for the page they came from. The rebuild in 0688d90 dropped the `overscroll-behavior: contain` that the previous `deck.css` had. `swipe-back` fails until that is fixed; then remove this note and the one in SKILL.md. The Back button under the slide works.
- Redacted details in the Flame & Finish screenshots (slides 6 and 7, and their thumbnails) cannot be asserted by the drive. After any change to those images, look at `rotary-deck-proof-screens-desktop.png`.
- The thumbnails are saved images. After a slide changes, they stay old until `scripts/rotary-thumbs.mjs` runs.
- The deck starts after its fonts are ready, so wait for `.slide.active` before reading state. Moving between hashes on the same page does not reload it; the drive passes through `about:blank` to get a fresh load.
- `window.deck` (`go`, `next`, `back`, `at`) exists for scripts. The drive does not use it, so it proves the user path.
- `exit-visible` dispatches a `play` event on the clip, so Next leaves the slide without playing it in full. Full screen and the slide 9 divider are not driven.
- The deck makes no third-party request and no 404; `blocked` and `httpErrors` must stay `[]`.
